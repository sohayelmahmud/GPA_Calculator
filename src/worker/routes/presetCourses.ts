import { Hono } from 'hono';
import { CUI_BCS_COURSES, repairCatalogueCourse, type PresetCourse } from '../../shared/cuiCourses';
import type { AppContext } from '../types';
import { ensureProgramSchedule } from '../utils/programSchedule';

export const presetCourseRoutes = new Hono<AppContext>();

type PresetCourseRow = {
    code: string;
    name: string;
    credits: number;
    has_lab: number;
    theory_credits: number;
    lab_credits: number;
    aliases: string | null;
};

type RoutineCourseRow = {
    code: string;
    name: string;
    credit_hours: string;
    has_lab: number;
};

function parseAliases(value: string | null): string[] {
    if (!value) return [];
    try {
        const aliases: unknown = JSON.parse(value);
        return Array.isArray(aliases)
            ? aliases.filter((alias): alias is string => typeof alias === 'string')
            : [];
    } catch {
        return [];
    }
}

function routineCourseFromRow(row: RoutineCourseRow): PresetCourse {
    const creditMatch = row.credit_hours.match(
        /^\s*(\d+)(?:\s*\(\s*(\d+)\s*,\s*(\d+)\s*\))?/,
    );
    const parsedCredits = Number.parseInt(creditMatch?.[1] ?? row.credit_hours, 10);
    const credits = Number.isFinite(parsedCredits) ? parsedCredits : 0;
    const hasLab = Boolean(row.has_lab);
    const theoryCredits = creditMatch?.[2]
        ? Number(creditMatch[2])
        : hasLab
            ? Math.max(0, credits - 1)
            : credits;
    const labCredits = creditMatch?.[3] ? Number(creditMatch[3]) : hasLab ? 1 : 0;

    return {
        code: row.code,
        name: row.name,
        credits,
        hasLab,
        theoryCredits,
        labCredits,
        aliases: [],
    };
}

function templateCourses(value: string): PresetCourse[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): PresetCourse[] => {
        if (!item || typeof item !== 'object') return [];
        const row = item as Record<string, unknown>;
        if (typeof row.code !== 'string' || typeof row.name !== 'string') return [];
        const credits = Number(row.credits);
        const hasLab = Boolean(row.has_lab);
        const theoryCredits = Number(row.theory_credits ?? (hasLab ? credits - 1 : credits));
        const labCredits = Number(row.lab_credits ?? (hasLab ? 1 : 0));
        if (!Number.isFinite(credits) || !Number.isFinite(theoryCredits) || !Number.isFinite(labCredits)) {
            return [];
        }
        return [{
            code: row.code,
            name: row.name,
            credits,
            hasLab,
            theoryCredits,
            labCredits,
            aliases: Array.isArray(row.aliases)
                ? row.aliases.filter((alias): alias is string => typeof alias === 'string')
                : [],
        }];
    });
}

// Public + Edge Cached — instant client-side filtering after 1 fetch
presetCourseRoutes.get('/api/preset-courses', async (c) => {
    const rawProgram = c.req.query('program')?.trim() ?? '';
    const program = rawProgram.toUpperCase();
    if (program && !/^[A-Z][A-Z0-9_-]{1,9}$/.test(program)) {
        return c.json({ error: 'Choose a valid program code.' }, 400);
    }

    await ensureProgramSchedule(c.env.gpa_db);

    const [presetRows, routineRows, templateRows] = await Promise.all([
        c.env.gpa_db
            .prepare(
                `SELECT code, name, credits, has_lab, theory_credits, lab_credits, aliases
                 FROM preset_courses
                 WHERE approved = 1
                 ORDER BY code ASC`,
            )
            .all<PresetCourseRow>(),
        c.env.gpa_db
            .prepare(
                `SELECT o.course_code AS code, o.course_title AS name, o.credit_hours,
                        MAX(CASE WHEN LOWER(s.slot_type) LIKE '%lab%' THEN 1 ELSE 0 END) AS has_lab
                 FROM routine_options o
                 LEFT JOIN routine_option_slots s ON s.option_id = o.id
                 WHERE o.term = (SELECT name FROM routine_terms WHERE is_active = 1 LIMIT 1)
                   AND (? = '' OR o.program = ?)
                 GROUP BY o.program, o.course_code, o.course_title, o.credit_hours
                 ORDER BY o.course_code`,
            )
            .bind(program, program)
            .all<RoutineCourseRow>(),
        c.env.gpa_db
            .prepare(
                `SELECT courses_json FROM course_templates
                 WHERE ? = '' OR program = ?
                 ORDER BY program, semester`,
            )
            .bind(program, program)
            .all<{ courses_json: string }>(),
    ]);

    const presetCourses = presetRows.results.map((row) => ({
        code: row.code,
        name: row.name,
        credits: row.credits,
        hasLab: Boolean(row.has_lab),
        theoryCredits: row.theory_credits,
        labCredits: row.lab_credits,
        aliases: parseAliases(row.aliases),
    }));
    const dynamicCourses = [
        ...templateRows.results.flatMap((row) => templateCourses(row.courses_json)),
        ...routineRows.results.map(routineCourseFromRow),
    ];
    const coursesByCode = new Map<string, PresetCourse>();

    // preset_courses is the catalogue: dynamic rows only fill gaps,
    // never overwrite preset name/credits/aliases.
    for (const course of dynamicCourses) {
        coursesByCode.set(course.code.toUpperCase(), course);
    }
    for (const course of presetCourses) {
        coursesByCode.set(course.code.toUpperCase(), course);
    }

    let courses = [...coursesByCode.values()]
        .map((course) => {
            const repaired = repairCatalogueCourse(course);
            if (repaired === course) return course;
            const catalogue = CUI_BCS_COURSES.find((c) => c.code === course.code.toUpperCase());
            // Credits repaired from 0: take the catalogue split too
            // when the row carried no split of its own.
            return catalogue && course.theoryCredits + course.labCredits === 0
                ? { ...repaired, theoryCredits: catalogue.theoryCredits, labCredits: catalogue.labCredits, hasLab: catalogue.hasLab }
                : repaired;
        })
        .sort((a, b) => a.code.localeCompare(b.code));
    if (!courses.length) courses = CUI_BCS_COURSES;

    c.header('Cache-Control', 'public, max-age=300, s-maxage=300');
    return c.json({ courses });
});
