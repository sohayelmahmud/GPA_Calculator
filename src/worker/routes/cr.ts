import { Hono } from 'hono';
import type { AppContext } from '../types';
import { canonSection, ensureCrTables, getCrSections, isAppointed, isOwner } from '../cr.ts';
import { CUI_BCS_COURSES } from '../../shared/cuiCourses.ts';
import { searchCourses, type SearchableCourse } from '../../shared/courseSearch.ts';
import { isValidDateString, parseClassExceptionFields, selectBulkSlots } from '../../shared/classExceptions.ts';
import { ensureTeacherTables, resolveTeacher } from '../utils/teachers.ts';

export const crRoutes = new Hono<AppContext>();

const norm = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DAY_NAMES: Record<string, string> = {
    Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday',
    Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday',
};

type Target = { program: string; semester: number; section: string | null };

function parseTarget(body: any): Target | null {
    const program = norm(body?.program)?.toUpperCase();
    const semester = Number(body?.semester);
    if (!program || !/^[A-Z0-9_-]+$/.test(program)) return null;
    if (!Number.isInteger(semester) || semester <= 0 || semester > 12) return null;
    const section = norm(body?.section)?.toUpperCase() ?? null;
    if (section && !/^[A-Z0-9_-]+$/.test(section)) return null;
    return { program, semester, section };
}

function sectionShort(target: Target): string {
    return `${target.program}-${canonSection(target.section, target.semester)}`;
}

// Stored routine_slots.section form: keep the caller's spelling
// (profile form, e.g. "B") so legacy section choices do not split
// into "B" and "2B" duplicates; single-section programmes store null.
function storedSection(target: Target): string | null {
    return canonSection(target.section, target.semester) === String(target.semester)
        ? null
        : target.section;
}

async function authorize(c: any, target: Target): Promise<boolean> {
    if (isOwner(c)) return true;
    return isAppointed(await getCrSections(c), target.program, target.semester, target.section);
}

// Durable per-section row caps (Round 4). A real section has tens
// of weekly slots and a handful of exams; these bounds only stop a
// runaway client or a compromised CR account filling the tables
// every student reads. Section deadlines/tags are capped in
// tasks.ts; CR applications are rate-limited in rateLimit.ts.
export const MAX_SECTION_SLOTS = 300;
export const MAX_SECTION_EXAMS = 200;
export const MAX_SECTION_MAKEUP = 500;
export const MAX_SECTION_EXCEPTIONS = 1000;

async function sectionRowCount(
    c: any, table: string, target: Target,
): Promise<number> {
    // Makeup/exceptions store the canonical section ("2B"), slots
    // keep the caller's spelling ("B") or null for single-section
    // programmes: count every spelling of this section.
    const canon = canonSection(target.section, target.semester);
    const variants = [...new Set(
        [target.section, canon, canon?.replace(/^\d+/, '')].filter(Boolean),
    )] as string[];
    const marks = variants.map(() => '?').join(',');
    const row = await c.env.gpa_db
        .prepare(
            `SELECT COUNT(*) AS n FROM ${table}
             WHERE UPPER(program) = ? AND semester = ?
               AND (${variants.length ? `UPPER(section) IN (${marks}) OR ` : ''}section IS NULL)`,
        )
        .bind(target.program, target.semester, ...variants)
        .first()
        .catch(() => null);
    return Number(row?.n ?? 0);
}
const capError = (what: string) => ({
    error: `This section already has the maximum number of ${what}. Delete old ones first.`,
});

async function presetCourse(c: any, code: string) {
    const row = await c.env.gpa_db
        .prepare('SELECT code, name, credits FROM preset_courses WHERE UPPER(code) = ?')
        .bind(code)
        .first()
        .catch(() => null);
    if (row) return { code: String(row.code).toUpperCase(), name: row.name as string, credits: Number(row.credits) || 0 };
    const catalogue = CUI_BCS_COURSES.find((course) => course.code.toUpperCase() === code);
    return catalogue ? { code, name: catalogue.name, credits: catalogue.credits } : null;
}

const validTime = (v: unknown): v is string =>
    typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

function parseSlotBody(body: any) {
    const target = parseTarget(body);
    const courseCode = norm(body?.courseCode ?? body?.course_code)?.toUpperCase();
    const dayRaw = norm(body?.day ?? body?.day_of_week);
    const day = dayRaw ? DAYS.find((d) => d.toLowerCase() === dayRaw.slice(0, 3).toLowerCase()) : undefined;
    const start = body?.start ?? body?.start_time ?? body?.from;
    const end = body?.end ?? body?.end_time ?? body?.to;
    const typeRaw = norm(body?.type ?? body?.slot_type)?.toLowerCase();
    const type = typeRaw?.includes('lab') ? 'Lab' : typeRaw?.includes('hybrid') ? 'Hybrid' : typeRaw ? 'Lecture' : null;
    if (!target || !courseCode || !/^[A-Z0-9_-]+$/.test(courseCode) || !type) return null;
    // Hybrid: day/time/room optional — preserve whatever was
    // given, empty stored as '' (columns are NOT NULL). A given
    // time needs both start and end, valid, end after start.
    const hybrid = type === 'Hybrid';
    if (hybrid) {
        if (dayRaw && !day) return null;
        const hasStart = Boolean(norm(start));
        const hasEnd = Boolean(norm(end));
        if (hasStart !== hasEnd) return null;
        if (hasStart && (!validTime(start) || !validTime(end) || (end as string) <= (start as string))) return null;
    } else if (!day || !validTime(start) || !validTime(end) || end <= start) {
        return null;
    }
    return {
        target,
        courseCode,
        day: day ?? '',
        start: norm(start) ?? '',
        end: norm(end) ?? '',
        type,
        room: norm(body?.room)?.slice(0, 60) ?? '',
        teacher: norm(body?.teacher ?? body?.teacher_name)?.slice(0, 120) ?? '',
        teacherId: Number.isInteger(Number(body?.teacherId)) && Number(body?.teacherId) > 0 ? Number(body.teacherId) : null,
    };
}

// When an imported routine term is live, the schedule is served from
// routine_options/routine_option_slots, so CR slot writes mirror
// there (same slot id) or they would be invisible. In legacy mode
// there are no options and the mirror is skipped entirely.
async function activeOptionTerm(c: any): Promise<string | null> {
    try {
        const term = await c.env.gpa_db
            .prepare('SELECT name FROM routine_terms WHERE is_active = 1 LIMIT 1')
            .first();
        if (!term) return null;
        const count = await c.env.gpa_db
            .prepare('SELECT COUNT(*) AS n FROM routine_options WHERE term = ?')
            .bind(term.name)
            .first();
        return count && Number(count.n) > 0 ? String(term.name) : null;
    } catch (error) {
        // Missing tables = legacy mode, no mirror needed. Any other
        // failure must not silently skip the mirror and report a
        // success students cannot see.
        if (/no such table/i.test(error instanceof Error ? error.message : '')) return null;
        throw error;
    }
}

async function refreshOptionCount(c: any, optionId: string) {
    const row = await c.env.gpa_db
        .prepare('SELECT COUNT(*) AS n FROM routine_option_slots WHERE option_id = ?')
        .bind(optionId)
        .first();
    const n = Number(row?.n ?? 0);
    if (n === 0) {
        await c.env.gpa_db.prepare('DELETE FROM routine_options WHERE id = ?').bind(optionId).run();
    } else {
        await c.env.gpa_db
            .prepare('UPDATE routine_options SET weekly_slot_count = ? WHERE id = ?')
            .bind(n, optionId)
            .run();
    }
}

async function mirrorSlot(c: any, slotId: string, slot: NonNullable<ReturnType<typeof parseSlotBody>>) {
    const term = await activeOptionTerm(c);
    if (!term) return;
    const short = sectionShort(slot.target);
    const course = await presetCourse(c, slot.courseCode);
    let option = await c.env.gpa_db
        .prepare(
            `SELECT id FROM routine_options
             WHERE term = ? AND UPPER(program) = ? AND semester_no = ?
               AND UPPER(section_short) = ? AND UPPER(course_code) = ?`,
        )
        .bind(term, slot.target.program, slot.target.semester, short, slot.courseCode)
        .first();
    if (!option) {
        // Deterministic option id: parallel mirrors / retries for
        // the same section+course converge on one routine_options
        // row instead of each inserting a duplicate class option.
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
            `routine-option:${term}:${slot.target.program}:${slot.target.semester}:${short}:${slot.courseCode}`));
        const id = 'opt-' + [...new Uint8Array(digest)]
            .map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
        await c.env.gpa_db
            .prepare(
                `INSERT OR IGNORE INTO routine_options
                 (id, term, course_code, course_title, credit_hours, section_short,
                  program, semester_no, theory_instructor, lab_instructor, weekly_slot_count)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            )
            .bind(
                id, term, slot.courseCode, course?.name ?? slot.courseCode,
                String(course?.credits ?? 0), short, slot.target.program,
                slot.target.semester,
                slot.type === 'Lab' ? '' : slot.teacher,
                slot.type === 'Lab' ? slot.teacher : '',
            )
            .run();
        option = await c.env.gpa_db
            .prepare(
                `SELECT id FROM routine_options
                 WHERE term = ? AND UPPER(program) = ? AND semester_no = ?
                   AND UPPER(section_short) = ? AND UPPER(course_code) = ?`,
            )
            .bind(term, slot.target.program, slot.target.semester, short, slot.courseCode)
            .first() ?? { id };
    }
    const previous = await c.env.gpa_db
        .prepare('SELECT option_id FROM routine_option_slots WHERE id = ?')
        .bind(slotId)
        .first();
    const orderRow = await c.env.gpa_db
        .prepare('SELECT COALESCE(MAX(slot_order), 0) + 1 AS n FROM routine_option_slots WHERE option_id = ?')
        .bind(option.id)
        .first();
    await c.env.gpa_db
        .prepare(
            `INSERT INTO routine_option_slots (id, option_id, slot_order, day, from_time, to_time, slot_type, room)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET option_id = excluded.option_id,
               day = excluded.day, from_time = excluded.from_time,
               to_time = excluded.to_time, slot_type = excluded.slot_type,
               room = excluded.room`,
        )
        .bind(slotId, option.id, Number(orderRow?.n ?? 1), DAY_NAMES[slot.day] ?? '', slot.start, slot.end, slot.type, slot.room)
        .run();
    if (slot.teacher) {
        await c.env.gpa_db
            .prepare(
                slot.type === 'Lab'
                    ? 'UPDATE routine_options SET lab_instructor = ? WHERE id = ?'
                    : 'UPDATE routine_options SET theory_instructor = ? WHERE id = ?',
            )
            .bind(slot.teacher, option.id)
            .run();
    }
    await refreshOptionCount(c, option.id);
    if (previous && previous.option_id !== option.id) {
        await refreshOptionCount(c, previous.option_id);
    }
}

// Course search for the CR timetable/exam forms: preset_courses is
// the catalogue (searched by code, name and aliases, so "oop" finds
// CSC241). Courses already used by timetable slots / exam rows but
// missing from preset_courses (e.g. MTH092) stay selectable as a
// fallback so existing entries remain editable; preset rows always
// win on name/aliases. Signed-in only (requireAuth covers this path).
crRoutes.get('/api/studenthub/courses', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const q = (c.req.query('q') ?? '').trim().slice(0, 60);
    const db = c.env.gpa_db;
    const rows = async <T,>(sql: string): Promise<T[]> => {
        try {
            const result = await db.prepare(sql).all<T>();
            return result.results ?? [];
        } catch {
            return [];
        }
    };
    const [presetRows, slotRows, examRows] = await Promise.all([
        rows<{ code: string; name: string; aliases: string | null }>(
            'SELECT code, name, aliases FROM preset_courses WHERE approved = 1 ORDER BY code ASC',
        ),
        rows<{ code: string }>(
            'SELECT DISTINCT course_code AS code FROM routine_slots WHERE course_code IS NOT NULL',
        ),
        rows<{ code: string; name: string | null }>(
            'SELECT DISTINCT course_code AS code, course_title AS name FROM exam_slots WHERE course_code IS NOT NULL',
        ),
    ]);
    const byCode = new Map<string, SearchableCourse>();
    const add = (course: SearchableCourse) => {
        const code = course.code?.trim().toUpperCase();
        if (code) byCode.set(code, { ...course, code });
    };
    for (const course of CUI_BCS_COURSES) add(course);
    for (const row of slotRows) if (!byCode.has(row.code.trim().toUpperCase())) add({ code: row.code, name: row.code.trim().toUpperCase() });
    for (const row of examRows) {
        const code = row.code.trim().toUpperCase();
        const existing = byCode.get(code);
        if (!existing || (row.name?.trim() && existing.name === code)) {
            add({ code, name: row.name?.trim() || code });
        }
    }
    for (const row of presetRows) {
        let aliases: string[] = [];
        try {
            const parsed: unknown = row.aliases ? JSON.parse(row.aliases) : [];
            if (Array.isArray(parsed)) aliases = parsed.filter((a): a is string => typeof a === 'string');
        } catch { /* keep empty aliases */ }
        add({ code: row.code, name: row.name, aliases });
    }
    const courses = searchCourses([...byCode.values()], q, q ? 30 : 50)
        .map((course) => ({ code: course.code, name: course.name, aliases: course.aliases ?? [] }));
    return c.json({ courses });
});

crRoutes.get('/api/studenthub/cr/status', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureCrTables(c.env.gpa_db);
    const [crSections, application] = await Promise.all([
        getCrSections(c),
        c.env.gpa_db
            .prepare(
                `SELECT program, semester, section, message, status, created_at
                 FROM cr_applications WHERE user_id = ? AND status = 'pending'
                 ORDER BY id DESC LIMIT 1`,
            )
            .bind(user.id)
            .first<any>()
            .catch(() => null),
    ]);
    return c.json({
        crSections,
        isOwner: isOwner(c),
        application: application
            ? {
                program: application.program,
                semester: Number(application.semester),
                section: canonSection(application.section, Number(application.semester)),
                message: application.message ?? null,
                status: application.status,
                createdAt: application.created_at,
            }
            : null,
    });
});

crRoutes.post('/api/studenthub/cr/apply', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureCrTables(c.env.gpa_db);
    // Multipart: message + 1-3 verification screenshots.
    const form = await c.req.formData().catch(() => null);
    if (!form) return c.json({ error: 'Upload 1-3 verification screenshots.' }, 400);
    const body = { message: form.get('message') };
    const files = form.getAll('screenshots').filter((f): f is File => f instanceof File);
    if (files.length < 1 || files.length > 3) {
        return c.json({ error: 'Upload 1-3 verification screenshots.' }, 400);
    }
    if (!c.env.PAPERS) return c.json({ error: 'Screenshot storage is not available right now.' }, 503);
    const shots: { bytes: ArrayBuffer; ext: string; type: string }[] = [];
    for (const file of files) {
        if (file.size === 0 || file.size > 2 * 1024 * 1024) {
            return c.json({ error: 'Each screenshot must be under 2 MB.' }, 400);
        }
        const bytes = await file.arrayBuffer();
        const head = new Uint8Array(bytes.slice(0, 12));
        const isJpeg = head[0] === 0xff && head[1] === 0xd8;
        const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
        const isWebp = String.fromCharCode(...head.slice(0, 4)) === 'RIFF'
            && String.fromCharCode(...head.slice(8, 12)) === 'WEBP';
        const isGif = String.fromCharCode(...head.slice(0, 3)) === 'GIF';
        if (!isJpeg && !isPng && !isWebp && !isGif) {
            return c.json({ error: 'Screenshots must be images (JPG, PNG, WebP or GIF).' }, 400);
        }
        shots.push({
            bytes,
            ext: isJpeg ? 'jpg' : isPng ? 'png' : isWebp ? 'webp' : 'gif',
            type: isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : 'image/gif',
        });
    }
    const program = norm(user.program)?.toUpperCase();
    const semester = Number(user.semester);
    if (!program || !Number.isInteger(semester) || semester <= 0) {
        return c.json({ error: 'Set your program, semester and section first.' }, 400);
    }
    let section = norm(user.section)?.toUpperCase() ?? null;
    if (!section) {
        // Null section is only fine for a single-section programme.
        // If several sections are known for this program/semester the
        // user has not chosen one yet.
        const known = new Set<string>();
        for (const sql of [
            `SELECT section FROM program_sections WHERE UPPER(program) = ? AND semester = ?`,
            `SELECT section_code AS section FROM routine_sections WHERE UPPER(program) = ? AND semester_no = ?`,
            `SELECT DISTINCT section FROM routine_slots WHERE UPPER(program) = ? AND semester = ? AND section IS NOT NULL`,
        ]) {
            try {
                const rows = await c.env.gpa_db.prepare(sql).bind(program, semester).all();
                for (const row of rows.results as any[]) {
                    const canon = canonSection(row.section, semester);
                    if (canon) known.add(canon);
                }
            } catch { /* table may not exist yet */ }
        }
        if (known.size > 1) {
            return c.json({ error: 'Set your section first.' }, 400);
        }
        section = known.size === 1 ? [...known][0] : String(semester);
    }
    const target: Target = { program, semester, section };
    if (isAppointed(await getCrSections(c), program, semester, section)) {
        return c.json({ error: 'You are already CR of this section.' }, 409);
    }
    const pending = await c.env.gpa_db
        .prepare(
            `SELECT id, program, semester, section FROM cr_applications
             WHERE user_id = ? AND status = 'pending'`,
        )
        .bind(user.id)
        .all();
    const duplicate = (pending.results as any[]).some(
        (row) =>
            String(row.program).toUpperCase() === program
            && Number(row.semester) === semester
            && canonSection(row.section, semester) === canonSection(section, semester),
    );
    if (duplicate) return c.json({ error: 'Your CR application is already pending.' }, 409);
    const inserted = await c.env.gpa_db
        .prepare(
            `INSERT INTO cr_applications (user_id, email, name, program, semester, section, message, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .bind(
            user.id, user.email ?? null, user.name ?? null, program, semester,
            canonSection(section, semester), norm(body?.message)?.slice(0, 500) ?? null,
            new Date().toISOString(),
        )
        .run();
    const appId = inserted.meta.last_row_id;
    const keys = shots.map((shot, i) => `cr-verify/${appId}/${i}.${shot.ext}`);
    try {
        for (let i = 0; i < shots.length; i++) {
            await c.env.PAPERS.put(keys[i], shots[i].bytes, {
                metadata: { contentType: shots[i].type },
            });
        }
        await c.env.gpa_db
            .prepare('UPDATE cr_applications SET screenshots = ? WHERE id = ?')
            .bind(JSON.stringify(keys), appId)
            .run();
    } catch {
        // No orphan application without its screenshots.
        await Promise.all(keys.map((k) => c.env.PAPERS!.delete(k).catch(() => {})));
        await c.env.gpa_db.prepare('DELETE FROM cr_applications WHERE id = ?').bind(appId).run().catch(() => {});
        return c.json({ error: 'Could not save screenshots. Try again.' }, 502);
    }
    return c.json({ ok: true, section: sectionShort(target) }, 201);
});

// Section slots exactly as the CR timetable page lists them
// (imported-term rows first, legacy duplicates dropped). Bulk
// class changes reuse this so a whole-day mark touches the same
// classes the CR sees.
async function loadSectionSlots(c: any, target: Target) {
    const canon = canonSection(target.section, target.semester);
    const variants = [...new Set([target.section, canon, canon?.replace(/^\d+/, '')].filter(Boolean))] as string[];
    const marks = variants.map(() => '?').join(',');
    const single = canon === String(target.semester);
    const legacy = await c.env.gpa_db
        .prepare(
            `SELECT s.id, s.program, s.semester, s.section, s.course_code, s.day_of_week,
                    s.start_time, s.end_time, s.room, s.teacher_name, s.slot_type,
                    p.name AS course_name
             FROM routine_slots s
             LEFT JOIN preset_courses p ON UPPER(p.code) = UPPER(s.course_code)
             WHERE UPPER(s.program) = ? AND s.semester = ?
               AND (${variants.length ? `UPPER(s.section) IN (${marks})` : '0'}${single ? ' OR s.section IS NULL' : ''})
             ORDER BY s.course_code, s.day_of_week, s.start_time`,
        )
        .bind(target.program, target.semester, ...variants)
        .all()
        .catch(() => ({ results: [] as any[] }));
    const slots = new Map<string, any>();
    const tuples = new Set<string>();
    const tupleOf = (s: any) =>
        [s.course_code, s.day_of_week, s.start_time, s.end_time, s.slot_type].join('|').toUpperCase();
    // Imported-term slots first: those are what students see, so an
    // identical legacy copy must not shadow the editable row.
    const term = await activeOptionTerm(c);
    if (term) {
        const imported = await c.env.gpa_db
            .prepare(
                `SELECT s.id, o.program, o.semester_no AS semester, o.course_code,
                        s.day, s.from_time, s.to_time, s.room, s.slot_type,
                        o.theory_instructor, o.lab_instructor, p.name AS course_name,
                        o.course_title
                 FROM routine_option_slots s
                 JOIN routine_options o ON o.id = s.option_id
                 LEFT JOIN preset_courses p ON UPPER(p.code) = UPPER(o.course_code)
                 WHERE o.term = ? AND UPPER(o.program) = ? AND o.semester_no = ?
                   AND UPPER(o.section_short) = ?
                 ORDER BY o.course_code, s.day, s.from_time`,
            )
            .bind(term, target.program, target.semester, sectionShort(target))
            .all()
            .catch(() => ({ results: [] as any[] }));
        for (const row of imported.results as any[]) {
            const slot = {
                id: String(row.id),
                program: target.program,
                semester: target.semester,
                section: target.section,
                courseCode: String(row.course_code ?? '').toUpperCase(),
                courseName: row.course_name ?? row.course_title ?? row.course_code ?? '',
                day: String(row.day ?? '').slice(0, 3),
                start: String(row.from_time ?? ''),
                end: String(row.to_time ?? ''),
                room: row.room ?? '',
                teacher: (String(row.slot_type).toLowerCase().includes('lab')
                    ? row.lab_instructor || row.theory_instructor
                    : row.theory_instructor) ?? '',
                type: String(row.slot_type ?? '').toLowerCase().includes('lab') ? 'Lab' : String(row.slot_type ?? '').toLowerCase().includes('hybrid') ? 'Hybrid' : 'Lecture',
            };
            slots.set(slot.id, slot);
            tuples.add(tupleOf({
                course_code: slot.courseCode, day_of_week: slot.day,
                start_time: slot.start, end_time: slot.end, slot_type: slot.type,
            }));
        }
    }
    for (const row of legacy.results as any[]) {
        const slot = {
            id: String(row.id),
            program: target.program,
            semester: target.semester,
            section: row.section ?? target.section,
            courseCode: String(row.course_code ?? '').toUpperCase(),
            courseName: row.course_name ?? row.course_code ?? '',
            day: String(row.day_of_week ?? '').slice(0, 3),
            start: String(row.start_time ?? ''),
            end: String(row.end_time ?? ''),
            room: row.room ?? '',
            teacher: row.teacher_name ?? '',
            type: String(row.slot_type ?? '').toLowerCase().includes('lab') ? 'Lab' : String(row.slot_type ?? '').toLowerCase().includes('hybrid') ? 'Hybrid' : 'Lecture',
        };
        if (slots.has(slot.id)) continue;
        const tuple = tupleOf({
            course_code: slot.courseCode, day_of_week: slot.day,
            start_time: slot.start, end_time: slot.end, slot_type: slot.type,
        });
        if (term && tuples.has(tuple)) continue;
        slots.set(slot.id, slot);
        tuples.add(tuple);
    }
    // No-day (hybrid) slots sort after Saturday, not before Monday.
    const dayOrder = (d: string) => {
        const index = DAYS.indexOf(d as (typeof DAYS)[number]);
        return index === -1 ? DAYS.length : index;
    };
    return [...slots.values()].sort(
        (a, b) => dayOrder(a.day) - dayOrder(b.day) || a.start.localeCompare(b.start),
    );
}


// Teacher picker for CR timetable form: course-linked teachers
// first (search ranking), then the rest by name.
crRoutes.get('/api/studenthub/cr/teachers', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureTeacherTables(c.env.gpa_db);
    const course = (c.req.query('course') ?? '').toUpperCase();
    const q = (c.req.query('q') ?? '').trim();
    const rows = await c.env.gpa_db.prepare(
        `SELECT t.id, t.name, t.designation,
                EXISTS (SELECT 1 FROM teacher_courses tc
                        WHERE tc.teacher_id = t.id AND UPPER(tc.course_code) = ?) AS linked
         FROM teachers t
         WHERE (? = '' OR LOWER(t.name) LIKE '%' || LOWER(?) || '%')
         ORDER BY linked DESC, t.name LIMIT 50`,
    ).bind(course, q, q).all();
    return c.json({ teachers: (rows.results ?? []).map((r: any) => ({
        id: r.id, name: r.name, designation: r.designation ?? null, linked: Boolean(r.linked),
    })) });
});

// Teacher info: all courses from the link table plus this
// semester's schedule from timetable slots.
crRoutes.get('/api/teachers/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    await ensureTeacherTables(c.env.gpa_db);
    const id = Number(c.req.param('id'));
    const teacher = await c.env.gpa_db.prepare(
        'SELECT id, name, designation, email, office_room, department_id FROM teachers WHERE id = ?',
    ).bind(id).first<any>();
    if (!teacher) return c.json({ error: 'Not found' }, 404);
    const courses = await c.env.gpa_db.prepare(
        `SELECT tc.course_code AS code, p.name AS name FROM teacher_courses tc
         LEFT JOIN preset_courses p ON UPPER(p.code) = UPPER(tc.course_code)
         WHERE tc.teacher_id = ? ORDER BY tc.course_code`,
    ).bind(id).all().catch(() => ({ results: [] as any[] }));
    const schedule = await c.env.gpa_db.prepare(
        `SELECT program, semester, section, course_code, day_of_week, start_time, end_time, room, slot_type
         FROM routine_slots WHERE teacher_id = ? OR LOWER(teacher_name) = LOWER(?)
         ORDER BY day_of_week, start_time`,
    ).bind(id, teacher.name).all().catch(() => ({ results: [] as any[] }));
    return c.json({
        teacher: { id: teacher.id, name: teacher.name, designation: teacher.designation ?? null, email: teacher.email ?? null, officeRoom: teacher.office_room ?? null },
        courses: (courses.results ?? []).map((r: any) => ({ code: r.code, name: r.name ?? r.code })),
        schedule: (schedule.results ?? []).map((r: any) => ({
            program: r.program, semester: r.semester, section: r.section, courseCode: r.course_code,
            day: r.day_of_week, start: r.start_time, end: r.end_time, room: r.room, type: r.slot_type,
        })),
    });
});

crRoutes.get('/api/studenthub/cr/slots', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const target = parseTarget({
        program: c.req.query('program'),
        semester: c.req.query('semester'),
        section: c.req.query('section'),
    });
    if (!target) return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    if (!(await authorize(c, target))) return c.json({ error: 'Forbidden' }, 403);
    return c.json({ slots: await loadSectionSlots(c, target) });
});

crRoutes.post('/api/studenthub/cr/slots', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json().catch(() => ({}));
    const slot = parseSlotBody(body);
    if (!slot) return c.json({ error: 'Course, day and valid start/end times are required.' }, 400);
    if (!(await authorize(c, slot.target))) return c.json({ error: 'Forbidden' }, 403);
    if (!(await presetCourse(c, slot.courseCode))) {
        const known = await c.env.gpa_db
            .prepare('SELECT id FROM routine_slots WHERE UPPER(course_code) = ? LIMIT 1')
            .bind(slot.courseCode)
            .first()
            .catch(() => null);
        if (!known) return c.json({ error: 'Unknown course code.' }, 400);
    }
    const resolved = await resolveTeacher(c.env.gpa_db, slot.teacher, slot.courseCode, slot.teacherId);
    if (!resolved.ok) return c.json({ error: 'Which teacher is this? Pick one.', code: 'teacher_ambiguous', candidates: resolved.candidates }, 409);
    // Idempotent create: a retry after mirror_failed (or a lost
    // response) must not duplicate the class. The client may send
    // a stable `id` (reused on retry); without one, an exact-tuple
    // match in the same section is the same class and is returned
    // as-is. Either way the mirror below re-runs on the same id,
    // which is itself an upsert.
    const clientId = typeof body?.id === 'string' && /^[A-Za-z0-9._:-]{8,128}$/.test(body.id.trim())
        ? body.id.trim() : null;
    let id = clientId ?? crypto.randomUUID();
    let deduped = false;
    const existingSlot = await c.env.gpa_db
        .prepare(
            `SELECT id FROM routine_slots
             WHERE id = ?
                OR (UPPER(program) = ? AND semester = ?
                    AND COALESCE(UPPER(section), '') = COALESCE(UPPER(?), '')
                    AND UPPER(course_code) = ? AND day_of_week = ?
                    AND start_time = ? AND end_time = ?
                    AND COALESCE(slot_type, '') = ?
                    AND COALESCE(room, '') = ? AND COALESCE(teacher_name, '') = ?)
             LIMIT 1`,
        )
        .bind(
            id, slot.target.program, slot.target.semester, storedSection(slot.target),
            slot.courseCode, slot.day, slot.start, slot.end, slot.type, slot.room, slot.teacher,
        )
        .first()
        .catch(() => null);
    if (existingSlot) {
        id = String(existingSlot.id);
        deduped = true;
    } else {
        // Atomic cap: count checked inside the insert statement,
        // across every spelling of the section ('B' / '2B' / null).
        const canon = canonSection(slot.target.section, slot.target.semester);
        const variants = [...new Set(
            [slot.target.section, canon, canon?.replace(/^\d+/, '')].filter(Boolean),
        )] as string[];
        const variantMarks = variants.map(() => '?').join(',');
        const inserted = await c.env.gpa_db
            .prepare(
                `INSERT INTO routine_slots
                 (id, program, semester, section, course_code, day_of_week, start_time, end_time, room, teacher_name, slot_type, teacher_id)
                 SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                 WHERE (SELECT COUNT(*) FROM routine_slots
                        WHERE UPPER(program) = ? AND semester = ?
                          AND (${variants.length ? `UPPER(section) IN (${variantMarks}) OR ` : ''}section IS NULL)) < ${MAX_SECTION_SLOTS}
                 ON CONFLICT(id) DO NOTHING`,
            )
            .bind(
                id, slot.target.program, slot.target.semester, storedSection(slot.target),
                slot.courseCode, slot.day, slot.start, slot.end, slot.room, slot.teacher, slot.type, resolved.teacherId,
                slot.target.program, slot.target.semester,
                ...variants.map((v) => v.toUpperCase()),
            )
            .run();
        if (!inserted.meta.changes) {
            const raced = await c.env.gpa_db
                .prepare('SELECT id FROM routine_slots WHERE id = ?').bind(id).first().catch(() => null);
            if (!raced) return c.json(capError('timetable classes'), 409);
            deduped = true;
        }
    }
    try {
        await mirrorSlot(c, id, slot);
    } catch (error) {
        // The legacy row exists but students on the imported term
        // cannot see it yet. Say so (with the id, so the client can
        // retry the same slot via PUT) instead of false success.
        console.error('cr slot mirror failed', error);
        return c.json({
            error: 'Class saved but could not be published to the timetable. Please retry.',
            code: 'mirror_failed', id,
        }, 502);
    }
    return c.json({ ok: true, id, deduped }, deduped ? 200 : 201);
});

async function loadSlot(c: any, id: string) {
    const legacy = await c.env.gpa_db
        .prepare('SELECT * FROM routine_slots WHERE id = ?')
        .bind(id)
        .first()
        .catch(() => null);
    if (legacy) {
        return {
            legacy: true,
            target: {
                program: String(legacy.program).toUpperCase(),
                semester: Number(legacy.semester),
                section: legacy.section ?? null,
            } as Target,
        };
    }
    const imported = await c.env.gpa_db
        .prepare(
            `SELECT o.program, o.semester_no, o.section_short
             FROM routine_option_slots s JOIN routine_options o ON o.id = s.option_id
             WHERE s.id = ?`,
        )
        .bind(id)
        .first()
        .catch(() => null);
    if (!imported) return null;
    const program = String(imported.program).toUpperCase();
    const semester = Number(imported.semester_no);
    const short = String(imported.section_short).toUpperCase();
    return {
        legacy: false,
        target: {
            program,
            semester,
            section: short.startsWith(`${program}-`) ? short.slice(program.length + 1) : short,
        } as Target,
    };
}

crRoutes.put('/api/studenthub/cr/slots/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const existing = await loadSlot(c, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (!(await authorize(c, existing.target))) return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json().catch(() => ({}));
    const slot = parseSlotBody({ ...existing.target, ...body });
    if (!slot) return c.json({ error: 'Course, day and valid start/end times are required.' }, 400);
    // Moving a slot needs rights on the destination section too.
    if (!(await authorize(c, slot.target))) return c.json({ error: 'Forbidden' }, 403);
    const resolved = await resolveTeacher(c.env.gpa_db, slot.teacher, slot.courseCode, slot.teacherId);
    if (!resolved.ok) return c.json({ error: 'Which teacher is this? Pick one.', code: 'teacher_ambiguous', candidates: resolved.candidates }, 409);
    if (existing.legacy) {
        await c.env.gpa_db
            .prepare(
                `UPDATE routine_slots SET program = ?, semester = ?, section = ?,
                   course_code = ?, day_of_week = ?, start_time = ?, end_time = ?,
                   room = ?, teacher_name = ?, slot_type = ?, teacher_id = ?
                 WHERE id = ?`,
            )
            .bind(
                slot.target.program, slot.target.semester, storedSection(slot.target),
                slot.courseCode, slot.day, slot.start, slot.end, slot.room,
                slot.teacher, slot.type, resolved.teacherId, id,
            )
            .run();
    }
    try {
        await mirrorSlot(c, id, slot);
    } catch (error) {
        console.error('cr slot mirror failed', error);
        return c.json({
            error: 'Class saved but could not be published to the timetable. Please retry.',
            code: 'mirror_failed', id,
        }, 502);
    }
    return c.json({ ok: true });
});

crRoutes.delete('/api/studenthub/cr/slots/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const existing = await loadSlot(c, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (!(await authorize(c, existing.target))) return c.json({ error: 'Forbidden' }, 403);
    const optionSlot = await c.env.gpa_db
        .prepare('SELECT option_id FROM routine_option_slots WHERE id = ?')
        .bind(id)
        .first()
        .catch((error: unknown) => {
            if (/no such table/i.test(error instanceof Error ? error.message : '')) return null;
            throw error;
        });
    // Delete both copies or neither: the old fallback deleted only
    // the legacy row and still reported success while the imported
    // slot stayed visible to students. Legacy mode (no imported
    // tables) deletes the one row that exists.
    const deletes = [c.env.gpa_db.prepare('DELETE FROM routine_slots WHERE id = ?').bind(id)];
    if (optionSlot || !existing.legacy) {
        deletes.push(c.env.gpa_db.prepare('DELETE FROM routine_option_slots WHERE id = ?').bind(id));
    }
    try {
        await c.env.gpa_db.batch(deletes);
    } catch (error) {
        if (!/no such table/i.test(error instanceof Error ? error.message : '')) throw error;
        await deletes[0].run();
    }
    if (optionSlot) {
        try { await refreshOptionCount(c, String(optionSlot.option_id)); } catch { /* option already gone */ }
    }
    // Class changes for a deleted slot have nothing left to change.
    await ensureCrTables(c.env.gpa_db);
    await c.env.gpa_db
        .prepare('DELETE FROM class_exceptions WHERE slot_id = ?')
        .bind(id)
        .run()
        .catch(() => {});
    return c.json({ ok: true });
});

function parseExamBody(body: any) {
    const target = parseTarget(body);
    const courseCode = norm(body?.courseCode ?? body?.course_code)?.toUpperCase();
    const date = norm(body?.date);
    const start = body?.start ?? body?.start_time ?? body?.startTime;
    const end = body?.end ?? body?.end_time ?? body?.endTime;
    if (!target || !courseCode || !/^[A-Z0-9_-]+$/.test(courseCode)) return null;
    if (!isValidDateString(date)) return null;
    if (!validTime(start) || !validTime(end) || end <= start) return null;
    const rooms = Array.isArray(body?.rooms)
        ? body.rooms.map((r: unknown) => norm(r)).filter(Boolean).slice(0, 10)
        : (norm(body?.rooms)?.split(',').map((r) => r.trim()).filter(Boolean).slice(0, 10) ?? []);
    return {
        target,
        courseCode,
        date,
        start,
        end,
        rooms: rooms as string[],
        teacher: norm(body?.teacher)?.slice(0, 120) ?? '',
        courseTitle: norm(body?.courseTitle ?? body?.course_title)?.slice(0, 160) ?? null,
    };
}

async function activeExamTerm(c: any): Promise<string | null> {
    const row = await c.env.gpa_db
        .prepare('SELECT name FROM exam_terms WHERE is_active = 1')
        .first()
        .catch(() => null);
    return row ? String(row.name) : null;
}

// CR exam list is appointment-gated like every other CR area; the
// student datesheet route is public and must not double as this.
crRoutes.get('/api/studenthub/cr/exams', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const target = parseTarget({
        program: c.req.query('program'),
        semester: c.req.query('semester'),
        section: c.req.query('section'),
    });
    if (!target) return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    if (!(await authorize(c, target))) return c.json({ error: 'Forbidden' }, 403);
    const term = await activeExamTerm(c);
    if (!term) return c.json({ term: null, exams: [] });
    const rows = await c.env.gpa_db
        .prepare(
            `SELECT course_code, course_title, teacher, date, start_time, end_time, rooms_json
             FROM exam_slots
             WHERE term = ? AND program = ? AND semester_no = ? AND section_short = ?
             ORDER BY date, start_time`,
        )
        .bind(term, target.program, target.semester, sectionShort(target))
        .all<{ course_code: string; course_title: string; teacher: string; date: string; start_time: string; end_time: string; rooms_json: string }>();
    return c.json({
        term,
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

crRoutes.post('/api/studenthub/cr/exams', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const exam = parseExamBody(await c.req.json().catch(() => ({})));
    if (!exam) return c.json({ error: 'Course, date and valid start/end times are required.' }, 400);
    if (!(await authorize(c, exam.target))) return c.json({ error: 'Forbidden' }, 403);
    const term = await activeExamTerm(c);
    if (!term) return c.json({ error: 'No active exam term.' }, 409);
    // The insert upserts on (term, section, course, date): editing
    // an existing exam stays allowed at the cap, only a new row
    // counts against it.
    const existingExam = await c.env.gpa_db
        .prepare(
            `SELECT course_code FROM exam_slots
             WHERE term = ? AND section_short = ? AND course_code = ? AND date = ?`,
        )
        .bind(term, sectionShort(exam.target), exam.courseCode, exam.date)
        .first()
        .catch(() => null);
    if (!existingExam) {
        const row = await c.env.gpa_db
            .prepare(
                'SELECT COUNT(*) AS n FROM exam_slots WHERE term = ? AND section_short = ?',
            )
            .bind(term, sectionShort(exam.target))
            .first()
            .catch(() => null);
        if (Number(row?.n ?? 0) >= MAX_SECTION_EXAMS) {
            return c.json(capError('exams'), 409);
        }
    }
    const course = await presetCourse(c, exam.courseCode);
    await c.env.gpa_db
        .prepare(
            `INSERT INTO exam_slots
             (term, program, semester_no, section_short, course_code, course_title, teacher, date, start_time, end_time, rooms_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(term, section_short, course_code, date) DO UPDATE SET
               program = excluded.program, semester_no = excluded.semester_no,
               course_title = excluded.course_title, teacher = excluded.teacher,
               start_time = excluded.start_time, end_time = excluded.end_time,
               rooms_json = excluded.rooms_json`,
        )
        .bind(
            term, exam.target.program, exam.target.semester, sectionShort(exam.target),
            exam.courseCode, course?.name ?? exam.courseTitle ?? exam.courseCode,
            exam.teacher, exam.date, exam.start, exam.end, JSON.stringify(exam.rooms),
        )
        .run();
    return c.json({ ok: true }, 201);
});

crRoutes.put('/api/studenthub/cr/exams', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json().catch(() => ({}));
    const exam = parseExamBody(body);
    if (!exam) return c.json({ error: 'Course, date and valid start/end times are required.' }, 400);
    if (!(await authorize(c, exam.target))) return c.json({ error: 'Forbidden' }, 403);
    // Moving an exam to another section: the client names where it
    // currently lives (originalProgram/Semester/Section); without
    // them the edit is in place. Both ends need CR rights, and the
    // row's program/semester/section actually move — the old code
    // looked the row up in the destination section and never
    // updated those columns, so a move 404'd or hit the wrong exam.
    const originalTarget = parseTarget({
        program: body?.originalProgram ?? exam.target.program,
        semester: body?.originalSemester ?? exam.target.semester,
        section: body?.originalSection ?? exam.target.section,
    });
    if (!originalTarget) return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    if (!(await authorize(c, originalTarget))) return c.json({ error: 'Forbidden' }, 403);
    const term = await activeExamTerm(c);
    if (!term) return c.json({ error: 'No active exam term.' }, 409);
    const originalCode = norm(body?.originalCourseCode)?.toUpperCase() ?? exam.courseCode;
    const originalDate = norm(body?.originalDate) ?? exam.date;
    const course = await presetCourse(c, exam.courseCode);
    try {
        const result = await c.env.gpa_db
            .prepare(
                `UPDATE exam_slots SET program = ?, semester_no = ?, section_short = ?,
                   course_code = ?, course_title = ?, teacher = ?,
                   date = ?, start_time = ?, end_time = ?, rooms_json = ?
                 WHERE term = ? AND UPPER(program) = ? AND semester_no = ?
                   AND section_short = ? AND course_code = ? AND date = ?`,
            )
            .bind(
                exam.target.program, exam.target.semester, sectionShort(exam.target),
                exam.courseCode, course?.name ?? exam.courseTitle ?? exam.courseCode,
                exam.teacher, exam.date, exam.start, exam.end, JSON.stringify(exam.rooms),
                term, originalTarget.program, originalTarget.semester,
                sectionShort(originalTarget), originalCode, originalDate,
            )
            .run();
        if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);
    } catch (error) {
        if (/constraint|unique/i.test(error instanceof Error ? error.message : '')) {
            return c.json({ error: 'An exam for that course and date already exists.' }, 409);
        }
        throw error;
    }
    return c.json({ ok: true });
});

crRoutes.delete('/api/studenthub/cr/exams', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json().catch(() => ({}));
    const target = parseTarget(body);
    const courseCode = norm(body?.courseCode ?? body?.course_code)?.toUpperCase();
    const date = norm(body?.date);
    if (!target || !courseCode || !date) {
        return c.json({ error: 'Program, semester, section, course and date are required.' }, 400);
    }
    if (!(await authorize(c, target))) return c.json({ error: 'Forbidden' }, 403);
    const term = await activeExamTerm(c);
    if (!term) return c.json({ error: 'No active exam term.' }, 409);
    const result = await c.env.gpa_db
        .prepare(
            `DELETE FROM exam_slots
             WHERE term = ? AND section_short = ? AND course_code = ? AND date = ?`,
        )
        .bind(term, sectionShort(target), courseCode, date)
        .run();
    if (!result.meta.changes) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
});

// ─── Makeup classes ───
// One-time extra class on a specific date, added by the section CR
// (owner: any section). Past rows are never auto-deleted; the CR
// list greys them and only the CR deletes. Students receive upcoming
// rows merged into the schedule response (routines.ts) and filter by
// their local date, so a past makeup disappears from Home/Timetable
// by itself.
function parseMakeupBody(body: any) {
    const typeRaw = norm(body?.type ?? body?.slot_type)?.toLowerCase();
    const target = parseTarget(body);
    const courseCode = norm(body?.courseCode ?? body?.course_code)?.toUpperCase();
    const date = norm(body?.date);
    const start = body?.start ?? body?.start_time ?? body?.startTime;
    const end = body?.end ?? body?.end_time ?? body?.endTime;
    if (!target || !courseCode || !/^[A-Z0-9_-]+$/.test(courseCode)) return null;
    if (!isValidDateString(date)) return null;
    if (!validTime(start) || !validTime(end) || end <= start) return null;
    return {
        target,
        courseCode,
        date,
        start: start as string,
        end: end as string,
        room: norm(body?.room)?.slice(0, 60) ?? '',
        teacher: norm(body?.teacher ?? body?.teacher_name)?.slice(0, 120) ?? '',
        // Lecture/Lab/Hybrid like regular slots; unknown/missing
        // falls back to Lecture instead of failing the save.
        type: typeRaw?.includes('lab') ? 'Lab' : typeRaw?.includes('hybrid') ? 'Hybrid' : 'Lecture',
        note: norm(body?.note)?.slice(0, 300) ?? '',
    };
}

function makeupRow(row: any) {
    return {
        id: String(row.id),
        program: String(row.program).toUpperCase(),
        semester: Number(row.semester),
        section: row.section ?? null,
        courseCode: String(row.course_code ?? '').toUpperCase(),
        courseName: row.course_name ?? row.course_code ?? '',
        date: String(row.date ?? ''),
        start: String(row.start_time ?? ''),
        end: String(row.end_time ?? ''),
        room: row.room ?? '',
        teacher: row.teacher ?? '',
        type: String(row.type ?? '').toLowerCase().includes('lab') ? 'Lab'
            : String(row.type ?? '').toLowerCase().includes('hybrid') ? 'Hybrid' : 'Lecture',
        note: row.note ?? '',
    };
}

async function loadMakeup(c: any, id: string) {
    await ensureCrTables(c.env.gpa_db);
    const row = await c.env.gpa_db
        .prepare('SELECT * FROM makeup_classes WHERE id = ?')
        .bind(id)
        .first()
        .catch(() => null);
    if (!row) return null;
    return {
        row,
        target: {
            program: String(row.program).toUpperCase(),
            semester: Number(row.semester),
            section: row.section ?? null,
        } as Target,
    };
}

crRoutes.get('/api/studenthub/cr/makeup', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const target = parseTarget({
        program: c.req.query('program'),
        semester: c.req.query('semester'),
        section: c.req.query('section'),
    });
    if (!target) return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    if (!(await authorize(c, target))) return c.json({ error: 'Forbidden' }, 403);
    await ensureCrTables(c.env.gpa_db);
    const rows = await c.env.gpa_db
        .prepare(
            `SELECT m.*, p.name AS course_name
             FROM makeup_classes m
             LEFT JOIN preset_courses p ON UPPER(p.code) = UPPER(m.course_code)
             WHERE UPPER(m.program) = ? AND m.semester = ?
             ORDER BY m.date ASC, m.start_time ASC`,
        )
        .bind(target.program, target.semester)
        .all()
        .catch(() => ({ results: [] as any[] }));
    const canon = canonSection(target.section, target.semester);
    const makeupClasses = (rows.results as any[])
        .filter((row) => canonSection(row.section, target.semester) === canon)
        .map(makeupRow);
    return c.json({ makeupClasses });
});

crRoutes.post('/api/studenthub/cr/makeup', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const makeup = parseMakeupBody(await c.req.json().catch(() => ({})));
    if (!makeup) return c.json({ error: 'Course, date and valid start/end times are required.' }, 400);
    if (!(await authorize(c, makeup.target))) return c.json({ error: 'Forbidden' }, 403);
    if (!(await presetCourse(c, makeup.courseCode))) {
        const known = await c.env.gpa_db
            .prepare('SELECT id FROM routine_slots WHERE UPPER(course_code) = ? LIMIT 1')
            .bind(makeup.courseCode)
            .first()
            .catch(() => null);
        if (!known) return c.json({ error: 'Unknown course code.' }, 400);
    }
    await ensureCrTables(c.env.gpa_db);
    if (await sectionRowCount(c, 'makeup_classes', makeup.target) >= MAX_SECTION_MAKEUP) {
        return c.json(capError('makeup classes'), 409);
    }
    const id = crypto.randomUUID();
    await c.env.gpa_db
        .prepare(
            `INSERT INTO makeup_classes
             (id, program, semester, section, course_code, date, start_time, end_time, room, teacher, type, note, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            id, makeup.target.program, makeup.target.semester,
            canonSection(makeup.target.section, makeup.target.semester),
            makeup.courseCode, makeup.date, makeup.start, makeup.end,
            makeup.room, makeup.teacher, makeup.type, makeup.note, user.id, new Date().toISOString(),
        )
        .run();
    return c.json({ ok: true, id }, 201);
});

crRoutes.put('/api/studenthub/cr/makeup/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const existing = await loadMakeup(c, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (!(await authorize(c, existing.target))) return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json().catch(() => ({}));
    const makeup = parseMakeupBody({
        ...existing.target, ...body,
        type: body?.type ?? body?.slot_type ?? existing.row.type,
        note: body?.note ?? existing.row.note,
    });
    if (!makeup) return c.json({ error: 'Course, date and valid start/end times are required.' }, 400);
    if (!(await authorize(c, makeup.target))) return c.json({ error: 'Forbidden' }, 403);
    await c.env.gpa_db
        .prepare(
            `UPDATE makeup_classes SET program = ?, semester = ?, section = ?,
               course_code = ?, date = ?, start_time = ?, end_time = ?, room = ?, teacher = ?, type = ?, note = ?
             WHERE id = ?`,
        )
        .bind(
            makeup.target.program, makeup.target.semester,
            canonSection(makeup.target.section, makeup.target.semester),
            makeup.courseCode, makeup.date, makeup.start, makeup.end,
            makeup.room, makeup.teacher, makeup.type, makeup.note, id,
        )
        .run();
    return c.json({ ok: true });
});

crRoutes.delete('/api/studenthub/cr/makeup/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const existing = await loadMakeup(c, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (!(await authorize(c, existing.target))) return c.json({ error: 'Forbidden' }, 403);
    await c.env.gpa_db.prepare('DELETE FROM makeup_classes WHERE id = ?').bind(id).run();
    return c.json({ ok: true });
});

// Class changes: cancelled / online / class off for one weekly slot.
// Cancelled needs no replacement date (makeup is separate), online
// keeps the same day/time, class off takes a date range or permanent.
// Same authorization as makeup: CR own section, Owner any section.
// Rows are never auto-deleted; students receive them merged into the
// schedule response and apply them per date on the client.
function parseClassExceptionBody(body: any) {
    const target = parseTarget(body);
    const fields = parseClassExceptionFields(body);
    const slotId = norm(body?.slotId ?? body?.slot_id);
    const courseCode = norm(body?.courseCode ?? body?.course_code)?.toUpperCase();
    const dayRaw = norm(body?.day ?? body?.day_of_week);
    const day = dayRaw ? DAYS.find((d) => d.toLowerCase() === dayRaw.slice(0, 3).toLowerCase()) : undefined;
    const start = body?.start ?? body?.start_time;
    const end = body?.end ?? body?.end_time;
    if (!target || !fields || !slotId || slotId.length > 120) return null;
    if (!courseCode || !/^[A-Z0-9_-]+$/.test(courseCode)) return null;
    if (!day || !validTime(start) || !validTime(end) || end <= start) return null;
    return {
        target, ...fields, slotId, courseCode, day,
        start: start as string, end: end as string,
    };
}

function classExceptionRow(row: any) {
    return {
        id: String(row.id),
        program: String(row.program).toUpperCase(),
        semester: Number(row.semester),
        section: row.section ?? null,
        slotId: String(row.slot_id ?? ''),
        courseCode: String(row.course_code ?? '').toUpperCase(),
        day: String(row.day ?? '').slice(0, 3),
        start: String(row.start_time ?? ''),
        end: String(row.end_time ?? ''),
        type: String(row.type ?? ''),
        startDate: String(row.start_date ?? ''),
        endDate: row.end_date ?? null,
        permanent: Number(row.permanent ?? 0) === 1,
        note: row.note ?? '',
        link: row.link ?? '',
        groupId: row.group_id ?? '',
        scope: row.scope ?? 'single',
    };
}

async function loadClassException(c: any, id: string) {
    await ensureCrTables(c.env.gpa_db);
    const row = await c.env.gpa_db
        .prepare('SELECT * FROM class_exceptions WHERE id = ?')
        .bind(id)
        .first()
        .catch(() => null);
    if (!row) return null;
    return {
        row,
        target: {
            program: String(row.program).toUpperCase(),
            semester: Number(row.semester),
            section: row.section ?? null,
        } as Target,
    };
}

crRoutes.get('/api/studenthub/cr/class-exceptions', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const target = parseTarget({
        program: c.req.query('program'),
        semester: c.req.query('semester'),
        section: c.req.query('section'),
    });
    if (!target) return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    if (!(await authorize(c, target))) return c.json({ error: 'Forbidden' }, 403);
    await ensureCrTables(c.env.gpa_db);
    const rows = await c.env.gpa_db
        .prepare(
            `SELECT * FROM class_exceptions
             WHERE UPPER(program) = ? AND semester = ?
             ORDER BY start_date ASC, start_time ASC`,
        )
        .bind(target.program, target.semester)
        .all()
        .catch(() => ({ results: [] as any[] }));
    const canon = canonSection(target.section, target.semester);
    const classExceptions = (rows.results as any[])
        .filter((row) => canonSection(row.section, target.semester) === canon)
        .map(classExceptionRow);
    return c.json({ classExceptions });
});


// Bulk class changes: whole day (every regular class on one date
// cancelled / online / off) and classes-off period (every dated
// class in the section off for a From-Until range or permanent).
// Stored as one class_exceptions row per affected slot sharing a
// group id — display, hero-skip, offline cache and per-class
// removal all reuse the single-class logic, and the group can be
// removed in one tap. Exact duplicates (same slot, type and dates)
// are skipped instead of stacking.
crRoutes.post('/api/studenthub/cr/class-exceptions/bulk', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json().catch(() => ({}));
    const target = parseTarget(body);
    const scope = body?.scope === 'whole-day' || body?.scope === 'classes-off' ? body.scope : null;
    // Classes-off period is always type off; whole day takes the
    // segmented type and is a single date (end = start).
    const fields = parseClassExceptionFields(scope === 'classes-off'
        ? { ...body, type: 'off' }
        : { ...body, endDate: body?.startDate, permanent: false });
    if (!target || !scope || !fields) {
        return c.json({ error: 'Pick whole day or classes off, a type and valid dates.' }, 400);
    }
    if (!(await authorize(c, target))) return c.json({ error: 'Forbidden' }, 403);
    await ensureCrTables(c.env.gpa_db);
    const slots = selectBulkSlots(await loadSectionSlots(c, target), scope, fields.startDate);
    if (!slots.length) {
        return c.json({ error: scope === 'whole-day'
            ? 'No regular classes on that date for this section.'
            : 'No dated classes for this section.' }, 400);
    }
    const canon = canonSection(target.section, target.semester);
    const existingRows = await c.env.gpa_db
        .prepare('SELECT * FROM class_exceptions WHERE UPPER(program) = ? AND semester = ?')
        .bind(target.program, target.semester)
        .all()
        .catch(() => ({ results: [] as any[] }));
    const existing = (existingRows.results as any[])
        .filter((row) => canonSection(row.section, target.semester) === canon);
    const isDuplicate = (slot: any) => existing.some((row) =>
        (String(row.slot_id) === slot.id
            || (String(row.course_code).toUpperCase() === slot.courseCode.toUpperCase()
                && String(row.day).slice(0, 3) === slot.day
                && String(row.start_time) === slot.start
                && String(row.end_time) === slot.end))
        && String(row.type) === fields.type
        && String(row.start_date) === fields.startDate
        && (row.end_date ?? null) === fields.endDate
        && (Number(row.permanent ?? 0) === 1) === fields.permanent);
    const fresh = slots.filter((slot) => !isDuplicate(slot));
    if (existing.length + fresh.length > MAX_SECTION_EXCEPTIONS) {
        return c.json(capError('class changes'), 409);
    }
    const groupId = crypto.randomUUID();
    const now = new Date().toISOString();
    if (fresh.length) {
        await c.env.gpa_db.batch(fresh.map((slot) => c.env.gpa_db
            .prepare(
                `INSERT INTO class_exceptions
                 (id, program, semester, section, slot_id, course_code, day, start_time, end_time,
                  type, start_date, end_date, permanent, note, link, group_id, scope, created_by, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
                crypto.randomUUID(), target.program, target.semester, canon,
                slot.id, slot.courseCode, slot.day, slot.start, slot.end,
                fields.type, fields.startDate, fields.endDate,
                fields.permanent ? 1 : 0, fields.note,
                fields.type === 'online' ? fields.link : '',
                groupId, scope, user.id, now,
            )));
    }
    return c.json({
        ok: true, groupId: fresh.length ? groupId : '',
        created: fresh.length, skipped: slots.length - fresh.length,
    }, 201);
});

crRoutes.delete('/api/studenthub/cr/class-exceptions/bulk/:groupId', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const groupId = c.req.param('groupId');
    await ensureCrTables(c.env.gpa_db);
    const rows = await c.env.gpa_db
        .prepare('SELECT * FROM class_exceptions WHERE group_id = ?')
        .bind(groupId)
        .all()
        .catch(() => ({ results: [] as any[] }));
    if (!rows.results.length) return c.json({ error: 'Not found' }, 404);
    // Delete only rows in sections this CR manages: a row moved
    // to another section keeps its group_id, and deleting the
    // group must not take that section's change with it — but it
    // also must not block deleting the CR's own rows.
    const targets = new Map<string, Target>();
    for (const row of rows.results as any[]) {
        const target = {
            program: String(row.program).toUpperCase(),
            semester: Number(row.semester),
            section: row.section ?? null,
        } as Target;
        targets.set(`${target.program}|${target.semester}|${canonSection(target.section, target.semester)}`, target);
    }
    const mine = new Set<string>();
    for (const [key, target] of targets) {
        if (await authorize(c, target)) mine.add(key);
    }
    if (!mine.size) return c.json({ error: 'Forbidden' }, 403);
    const ids = (rows.results as any[])
        .filter((row) => mine.has(
            `${String(row.program).toUpperCase()}|${Number(row.semester)}|${canonSection(row.section ?? null, Number(row.semester))}`,
        ))
        .map((row) => String(row.id));
    let deleted = 0;
    for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400);
        const result = await c.env.gpa_db
            .prepare(`DELETE FROM class_exceptions WHERE id IN (${chunk.map(() => '?').join(',')})`)
            .bind(...chunk)
            .run();
        deleted += Number(result?.meta?.changes ?? 0);
    }
    return c.json({ ok: true, deleted });
});

crRoutes.post('/api/studenthub/cr/class-exceptions', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const exception = parseClassExceptionBody(await c.req.json().catch(() => ({})));
    if (!exception) return c.json({ error: 'Pick a class, a change type and valid dates.' }, 400);
    if (!(await authorize(c, exception.target))) return c.json({ error: 'Forbidden' }, 403);
    await ensureCrTables(c.env.gpa_db);
    if (await sectionRowCount(c, 'class_exceptions', exception.target) >= MAX_SECTION_EXCEPTIONS) {
        return c.json(capError('class changes'), 409);
    }
    const id = crypto.randomUUID();
    await c.env.gpa_db
        .prepare(
            `INSERT INTO class_exceptions
             (id, program, semester, section, slot_id, course_code, day, start_time, end_time,
              type, start_date, end_date, permanent, note, link, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
            id, exception.target.program, exception.target.semester,
            canonSection(exception.target.section, exception.target.semester),
            exception.slotId, exception.courseCode, exception.day,
            exception.start, exception.end, exception.type,
            exception.startDate, exception.endDate, exception.permanent ? 1 : 0,
            exception.note, exception.link, user.id, new Date().toISOString(),
        )
        .run();
    return c.json({ ok: true, id }, 201);
});

crRoutes.put('/api/studenthub/cr/class-exceptions/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const existing = await loadClassException(c, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (!(await authorize(c, existing.target))) return c.json({ error: 'Forbidden' }, 403);
    const body = await c.req.json().catch(() => ({}));
    const exception = parseClassExceptionBody({ ...existing.target, ...body });
    if (!exception) return c.json({ error: 'Pick a class, a change type and valid dates.' }, 400);
    // Moving a change needs rights on the destination section too.
    if (!(await authorize(c, exception.target))) return c.json({ error: 'Forbidden' }, 403);
    await c.env.gpa_db
        .prepare(
            `UPDATE class_exceptions SET program = ?, semester = ?, section = ?,
               slot_id = ?, course_code = ?, day = ?, start_time = ?, end_time = ?,
               type = ?, start_date = ?, end_date = ?, permanent = ?, note = ?, link = ?
             WHERE id = ?`,
        )
        .bind(
            exception.target.program, exception.target.semester,
            canonSection(exception.target.section, exception.target.semester),
            exception.slotId, exception.courseCode, exception.day,
            exception.start, exception.end, exception.type,
            exception.startDate, exception.endDate, exception.permanent ? 1 : 0,
            exception.note, exception.link, id,
        )
        .run();
    return c.json({ ok: true });
});

crRoutes.delete('/api/studenthub/cr/class-exceptions/:id', async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const existing = await loadClassException(c, id);
    if (!existing) return c.json({ error: 'Not found' }, 404);
    if (!(await authorize(c, existing.target))) return c.json({ error: 'Forbidden' }, 403);
    await c.env.gpa_db.prepare('DELETE FROM class_exceptions WHERE id = ?').bind(id).run();
    return c.json({ ok: true });
});
