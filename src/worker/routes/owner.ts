import { Hono } from 'hono';
import type { AppContext, Env } from '../types';
import { isOwner } from '../cr.ts';
import {
    PROVIDERS, cleanConversionConfig, ensureConversionSchema,
    loadConversionConfig, providerCredits, runConversion,
    saveConversionConfig, type ProviderId,
} from '../conversion.ts';
import {
    cleanStorageSettings, loadStorageSettings, saveStorageSettings,
    shouldCache, writeCacheCopy,
} from '../storageSettings.ts';
import {
    deleteObject, getObject, listObjects, materialStorageKey,
    putObject, sha256Hex, storageConfig,
} from '../storage.ts';

// Owner section (Jim, 26 Dec 2026): storage, converter credits,
// routing controls, cache settings and email limit, inside his
// own profile. Every route is owner-only server-side (isOwner);
// guests and other students get 403 and never see the section.
// Provider/email keys are Worker secrets, used here only; live
// credit values are fetched on open/refresh, never cached stale
// without a timestamp.

export const ownerRoutes = new Hono<AppContext>();

const forbidden = (c: any) => c.json({ error: 'Forbidden' }, 403);

async function brevoCredits(env: Env) {
    if (!env.BREVO_API_KEY) return { configured: false, credits: null, plan: null, error: null };
    try {
        const res = await fetch('https://api.brevo.com/v3/account', {
            headers: { 'api-key': env.BREVO_API_KEY, accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return { configured: true, credits: null, plan: null, error: `Brevo answered ${res.status}` };
        const data: any = await res.json().catch(() => null);
        const plan = Array.isArray(data?.plan) ? data.plan[0] : null;
        return {
            configured: true,
            credits: typeof plan?.credits === 'number' ? plan.credits : null,
            plan: typeof plan?.type === 'string' ? plan.type : null,
            error: null,
        };
    } catch {
        return { configured: true, credits: null, plan: null, error: 'Could not reach Brevo' };
    }
}

ownerRoutes.get('/api/owner/overview', async (c) => {
    if (!isOwner(c)) return forbidden(c);
    const db = c.env.gpa_db;
    await ensureConversionSchema(db).catch(() => undefined);
    const one = async (sql: string) => db.prepare(sql).first<any>().catch(() => null);
    const [materials, papers, cached, dbSize, settings, config, brevo] = await Promise.all([
        one(`SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes),0) AS bytes,
                    SUM(CASE WHEN storage_key IS NOT NULL THEN 1 ELSE 0 END) AS files,
                    SUM(CASE WHEN storage_key IS NOT NULL OR original_key IS NOT NULL
                              OR pdf_key IS NOT NULL THEN 1 ELSE 0 END) AS unique_files
             FROM course_materials`),
        one(`SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes),0) AS bytes,
                    SUM(CASE WHEN storage_provider='b2' THEN 1 ELSE 0 END) AS b2n,
                    COALESCE(SUM(CASE WHEN storage_provider='b2' THEN size_bytes ELSE 0 END),0) AS b2bytes,
                    SUM(CASE WHEN storage_provider='kv' THEN 1 ELSE 0 END) AS kvn,
                    COALESCE(SUM(CASE WHEN storage_provider='kv' THEN size_bytes ELSE 0 END),0) AS kvbytes
             FROM papers`),
        one(`SELECT (SELECT COUNT(*) FROM course_materials WHERE is_cached=1)
                  + (SELECT COUNT(*) FROM papers WHERE is_cached=1) AS n,
                    (SELECT COALESCE(SUM(size_bytes),0) FROM course_materials WHERE is_cached=1)
                  + (SELECT COALESCE(SUM(size_bytes),0) FROM papers WHERE is_cached=1) AS bytes`),
        one(`SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()`),
        loadStorageSettings(db),
        loadConversionConfig(db),
        brevoCredits(c.env),
    ]);

    // Actual B2 count/size from the bucket listing itself; DB
    // size_bytes only tracks served PDFs (originals excluded).
    // Listing failure falls back to DB numbers, labelled as such.
    let b2Actual: Awaited<ReturnType<typeof listObjects>> | null = null;
    const b2Config = storageConfig(c.env);
    if (b2Config) {
        try { b2Actual = await listObjects(b2Config); } catch { b2Actual = null; }
    }

    const providers = await Promise.all(config.order.map(async (id: ProviderId) => {
        const info = PROVIDERS.find((p) => p.id === id)!;
        const configured = info.configured(c.env);
        let credits = { remaining: null as number | null, total: null as number | null, used: null as number | null };
        let error: string | null = null;
        if (configured) {
            try { credits = await providerCredits[id](c.env, fetch); }
            catch (e: any) { error = e?.message ?? 'Credit check failed'; }
        }
        const last = async (status: string) => one(
            `SELECT created_at, error FROM conversion_attempts
             WHERE provider = '${id}' AND status = '${status}'
             ORDER BY created_at DESC LIMIT 1`);
        const [ok, bad] = await Promise.all([last('success'), last('failed')]);
        return {
            id, label: info.label, note: info.note, cost: info.cost, lowAt: info.lowAt,
            configured, credits, error,
            disabled: config.disabled.includes(id),
            forced: config.force === id,
            lastSuccessAt: ok?.created_at ?? null,
            lastFailureAt: bad?.created_at ?? null,
            lastFailure: bad?.error ?? null,
        };
    }));

    const failed = await db.prepare(
        `SELECT id, course_id, title, conversion_error, updated_at
         FROM course_materials WHERE conversion_status = 'failed'
         ORDER BY updated_at DESC LIMIT 20`,
    ).all<any>().catch(() => ({ results: [] as any[] }));
    const converting = await one(
        `SELECT COUNT(*) AS n FROM course_materials WHERE conversion_status = 'converting'`);

    return c.json({
        fetchedAt: new Date().toISOString(),
        storage: {
            b2: {
                actual: Boolean(b2Actual),
                files: b2Actual ? b2Actual.files
                    : Number(materials?.files ?? 0) + Number(papers?.b2n ?? 0),
                bytes: b2Actual ? b2Actual.bytes
                    : Number(materials?.bytes ?? 0) + Number(papers?.b2bytes ?? 0),
                folders: b2Actual?.folders ?? [],
                // Unique = distinct records in B2; a slide's original
                // plus its converted PDF is one file, not two.
                uniqueFiles: Number(materials?.unique_files ?? 0) + Number(papers?.b2n ?? 0),
                originals: b2Actual?.originals ?? { count: 0, bytes: 0 },
                pdfs: b2Actual?.pdfs ?? { count: 0, bytes: 0 },
                materials: { count: Number(materials?.n ?? 0), bytes: Number(materials?.bytes ?? 0) },
                papers: { count: Number(papers?.b2n ?? 0), bytes: Number(papers?.b2bytes ?? 0) },
            },
            kv: {
                cachedFiles: Number(cached?.n ?? 0),
                cachedBytes: Number(cached?.bytes ?? 0),
                budgetMb: settings.cacheBudgetMb,
                legacyPapers: { count: Number(papers?.kvn ?? 0), bytes: Number(papers?.kvbytes ?? 0) },
            },
            db: { bytes: dbSize?.bytes != null ? Number(dbSize.bytes) : null },
        },
        settings,
        conversion: {
            config, providers,
            converting: Number(converting?.n ?? 0),
            failed: (failed.results ?? []).map((r: any) => ({
                id: r.id, courseId: r.course_id, title: r.title,
                error: r.conversion_error ?? null, updatedAt: r.updated_at,
            })),
        },
        brevo,
    });
});

ownerRoutes.put('/api/owner/conversion-config', async (c) => {
    if (!isOwner(c)) return forbidden(c);
    const body = await c.req.json().catch(() => null);
    const config = cleanConversionConfig(body);
    if (!config) return c.json({ error: 'Invalid provider settings.' }, 400);
    return c.json({ config: await saveConversionConfig(c.env.gpa_db, config) });
});

ownerRoutes.put('/api/owner/storage-settings', async (c) => {
    if (!isOwner(c)) return forbidden(c);
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object') return c.json({ error: 'Invalid settings.' }, 400);
    const settings = cleanStorageSettings(body);
    return c.json({ settings: await saveStorageSettings(c.env.gpa_db, settings) });
});

ownerRoutes.post('/api/owner/conversions/:id/retry', async (c) => {
    if (!isOwner(c)) return forbidden(c);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    const row = await c.env.gpa_db.prepare(
        `SELECT id FROM course_materials
         WHERE id = ? AND original_key IS NOT NULL
           AND conversion_status IN ('failed','converting')`,
    ).bind(id).first<any>().catch(() => null);
    if (!row) return c.json({ error: 'Nothing to retry for this file.' }, 404);
    await c.env.gpa_db.prepare(
        `UPDATE course_materials SET conversion_status = 'converting',
                conversion_error = NULL, updated_at = ? WHERE id = ?`,
    ).bind(new Date().toISOString(), id).run();
    const work = runConversion(c.env, id);
    try { c.executionCtx.waitUntil(work); } catch { void work; }
    return c.json({ ok: true });
});

// POST /api/owner/migrate-old-papers — copy old KV papers to B2,
// a small batch per call so the page can show progress and the
// owner can stop/resume any time. Per paper: read KV original,
// PUT to B2 papers/, read it back and verify size + SHA-256,
// only then switch the record to B2. The KV original is deleted
// last, after the switch; the KV cache copy then follows the
// normal cache rules. Any failure leaves that paper untouched in
// KV (orphan B2 object removed), so re-running is idempotent:
// already-migrated papers are simply no longer selected.
ownerRoutes.post('/api/owner/migrate-old-papers', async (c) => {
    if (!isOwner(c)) return forbidden(c);
    const config = storageConfig(c.env);
    if (!config) return c.json({ error: 'B2 storage not configured' }, 503);
    if (!c.env.PAPERS) return c.json({ error: 'KV storage not configured' }, 503);
    const db = c.env.gpa_db;
    const settings = await loadStorageSettings(db);
    const rows = await db.prepare(
        `SELECT id, file_key, size_bytes FROM papers
         WHERE storage_provider = 'kv' OR storage_provider IS NULL
         ORDER BY id LIMIT 5`,
    ).all<any>().catch(() => ({ results: [] as any[] }));

    let migrated = 0;
    const failures: Array<{ id: number; error: string }> = [];
    for (const row of rows.results ?? []) {
        const storageKey = materialStorageKey('papers');
        try {
            const kvBytes = await c.env.PAPERS.get(row.file_key, 'arrayBuffer');
            if (!kvBytes) throw new Error('KV original missing');
            const bytes = new Uint8Array(kvBytes);
            if (row.size_bytes != null && Number(row.size_bytes) !== bytes.length) {
                throw new Error('KV size does not match record');
            }
            const hash = await sha256Hex(bytes);
            await putObject(config, storageKey, bytes, 'application/pdf');
            // Verify what B2 actually holds before switching.
            const back = await getObject(config, storageKey);
            if (!back.ok) throw new Error(`B2 read-back failed (${back.status})`);
            const backBytes = new Uint8Array(await back.arrayBuffer());
            if (backBytes.length !== bytes.length || await sha256Hex(backBytes) !== hash) {
                throw new Error('B2 copy does not match KV original');
            }
            // Switch only after verification, guarded on still-KV
            // so a concurrent replace/migrate cannot be clobbered.
            const updated = await db.prepare(
                `UPDATE papers SET storage_provider = 'b2', storage_key = ?,
                        content_type = 'application/pdf', size_bytes = ?,
                        is_cached = 0
                 WHERE id = ? AND (storage_provider = 'kv' OR storage_provider IS NULL)`,
            ).bind(storageKey, bytes.length, row.id).run();
            if (!updated.meta?.changes) {
                await deleteObject(config, storageKey).catch(() => undefined);
                continue;
            }
            // Record now points at verified B2: KV original goes,
            // cache copy follows the owner's cache rules.
            await c.env.PAPERS.delete(row.file_key).catch(() => undefined);
            await c.env.PAPERS.delete(`paper:${row.id}`).catch(() => undefined);
            if (shouldCache(settings, 0, true)) {
                await writeCacheCopy(c.env, 'paper', row.id, bytes, settings)
                    .catch(() => undefined);
            }
            migrated += 1;
        } catch (e: any) {
            await deleteObject(config, storageKey).catch(() => undefined);
            failures.push({ id: row.id, error: e?.message ?? 'Migration failed' });
        }
    }
    const left = await db.prepare(
        `SELECT COUNT(*) AS n FROM papers
         WHERE storage_provider = 'kv' OR storage_provider IS NULL`,
    ).first<any>().catch(() => null);
    return c.json({ migrated, failures, remaining: Number(left?.n ?? 0) });
});
