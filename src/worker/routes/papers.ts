import { Hono } from 'hono';
import type { AppContext } from '../types';

export const paperRoutes = new Hono<AppContext>();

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

// GET /api/studenthub/papers/:id/file -> the PDF, inline for browser reading
paperRoutes.get('/api/studenthub/papers/:id/file', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'Not found' }, 404);
    if (!c.env.PAPERS) return c.json({ error: 'Papers storage not configured' }, 503);
    const row = await c.env.gpa_db
        .prepare('SELECT course_code, term, type, file_key FROM papers WHERE id = ?')
        .bind(id)
        .first<{ course_code: string; term: string; type: string; file_key: string }>();
    if (!row) return c.json({ error: 'Not found' }, 404);
    const bytes = await c.env.PAPERS.get(row.file_key, 'arrayBuffer');
    if (!bytes) return c.json({ error: 'File missing' }, 404);
    const filename = `${row.course_code}-${row.term}-${row.type}.pdf`;
    return new Response(bytes, {
        headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `inline; filename="${filename}"`,
            'Cache-Control': 'public, max-age=86400',
        },
    });
});

function isAdmin(c: { env: { ADMIN_EMAILS?: string }; get: (k: 'user') => { email: string | null } }): boolean {
    const allowed = (c.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    const email = c.get('user')?.email?.toLowerCase();
    return Boolean(email && allowed.includes(email));
}
const uploadPattern = /^([A-Z]{2,4}\d{3}[A-Z]?)-([A-Z]{2}\d{2})-([A-Za-z]+\d?)(?:-([A-Za-z]+\d?))?\.pdf$/i;

// POST /api/admin/papers/upload (multipart, field "files") — owner only.
// Filename carries the metadata: CODE-TERM-TYPE[-Suffix].pdf
paperRoutes.post('/api/admin/papers/upload', async (c) => {
    if (!isAdmin(c)) return c.json({ error: 'Forbidden' }, 403);
    if (!c.env.PAPERS) return c.json({ error: 'Papers storage not configured' }, 503);
    const form = await c.req.formData();
    const files = form.getAll('files').filter((f): f is File => f instanceof File);
    if (files.length === 0) return c.json({ error: 'No files' }, 400);
    const results: { file: string; ok: boolean; message: string }[] = [];
    for (const file of files) {
        const m = file.name.match(uploadPattern);
        if (!m) {
            results.push({ file: file.name, ok: false, message: 'Name must be CODE-TERM-TYPE.pdf' });
            continue;
        }
        if (file.size > 10 * 1024 * 1024) {
            results.push({ file: file.name, ok: false, message: 'Over 10 MB limit' });
            continue;
        }
        const code = m[1].toUpperCase();
        const term = m[2].toUpperCase();
        let type = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
        let title: string | null = m[4] ? m[4][0].toUpperCase() + m[4].slice(1).toLowerCase() : null;
        const quiz = type.match(/^Quiz(\d)$/);
        if (quiz) { title = `Q${quiz[1]}`; type = 'Quiz'; }
        const key = `${code}/${term}-${type}${title ? '-' + title.replace(/\s+/g, '') : ''}`;
        await c.env.PAPERS.put(key, await file.arrayBuffer());
        await c.env.gpa_db
            .prepare(
                `INSERT INTO papers (course_code, term, type, title, file_key, size_bytes)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(file_key) DO UPDATE SET size_bytes = excluded.size_bytes, title = excluded.title`,
            )
            .bind(code, term, type, title, key, file.size)
            .run();
        results.push({ file: file.name, ok: true, message: key });
    }
    return c.json({ results });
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
