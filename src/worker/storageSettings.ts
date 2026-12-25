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
