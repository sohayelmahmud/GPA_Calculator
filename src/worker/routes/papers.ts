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
