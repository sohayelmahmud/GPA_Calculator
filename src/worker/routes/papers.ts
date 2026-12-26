import { Hono } from 'hono';
import type { AppContext, Env } from '../types';
import {
    deleteObject, getObject, materialStorageKey, putObject, storageConfig,
} from '../storage.ts';
import {
    loadStorageSettings, maybeWarmCache, shouldCache, writeCacheCopy,
} from '../storageSettings.ts';

export const paperRoutes = new Hono<AppContext>();

// Past papers: future uploads go to Backblaze B2 first, like
// course materials (materials.ts, same storage.ts adapter);
// papers uploaded before that stay in KV and are dual-read
// (storage_provider 'kv', file_key is the KV key). A popular B2
// paper is silently copied into the PAPERS KV namespace (key
// paper:<id>, 30-day TTL) and served KV-first; B2 stays the
// only durable copy. Viewing is public (guests included);
// upload/delete is owner-only. Saved papers are per account;
// Recent stays client-side (localStorage), unchanged.

// Cache mode/threshold/budget/TTL + upload cap are owner
// settings (storageSettings.ts); originals always go to B2.
const kvCacheKey = (id: number) => `paper:${id}`;

// Runtime ensure, same pattern as materials: migration 0030
// adds these properly; ensuring here means deploy order never
// breaks the page. Keyed on the DB binding object so a second
// database (tests, another env) still gets ensured.
const ensuredDbs = new WeakSet<object>();
export async function ensurePapersSchema(db: D1Database): Promise<void> {
    if (ensuredDbs.has(db)) return;
    try {
        for (const sql of [
            // Existing rows default to 'kv': they were uploaded
            // to KV and keep serving from file_key.
            `ALTER TABLE papers ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'kv'`,
            `ALTER TABLE papers ADD COLUMN storage_key TEXT`,
            `ALTER TABLE papers ADD COLUMN content_type TEXT`,
            `ALTER TABLE papers ADD COLUMN is_cached INTEGER NOT NULL DEFAULT 0`,
            `ALTER TABLE papers ADD COLUMN last_accessed_at TEXT`,
            `CREATE TABLE IF NOT EXISTS user_paper_opens (
                user_id TEXT NOT NULL, paper_id INTEGER NOT NULL,
                opened_at TEXT NOT NULL, PRIMARY KEY (user_id, paper_id))`,
            `CREATE INDEX IF NOT EXISTS idx_user_paper_opens_paper
                ON user_paper_opens (paper_id)`,
        ]) { try { await db.prepare(sql).run(); } catch { /* exists / no papers table yet */ } }
        ensuredDbs.add(db);
    } catch (e) { console.error('papers ensure failed', e); }
}

type PaperRow = {
    id: number; course_code: string; term: string; type: string;
    file_key: string; size_bytes: number | null;
    storage_provider: string | null; storage_key: string | null;
    is_cached: number | null;
};

const codePattern = /^[A-Z]{2,4}\d{3}[A-Z]?$/;

function parseCodes(raw: string | undefined): string[] {
    if (!raw) return [];
    return [...new Set(raw.split(',').map((c) => c.trim().toUpperCase()).filter((c) => codePattern.test(c)))].slice(0, 30);
}

// GET /api/studenthub/papers?codes=CSC241,CSC102
// -> papers for those courses + counts for every course that has papers
//    (for the "all courses" list). Empty when the table is missing.
paperRoutes.get('/api/studenthub/papers', async (c) => {
    const codes = parseCodes(c.req.query('codes'));
        { const work = maybeWarmCache(c.env); try { c.executionCtx.waitUntil(work); } catch { void work; } }
    try {
        const all = await c.env.gpa_db
            .prepare('SELECT course_code, COUNT(*) AS n FROM papers GROUP BY course_code ORDER BY course_code')
            .all<{ course_code: string; n: number }>();
        let papers: unknown[] = [];
        if (codes.length > 0) {
            const marks = codes.map(() => '?').join(',');
            const rows = await c.env.gpa_db
                .prepare(
                    `SELECT id, course_code, term, type, title, size_bytes
                     FROM papers WHERE course_code IN (${marks})
                     ORDER BY course_code, term DESC, type`,
                )
                .bind(...codes)
                .all();
            papers = rows.results.map((r: any) => ({
                id: r.id,
                courseCode: r.course_code,
                term: r.term,
                type: r.type,
                title: r.title,
                sizeBytes: r.size_bytes,
            }));
        }
        // Public catalogue data. Saved papers (below) are personal
        // and stay no-store via the security middleware.
        c.header('Cache-Control', 'public, max-age=300, s-maxage=300');
        return c.json({
            papers,
            allCourses: all.results.map((r) => ({ courseCode: r.course_code, count: r.n })),
        });
    } catch {
        return c.json({ papers: [], allCourses: [] });
    }
});

// ─── File serving + silent popularity cache ──────────────────────

/** Record an open of a B2 paper: distinct-opener signal
 *  (signed-in only; guests never count), last_accessed_at, and
 *  KV promotion once >= 3 distinct students have opened it.
 *  `bytes` is the full file when the caller already has it;
 *  otherwise promotion fetches it from B2 (range requests never
 *  hold the whole file). Runs in waitUntil; failures only lose
 *  the cache update, never the read. Same shape as
 *  recordMaterialOpen in materials.ts. */
export async function recordPaperOpen(
    env: Env, userId: string | null, row: PaperRow, bytes: Uint8Array | null,
): Promise<void> {
    try {
        const now = new Date().toISOString();
        if (userId) {
            await env.gpa_db.prepare(
                `INSERT INTO user_paper_opens (user_id, paper_id, opened_at)
                 VALUES (?, ?, ?)
                 ON CONFLICT(user_id, paper_id) DO UPDATE SET opened_at = excluded.opened_at`,
            ).bind(userId, row.id, now).run();
        }
        await env.gpa_db.prepare(
            'UPDATE papers SET last_accessed_at = ? WHERE id = ?',
        ).bind(now, row.id).run();

        if (!env.PAPERS || !row.storage_key) return;
        const settings = await loadStorageSettings(env.gpa_db);
        if (settings.cacheMode === 'off') return;
        const popular = await env.gpa_db.prepare(
            `SELECT COUNT(DISTINCT user_id) AS n FROM user_paper_opens
             WHERE paper_id = ?`,
        ).bind(row.id).first<{ n: number }>();
        if (!shouldCache(settings, popular?.n ?? 0)) return;
        // Already cached and still present: nothing to do. A set
        // is_cached with a missing KV value (30-day TTL expired)
        // re-promotes — the flag alone is never trusted.
        if (row.is_cached && await env.PAPERS.get(kvCacheKey(row.id), 'arrayBuffer')) return;

        let full = bytes;
        if (!full) {
            const config = storageConfig(env);
            if (!config) return;
            const res = await getObject(config, row.storage_key);
            if (!res.ok) return;
            full = new Uint8Array(await res.arrayBuffer());
        }
        await writeCacheCopy(env, 'paper', row.id, full, settings);
    } catch (e) {
        console.error('paper open bookkeeping failed', e);
    }
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
    const match = header?.match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (!match[1] && !match[2])) return null;
    let start: number;
    let end: number;
    if (!match[1]) { // suffix range: last N bytes
        const suffix = Number(match[2]);
        if (suffix <= 0) return null;
        start = Math.max(0, size - suffix);
        end = size - 1;
    } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    }
    return start <= end && start < size ? { start, end } : null;
}

function pdfResponse(
    bytes: Uint8Array, row: PaperRow, rangeHeader: string | undefined,
): Response {
    const filename = `${row.course_code}-${row.term}-${row.type}.pdf`;
    const headers: Record<string, string> = {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=86400',
    };
    const range = rangeHeader ? parseRange(rangeHeader, bytes.length) : null;
    if (rangeHeader && !range) {
        return new Response(null, {
            status: 416,
            headers: { ...headers, 'Content-Range': `bytes */${bytes.length}` },
        });
    }
    if (range) {
        const slice = bytes.subarray(range.start, range.end + 1);
        return new Response(slice as BodyInit, {
            status: 206,
            headers: {
                ...headers,
                'Content-Range': `bytes ${range.start}-${range.end}/${bytes.length}`,
                'Content-Length': String(slice.length),
            },
        });
    }
    return new Response(bytes as BodyInit, {
        headers: { ...headers, 'Content-Length': String(bytes.length) },
    });
}

// GET /api/studenthub/papers/:id/file -> the PDF, inline for browser reading.
// Old papers serve from KV (file_key); new papers serve KV-cache
// first when promoted, else B2 with the viewer's Range passed
// through. Guests allowed, same as before.
// (Replaced logic: every paper used to serve from KV file_key
// with no Range support — that path is now the 'kv' branch.)
paperRoutes.get('/api/studenthub/papers/:id/file', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    await ensurePapersSchema(c.env.gpa_db);
    const row = await c.env.gpa_db
        .prepare(
            `SELECT id, course_code, term, type, file_key, size_bytes,
                    storage_provider, storage_key, is_cached
             FROM papers WHERE id = ?`,
        )
        .bind(id)
        .first<PaperRow>();
    if (!row) return c.json({ error: 'Not found' }, 404);
    const rangeHeader = c.req.header('Range');

    if (row.storage_provider !== 'b2' || !row.storage_key) {
        // Already-uploaded paper: durable copy is KV.
        if (!c.env.PAPERS) return c.json({ error: 'Papers storage not configured' }, 503);
        const bytes = await c.env.PAPERS.get(row.file_key, 'arrayBuffer');
        if (!bytes) return c.json({ error: 'File missing' }, 404);
        return pdfResponse(new Uint8Array(bytes), row, rangeHeader);
    }

    const userId = c.get('user')?.id ?? null;
    const bookkeeping = (bytes: Uint8Array | null) => {
        const work = recordPaperOpen(c.env, userId, row, bytes);
        try {
            c.executionCtx.waitUntil(work);
            return null;
        } catch {
            return work; // no execution context (tests): run inline
        }
    };

    // KV popularity cache first. Gated on is_cached so a replace
    // (which clears the flag) can never serve stale cached bytes
    // even if the KV delete below it failed.
    if (row.is_cached && c.env.PAPERS) {
        const cached = await c.env.PAPERS.get(kvCacheKey(id), 'arrayBuffer').catch(() => null);
        if (cached) {
            const bytes = new Uint8Array(cached);
            const inline = bookkeeping(bytes);
            if (inline) await inline;
            return pdfResponse(bytes, row, rangeHeader);
        }
    }

    const config = storageConfig(c.env);
    if (!config) return c.json({ error: 'Papers storage not configured' }, 503);
    let upstream: Response;
    try {
        upstream = await getObject(config, row.storage_key, rangeHeader);
    } catch (e) {
        console.error('paper fetch from B2 failed', e);
        return c.json({ error: 'Could not load the file. Please retry.' }, 502);
    }
    if (upstream.status === 404) return c.json({ error: 'File missing' }, 404);
    if (upstream.status === 416) {
        const headers: Record<string, string> = { 'Accept-Ranges': 'bytes' };
        const contentRange = upstream.headers.get('Content-Range');
        if (contentRange) headers['Content-Range'] = contentRange;
        return new Response(null, { status: 416, headers });
    }
    if (!upstream.ok && upstream.status !== 206) {
        return c.json({ error: 'Could not load the file. Please retry.' }, 502);
    }

    if (upstream.status === 206) {
        // Range passthrough: stream B2's slice as-is; promotion
        // (if this open crosses the threshold) fetches the full
        // file inside bookkeeping.
        const inline = bookkeeping(null);
        if (inline) await inline;
        const headers: Record<string, string> = {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${row.course_code}-${row.term}-${row.type}.pdf"`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=86400',
        };
        for (const name of ['Content-Range', 'Content-Length']) {
            const value = upstream.headers.get(name);
            if (value) headers[name] = value;
        }
        return new Response(upstream.body, { status: 206, headers });
    }

    const bytes = new Uint8Array(await upstream.arrayBuffer());
    const inline = bookkeeping(bytes);
    if (inline) await inline;
    return pdfResponse(bytes, row, rangeHeader);
});

function isAdmin(c: { env: { ADMIN_EMAILS?: string }; get: (k: 'user') => { email: string | null } }): boolean {
    const allowed = (c.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    const email = c.get('user')?.email?.toLowerCase();
    return Boolean(email && allowed.includes(email));
}
const uploadPattern = /^([A-Z]{2,4}\d{3}[A-Z]?)-([A-Z]{2}\d{2})-([A-Za-z]+\d?)(?:-([A-Za-z]+\d?))?\.pdf$/i;

// POST /api/admin/papers/upload (multipart, field "files") — owner only.
// Filename carries the metadata: CODE-TERM-TYPE.pdf
// New uploads go to B2 first (random papers/<uuid>.pdf key, like
// materials); the row records storage_provider/storage_key and
// file_key stays the logical identity a re-upload replaces by.
// A B2 failure leaves no DB row (and a replaced paper keeps its
// old file); other files in the batch still go through.
// (Replaced logic: uploads used to PUT the bytes into KV at
// file_key — old papers keep serving from there, dual-read.)
paperRoutes.post('/api/admin/papers/upload', async (c) => {
    if (!isAdmin(c)) return c.json({ error: 'Forbidden' }, 403);
    const config = storageConfig(c.env);
    if (!config) return c.json({ error: 'Papers storage not configured' }, 503);
    await ensurePapersSchema(c.env.gpa_db);
    const form = await c.req.formData();
    const files = form.getAll('files').filter((f): f is File => f instanceof File);
    if (files.length === 0) return c.json({ error: 'No files' }, 400);
    const settings = await loadStorageSettings(c.env.gpa_db);
    const results: { file: string; ok: boolean; message: string }[] = [];
    for (const file of files) {
        const m = file.name.match(uploadPattern);
        if (!m) {
            results.push({ file: file.name, ok: false, message: 'Name must be CODE-TERM-TYPE.pdf' });
            continue;
        }
        if (file.size > settings.maxUploadMb * 1024 * 1024) {
            results.push({ file: file.name, ok: false, message: `Over ${settings.maxUploadMb} MB limit` });
            continue;
        }
        const code = m[1].toUpperCase();
        const term = m[2].toUpperCase();
        let type = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
        let title: string | null = m[4] ? m[4][0].toUpperCase() + m[4].slice(1).toLowerCase() : null;
        const quiz = type.match(/^Quiz(\d)$/);
        if (quiz) { title = `Q${quiz[1]}`; type = 'Quiz'; }
        const key = `${code}/${term}-${type}${title ? '-' + title.replace(/\s+/g, '') : ''}`;
        const existing = await c.env.gpa_db
            .prepare('SELECT id, storage_provider, storage_key FROM papers WHERE file_key = ?')
            .bind(key)
            .first<{ id: number; storage_provider: string | null; storage_key: string | null }>()
            .catch(() => null);
        const storageKey = materialStorageKey('papers');
        let fileBytes: Uint8Array | null = null;
        try {
            // B2 first, then the DB row: a row must never point at
            // an object that was never uploaded.
            fileBytes = new Uint8Array(await file.arrayBuffer());
            await putObject(config, storageKey, fileBytes, 'application/pdf');
        } catch (e) {
            console.error('paper upload to B2 failed', e);
            results.push({ file: file.name, ok: false, message: 'Upload failed. Please try again.' });
            continue;
        }
        try {
            await c.env.gpa_db
                .prepare(
                    `INSERT INTO papers (course_code, term, type, title, file_key, size_bytes,
                                         storage_provider, storage_key, content_type, is_cached)
                     VALUES (?, ?, ?, ?, ?, ?, 'b2', ?, 'application/pdf', 0)
                     ON CONFLICT(file_key) DO UPDATE SET
                         size_bytes = excluded.size_bytes, title = excluded.title,
                         storage_provider = 'b2', storage_key = excluded.storage_key,
                         content_type = 'application/pdf', is_cached = 0`,
                )
                .bind(code, term, type, title, key, file.size, storageKey)
                .run();
        } catch (e) {
            // DB failed after the object landed: remove the orphan
            // so B2 never accumulates files nothing references.
            console.error('paper index insert failed', e);
            await deleteObject(config, storageKey).catch(() => undefined);
            results.push({ file: file.name, ok: false, message: 'Upload failed. Please try again.' });
            continue;
        }
        if (existing) {
            // Replace: the new bytes are live, so drop every stale
            // copy — old B2 object, old durable KV file, and the
            // popularity cache (is_cached was reset above, so the
            // cache read is gated off even if a delete fails).
            // Saved bookmarks and the opener signal stay: same
            // paper, corrected file.
            if (existing.storage_provider === 'b2' && existing.storage_key
                && existing.storage_key !== storageKey) {
                await deleteObject(config, existing.storage_key).catch(() => undefined);
            }
            if (c.env.PAPERS) {
                if (existing.storage_provider !== 'b2') {
                    await c.env.PAPERS.delete(key).catch(() => undefined);
                }
                await c.env.PAPERS.delete(kvCacheKey(existing.id)).catch(() => undefined);
            }
        }
        if (fileBytes && shouldCache(settings, 0, true)) {
            const row = await c.env.gpa_db.prepare('SELECT id FROM papers WHERE file_key = ?')
                .bind(key).first<{ id: number }>().catch(() => null);
            if (row) {
                const work = writeCacheCopy(c.env, 'paper', row.id, fileBytes, settings);
                try { c.executionCtx.waitUntil(work); } catch { void work; }
            }
        }
        results.push({ file: file.name, ok: true, message: key });
    }
    return c.json({ results });
});

// DELETE /api/admin/papers/:id — owner only. Durable copy first
// (B2 object, or the KV file for an old paper; a failure keeps
// the row so the owner can retry, same rule as materials), then
// the KV cache copy, saved bookmarks, opener rows and the row.
// Recent is client-side localStorage and is left as-is.
paperRoutes.delete('/api/admin/papers/:id', async (c) => {
    if (!isAdmin(c)) return c.json({ error: 'Forbidden' }, 403);
    await ensurePapersSchema(c.env.gpa_db);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    const row = await c.env.gpa_db
        .prepare('SELECT id, file_key, storage_provider, storage_key FROM papers WHERE id = ?')
        .bind(id)
        .first<{ id: number; file_key: string; storage_provider: string | null; storage_key: string | null }>();
    if (!row) return c.json({ error: 'Not found' }, 404);

    if (row.storage_provider === 'b2' && row.storage_key) {
        const config = storageConfig(c.env);
        if (!config) return c.json({ error: 'Papers storage not configured' }, 503);
        try {
            await deleteObject(config, row.storage_key);
        } catch (e) {
            console.error('paper delete from B2 failed', e);
            return c.json({ error: 'Could not delete the file. Please retry.' }, 502);
        }
    } else if (c.env.PAPERS) {
        try {
            await c.env.PAPERS.delete(row.file_key);
        } catch (e) {
            console.error('paper delete from KV failed', e);
            return c.json({ error: 'Could not delete the file. Please retry.' }, 502);
        }
    }
    if (c.env.PAPERS) await c.env.PAPERS.delete(kvCacheKey(id)).catch(() => undefined);
    await c.env.gpa_db.prepare(`CREATE TABLE IF NOT EXISTS user_saved_papers (
      user_id TEXT NOT NULL, paper_id INTEGER NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, paper_id))`).run();
    await c.env.gpa_db.batch([
        c.env.gpa_db.prepare('DELETE FROM user_saved_papers WHERE paper_id = ?').bind(id),
        c.env.gpa_db.prepare('DELETE FROM user_paper_opens WHERE paper_id = ?').bind(id),
        c.env.gpa_db.prepare('DELETE FROM papers WHERE id = ?').bind(id),
    ]);
    return c.json({ ok: true });
});

// GET /api/admin/papers/usage — owner only, total stored size
paperRoutes.get('/api/admin/papers/usage', async (c) => {
    if (!isAdmin(c)) return c.json({ error: 'Forbidden' }, 403);
    const row = await c.env.gpa_db
        .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM papers')
        .first<{ n: number; bytes: number }>();
    return c.json({ count: row?.n ?? 0, bytes: row?.bytes ?? 0 });
});


// GET /api/admin/whoami — tells the client whether to show admin UI
paperRoutes.get('/api/admin/whoami', async (c) => c.json({ isAdmin: isAdmin(c) }));

// POST /api/studenthub/papers/:id/report — anyone can flag a bad paper
paperRoutes.post('/api/studenthub/papers/:id/report', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    const body = await c.req.json().catch(() => ({})) as { reason?: string };
    const reasons = ['Wrong term', 'Duplicate', 'Illegible', 'Wrong course', 'Other'];
    const reason = reasons.includes(body.reason ?? '') ? body.reason : 'Other';
    const row = await c.env.gpa_db
        .prepare('SELECT course_code, term, type FROM papers WHERE id = ?').bind(id)
        .first<{ course_code: string; term: string; type: string }>();
    if (!row) return c.json({ error: 'Not found' }, 404);
    const message = `${reason}: ${row.course_code} ${row.term} ${row.type} (paper ${id})`;
    // Anyone can report, so rows must stay bounded without an
    // account to key on: one identical report per day is enough
    // signal for the owner, repeats answer ok without inserting.
    // (Report rows store ISO created_at; the IP rate limit in
    // rateLimit.ts is the first brake, this is the durable one.)
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const duplicate = await c.env.gpa_db
        .prepare(
            `SELECT id FROM messages
             WHERE name = 'Paper report' AND message = ? AND created_at > ? LIMIT 1`,
        )
        .bind(message, since)
        .first()
        .catch(() => null);
    if (!duplicate) {
        // email '' not NULL: messages.email is NOT NULL in the
        // migration schema, so the old NULL insert failed with a
        // constraint error on a fresh database.
        await c.env.gpa_db
            .prepare("INSERT INTO messages (id, user_id, name, email, message, created_at) VALUES (?, NULL, ?, '', ?, ?)")
            .bind(crypto.randomUUID(), 'Paper report', message, new Date().toISOString())
            .run();
    }
    return c.json({ ok: true });
});

// Saved papers per account (DB, follows the user across devices)
paperRoutes.get('/api/studenthub/papers/saved', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await c.env.gpa_db.prepare(`CREATE TABLE IF NOT EXISTS user_saved_papers (
      user_id TEXT NOT NULL, paper_id INTEGER NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, paper_id))`).run();
    const rows = await c.env.gpa_db
        .prepare('SELECT paper_id FROM user_saved_papers WHERE user_id = ? ORDER BY created_at DESC')
        .bind(user.id).all<{ paper_id: number }>();
    // Paper rows too: Saved must show bookmarks from courses the
    // student no longer takes, which the by-course list never loads.
    const paperRows = await c.env.gpa_db
        .prepare(
            `SELECT p.id, p.course_code, p.term, p.type, p.title, p.size_bytes
             FROM user_saved_papers s JOIN papers p ON p.id = s.paper_id
             WHERE s.user_id = ? ORDER BY s.created_at DESC`,
        )
        .bind(user.id).all<any>().catch(() => ({ results: [] as any[] }));
    return c.json({
        saved: rows.results.map((r) => r.paper_id),
        papers: paperRows.results.map((r: any) => ({
            id: r.id, courseCode: r.course_code, term: r.term,
            type: r.type, title: r.title, sizeBytes: r.size_bytes,
        })),
    });
});

paperRoutes.post('/api/studenthub/papers/:id/save', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    await c.env.gpa_db.prepare(`CREATE TABLE IF NOT EXISTS user_saved_papers (
      user_id TEXT NOT NULL, paper_id INTEGER NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, paper_id))`).run();
    const body = await c.req.json().catch(() => null) as { saved?: boolean } | null;
    const existing = await c.env.gpa_db
        .prepare('SELECT paper_id FROM user_saved_papers WHERE user_id = ? AND paper_id = ?')
        .bind(user.id, id).first();
    // Desired-state when body given (idempotent; blind toggle could
    // resurrect an unbook when merge-up raced it). No body = legacy toggle.
    const wantSaved = typeof body?.saved === 'boolean' ? body.saved : !existing;
    if (!wantSaved) {
        if (existing) await c.env.gpa_db.prepare('DELETE FROM user_saved_papers WHERE user_id = ? AND paper_id = ?')
            .bind(user.id, id).run();
        return c.json({ saved: false });
    }
    const paper = await c.env.gpa_db.prepare('SELECT id FROM papers WHERE id = ?').bind(id).first();
    if (!paper) return c.json({ error: 'Not found' }, 404);
    await c.env.gpa_db
        .prepare('INSERT OR IGNORE INTO user_saved_papers (user_id, paper_id, created_at) VALUES (?, ?, ?)')
        .bind(user.id, id, new Date().toISOString()).run();
    return c.json({ saved: true });
});
