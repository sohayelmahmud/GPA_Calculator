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
} from '../storageSettings.ts';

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
                    SUM(CASE WHEN storage_key IS NOT NULL THEN 1 ELSE 0 END) AS files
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
                files: Number(materials?.files ?? 0) + Number(papers?.b2n ?? 0),
                bytes: Number(materials?.bytes ?? 0) + Number(papers?.b2bytes ?? 0),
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
