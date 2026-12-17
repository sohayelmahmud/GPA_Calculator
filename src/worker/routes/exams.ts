import { Hono } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../types';
import { sectionVariantsFor } from '../utils/sectionAlias.ts';

export const examRoutes = new Hono<AppContext>();

const codeSchema = z
    .string()
    .trim()
    .min(1)
    .max(20)
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_-]+$/.test(value), 'Invalid code');

examRoutes.get('/api/studenthub/exams', async (c) => {
    const parsedProgram = codeSchema.safeParse(c.req.query('program') ?? '');
    const program = parsedProgram.success ? parsedProgram.data : '';
    const semester = Number(c.req.query('semester'));
    const rawSection = c.req.query('section');
    const parsedSection = rawSection ? codeSchema.safeParse(rawSection) : null;
    if (!program || !Number.isInteger(semester) || semester <= 0 || (parsedSection && !parsedSection.success)) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }
    // Section arrives as "2B" (profile form) or "BCS-2B" (section_short).
    // Sole-A alias: canonical "BAI-2" must find datesheet rows stored
    // as "BAI-2A", and a profile still stored as "2A" must find both.
    const section = parsedSection?.success
        ? (parsedSection.data.includes('-')
            ? parsedSection.data.split('-').pop() ?? ''
            : parsedSection.data)
        : '';
    // Empty section is the bare single-section spelling; under the
    // sole-A alias it still finds the datesheet, beside siblings it
    // only matches a literal phantom short, which has no rows.
    const { shorts } = await sectionVariantsFor(
        c.env.gpa_db, program, semester, section || String(semester),
    );
    const termRow = await c.env.gpa_db
        .prepare('SELECT name FROM exam_terms WHERE is_active = 1')
        .first<{ name: string }>()
        .catch(() => null);
    if (!termRow) return c.json({ term: null, exams: [] });
    const marks = shorts.map(() => '?').join(',');
    const rows = await c.env.gpa_db
        .prepare(
            `SELECT course_code, course_title, teacher, date, start_time, end_time, rooms_json
             FROM exam_slots
             WHERE term = ? AND program = ? AND semester_no = ?
               AND UPPER(section_short) IN (${marks || "''"})
             ORDER BY date, start_time`,
        )
        .bind(termRow.name, program, semester, ...shorts)
        .all<{ course_code: string; course_title: string; teacher: string; date: string; start_time: string; end_time: string; rooms_json: string }>();
    return c.json({
        term: termRow.name,
        exams: rows.results.map((row) => ({
            courseCode: row.course_code,
            courseTitle: row.course_title,
            teacher: row.teacher,
            date: row.date,
            startTime: row.start_time,
            endTime: row.end_time,
            rooms: JSON.parse(row.rooms_json || '[]') as string[],
        })),
    });
});
