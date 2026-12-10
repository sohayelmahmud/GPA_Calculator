import { Hono } from 'hono';
import { CUI_BCS_COURSES } from '../../shared/cuiCourses';
import type { AppContext } from '../types';
import { ensureProgramSchedule } from '../utils/programSchedule';

export const presetCourseRoutes = new Hono<AppContext>();

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// Public + Edge Cached (1 hour) — instant client-side filtering after 1 fetch
presetCourseRoutes.get('/api/preset-courses', async (c) => {
    const rows = await c.env.gpa_db
        .prepare(
            `SELECT code, name, credits, has_lab, theory_credits, lab_credits, aliases
       FROM preset_courses
       WHERE approved = 1
       ORDER BY code ASC`,
        )
        .all<any>()
        .catch(() => null);

    const courses =
        rows && rows.results.length > 0
            ? rows.results.map((r) => ({
                code: r.code,
                name: r.name,
                credits: r.credits,
                hasLab: Boolean(r.has_lab),
                theoryCredits: r.theory_credits,
                labCredits: r.lab_credits,
                aliases: r.aliases ? JSON.parse(r.aliases) : [],
            }))
            : CUI_BCS_COURSES;

    c.header('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return c.json({ courses });
});

presetCourseRoutes.get('/api/studenthub/schedule', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const program = c.req.query('program') ?? '';
    const semester = Number(c.req.query('semester'));
    const section = c.req.query('section') || null;
    if (!['BCS', 'BSE', 'BAI', 'BDS'].includes(program) ||
        !Number.isInteger(semester) || semester < 1 || semester > 8 ||
        (section !== null && !/^[A-D]$/.test(section))) {
        return c.json({ error: 'Choose a valid program, semester, and section' }, 400);
    }

    const template = await c.env.gpa_db.prepare(
        'SELECT courses_json FROM course_templates WHERE program = ? AND semester = ?',
    ).bind(program, semester).first<{ courses_json: string }>();
    let courses: Array<Record<string, unknown>> = [];
    try {
        courses = template ? JSON.parse(template.courses_json) : [];
    } catch (error) {
        console.error('Unable to parse course template:', error);
        return c.json({ error: 'Course template data is invalid' }, 500);
    }
    const slotRows = await c.env.gpa_db.prepare(
        `SELECT id, program, semester, section, course_code, day_of_week, start_time, end_time,
                room, teacher_name, slot_type
         FROM routine_slots
         WHERE program = ? AND semester = ? AND (section = ? OR section IS NULL)
         ORDER BY day_of_week, start_time`,
    ).bind(program, semester, section).all();
    const hasExactSection = section !== null &&
        slotRows.results.some((slot: any) => slot.section === section);
    const slots = slotRows.results
        .filter((slot: any) => !hasExactSection || slot.section === section)
        .map((slot: any) => ({
            ...slot,
            course: courses.find((course) => String(course.code).toUpperCase() === slot.course_code),
        }))
        .sort((a: any, b: any) =>
            days.indexOf(a.day_of_week) - days.indexOf(b.day_of_week) ||
            a.start_time.localeCompare(b.start_time),
        );
    return c.json({ courses, slots });
});