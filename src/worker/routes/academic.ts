import { Hono } from 'hono';
import { z } from 'zod';
import { DEFAULT_GRADE_SCALE } from '../../shared/types.ts';
import { validateGuestSyncPayload } from '../../shared/guestSyncValidation.ts';
import { validateGradeScale } from '../../shared/gradeScaleValidation.ts';
import { validateCourseCredits, validateSchemePart } from '../../shared/schemeValidation.ts';
import type { AppContext } from '../types.ts';
import { ensureProgramSchedule } from '../utils/programSchedule.ts';
import { parseStoredPreferences, validatePreferences, type UserPreferences } from '../../shared/preferences.ts';
import { CUI_BCS_COURSES, repairCatalogueCourse } from '../../shared/cuiCourses.ts';

export const academicRoutes = new Hono<AppContext>();

const programCodeSchema = z
    .string()
    .trim()
    .min(2)
    .max(10)
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_-]+$/.test(value), 'Invalid program code');

const schemePartSchema = z.object({
    assignment: z.number().min(0).max(100),
    quiz: z.number().min(0).max(100),
    mid: z.number().min(0).max(100),
    final: z.number().min(0).max(100),
}).refine(
    (part) => Math.abs(part.assignment + part.quiz + part.mid + part.final - 100) < 0.001,
    'Scheme weights must add up to 100',
);

const courseCreateSchema = z.object({
    id: z.string().optional(),
    semester_id: z.string().min(1),
    name: z.string().trim().min(1).max(120),
    credits: z.number().min(0).max(30),
    has_lab: z.boolean(),
    theory_credits: z.number().min(0).max(30).nullable(),
    lab_credits: z.number().min(0).max(30).nullable(),
    scheme: z.object({
        theory: schemePartSchema,
        lab: schemePartSchema.optional(),
    }),
});

const markCreateSchema = z.object({
    id: z.string().optional(),
    course_id: z.string().min(1),
    part: z.enum(['theory', 'lab']),
    kind: z.enum(['assignment', 'quiz', 'mid', 'final']),
    label: z.string().nullable(),
    obtained: z.number().min(0).max(10000).nullable().optional(),
    max: z.number().positive().max(10000),
});

const removedCoursesSchema = z.object({
    courseCodes: z.array(z.string().trim().min(1).max(30)).max(200),
});

// Hidden courses: timetable-only preference. The course stays in
// deadlines, exams and profile credits; only its class slots are
// not shown. Table created at runtime, no manual migration.
async function ensureHiddenCoursesTable(db: D1Database): Promise<void> {
    await db.prepare(
        `CREATE TABLE IF NOT EXISTS user_hidden_courses (
            user_id TEXT NOT NULL,
            course_code TEXT NOT NULL,
            PRIMARY KEY (user_id, course_code)
        )`,
    ).run();
}

academicRoutes.get('/api/user/hidden-courses', async (c) => {
    const user = c.get('user');
    await ensureHiddenCoursesTable(c.env.gpa_db);
    const rows = await c.env.gpa_db.prepare(
        'SELECT course_code FROM user_hidden_courses WHERE user_id = ? ORDER BY course_code',
    ).bind(user.id).all<{ course_code: string }>();
    return c.json({ courseCodes: rows.results.map((row) => row.course_code) });
});

academicRoutes.put('/api/user/hidden-courses', async (c) => {
    const user = c.get('user');
    const parsed = removedCoursesSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid hidden-course list' }, 400);
    await ensureHiddenCoursesTable(c.env.gpa_db);
    const courseCodes = [...new Set(parsed.data.courseCodes.map((code) => code.trim().toUpperCase()))];
    const statements: D1PreparedStatement[] = [
        c.env.gpa_db.prepare('DELETE FROM user_hidden_courses WHERE user_id = ?').bind(user.id),
        ...courseCodes.map((code) => c.env.gpa_db.prepare(
            'INSERT INTO user_hidden_courses (user_id, course_code) VALUES (?, ?)',
        ).bind(user.id, code)),
    ];
    await c.env.gpa_db.batch(statements);
    return c.json({ courseCodes });
});

// Customization (theme, mode, future keys) lives in ONE row per
// user: user_preferences.prefs_json. New preferences add a JSON
// key, not a new table. Table created at runtime, no manual
// migration. Navbar order/defaults are fixed in code (22 Dec
// 2026) — stale saved keys are ignored, never read or written.
async function ensurePreferencesTable(db: D1Database): Promise<void> {
    await db.prepare(
        `CREATE TABLE IF NOT EXISTS user_preferences (
            user_id TEXT PRIMARY KEY,
            prefs_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            version INTEGER NOT NULL DEFAULT 0
        )`,
    ).run();
    // Version column for tables created before it existed
    // (recorded in migration 0025; guarded so re-runs are no-ops).
    const cols = await db.prepare('PRAGMA table_info(user_preferences)').all<{ name: string }>();
    if (!(cols.results ?? []).some((col) => col.name === 'version')) {
        await db.prepare(
            'ALTER TABLE user_preferences ADD COLUMN version INTEGER NOT NULL DEFAULT 0',
        ).run();
    }
}

/** Stored prefs + version, or null when the student never saved any. */
async function readPreferences(
    db: D1Database, userId: string,
): Promise<{ preferences: UserPreferences; version: number } | null> {
    await ensurePreferencesTable(db);
    const row = await db.prepare(
        'SELECT prefs_json, version FROM user_preferences WHERE user_id = ?',
    ).bind(userId).first<{ prefs_json: string; version: number }>();
    if (!row) return null;
    // Stale navbar order/default keys inside prefs_json are
    // dropped by parseStoredPreferences and never written back.
    return { preferences: parseStoredPreferences(row.prefs_json), version: Number(row.version ?? 0) };
}

/**
 * Merge a validated patch into stored prefs, preserving other
 * keys. Compare-and-swap on version: the write only lands if the
 * row is still the one just read, otherwise re-read and re-merge
 * the patch onto the freshest copy. Concurrent theme / task /
 * attendance writes therefore cannot overwrite each other's keys
 * (the old read-modify-write lost whichever landed first).
 */
async function mergePreferences(
    db: D1Database, userId: string, patch: UserPreferences,
): Promise<{ preferences: UserPreferences; version: number }> {
    await ensurePreferencesTable(db);
    for (let attempt = 0; attempt < 8; attempt++) {
        const current = await readPreferences(db, userId);
        const stored = current?.preferences ?? {};
        const next = { ...stored, ...patch };
        // Partial settings objects merge per sub-key so concurrent
        // toggles on two devices keep both; targetGpa/attendance
        // replace whole (removing a target/entry must stick).
        for (const key of ['taskSettings', 'planSettings'] as const) {
            if (patch[key]) next[key] = { ...stored[key], ...patch[key] };
        }
        if (!current) {
            const inserted = await db.prepare(
                `INSERT INTO user_preferences (user_id, prefs_json, updated_at, version)
                 VALUES (?, ?, ?, 1) ON CONFLICT(user_id) DO NOTHING`,
            ).bind(userId, JSON.stringify(next), Date.now()).run();
            if (inserted.meta.changes === 1) return { preferences: next, version: 1 };
            continue; // Someone inserted first; merge onto theirs.
        }
        const updated = await db.prepare(
            `UPDATE user_preferences SET prefs_json = ?, updated_at = ?, version = version + 1
             WHERE user_id = ? AND version = ?`,
        ).bind(JSON.stringify(next), Date.now(), userId, current.version).run();
        if (updated.meta.changes === 1) {
            return { preferences: next, version: current.version + 1 };
        }
    }
    // Eight lost races in a row: surface it instead of silently
    // dropping the patch. The client keeps its local copy.
    throw new Error('Preferences changed too many times at once. Please retry.');
}

academicRoutes.get('/api/user/preferences', async (c) => {
    const user = c.get('user');
    const stored = await readPreferences(c.env.gpa_db, user.id);
    return c.json({
        preferences: stored?.preferences ?? null,
        version: stored?.version ?? 0,
    });
});

academicRoutes.put('/api/user/preferences', async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null) as
        { preferences?: unknown; version?: unknown; baseVersion?: unknown } | null;
    const patch = validatePreferences(body?.preferences);
    if (!patch || Object.keys(patch).length === 0) {
        return c.json({ error: 'Invalid preferences' }, 400);
    }
    // Version contract: a client that read preferences at version N
    // sends { preferences, version: N } (baseVersion also accepted).
    // If another device saved since, this write is based on a stale
    // full copy and would overwrite that device's keys, so it is
    // rejected 409 with the current preferences + version for the
    // client to rebase its changed keys onto and retry. Clients
    // that send no version keep patch-merge semantics (only the
    // keys they send are merged, CAS-guarded in mergePreferences).
    const baseVersion = body?.version ?? body?.baseVersion;
    if (baseVersion !== undefined) {
        if (!Number.isInteger(baseVersion) || (baseVersion as number) < 0) {
            return c.json({ error: 'Invalid preferences version' }, 400);
        }
        const current = await readPreferences(c.env.gpa_db, user.id);
        const currentVersion = current?.version ?? 0;
        if (baseVersion !== currentVersion) {
            return c.json({
                error: 'Preferences changed on another device. Reload and retry.',
                code: 'preferences_conflict',
                preferences: current?.preferences ?? null,
                version: currentVersion,
            }, 409);
        }
    }
    const { preferences, version } = await mergePreferences(c.env.gpa_db, user.id, patch);
    return c.json({ preferences, version });
});

academicRoutes.get('/api/user/removed-courses', async (c) => {
    const user = c.get('user');
    const rows = await c.env.gpa_db.prepare(
        'SELECT course_code FROM user_removed_courses WHERE user_id = ? ORDER BY course_code',
    ).bind(user.id).all<{ course_code: string }>();
    return c.json({ courseCodes: rows.results.map((row) => row.course_code) });
});

academicRoutes.put('/api/user/removed-courses', async (c) => {
    const user = c.get('user');
    const parsed = removedCoursesSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid removed-course list' }, 400);

    const courseCodes = [...new Set(parsed.data.courseCodes.map((code) => code.trim().toUpperCase()))];
    const statements: D1PreparedStatement[] = [
        c.env.gpa_db.prepare('DELETE FROM user_removed_courses WHERE user_id = ?').bind(user.id),
        ...courseCodes.map((code) => c.env.gpa_db.prepare(
            'INSERT INTO user_removed_courses (user_id, course_code) VALUES (?, ?)',
        ).bind(user.id, code)),
    ];
    await c.env.gpa_db.batch(statements);
    return c.json({ courseCodes });
});

// ─── GET /api/data (Full User Bundle) ───

academicRoutes.get('/api/data', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const user = c.get('user');
    const [semestersRes, coursesRes, marksRes, gradeScaleRes, prevSemRes] = await c.env.gpa_db.batch([
        c.env.gpa_db.prepare('SELECT * FROM semesters WHERE user_id = ? ORDER BY sort_order ASC').bind(user.id),
        c.env.gpa_db.prepare('SELECT * FROM courses WHERE user_id = ?').bind(user.id),
        c.env.gpa_db.prepare('SELECT * FROM marks WHERE user_id = ? ORDER BY sort_order ASC').bind(user.id),
        c.env.gpa_db.prepare('SELECT * FROM grade_scale WHERE user_id = ? ORDER BY min_percent DESC').bind(user.id),
        c.env.gpa_db.prepare('SELECT id, name, credits, sgpa FROM previous_semesters WHERE user_id = ?').bind(user.id),
    ]);

    const courses = (coursesRes.results as any[]).map((row) => ({
        ...row,
        has_lab: Boolean(row.has_lab),
        scheme: typeof row.scheme === 'string' ? JSON.parse(row.scheme) : row.scheme,
    }));

    const gradeScale =
        gradeScaleRes.results.length > 0
            ? gradeScaleRes.results
            : DEFAULT_GRADE_SCALE.map((entry, idx) => ({
                id: `default-${idx}`,
                user_id: user.id,
                min_percent: entry.min_percent,
                grade_point: entry.grade_point,
                letter: entry.letter,
            }));

    return c.json({
        semesters: semestersRes.results,
        courses,
        marks: marksRes.results,
        gradeScale,
        previousSemesters: prevSemRes.results,
    });
});

academicRoutes.post('/api/semesters/ensure-program', async (c) => {
    const user = c.get('user');
    await ensureProgramSchedule(c.env.gpa_db);
    const parsed = z.object({
        program: programCodeSchema,
        semester: z.number().int().min(1).max(12),
    }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Choose a valid program and semester' }, 400);

    // Check known programs dynamically from database tables rather than a hardcoded list.
    const knownProgramsRes = await c.env.gpa_db.prepare(
        `SELECT DISTINCT program FROM (
                SELECT program FROM routine_sections
                UNION SELECT program FROM routine_options
                UNION SELECT program FROM course_templates
                UNION SELECT program FROM routine_slots
             ) WHERE program IS NOT NULL AND TRIM(program) != ''`,
    ).all<{ program: string }>();
    const knownPrograms = knownProgramsRes.results.map((r) => r.program.trim().toUpperCase());
    try {
        const registry = await c.env.gpa_db.prepare('SELECT code FROM programs').all<{ code: string }>();
        for (const row of registry.results) knownPrograms.push(row.code.trim().toUpperCase());
    } catch { /* registry may not exist yet */ }
    if (knownPrograms.length && !knownPrograms.includes(parsed.data.program)) {
        return c.json({ error: 'Choose a valid program and semester' }, 400);
    }

    const template = await c.env.gpa_db.prepare(
        'SELECT courses_json FROM course_templates WHERE program = ? AND semester = ?',
    ).bind(parsed.data.program, parsed.data.semester).first<{ courses_json: string }>();
    let templateCourses: Array<Record<string, unknown>> = [];
    if (template) {
        try {
            const value: unknown = JSON.parse(template.courses_json);
            if (!Array.isArray(value)) throw new Error('Template courses must be an array');
            templateCourses = value as Array<Record<string, unknown>>;
        } catch (error) {
            console.error('Unable to read course template for GPA semester:', error);
            return c.json({ error: 'Course template data is invalid' }, 500);
        }
    }
    const validCourses = templateCourses.filter((course) =>
        typeof course.code === 'string' &&
        typeof course.name === 'string' &&
        Number.isFinite(Number(course.credits)),
    ).map((course) => {
        // Template junk (name = code, 0 credits) must not become a
        // real GPA course row; repair from the catalogue first.
        const repaired = repairCatalogueCourse({
            code: String(course.code), name: String(course.name), credits: Number(course.credits),
        });
        if (repaired.name === course.name && repaired.credits === Number(course.credits)) return course;
        const catalogue = CUI_BCS_COURSES.find((c) => c.code === repaired.code.trim().toUpperCase());
        const splitIsZero = Number(course.theory_credits ?? course.theoryCredits ?? 0)
            + Number(course.lab_credits ?? course.labCredits ?? 0) === 0;
        return {
            ...course, name: repaired.name, credits: repaired.credits,
            ...(catalogue && splitIsZero
                ? { has_lab: catalogue.hasLab, theory_credits: catalogue.theoryCredits, lab_credits: catalogue.labCredits }
                : {}),
        };
    });

    const existingSemesters = await c.env.gpa_db.prepare(
        'SELECT id, name FROM semesters WHERE user_id = ? ORDER BY sort_order',
    ).bind(user.id).all<{ id: string; name: string }>();
    const expectedName = `Semester ${parsed.data.semester}`;
    const namedSemester = existingSemesters.results.find((item) =>
        new RegExp(`^(?:semester|sem)\\s*0?${parsed.data.semester}$`, 'i').test(item.name.trim()),
    );
    if (namedSemester) return c.json({ semesterId: namedSemester.id, created: false });

    if (validCourses.length === 0) return c.json({ semesterId: null, created: false });
    const codes = validCourses.map((course) => String(course.code).trim().toUpperCase());
    const courseNames = validCourses.map((course) => String(course.name).trim().toUpperCase());
    const codeParams = codes.map(() => '?').join(', ');
    const matchedCourse = await c.env.gpa_db.prepare(
        `SELECT semester_id FROM courses
             WHERE user_id = ? AND (UPPER(TRIM(COALESCE(code, ''))) IN (${codeParams})
               OR UPPER(TRIM(name)) IN (${codeParams}) OR UPPER(TRIM(name)) IN (${codeParams}))
             LIMIT 1`,
    ).bind(user.id, ...codes, ...codes, ...courseNames).first<{ semester_id: string }>();
    if (matchedCourse) return c.json({ semesterId: matchedCourse.semester_id, created: false });

    const count = await c.env.gpa_db.prepare(
        'SELECT COUNT(*) AS count FROM semesters WHERE user_id = ?',
    ).bind(user.id).first<{ count: number }>();
    const semesterId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
        c.env.gpa_db.prepare(
            'INSERT INTO semesters (id, user_id, name, sort_order) VALUES (?, ?, ?, ?)',
        ).bind(semesterId, user.id, expectedName, count?.count ?? 0),
    ];
    for (const course of validCourses) {
        const hasLab = Boolean(course.has_lab);
        const credits = Number(course.credits);
        // Normalize an inconsistent template split instead of storing
        // it: theory+lab must equal the course credits.
        let labCredits = hasLab
            ? Math.min(Math.max(Number(course.lab_credits ?? course.labCredits ?? 1) || 0, 0), credits)
            : 0;
        let theoryCredits = Number(course.theory_credits ?? course.theoryCredits ?? (hasLab ? Math.max(credits - 1, 0) : credits));
        if (!Number.isFinite(theoryCredits) || Math.abs(theoryCredits + labCredits - credits) > 0.001) {
            theoryCredits = credits - labCredits;
        }
        if (!hasLab) { theoryCredits = credits; labCredits = 0; }
        // A template scheme part that does not add up to 100 falls
        // back to the standard scheme rather than storing nonsense.
        const rawScheme = course.scheme && typeof course.scheme === 'object'
            ? course.scheme as Record<string, any> : {};
        const validPart = (part: any, label: string) => part && typeof part === 'object'
            && validateSchemePart({
                assignment: Number(part.assignment), quiz: Number(part.quiz),
                mid: Number(part.mid), final: Number(part.final),
            }, label) === null
            ? { assignment: Number(part.assignment), quiz: Number(part.quiz), mid: Number(part.mid), final: Number(part.final) }
            : null;
        const scheme = {
            theory: validPart(rawScheme.theory, 'Theory') ?? { assignment: 10, quiz: 15, mid: 25, final: 50 },
            ...(hasLab ? { lab: validPart(rawScheme.lab, 'Lab') ?? { assignment: 25, quiz: 0, mid: 25, final: 50 } } : {}),
        };
        statements.push(c.env.gpa_db.prepare(
            `INSERT INTO courses
                 (id, user_id, semester_id, code, name, credits, has_lab, theory_credits, lab_credits, scheme)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            crypto.randomUUID(), user.id, semesterId, String(course.code).trim().toUpperCase(),
            String(course.name).trim(), credits, hasLab ? 1 : 0, theoryCredits, labCredits,
            JSON.stringify(scheme),
        ));
    }
    await c.env.gpa_db.batch(statements);
    return c.json({ semesterId, created: true });
});

// ─── Semesters CRUD ───

academicRoutes.post('/api/semesters', async (c) => {
    const user = c.get('user');
    const parsed = z.object({ name: z.string().trim().min(1).max(100), id: z.string().optional() }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    const countRow = await c.env.gpa_db
        .prepare('SELECT COUNT(*) as cnt FROM semesters WHERE user_id = ?')
        .bind(user.id)
        .first<{ cnt: number }>();
    const sortOrder = countRow?.cnt ?? 0;
    const id = parsed.data.id || crypto.randomUUID();

    await c.env.gpa_db
        .prepare('INSERT INTO semesters (id, user_id, name, sort_order) VALUES (?, ?, ?, ?)')
        .bind(id, user.id, parsed.data.name, sortOrder)
        .run();

    return c.json({ id, user_id: user.id, name: parsed.data.name, sort_order: sortOrder }, 201);
});

academicRoutes.put('/api/semesters/:id', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const parsed = z.object({
        name: z.string().trim().min(1).max(100).optional(),
        sort_order: z.number().int().min(0).max(1000).optional(),
    }).refine((v) => v.name !== undefined || v.sort_order !== undefined)
        .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    const sets: string[] = [];
    const binds: unknown[] = [];
    if (parsed.data.name !== undefined) { sets.push('name = ?'); binds.push(parsed.data.name); }
    if (parsed.data.sort_order !== undefined) { sets.push('sort_order = ?'); binds.push(parsed.data.sort_order); }
    const res = await c.env.gpa_db
        .prepare(`UPDATE semesters SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
        .bind(...binds, id, user.id)
        .run();
    if (!res.meta.changes) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
});

academicRoutes.delete('/api/semesters/:id', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const res = await c.env.gpa_db
        .prepare('DELETE FROM semesters WHERE id = ? AND user_id = ?')
        .bind(id, user.id)
        .run();
    if (!res.meta.changes) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
});

// ─── Courses CRUD ───

academicRoutes.post('/api/courses', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const user = c.get('user');
    const parsed = courseCreateSchema.extend({ code: z.string().trim().max(30).nullable().optional() })
        .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);
    const creditsError = validateCourseCredits(parsed.data);
    if (creditsError) return c.json({ error: creditsError }, 400);

    const sem = await c.env.gpa_db
        .prepare('SELECT id FROM semesters WHERE id = ? AND user_id = ?')
        .bind(parsed.data.semester_id, user.id)
        .first();
    if (!sem) return c.json({ error: 'Semester not found' }, 404);

    const id = parsed.data.id || crypto.randomUUID();
    await c.env.gpa_db
        .prepare(
            `INSERT INTO courses (id, user_id, semester_id, code, name, credits, has_lab, theory_credits, lab_credits, scheme)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            id,
            user.id,
            parsed.data.semester_id,
            parsed.data.code ?? null,
            parsed.data.name,
            parsed.data.credits,
            parsed.data.has_lab ? 1 : 0,
            parsed.data.theory_credits,
            parsed.data.lab_credits,
            JSON.stringify(parsed.data.scheme),
        )
        .run();

    return c.json({ id }, 201);
});

academicRoutes.put('/api/courses/:id', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const parsed = courseCreateSchema.extend({ code: z.string().trim().max(30).nullable().optional() }).partial().safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    const existing = await c.env.gpa_db
        .prepare('SELECT * FROM courses WHERE id = ? AND user_id = ?')
        .bind(id, user.id)
        .first<any>();
    if (!existing) return c.json({ error: 'Not found' }, 404);

    const d = parsed.data;
    const creditsError = validateCourseCredits({
        credits: d.credits ?? existing.credits,
        has_lab: d.has_lab !== undefined ? d.has_lab : Boolean(existing.has_lab),
        theory_credits: d.theory_credits !== undefined ? d.theory_credits : existing.theory_credits,
        lab_credits: d.lab_credits !== undefined ? d.lab_credits : existing.lab_credits,
    });
    if (creditsError) return c.json({ error: creditsError }, 400);
    if (d.semester_id !== undefined && d.semester_id !== existing.semester_id) {
        const sem = await c.env.gpa_db
            .prepare('SELECT id FROM semesters WHERE id = ? AND user_id = ?')
            .bind(d.semester_id, user.id)
            .first();
        if (!sem) return c.json({ error: 'Semester not found' }, 404);
    }
    await c.env.gpa_db
        .prepare(
            `UPDATE courses
       SET semester_id = ?, code = ?, name = ?, credits = ?, has_lab = ?, theory_credits = ?, lab_credits = ?, scheme = ?
       WHERE id = ? AND user_id = ?`,
        )
        .bind(
            d.semester_id ?? existing.semester_id,
            d.code !== undefined ? d.code : existing.code,
            d.name ?? existing.name,
            d.credits ?? existing.credits,
            d.has_lab !== undefined ? (d.has_lab ? 1 : 0) : existing.has_lab,
            d.theory_credits !== undefined ? d.theory_credits : existing.theory_credits,
            d.lab_credits !== undefined ? d.lab_credits : existing.lab_credits,
            d.scheme !== undefined ? JSON.stringify(d.scheme) : existing.scheme,
            id,
            user.id,
        )
        .run();

    return c.json({ ok: true });
});

academicRoutes.delete('/api/courses/:id', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const res = await c.env.gpa_db
        .prepare('DELETE FROM courses WHERE id = ? AND user_id = ?')
        .bind(id, user.id)
        .run();
    if (!res.meta.changes) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
});

// ─── Marks CRUD ───

academicRoutes.post('/api/marks', async (c) => {
    const user = c.get('user');
    const parsed = markCreateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    if (parsed.data.obtained != null && parsed.data.obtained > parsed.data.max) {
        return c.json({ error: 'Obtained marks cannot exceed maximum marks' }, 400);
    }

    const course = await c.env.gpa_db
        .prepare('SELECT id FROM courses WHERE id = ? AND user_id = ?')
        .bind(parsed.data.course_id, user.id)
        .first();
    if (!course) return c.json({ error: 'Course not found' }, 404);

    const countRow = await c.env.gpa_db
        .prepare('SELECT COUNT(*) as cnt FROM marks WHERE course_id = ? AND user_id = ?')
        .bind(parsed.data.course_id, user.id)
        .first<{ cnt: number }>();

    const id = parsed.data.id || crypto.randomUUID();
    const sortOrder = countRow?.cnt ?? 0;

    await c.env.gpa_db
        .prepare(
            `INSERT INTO marks (id, user_id, course_id, part, kind, label, obtained, max, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            id,
            user.id,
            parsed.data.course_id,
            parsed.data.part,
            parsed.data.kind,
            parsed.data.label,
            parsed.data.obtained ?? null,
            parsed.data.max,
            sortOrder,
        )
        .run();

    return c.json({ id, sort_order: sortOrder }, 201);
});

academicRoutes.put('/api/marks/:id', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const parsed = z
        .object({
            label: z.string().nullable().optional(),
            obtained: z.number().min(0).nullable().optional(),
            max: z.number().positive().optional(),
        })
        .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    const existing = await c.env.gpa_db
        .prepare('SELECT * FROM marks WHERE id = ? AND user_id = ?')
        .bind(id, user.id)
        .first<any>();
    if (!existing) return c.json({ error: 'Not found' }, 404);

    const d = parsed.data;
    const nextMax = d.max !== undefined ? d.max : existing.max;
    const nextObtained = d.obtained !== undefined ? d.obtained : existing.obtained;
    if (nextObtained != null && nextObtained > nextMax) {
        return c.json({ error: 'Obtained marks cannot exceed maximum marks' }, 400);
    }

    await c.env.gpa_db
        .prepare('UPDATE marks SET label = ?, obtained = ?, max = ? WHERE id = ? AND user_id = ?')
        .bind(
            d.label !== undefined ? d.label : existing.label,
            nextObtained,
            nextMax,
            id,
            user.id,
        )
        .run();

    return c.json({ ok: true });
});

academicRoutes.delete('/api/marks/:id', async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    const res = await c.env.gpa_db
        .prepare('DELETE FROM marks WHERE id = ? AND user_id = ?')
        .bind(id, user.id)
        .run();
    if (!res.meta.changes) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
});

// ─── Grade Scale & Previous Semesters Replace ───

academicRoutes.put('/api/grade-scale', async (c) => {
    const user = c.get('user');
    const parsed = z
        .array(
            z.object({
                min_percent: z.number().min(0).max(100),
                grade_point: z.number().min(0).max(5),
                letter: z.string().trim().min(1).max(10),
            }),
        )
        .min(1)
        .max(30)
        .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);
    const scaleError = validateGradeScale(parsed.data);
    if (scaleError) return c.json({ error: scaleError }, 400);

    await c.env.gpa_db.batch([
        c.env.gpa_db.prepare('DELETE FROM grade_scale WHERE user_id = ?').bind(user.id),
        ...parsed.data.map((entry) =>
            c.env.gpa_db
                .prepare('INSERT INTO grade_scale (id, user_id, min_percent, grade_point, letter) VALUES (?, ?, ?, ?, ?)')
                .bind(crypto.randomUUID(), user.id, entry.min_percent, entry.grade_point, entry.letter),
        ),
    ]);

    return c.json({ ok: true });
});

academicRoutes.delete('/api/grade-scale', async (c) => {
    const user = c.get('user');
    await c.env.gpa_db.prepare('DELETE FROM grade_scale WHERE user_id = ?').bind(user.id).run();
    return c.json({
        gradeScale: DEFAULT_GRADE_SCALE.map((entry, idx) => ({
            id: `default-${idx}`,
            user_id: user.id,
            min_percent: entry.min_percent,
            grade_point: entry.grade_point,
            letter: entry.letter,
        })),
    });
});

academicRoutes.put('/api/previous-semesters', async (c) => {
    const user = c.get('user');
    const parsed = z
        .array(
            z.object({
                id: z.string().optional(),
                name: z.string().trim().min(1).max(100),
                credits: z.number().positive(),
                sgpa: z.number().min(0).max(5),
            }),
        )
        .max(20)
        .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid input' }, 400);

    await c.env.gpa_db.batch([
        c.env.gpa_db.prepare('DELETE FROM previous_semesters WHERE user_id = ?').bind(user.id),
        ...parsed.data.map((sem) =>
            c.env.gpa_db
                .prepare('INSERT INTO previous_semesters (id, user_id, name, credits, sgpa) VALUES (?, ?, ?, ?, ?)')
                .bind(sem.id || crypto.randomUUID(), user.id, sem.name, sem.credits, sem.sgpa),
        ),
    ]);

    return c.json({ ok: true });
});

academicRoutes.post('/api/sync-guest', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const user = c.get('user');
    const guestSchema = z.object({
        semesters: z.array(z.object({
            id: z.string(),
            name: z.string().trim().min(1).max(100),
            sort_order: z.number().int().min(0),
        })).max(20),
        courses: z.array(z.object({
            id: z.string(),
            semester_id: z.string(),
            code: z.string().nullable().optional(),
            name: z.string().trim().min(1).max(120),
            credits: z.number().min(0),
            has_lab: z.boolean(),
            theory_credits: z.number().min(0).nullable(),
            lab_credits: z.number().min(0).nullable(),
            scheme: z.object({
                theory: schemePartSchema,
                lab: schemePartSchema.optional(),
            }),
        })).max(200),
        marks: z.array(z.object({
            id: z.string(),
            course_id: z.string(),
            part: z.enum(['theory', 'lab']),
            kind: z.enum(['assignment', 'quiz', 'mid', 'final']),
            label: z.string().nullable(),
            obtained: z.number().min(0).nullable(),
            max: z.number().positive(),
            sort_order: z.number().int().min(0),
        })).max(2000),
        previousSemesters: z.array(z.object({
            id: z.string(),
            name: z.string().trim().min(1).max(100),
            credits: z.number().positive(),
            sgpa: z.number().min(0).max(5),
        })).max(20),
        gradeScale: z.array(z.object({
            min_percent: z.number().min(0).max(100),
            grade_point: z.number().min(0).max(5),
            letter: z.string().trim().min(1).max(10),
        })).max(30).optional(),
    });

    const parsed = guestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid guest payload' }, 400);

    const g = parsed.data;
    // Guest grade scale gets the same server-side validation as
    // PUT /api/grade-scale; it used to replace the account scale
    // unchecked (duplicate percents, no 0% floor, non-monotonic).
    if (g.gradeScale && g.gradeScale.length > 0) {
        const scaleError = validateGradeScale(g.gradeScale);
        if (scaleError) return c.json({ error: scaleError }, 400);
    }
    const payloadError = validateGuestSyncPayload(g);
    if (payloadError) return c.json({ error: payloadError }, 400);
    for (const crs of g.courses) {
        const creditsError = validateCourseCredits(crs);
        if (creditsError) return c.json({ error: creditsError }, 400);
    }

    // Guest ids are client-made. If one already belongs to another
    // account, plain INSERT OR IGNORE would silently drop the
    // parent row and attach its children to the other student's
    // semester/course. Report the conflicting ids (they are the
    // caller's own guest ids) so the client can mint fresh ones
    // and re-sync; nothing is written on conflict.
    const foreignIds = async (table: string, ids: string[]): Promise<string[]> => {
        const found: string[] = [];
        for (let i = 0; i < ids.length; i += 400) {
            const chunk = ids.slice(i, i + 400);
            const rows = await c.env.gpa_db
                .prepare(`SELECT id FROM ${table} WHERE user_id <> ? AND id IN (${chunk.map(() => '?').join(',')})`)
                .bind(user.id, ...chunk)
                .all<{ id: string }>();
            found.push(...(rows.results ?? []).map((row) => row.id));
        }
        return found;
    };
    const findConflicts = async () => ({
        semesters: await foreignIds('semesters', g.semesters.map((s) => s.id)),
        courses: await foreignIds('courses', g.courses.map((crs) => crs.id)),
        marks: await foreignIds('marks', g.marks.map((m) => m.id)),
        previousSemesters: await foreignIds('previous_semesters', g.previousSemesters.map((ps) => ps.id)),
    });
    const conflictResponse = (conflicts: Awaited<ReturnType<typeof findConflicts>>) => c.json({
        error: 'Some guest items conflict with existing records. Please retry the sync.',
        code: 'guest_sync_conflict',
        conflicts,
    }, 409);
    const conflicts = await findConflicts();
    if (Object.values(conflicts).some((ids) => ids.length > 0)) {
        return conflictResponse(conflicts);
    }

    // Ownership-guarded upserts as the race backstop: a child row
    // only lands if its parent row is the caller's. Same-id rows
    // the caller already owns are UPDATED to the guest copy: the
    // student explicitly chose to merge this device's guest data,
    // so its newer edits win instead of being silently discarded
    // by insert-or-ignore (the old behaviour). Another account's
    // row with the same id is never touched (WHERE user_id guard
    // plus the conflict report above).
    const stmts: D1PreparedStatement[] = [];

    for (const s of g.semesters) {
        stmts.push(
            c.env.gpa_db
                .prepare(
                    `INSERT INTO semesters (id, user_id, name, sort_order) SELECT ?, ?, ?, ?
                     ON CONFLICT(id) DO UPDATE SET name = excluded.name,
                       sort_order = excluded.sort_order
                     WHERE semesters.user_id = excluded.user_id`,
                )
                .bind(s.id, user.id, s.name, s.sort_order),
        );
    }
    for (const crs of g.courses) {
        stmts.push(
            c.env.gpa_db
                .prepare(
                    `INSERT INTO courses (id, user_id, semester_id, code, name, credits, has_lab, theory_credits, lab_credits, scheme)
                     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                     WHERE EXISTS (SELECT 1 FROM semesters WHERE id = ? AND user_id = ?)
                     ON CONFLICT(id) DO UPDATE SET semester_id = excluded.semester_id,
                       code = excluded.code, name = excluded.name, credits = excluded.credits,
                       has_lab = excluded.has_lab, theory_credits = excluded.theory_credits,
                       lab_credits = excluded.lab_credits, scheme = excluded.scheme
                     WHERE courses.user_id = excluded.user_id`,
                )
                .bind(
                    crs.id,
                    user.id,
                    crs.semester_id,
                    crs.code ?? null,
                    crs.name,
                    crs.credits,
                    crs.has_lab ? 1 : 0,
                    crs.theory_credits,
                    crs.lab_credits,
                    JSON.stringify(crs.scheme),
                    crs.semester_id,
                    user.id,
                ),
        );
    }
    for (const m of g.marks) {
        stmts.push(
            c.env.gpa_db
                .prepare(
                    `INSERT INTO marks (id, user_id, course_id, part, kind, label, obtained, max, sort_order)
                     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
                     WHERE EXISTS (SELECT 1 FROM courses WHERE id = ? AND user_id = ?)
                     ON CONFLICT(id) DO UPDATE SET course_id = excluded.course_id,
                       part = excluded.part, kind = excluded.kind, label = excluded.label,
                       obtained = excluded.obtained, max = excluded.max,
                       sort_order = excluded.sort_order
                     WHERE marks.user_id = excluded.user_id`,
                )
                .bind(m.id, user.id, m.course_id, m.part, m.kind, m.label, m.obtained, m.max, m.sort_order,
                    m.course_id, user.id),
        );
    }
    for (const ps of g.previousSemesters) {
        stmts.push(
            c.env.gpa_db
                .prepare(
                    `INSERT INTO previous_semesters (id, user_id, name, credits, sgpa) SELECT ?, ?, ?, ?, ?
                     ON CONFLICT(id) DO UPDATE SET name = excluded.name,
                       credits = excluded.credits, sgpa = excluded.sgpa
                     WHERE previous_semesters.user_id = excluded.user_id`,
                )
                .bind(ps.id, user.id, ps.name, ps.credits, ps.sgpa),
        );
    }

    if (g.gradeScale && g.gradeScale.length > 0) {
        const isCustom =
            g.gradeScale.length !== DEFAULT_GRADE_SCALE.length ||
            g.gradeScale.some(
                (entry, i) =>
                    entry.min_percent !== DEFAULT_GRADE_SCALE[i].min_percent ||
                    entry.grade_point !== DEFAULT_GRADE_SCALE[i].grade_point ||
                    entry.letter !== DEFAULT_GRADE_SCALE[i].letter,
            );
        if (isCustom) {
            // Replace, not append: re-syncing used to duplicate the scale.
            stmts.push(
                c.env.gpa_db
                    .prepare('DELETE FROM grade_scale WHERE user_id = ?')
                    .bind(user.id),
            );
            for (const entry of g.gradeScale) {
                stmts.push(
                    c.env.gpa_db
                        .prepare('INSERT INTO grade_scale (id, user_id, min_percent, grade_point, letter) VALUES (?, ?, ?, ?, ?)')
                        .bind(crypto.randomUUID(), user.id, entry.min_percent, entry.grade_point, entry.letter),
                );
            }
        }
    }

    if (stmts.length > 0) {
        await c.env.gpa_db.batch(stmts);
    }

    // Race backstop: another account may have claimed these ids
    // between the check above and the batch — the guarded inserts
    // then skipped this caller's rows instead of attaching them
    // across accounts. Report the conflict (own rows that did
    // land are idempotent on the client's remapped re-sync)
    // instead of claiming a success that silently dropped data.
    const raced = await findConflicts();
    if (Object.values(raced).some((ids) => ids.length > 0)) {
        return conflictResponse(raced);
    }

    return c.json({ ok: true });
});

// ─── Export & Delete Account ───

// Complete account export (Round 4: was GPA-only). Every personal
// table from the account-deletion matrix in auth.ts, so "export my
// data" and "delete my data" cover the same ground. Secrets are
// never included: no password hash/salt, no session ids, no OTP
// codes, no MCP token hashes (metadata + hint only, like the AI
// access page), no CR screenshot keys. A section whose table does
// not exist yet (fresh database) is named in `unavailableSections`
// instead of silently exporting empty; any other read failure
// fails the whole export with an explicit error, so a download is
// never quietly incomplete.
academicRoutes.get('/api/export', async (c) => {
    const user = c.get('user');
    const db = c.env.gpa_db;
    const unavailableSections: string[] = [];
    const rows = async (section: string, sql: string, ...binds: unknown[]): Promise<any[]> => {
        try {
            const result = await db.prepare(sql).bind(...binds).all();
            return result.results ?? [];
        } catch (error) {
            if (/no such table/i.test(error instanceof Error ? error.message : '')) {
                unavailableSections.push(section);
                return [];
            }
            throw error;
        }
    };
    const email = (user.email ?? '').toLowerCase();
    const [
        semesters, courses, marks, gradeScale, previousSemesters,
        preferencesRow, hiddenCourses, removedCourses,
        tasks, taskTags, taskDone, studyPlans, studyPlanItems,
        savedPapers, routineOverrides, messages,
        mcpTokens, crApplications, crPermissions,
        mcpActivity, makeupClasses, classExceptions,
    ] = await Promise.all([
        rows('semesters', 'SELECT * FROM semesters WHERE user_id = ?', user.id),
        rows('courses', 'SELECT * FROM courses WHERE user_id = ?', user.id),
        rows('marks', 'SELECT * FROM marks WHERE user_id = ?', user.id),
        rows('gradeScale', 'SELECT * FROM grade_scale WHERE user_id = ?', user.id),
        rows('previousSemesters', 'SELECT * FROM previous_semesters WHERE user_id = ?', user.id),
        rows('preferences', 'SELECT prefs_json, updated_at, version FROM user_preferences WHERE user_id = ?', user.id),
        rows('hiddenCourses', 'SELECT course_code FROM user_hidden_courses WHERE user_id = ? ORDER BY course_code', user.id),
        rows('removedCourses', 'SELECT course_code FROM user_removed_courses WHERE user_id = ? ORDER BY course_code', user.id),
        // Own personal tasks plus section deadlines this account
        // created as CR (shared section content by other CRs is
        // the section's data, not this account's export).
        rows('tasks', 'SELECT * FROM tasks WHERE created_by = ? ORDER BY due_at', user.id),
        rows('taskTags', 'SELECT * FROM task_tags WHERE created_by = ?', user.id),
        rows('taskDone', 'SELECT task_id, done_at FROM task_done WHERE user_id = ?', user.id),
        rows('studyPlans', 'SELECT * FROM study_plans WHERE user_id = ?', user.id),
        rows('studyPlanItems', 
            `SELECT i.* FROM study_plan_items i
             JOIN study_plans p ON p.id = i.plan_id WHERE p.user_id = ?`,
            user.id,
        ),
        rows('savedPapers', 
            `SELECT s.paper_id, s.created_at, p.course_code, p.term, p.type, p.title
             FROM user_saved_papers s LEFT JOIN papers p ON p.id = s.paper_id
             WHERE s.user_id = ? ORDER BY s.created_at DESC`,
            user.id,
        ),
        rows('routineOverrides', 'SELECT * FROM user_routine_overrides WHERE user_id = ?', user.id),
        rows('messages', 
            // Signed-out contact messages with this account's email
            // are this student's too (deletion removes them by email).
            'SELECT id, name, email, message, created_at FROM messages WHERE user_id = ? OR LOWER(email) = ?',
            user.id, email,
        ),
        rows('mcpTokens', 
            `SELECT id, name, token_hint, scopes_json, expires_at,
                    last_used_at, revoked_at, created_at
             FROM mcp_tokens WHERE user_id = ? ORDER BY created_at DESC`,
            user.id,
        ),
        rows('crApplications', 
            `SELECT id, program, semester, section, message, status, created_at
             FROM cr_applications WHERE user_id = ? OR LOWER(email) = ?`,
            user.id, email,
        ),
        rows('crPermissions', 
            `SELECT program, semester, section, created_at FROM cr_permissions
             WHERE user_id = ? OR LOWER(email) = ?`,
            user.id, email,
        ),
        // AI-access activity (no token secret) and CR-created
        // shared items: makeup classes + class exceptions this
        // account created for its section.
        rows('mcpActivity',
            `SELECT token_id, tool, ok, detail, created_at FROM mcp_activity
             WHERE user_id = ? ORDER BY created_at DESC`,
            user.id,
        ),
        rows('makeupClasses', 'SELECT * FROM makeup_classes WHERE created_by = ?', user.id),
        rows('classExceptions', 'SELECT * FROM class_exceptions WHERE created_by = ?', user.id),
    ]);

    let preferences: unknown = null;
    if (preferencesRow[0]?.prefs_json) {
        try { preferences = JSON.parse(preferencesRow[0].prefs_json); }
        catch { unavailableSections.push('preferences'); }
    }

    return c.json({
        exportedAt: new Date().toISOString(),
        exportVersion: 3,
        user,
        semesters,
        courses,
        marks,
        gradeScale,
        previousSemesters,
        preferences,
        hiddenCourses: hiddenCourses.map((row) => row.course_code),
        removedCourses: removedCourses.map((row) => row.course_code),
        tasks,
        taskTags,
        taskDone,
        studyPlans,
        studyPlanItems,
        savedPapers,
        routineOverrides,
        messages,
        mcpTokens: mcpTokens.map((row) => ({
            ...row,
            scopes: (() => {
                try { return JSON.parse(row.scopes_json || '[]'); } catch { return []; }
            })(),
            scopes_json: undefined,
        })),
        crApplications,
        crPermissions,
        mcpActivity,
        makeupClasses,
        classExceptions,
        unavailableSections,
        excluded: [
            'password hash and salt', 'session ids', 'one-time codes',
            'AI access token secrets (hashes)', 'CR verification screenshots',
        ],
    });
});

