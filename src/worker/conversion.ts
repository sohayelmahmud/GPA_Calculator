// PPT/PPTX -> PDF conversion for Slides (Jim, 25 Dec 2026).
//
// Provider routing, Jim's order: 1 CloudConvert (daily free
// credits expire unused), 2 ConvertAPI (trial may close, use it
// while it lasts), 3 iLovePDF (monthly renewing, kept last).
// The owner can reorder / disable / force a provider from the
// owner monitoring section; that config lives in the
// conversion_settings table, so it applies with no code change
// and no deploy. Keys are Worker secrets, server-side only:
//   CLOUDCONVERT_API_KEY, CONVERTAPI_TOKEN,
//   ILOVEPDF_PUBLIC_KEY, ILOVEPDF_SECRET_KEY
//
// Async: the upload answers as soon as the original is in B2 and
// conversion runs in ctx.waitUntil. waitUntil is not a queue —
// if the isolate dies mid-conversion the row stays 'converting'
// with an old updated_at, and the next materials list open (or
// the owner's Retry) resumes it from the retained original.
import type { Env } from './types';
import { getObject, materialStorageKey, putObject, storageConfig } from './storage.ts';
import { loadStorageSettings, shouldCache, writeCacheCopy, writeUsageSnapshot } from './storageSettings.ts';

export type ProviderId = 'cloudconvert' | 'convertapi' | 'ilovepdf';
export type SlidesFormat = 'pdf' | 'ppt' | 'pptx';

export interface ProviderInfo {
    id: ProviderId;
    label: string;
    /** Why it sits where it does in the default order. */
    note: string;
    /** Credits one office conversion costs (routing floor). */
    cost: number;
    /** Remaining at/below this shows the low-credit alert. */
    lowAt: number;
    configured: (env: Env) => boolean;
}

export const PROVIDERS: ProviderInfo[] = [
    {
        id: 'cloudconvert', label: 'CloudConvert', note: 'Daily free credits',
        cost: 2, lowAt: 4, configured: (env) => Boolean(env.CLOUDCONVERT_API_KEY),
    },
    {
        id: 'convertapi', label: 'ConvertAPI', note: 'Trial credits, use before they may end',
        cost: 1, lowAt: 25, configured: (env) => Boolean(env.CONVERTAPI_TOKEN),
    },
    {
        id: 'ilovepdf', label: 'iLovePDF', note: 'Monthly free credits',
        cost: 10, lowAt: 100,
        configured: (env) => Boolean(env.ILOVEPDF_PUBLIC_KEY && env.ILOVEPDF_SECRET_KEY),
    },
];
export const DEFAULT_PROVIDER_ORDER: ProviderId[] = PROVIDERS.map((p) => p.id);
export const providerInfo = (id: ProviderId): ProviderInfo =>
    PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

// ─── File type checks (magic bytes, never the claimed type) ─────

export function isPdfBytes(bytes: Uint8Array): boolean {
    return bytes.length >= 5
        && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44
        && bytes[3] === 0x46 && bytes[4] === 0x2d; // %PDF-
}

/** Slides upload format from magic bytes: PDF, legacy PPT (OLE
 *  compound file), or PPTX (zip whose entry names — stored plain
 *  in local headers — include [Content_Types].xml and a ppt/
 *  part, so a renamed zip/docx does not pass). Null otherwise. */
export function detectSlidesFormat(bytes: Uint8Array): SlidesFormat | null {
    if (isPdfBytes(bytes)) return 'pdf';
    const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    if (bytes.length >= ole.length && ole.every((b, i) => bytes[i] === b)) return 'ppt';
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
        && bytes[2] === 0x03 && bytes[3] === 0x04) { // PK\x03\x04
        const head = new TextDecoder('latin1').decode(bytes.subarray(0, 65536));
        if (head.includes('[Content_Types].xml') && head.includes('ppt/')) return 'pptx';
    }
    return null;
}

export const SLIDES_CONTENT_TYPES: Record<SlidesFormat, string> = {
    pdf: 'application/pdf',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

// ─── Provider config (owner-controlled, persisted) ──────────────

export interface ConversionConfig {
    order: ProviderId[];
    disabled: ProviderId[];
    force: ProviderId | null;
}

export const DEFAULT_CONVERSION_CONFIG: ConversionConfig = {
    order: [...DEFAULT_PROVIDER_ORDER], disabled: [], force: null,
};

const isProviderId = (value: unknown): value is ProviderId =>
    DEFAULT_PROVIDER_ORDER.includes(value as ProviderId);

/** Validate/normalise an owner-submitted config. Order must be a
 *  full permutation (every provider exactly once) so a provider
 *  can never silently vanish from routing; disable/force must
 *  name real providers. Returns null when invalid. */
export function cleanConversionConfig(raw: any): ConversionConfig | null {
    if (!raw || typeof raw !== 'object') return null;
    const order: ProviderId[] = Array.isArray(raw.order) ? raw.order.filter(isProviderId) : [];
    if (order.length !== DEFAULT_PROVIDER_ORDER.length
        || new Set(order).size !== DEFAULT_PROVIDER_ORDER.length) return null;
    const disabled: ProviderId[] = Array.isArray(raw.disabled)
        ? [...new Set<ProviderId>(raw.disabled.filter(isProviderId))] : [];
    const force = raw.force === null || raw.force === undefined ? null
        : isProviderId(raw.force) ? raw.force : undefined;
    if (force === undefined) return null;
    return { order, disabled, force };
}

/** Providers to try, in order: a forced provider goes first and
 *  alone (manual override means exactly that provider; if it
 *  fails the row is failed for the owner to retry, never a
 *  silent spend elsewhere). Otherwise the owner's order minus
 *  disabled providers. */
export function routingProviders(config: ConversionConfig): ProviderId[] {
    if (config.force) return [config.force];
    return config.order.filter((id) => !config.disabled.includes(id));
}

// ─── Provider calls (fetch injectable for fake-provider tests) ──

export type FetchFn = (url: string, init?: any) => Promise<Response>;
const realFetch: FetchFn = (url, init) => fetch(url, init);

export interface Credits { remaining: number | null; total: number | null; used: number | null }
export interface ConvertInput { bytes: Uint8Array; filename: string; format: 'ppt' | 'pptx' }
export interface ConvertResult { pdf: Uint8Array; creditsRemaining: number | null }

export class ProviderError extends Error {
    /** True when the provider refused for credits/limit. */
    limit: boolean;
    constructor(message: string, limit = false) {
        super(message);
        this.limit = limit;
    }
}

const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;

async function readJson(res: Response): Promise<any> {
    try { return await res.json(); } catch { return null; }
}

/** Short, safe error text for the attempts log / owner UI:
 *  provider + HTTP status + its message, never keys or URLs. */
function providerFailure(label: string, status: number, body: any): ProviderError {
    const message = String(body?.message ?? body?.error?.message ?? body?.error ?? '')
        .replace(/https?:\/\/\S+/g, '').slice(0, 160).trim();
    const limit = status === 402 || status === 429
        || /credit|limit|quota|insufficient|balance/i.test(message);
    return new ProviderError(
        `${label} failed (${status})${message ? `: ${message}` : ''}`, limit);
}

function timeoutSignal(ms: number): AbortSignal | undefined {
    try { return AbortSignal.timeout(ms); } catch { return undefined; }
}

// CloudConvert: job import/upload -> convert -> export/url, then
// the sync endpoint waits for the job. Credits: GET /v2/users/me
// (user.read scope) returns data.credits remaining.
async function cloudConvertCredits(env: Env, fetchFn: FetchFn): Promise<Credits> {
    const res = await fetchFn('https://api.cloudconvert.com/v2/users/me', {
        headers: { Authorization: `Bearer ${env.CLOUDCONVERT_API_KEY}` },
        signal: timeoutSignal(15000),
    });
    const body = await readJson(res);
    if (!res.ok) throw providerFailure('CloudConvert', res.status, body);
    const data = body?.data ?? body ?? {};
    return {
        remaining: num(data.credits) ?? num(data.remaining_credits) ?? num(data.credits_remaining),
        total: null, used: null,
    };
}

async function cloudConvertConvert(
    env: Env, input: ConvertInput, fetchFn: FetchFn,
): Promise<ConvertResult> {
    const auth = { Authorization: `Bearer ${env.CLOUDCONVERT_API_KEY}` };
    const jobRes = await fetchFn('https://api.cloudconvert.com/v2/jobs', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        signal: timeoutSignal(30000),
        body: JSON.stringify({
            tasks: {
                'import-file': { operation: 'import/upload' },
                'convert-file': {
                    operation: 'convert', input: 'import-file',
                    input_format: input.format, output_format: 'pdf',
                },
                'export-file': { operation: 'export/url', input: 'convert-file' },
            },
        }),
    });
    const job = await readJson(jobRes);
    if (!jobRes.ok) throw providerFailure('CloudConvert', jobRes.status, job);
    const tasks: any[] = job?.data?.tasks ?? [];
    const importTask = tasks.find((t) => t.name === 'import-file');
    const form = importTask?.result?.form;
    if (!form?.url) throw new ProviderError('CloudConvert gave no upload form.');
    const upload = new FormData();
    for (const [key, value] of Object.entries(form.parameters ?? {})) {
        upload.append(key, String(value));
    }
    upload.append('file', new File(
        [input.bytes as any], input.filename,
        { type: SLIDES_CONTENT_TYPES[input.format] }));
    const uploadRes = await fetchFn(form.url, {
        method: 'POST', body: upload, signal: timeoutSignal(60000),
    });
    if (!uploadRes.ok) {
        throw providerFailure('CloudConvert upload', uploadRes.status, await readJson(uploadRes));
    }
    // Synchronous wait: blocks until the job finishes or errors.
    const waitRes = await fetchFn(
        `https://sync.api.cloudconvert.com/v2/jobs/${job.data.id}`,
        { headers: auth, signal: timeoutSignal(90000) });
    const done = await readJson(waitRes);
    if (!waitRes.ok) throw providerFailure('CloudConvert', waitRes.status, done);
    const doneTasks: any[] = done?.data?.tasks ?? [];
    const failed = doneTasks.find((t) => t.status === 'error');
    if (done?.data?.status === 'error' || failed) {
        throw new ProviderError(
            `CloudConvert conversion failed${failed?.message ? `: ${String(failed.message).slice(0, 160)}` : ''}`,
            /credit|limit|quota/i.test(String(failed?.message ?? '')));
    }
    const file = doneTasks.find((t) => t.name === 'export-file')?.result?.files?.[0];
    if (!file?.url) throw new ProviderError('CloudConvert gave no PDF to download.');
    const pdfRes = await fetchFn(file.url, { signal: timeoutSignal(60000) });
    if (!pdfRes.ok) throw new ProviderError(`CloudConvert PDF download failed (${pdfRes.status}).`);
    return { pdf: new Uint8Array(await pdfRes.arrayBuffer()), creditsRemaining: null };
}

// ConvertAPI: POST /convert/{ppt|pptx}/to/pdf multipart (File +
// StoreFile), Bearer token; result Files[0].Url. Credits:
// GET /user -> ConversionsTotal / ConversionsConsumed.
async function convertApiCredits(env: Env, fetchFn: FetchFn): Promise<Credits> {
    const res = await fetchFn('https://v2.convertapi.com/user', {
        headers: { Authorization: `Bearer ${env.CONVERTAPI_TOKEN}` },
        signal: timeoutSignal(15000),
    });
    const body = await readJson(res);
    if (!res.ok) throw providerFailure('ConvertAPI', res.status, body);
    const total = num(body?.ConversionsTotal);
    const used = num(body?.ConversionsConsumed);
    return {
        remaining: total !== null && used !== null ? total - used : null,
        total, used,
    };
}

async function convertApiConvert(
    env: Env, input: ConvertInput, fetchFn: FetchFn,
): Promise<ConvertResult> {
    const form = new FormData();
    form.append('File', new File(
        [input.bytes as any], input.filename,
        { type: SLIDES_CONTENT_TYPES[input.format] }));
    form.append('StoreFile', 'true');
    const res = await fetchFn(
        `https://v2.convertapi.com/convert/${input.format}/to/pdf`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${env.CONVERTAPI_TOKEN}` },
            body: form, signal: timeoutSignal(90000),
        });
    const body = await readJson(res);
    if (!res.ok) throw providerFailure('ConvertAPI', res.status, body);
    const url = body?.Files?.[0]?.Url;
    if (!url) throw new ProviderError('ConvertAPI gave no PDF to download.');
    const pdfRes = await fetchFn(url, { signal: timeoutSignal(60000) });
    if (!pdfRes.ok) throw new ProviderError(`ConvertAPI PDF download failed (${pdfRes.status}).`);
    return { pdf: new Uint8Array(await pdfRes.arrayBuffer()), creditsRemaining: null };
}

// iLovePDF: HS256 JWT signed with the secret key (iss = public
// key), GET /v1/start/officepdf -> {server, task,
// remaining_credits}, then upload/process/download on that
// server. The start answer is also the credit check: below the
// 10-credit office cost we stop before uploading, so no credit
// is spent. If the signed JWT is refused, fall back once to the
// /v1/auth public-key token exchange.
const b64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function ilovePdfJwt(env: Env, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string> {
    const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
    const payload = b64url(new TextEncoder().encode(JSON.stringify({
        iss: env.ILOVEPDF_PUBLIC_KEY, aud: 'api.ilovepdf.com',
        iat: nowSeconds, exp: nowSeconds + 3600,
    })));
    const key = await crypto.subtle.importKey(
        'raw', new TextEncoder().encode(env.ILOVEPDF_SECRET_KEY ?? ''),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = new Uint8Array(await crypto.subtle.sign(
        'HMAC', key, new TextEncoder().encode(`${header}.${payload}`)));
    return `${header}.${payload}.${b64url(signature)}`;
}

async function ilovePdfToken(env: Env): Promise<string> {
    return ilovePdfJwt(env);
}

async function ilovePdfStart(env: Env, fetchFn: FetchFn): Promise<any> {
    let token = await ilovePdfToken(env);
    let res = await fetchFn('https://api.ilovepdf.com/v1/start/officepdf', {
        headers: { Authorization: `Bearer ${token}` },
        signal: timeoutSignal(15000),
    });
    if (res.status === 401) {
        const authRes = await fetchFn('https://api.ilovepdf.com/v1/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ public_key: env.ILOVEPDF_PUBLIC_KEY }),
            signal: timeoutSignal(15000),
        });
        const authBody = await readJson(authRes);
        if (authRes.ok && authBody?.token) {
            token = authBody.token;
            res = await fetchFn('https://api.ilovepdf.com/v1/start/officepdf', {
                headers: { Authorization: `Bearer ${token}` },
                signal: timeoutSignal(15000),
            });
        }
    }
    const body = await readJson(res);
    if (!res.ok) throw providerFailure('iLovePDF', res.status, body);
    return { ...body, token };
}

async function ilovePdfCredits(env: Env, fetchFn: FetchFn): Promise<Credits> {
    // Start spends no credits (process does); the task it opens
    // simply expires unused when this is only a credit check.
    const start = await ilovePdfStart(env, fetchFn);
    return { remaining: num(start.remaining_credits), total: null, used: null };
}

async function ilovePdfConvert(
    env: Env, input: ConvertInput, fetchFn: FetchFn,
): Promise<ConvertResult> {
    const start = await ilovePdfStart(env, fetchFn);
    const remaining = num(start.remaining_credits);
    if (remaining !== null && remaining < providerInfo('ilovepdf').cost) {
        throw new ProviderError(
            `iLovePDF has ${remaining} credits left, office conversion needs 10.`, true);
    }
    const server = String(start.server ?? '');
    const task = String(start.task ?? '');
    if (!server || !task) throw new ProviderError('iLovePDF gave no task server.');
    const auth = { Authorization: `Bearer ${start.token}` };
    const upload = new FormData();
    upload.append('task', task);
    upload.append('file', new File(
        [input.bytes as any], input.filename,
        { type: SLIDES_CONTENT_TYPES[input.format] }));
    const uploadRes = await fetchFn(`https://${server}/v1/upload`, {
        method: 'POST', headers: auth, body: upload, signal: timeoutSignal(60000),
    });
    const uploaded = await readJson(uploadRes);
    if (!uploadRes.ok) throw providerFailure('iLovePDF upload', uploadRes.status, uploaded);
    const serverFilename = uploaded?.server_filename;
    if (!serverFilename) throw new ProviderError('iLovePDF upload gave no file name.');
    const processRes = await fetchFn(`https://${server}/v1/process`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        signal: timeoutSignal(90000),
        body: JSON.stringify({
            task, tool: 'officepdf',
            files: [{ server_filename: serverFilename, filename: input.filename }],
        }),
    });
    const processed = await readJson(processRes);
    if (!processRes.ok) throw providerFailure('iLovePDF', processRes.status, processed);
    const pdfRes = await fetchFn(`https://${server}/v1/download/${task}`, {
        headers: auth, signal: timeoutSignal(60000),
    });
    if (!pdfRes.ok) throw new ProviderError(`iLovePDF PDF download failed (${pdfRes.status}).`);
    return {
        pdf: new Uint8Array(await pdfRes.arrayBuffer()),
        creditsRemaining: remaining !== null
            ? remaining - providerInfo('ilovepdf').cost : null,
    };
}

export const providerCredits: Record<ProviderId, (env: Env, f: FetchFn) => Promise<Credits>> = {
    cloudconvert: cloudConvertCredits,
    convertapi: convertApiCredits,
    ilovepdf: ilovePdfCredits,
};
export const providerConvert: Record<
    ProviderId, (env: Env, input: ConvertInput, f: FetchFn) => Promise<ConvertResult>> = {
    cloudconvert: cloudConvertConvert,
    convertapi: convertApiConvert,
    ilovepdf: ilovePdfConvert,
};

// ─── Schema, config + attempts log ──────────────────────────────
// Runtime ensure mirrors migration 0029, same pattern as
// materials: deploy order never breaks conversion.

const ensuredDbs = new WeakSet<object>();
export async function ensureConversionSchema(db: D1Database): Promise<void> {
    if (ensuredDbs.has(db)) return;
    for (const sql of [
        `CREATE TABLE IF NOT EXISTS conversion_attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            material_id INTEGER NOT NULL,
            provider TEXT NOT NULL,
            status TEXT NOT NULL,
            error TEXT, credits_remaining INTEGER,
            created_at TEXT NOT NULL)`,
        `CREATE INDEX IF NOT EXISTS idx_conversion_attempts_provider
            ON conversion_attempts (provider, created_at)`,
        `CREATE TABLE IF NOT EXISTS conversion_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            provider_order TEXT NOT NULL,
            disabled_providers TEXT NOT NULL DEFAULT '[]',
            force_provider TEXT, updated_at TEXT NOT NULL)`,
        // Columns on course_materials (migration 0029); fresh
        // tables from a newer schema may already have them, so
        // each ALTER failure is swallowed per statement.
        `ALTER TABLE course_materials ADD COLUMN conversion_provider TEXT`,
        `ALTER TABLE course_materials ADD COLUMN conversion_error TEXT`,
    ]) { try { await db.prepare(sql).run(); } catch { /* exists */ } }
    ensuredDbs.add(db);
}

export async function loadConversionConfig(db: D1Database): Promise<ConversionConfig> {
    await ensureConversionSchema(db);
    try {
        const row = await db.prepare(
            'SELECT provider_order, disabled_providers, force_provider FROM conversion_settings WHERE id = 1',
        ).first<any>();
        if (!row) return { ...DEFAULT_CONVERSION_CONFIG, order: [...DEFAULT_PROVIDER_ORDER] };
        const cleaned = cleanConversionConfig({
            order: JSON.parse(row.provider_order),
            disabled: JSON.parse(row.disabled_providers ?? '[]'),
            force: row.force_provider,
        });
        return cleaned ?? { ...DEFAULT_CONVERSION_CONFIG, order: [...DEFAULT_PROVIDER_ORDER] };
    } catch {
        return { ...DEFAULT_CONVERSION_CONFIG, order: [...DEFAULT_PROVIDER_ORDER] };
    }
}

export async function saveConversionConfig(
    db: D1Database, config: ConversionConfig,
): Promise<ConversionConfig> {
    await ensureConversionSchema(db);
    await db.prepare(
        `INSERT INTO conversion_settings
            (id, provider_order, disabled_providers, force_provider, updated_at)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
            provider_order = excluded.provider_order,
            disabled_providers = excluded.disabled_providers,
            force_provider = excluded.force_provider,
            updated_at = excluded.updated_at`,
    ).bind(
        JSON.stringify(config.order), JSON.stringify(config.disabled),
        config.force, new Date().toISOString(),
    ).run();
    return config;
}

async function logAttempt(
    db: D1Database, materialId: number, provider: ProviderId,
    status: 'success' | 'failed' | 'skipped',
    error: string | null, creditsRemaining: number | null,
): Promise<void> {
    try {
        await db.prepare(
            `INSERT INTO conversion_attempts
                (material_id, provider, status, error, credits_remaining, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(materialId, provider, status, error, creditsRemaining,
            new Date().toISOString()).run();
    } catch (e) { console.error('conversion attempt log failed', e); }
}

// ─── The conversion run ─────────────────────────────────────────

/** A 'converting' row older than this is stuck (waitUntil died
 *  with the isolate) and may be resumed/retried. */
export const CONVERSION_STUCK_MS = 3 * 60 * 1000;

// One run per material per isolate: list-open resume + owner
// retry racing each other must not double-spend credits.
const running = new Set<number>();

export async function runConversion(
    env: Env, materialId: number, fetchFn: FetchFn = realFetch,
): Promise<'ready' | 'failed' | 'skipped'> {
    if (running.has(materialId)) return 'skipped';
    running.add(materialId);
    try {
        await ensureConversionSchema(env.gpa_db);
        const row = await env.gpa_db.prepare(
            'SELECT * FROM course_materials WHERE id = ?',
        ).bind(materialId).first<any>();
        if (!row?.original_key) return 'skipped';
        if (row.conversion_status === 'ready' && row.pdf_key) return 'ready';
        const format: 'ppt' | 'pptx' = row.original_key.endsWith('.ppt') ? 'ppt' : 'pptx';
        const now = () => new Date().toISOString();
        await env.gpa_db.prepare(
            `UPDATE course_materials
             SET conversion_status = 'converting', conversion_error = NULL, updated_at = ?
             WHERE id = ?`,
        ).bind(now(), materialId).run();

        const config = storageConfig(env);
        if (!config) {
            await markFailed(env, materialId, 'File storage not configured.');
            return 'failed';
        }
        let original: Uint8Array;
        try {
            const res = await getObject(config, row.original_key);
            if (!res.ok) throw new Error(`B2 read ${res.status}`);
            original = new Uint8Array(await res.arrayBuffer());
        } catch (e) {
            console.error('conversion original read failed', e);
            await markFailed(env, materialId, 'Could not read the uploaded file. Retry.');
            return 'failed';
        }

        const routing = routingProviders(await loadConversionConfig(env.gpa_db));
        if (routing.length === 0) {
            await markFailed(env, materialId, 'All conversion providers are disabled.');
            return 'failed';
        }
        let lastError = 'Conversion failed. Retry.';
        for (const providerId of routing) {
            const info = providerInfo(providerId);
            if (!info.configured(env)) {
                lastError = `${info.label} is not configured.`;
                await logAttempt(env.gpa_db, materialId, providerId, 'skipped', lastError, null);
                continue;
            }
            // Credit check before routing where the API allows.
            // iLovePDF checks inside its start call (convert), so
            // it is not started twice. A failed credit check does
            // not block the attempt — the conversion call itself
            // is the authority, and fallback covers a refusal.
            let creditsRemaining: number | null = null;
            if (providerId !== 'ilovepdf') {
                try {
                    const credits = await providerCredits[providerId](env, fetchFn);
                    creditsRemaining = credits.remaining;
                    await writeUsageSnapshot(env.gpa_db, `conversion:${providerId}`, credits);
                    if (creditsRemaining !== null && creditsRemaining < info.cost) {
                        lastError = `${info.label} has ${creditsRemaining} credits left.`;
                        await logAttempt(env.gpa_db, materialId, providerId,
                            'skipped', lastError, creditsRemaining);
                        continue;
                    }
                } catch (e) {
                    console.error(`${providerId} credit check failed`, e);
                }
            }
            try {
                const result = await providerConvert[providerId](
                    env,
                    { bytes: original, filename: `slides.${format}`, format },
                    fetchFn,
                );
                if (!isPdfBytes(result.pdf)) {
                    throw new ProviderError(`${info.label} did not return a PDF.`);
                }
                const pdfKey = materialStorageKey(row.kind);
                await putObject(config, pdfKey, result.pdf, 'application/pdf');
                await env.gpa_db.prepare(
                    `UPDATE course_materials
                     SET storage_key = ?, pdf_key = ?, conversion_status = 'ready',
                         conversion_provider = ?, conversion_error = NULL,
                         size_bytes = ?, content_type = 'application/pdf',
                         is_cached = 0, updated_at = ?
                     WHERE id = ?`,
                ).bind(pdfKey, pdfKey, providerId, result.pdf.length, now(), materialId).run();
                if (env.PAPERS) {
                    await env.PAPERS.delete(`material:${materialId}`).catch(() => undefined);
                }
                // Cache-always: the converted PDF gets its fast
                // KV copy immediately, like a direct PDF upload.
                const settings = await loadStorageSettings(env.gpa_db);
                if (shouldCache(settings, 0, true)) {
                    await writeCacheCopy(env, 'material', materialId, result.pdf, settings);
                }
                await logAttempt(env.gpa_db, materialId, providerId, 'success', null,
                    result.creditsRemaining ?? creditsRemaining);
                if (result.creditsRemaining !== null) {
                    await writeUsageSnapshot(env.gpa_db, `conversion:${providerId}`,
                        { remaining: result.creditsRemaining, total: null, used: null });
                }
                return 'ready';
            } catch (e) {
                lastError = e instanceof Error ? e.message : `${info.label} failed.`;
                console.error(`conversion via ${providerId} failed`, e);
                await logAttempt(env.gpa_db, materialId, providerId, 'failed',
                    lastError, creditsRemaining);
                // Fall through to the next provider in routing.
            }
        }
        await markFailed(env, materialId, lastError);
        return 'failed';
    } finally {
        running.delete(materialId);
    }
}

async function markFailed(env: Env, materialId: number, error: string): Promise<void> {
    await env.gpa_db.prepare(
        `UPDATE course_materials
         SET conversion_status = 'failed', conversion_error = ?, updated_at = ?
         WHERE id = ?`,
    ).bind(error.slice(0, 300), new Date().toISOString(), materialId).run();
}
