// Storage/cache settings, owner-controlled at runtime through a
// single-row table in the shared database. Originals always live
// in B2; these settings only govern the fast KV cache copy, the
// upload size cap, and when cache copies are made/evicted.
// Safe defaults apply when the row/table is absent, so deploy
// order never breaks uploads or reads.
import type { Env } from './types';

export type CacheMode = 'always' | 'popular' | 'off';

export interface StorageSettings {
    cacheMode: CacheMode;
    popularityThreshold: number; // distinct signed-in openers
    cacheBudgetMb: number;       // total KV cache budget
    cacheTtlDays: number;        // 0 = no expiry
    maxUploadMb: number;
}

export const DEFAULT_STORAGE_SETTINGS: StorageSettings = {
    cacheMode: 'always',
    popularityThreshold: 3,
    cacheBudgetMb: 800,
    cacheTtlDays: 30,
    maxUploadMb: 10,
};

// KV values cap at 25 MB; an upload cap above that simply means
// big files skip the cache copy (checked at copy time).
const KV_MAX_BYTES = 25 * 1024 * 1024;

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
};

/** Validate/normalise a settings object from any source. */
export function cleanStorageSettings(raw: any): StorageSettings {
    const d = DEFAULT_STORAGE_SETTINGS;
    if (!raw || typeof raw !== 'object') return { ...d };
    return {
        cacheMode: raw.cacheMode === 'popular' || raw.cacheMode === 'off'
            ? raw.cacheMode : 'always',
        popularityThreshold: clampInt(raw.popularityThreshold, 1, 100, d.popularityThreshold),
        cacheBudgetMb: clampInt(raw.cacheBudgetMb, 10, 1024, d.cacheBudgetMb),
        cacheTtlDays: clampInt(raw.cacheTtlDays, 0, 3650, d.cacheTtlDays),
        maxUploadMb: clampInt(raw.maxUploadMb, 1, 100, d.maxUploadMb),
    };
}

const ensuredDbs = new WeakSet<object>();
export async function ensureStorageSettingsSchema(db: D1Database): Promise<void> {
    if (ensuredDbs.has(db)) return;
    try {
        await db.prepare(
            `CREATE TABLE IF NOT EXISTS storage_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                cache_mode TEXT NOT NULL DEFAULT 'always',
                popularity_threshold INTEGER NOT NULL DEFAULT 3,
                cache_budget_mb INTEGER NOT NULL DEFAULT 800,
                cache_ttl_days INTEGER NOT NULL DEFAULT 30,
                max_upload_mb INTEGER NOT NULL DEFAULT 10,
                updated_at TEXT NOT NULL DEFAULT '')`,
        ).run();
        ensuredDbs.add(db);
    } catch (e) { console.error('storage settings ensure failed', e); }
}

export async function saveStorageSettings(
    db: D1Database, settings: StorageSettings,
): Promise<StorageSettings> {
    const clean = cleanStorageSettings(settings);
    await ensureStorageSettingsSchema(db);
    await db.prepare(
        `INSERT INTO storage_settings
            (id, cache_mode, popularity_threshold, cache_budget_mb,
             cache_ttl_days, max_upload_mb, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            cache_mode = excluded.cache_mode,
            popularity_threshold = excluded.popularity_threshold,
            cache_budget_mb = excluded.cache_budget_mb,
            cache_ttl_days = excluded.cache_ttl_days,
            max_upload_mb = excluded.max_upload_mb,
            updated_at = excluded.updated_at`,
    ).bind(clean.cacheMode, clean.popularityThreshold, clean.cacheBudgetMb,
        clean.cacheTtlDays, clean.maxUploadMb, new Date().toISOString()).run();
    return clean;
}

export async function loadStorageSettings(db: D1Database): Promise<StorageSettings> {
    try {
        await ensureStorageSettingsSchema(db);
        const row = await db.prepare(
            `SELECT cache_mode, popularity_threshold, cache_budget_mb,
                    cache_ttl_days, max_upload_mb
             FROM storage_settings WHERE id = 1`,
        ).first<any>();
        if (!row) return { ...DEFAULT_STORAGE_SETTINGS };
        return cleanStorageSettings({
            cacheMode: row.cache_mode,
            popularityThreshold: row.popularity_threshold,
            cacheBudgetMb: row.cache_budget_mb,
            cacheTtlDays: row.cache_ttl_days,
            maxUploadMb: row.max_upload_mb,
        });
    } catch {
        return { ...DEFAULT_STORAGE_SETTINGS };
    }
}

/** Should this open/upload create a KV cache copy? */
export function shouldCache(
    settings: StorageSettings, distinctOpeners: number, atUpload = false,
): boolean {
    if (settings.cacheMode === 'off') return false;
    if (settings.cacheMode === 'always') return true;
    return !atUpload && distinctOpeners >= settings.popularityThreshold;
}

/** Evict least-recently-opened cache copies (materials + papers)
 *  until total cached bytes fit the budget. Only KV copies go;
 *  B2 originals are never touched. `keep` is the copy just made. */
export async function evictCacheOverBudget(
    env: Env, settings: StorageSettings, keepKey: string,
): Promise<void> {
    if (!env.PAPERS) return;
    const budget = settings.cacheBudgetMb * 1024 * 1024;
    const rows = await env.gpa_db.prepare(
        `SELECT 'material' AS kind, id, COALESCE(size_bytes, 0) AS bytes,
                last_accessed_at FROM course_materials WHERE is_cached = 1
         UNION ALL
         SELECT 'paper', id, COALESCE(size_bytes, 0), last_accessed_at
         FROM papers WHERE is_cached = 1`,
    ).all<{ kind: string; id: number; bytes: number; last_accessed_at: string | null }>()
        .catch(() => ({ results: [] as any[] }));
    let total = (rows.results ?? []).reduce((sum, r) => sum + Number(r.bytes || 0), 0);
    if (total <= budget) return;
    const candidates = (rows.results ?? [])
        .filter((r) => `${r.kind}:${r.id}` !== keepKey)
        .sort((a, b) => String(a.last_accessed_at ?? '').localeCompare(String(b.last_accessed_at ?? '')));
    for (const row of candidates) {
        if (total <= budget) break;
        await env.PAPERS.delete(`${row.kind}:${row.id}`).catch(() => undefined);
        const table = row.kind === 'material' ? 'course_materials' : 'papers';
        await env.gpa_db.prepare(`UPDATE ${table} SET is_cached = 0 WHERE id = ?`)
            .bind(row.id).run().catch(() => undefined);
        total -= Number(row.bytes || 0);
    }
}

/** Write the KV cache copy for one file and mark its row cached,
 *  then enforce the budget. Best-effort: failures only lose the
 *  fast copy, never the B2 original or the read. */
export async function writeCacheCopy(
    env: Env, kind: 'material' | 'paper', id: number,
    bytes: Uint8Array, settings: StorageSettings,
): Promise<boolean> {
    if (!env.PAPERS || bytes.length > KV_MAX_BYTES) return false;
    try {
        const options = settings.cacheTtlDays > 0
            ? { expirationTtl: settings.cacheTtlDays * 86400 } : undefined;
        await env.PAPERS.put(`${kind}:${id}`, bytes, options);
        const table = kind === 'material' ? 'course_materials' : 'papers';
        await env.gpa_db.prepare(`UPDATE ${table} SET is_cached = 1 WHERE id = ?`)
            .bind(id).run();
        await evictCacheOverBudget(env, settings, `${kind}:${id}`);
        return true;
    } catch (e) {
        console.error('cache copy failed', e);
        return false;
    }
}

/** Usage snapshots: this worker holds the provider keys, so it
 *  records what providers report (conversion credits, email
 *  account) into the shared DB whenever it talks to them. Other
 *  tools read the snapshot + its timestamp; no key ever leaves
 *  this worker. Best-effort, never blocks the real work. */
export async function writeUsageSnapshot(
    db: D1Database, key: string, payload: unknown,
): Promise<void> {
    try {
        await db.prepare(
            `CREATE TABLE IF NOT EXISTS usage_snapshots (
                key TEXT PRIMARY KEY, payload TEXT NOT NULL,
                updated_at TEXT NOT NULL)`,
        ).run();
        await db.prepare(
            `INSERT INTO usage_snapshots (key, payload, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET
                payload = excluded.payload, updated_at = excluded.updated_at`,
        ).bind(key, JSON.stringify(payload), new Date().toISOString()).run();
    } catch (e) { console.error('usage snapshot failed', e); }
}

/** Cache-warm request: the owner asks (from outside this worker,
 *  which alone holds the B2 keys) for every older B2 file to get
 *  its KV cache copy now instead of on first open. The request +
 *  progress live in usage_snapshots under 'cache-warm'; list
 *  requests pick it up opportunistically in waitUntil and copy a
 *  small batch each time, so no single request does heavy work.
 *  Cache mode 'off' skips (request stays pending until mode
 *  changes); budget eviction inside writeCacheCopy still applies,
 *  so warming can never exceed the owner's budget. */
export interface CacheWarmState {
    requestedAt: string;
    status: 'pending' | 'running' | 'done';
    done: number;
    total: number;
    finishedAt: string | null;
}

const WARM_BATCH = 5;
const WARM_STALE_MS = 2 * 60 * 1000;

async function readWarmState(db: D1Database): Promise<CacheWarmState | null> {
    const row = await db.prepare(
        "SELECT payload FROM usage_snapshots WHERE key = 'cache-warm'",
    ).first<{ payload: string }>().catch(() => null);
    if (!row) return null;
    try {
        const p = JSON.parse(row.payload);
        if (!p?.requestedAt) return null;
        return {
            requestedAt: String(p.requestedAt),
            status: p.status === 'done' ? 'done' : p.status === 'running' ? 'running' : 'pending',
            done: Number(p.done) || 0,
            total: Number(p.total) || 0,
            finishedAt: p.finishedAt ?? null,
        };
    } catch { return null; }
}

export async function maybeWarmCache(env: Env): Promise<void> {
    try {
        if (!env.PAPERS) return;
        const state = await readWarmState(env.gpa_db);
        if (!state || state.status === 'done') return;
        // A fresh 'running' means another request is on it; a
        // stale one means its waitUntil died — take over.
        const updated = await env.gpa_db.prepare(
            "SELECT updated_at FROM usage_snapshots WHERE key = 'cache-warm'",
        ).first<{ updated_at: string }>().catch(() => null);
        if (state.status === 'running' && updated
            && Date.now() - Date.parse(updated.updated_at) < WARM_STALE_MS) return;
        const settings = await loadStorageSettings(env.gpa_db);
        if (settings.cacheMode === 'off') return;
        const { storageConfig, getObject } = await import('./storage');
        const config = storageConfig(env);
        if (!config) return;
        const rows = await env.gpa_db.prepare(
            `SELECT 'material' AS kind, id, storage_key FROM course_materials
              WHERE storage_key IS NOT NULL AND is_cached = 0
             UNION ALL
             SELECT 'paper', id, storage_key FROM papers
              WHERE storage_provider = 'b2' AND storage_key IS NOT NULL AND is_cached = 0
             LIMIT ?`,
        ).bind(WARM_BATCH).all<{ kind: 'material' | 'paper'; id: number; storage_key: string }>()
            .catch(() => ({ results: [] as any[] }));
        let done = state.done;
        for (const row of rows.results ?? []) {
            const res = await getObject(config, row.storage_key).catch(() => null);
            if (res?.ok) {
                const bytes = new Uint8Array(await res.arrayBuffer());
                if (await writeCacheCopy(env, row.kind, row.id, bytes, settings)) done += 1;
                else done += 1; // oversize/failed: count it, never loop on it
            }
            // A failed fetch leaves is_cached = 0 (never lie about
            // the copy); it is retried on a later list open, and
            // the no-progress check below ends the warm instead of
            // looping on a permanently bad object.
        }
        const remaining = await env.gpa_db.prepare(
            `SELECT (SELECT COUNT(*) FROM course_materials
                      WHERE storage_key IS NOT NULL AND is_cached = 0)
                  + (SELECT COUNT(*) FROM papers
                      WHERE storage_provider = 'b2' AND storage_key IS NOT NULL
                        AND is_cached = 0) AS n`,
        ).first<{ n: number }>().catch(() => null);
        const left = Number(remaining?.n ?? 0);
        const madeProgress = done > state.done;
        const finished = left === 0 || ((rows.results ?? []).length > 0 && !madeProgress);
        await writeUsageSnapshot(env.gpa_db, 'cache-warm', {
            requestedAt: state.requestedAt,
            status: finished ? 'done' : 'running',
            done: finished ? Math.max(done, state.total) : done,
            total: state.total,
            finishedAt: finished ? new Date().toISOString() : null,
        } satisfies CacheWarmState);
    } catch (e) { console.error('cache warm failed', e); }
}
