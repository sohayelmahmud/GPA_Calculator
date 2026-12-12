import { getCookie } from 'hono/cookie';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../types';
import { ensureProgramSchedule } from '../utils/programSchedule';

export const routineRoutes = new Hono<AppContext>();

const shortDayOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
type ShortDay = (typeof shortDayOrder)[number];

const dayCodeSchema = z
    .string()
    .trim()
    .min(1)
    .max(20)
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_-]+$/.test(value), 'Invalid code');

type SectionRow = {
    section_short: string;
    section_code: string | null;
};

type RoutineOptionRow = {
    id: string;
    term: string;
    course_code: string;
    course_title: string;
    credit_hours: string;
    section_short: string;
    program: string;
    semester_no: number;
    theory_instructor: string;
    lab_instructor: string;
    weekly_slot_count: number;
    slot_order: number | null;
    day: string | null;
    from_time: string | null;
    to_time: string | null;
    slot_type: string | null;
    room: string | null;
};

type RoutineOption = {
    id: string;
    term: string;
    courseCode: string;
    courseTitle: string;
    creditHours: string;
    sectionShort: string;
    program: string;
    semesterNo: number;
    theoryInstructor: string;
    labInstructor: string;
    weeklySlotCount: number;
    slots: Array<{ day: string; from: string; to: string; type: string; room: string }>;
};

type LegacyRoutineSlot = {
    id: string;
    section: string | null;
    course_code: string;
    day_of_week: string;
    start_time: string;
    end_time: string;
    room: string;
    teacher_name: string;
    slot_type: string;
};

function normalizeShortDay(day: string): ShortDay {
    const cleaned = day.trim().slice(0, 3).toLowerCase();
    const map: Record<string, ShortDay> = {
        mon: 'Mon',
        tue: 'Tue',
        wed: 'Wed',
        thu: 'Thu',
        fri: 'Fri',
        sat: 'Sat',
    };
    return map[cleaned] ?? (day.trim().slice(0, 3) as ShortDay);
}

function compareShortDays(a: string, b: string): number {
    const idxA = shortDayOrder.indexOf(a as ShortDay);
    const idxB = shortDayOrder.indexOf(b as ShortDay);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
}

// Avoid duplicating semester prefix when section already starts with it (e.g., "2B" in semester 2)
function formatSectionShort(program: string, semester: number, section: string | null): string {
    const clean = section?.trim().toUpperCase() || '';
    if (!clean) return `${program}-${semester}`;
    const suffix = clean.startsWith(String(semester)) ? clean : `${semester}${clean}`;
    return `${program}-${suffix}`;
}

async function getActiveTerm(db: D1Database): Promise<string | null> {
    const row = await db
        .prepare('SELECT name FROM routine_terms WHERE is_active = 1 LIMIT 1')
        .first<{ name: string }>();
    return row?.name ?? null;
}

async function getAvailablePrograms(db: D1Database, term: string | null): Promise<string[]> {
    const rows = await db
        .prepare(
            `SELECT DISTINCT program FROM (
                SELECT program FROM routine_sections WHERE term = ?
                UNION SELECT program FROM routine_options WHERE term = ?
                UNION SELECT program FROM course_templates
                UNION SELECT program FROM routine_slots
             )
             WHERE program IS NOT NULL AND TRIM(program) != ''
             ORDER BY program`,
        )
        .bind(term, term)
        .all<{ program: string }>();
    return rows.results.map((row) => row.program.trim().toUpperCase());
}

async function getAvailableSemesters(
    db: D1Database,
    term: string | null,
    program?: string,
): Promise<number[]> {
    const rows = program
        ? await db
            .prepare(
                `SELECT DISTINCT semester FROM (
                    SELECT semester_no AS semester FROM routine_sections WHERE term = ? AND program = ?
                    UNION SELECT semester_no AS semester FROM routine_options WHERE term = ? AND program = ?
                    UNION SELECT semester FROM course_templates WHERE program = ?
                    UNION SELECT semester FROM routine_slots WHERE program = ?
                 )
                 WHERE semester IS NOT NULL
                 ORDER BY semester`,
            )
            .bind(term, program, term, program, program, program)
            .all<{ semester: number }>()
        : await db
            .prepare(
                `SELECT DISTINCT semester FROM (
                    SELECT semester_no AS semester FROM routine_sections WHERE term = ?
                    UNION SELECT semester_no AS semester FROM routine_options WHERE term = ?
                    UNION SELECT semester FROM course_templates
                    UNION SELECT semester FROM routine_slots
                 )
                 WHERE semester IS NOT NULL
                 ORDER BY semester`,
            )
            .bind(term, term)
            .all<{ semester: number }>();
    return rows.results.map((row) => Number(row.semester)).filter((n) => Number.isInteger(n));
}

async function getSectionChoices(
    db: D1Database,
    term: string | null,
    program: string,
    semester: number,
): Promise<SectionRow[]> {
    if (term) {
        const configured = await db
            .prepare(
                `SELECT section_short, section_code
                 FROM routine_sections
                 WHERE term = ? AND program = ? AND semester_no = ?
                 ORDER BY section_code, section_short`,
            )
            .bind(term, program, semester)
            .all<SectionRow>();
        if (configured.results.length) {
            const sectionPrefix = `${program}-${semester}`;
            return configured.results.map((choice) => ({
                ...choice,
                section_code: choice.section_code ?? (
                    choice.section_short.startsWith(sectionPrefix)
                        ? choice.section_short.slice(sectionPrefix.length) || null
                        : null
                ),
            }));
        }
    }

    const legacy = await db
        .prepare(
            `SELECT DISTINCT section
             FROM routine_slots
             WHERE program = ? AND semester = ?
             ORDER BY section`,
        )
        .bind(program, semester)
        .all<{ section: string | null }>();
    return legacy.results.map(({ section }) => {
        const sectionCode = section?.trim().toUpperCase() || null;
        return {
            section_short: formatSectionShort(program, semester, section),
            section_code: sectionCode,
        };
    });
}

async function getSessionUserId(c: Context<AppContext>): Promise<string | null> {
    const sessionId = getCookie(c, 'session_id');
    if (!sessionId) return null;
    const row = await c.env.gpa_db
        .prepare('SELECT user_id FROM sessions WHERE id = ? AND expires_at > ?')
        .bind(sessionId, Date.now())
        .first<{ user_id: string }>();
    return row?.user_id ?? null;
}

async function loadRoutineOptions(
    db: D1Database,
    term: string,
): Promise<RoutineOption[]> {
    // Load all options for the active term across all programs and semesters from DB.
    const rows = await db
        .prepare(
            `SELECT o.id, o.term, o.course_code, o.course_title, o.credit_hours,
                    o.section_short, o.program, o.semester_no, o.theory_instructor,
                    o.lab_instructor, o.weekly_slot_count, s.slot_order, s.day,
                    s.from_time, s.to_time, s.slot_type, s.room
             FROM routine_options o
             LEFT JOIN routine_option_slots s ON s.option_id = o.id
             WHERE o.term = ?
             ORDER BY o.course_code, o.section_short, s.slot_order`,
        )
        .bind(term)
        .all<RoutineOptionRow>();

    const grouped = new Map<string, RoutineOption>();
    for (const row of rows.results) {
        let option = grouped.get(row.id);
        if (!option) {
            option = {
                id: row.id,
                term: row.term,
                courseCode: row.course_code,
                courseTitle: row.course_title,
                creditHours: row.credit_hours,
                sectionShort: row.section_short,
                program: row.program,
                semesterNo: row.semester_no,
                theoryInstructor: row.theory_instructor,
                labInstructor: row.lab_instructor,
                weeklySlotCount: row.weekly_slot_count,
                slots: [],
            };
            grouped.set(row.id, option);
        }
        if (row.slot_order !== null && row.day && row.from_time && row.to_time && row.slot_type) {
            option.slots.push({
                day: row.day,
                from: row.from_time,
                to: row.to_time,
                type: row.slot_type,
                room: row.room ?? '',
            });
        }
    }
    return [...grouped.values()];
}

function makeCourse(option: RoutineOption) {
    const credits = Number.parseFloat(option.creditHours);
    return {
        code: option.courseCode,
        name: option.courseTitle,
        credits: Number.isFinite(credits) ? credits : 0,
        has_lab: option.slots.some((slot) => slot.type.toLowerCase().includes('lab')),
    };
}

async function getLegacySchedule(
    db: D1Database,
    program: string,
    semester: number,
    section: string | null,
    sectionChoices: SectionRow[],
    term: string | null,
) {
    const template = await db
        .prepare('SELECT courses_json FROM course_templates WHERE program = ? AND semester = ?')
        .bind(program, semester)
        .first<{ courses_json: string }>();
    let courses: Array<Record<string, unknown>> = [];
    try {
        courses = template ? JSON.parse(template.courses_json) as Array<Record<string, unknown>> : [];
    } catch (error) {
        console.error('Unable to parse course template:', error);
        throw new Error('Course template data is invalid');
    }

    const splitNeedsSection = sectionChoices.length > 1 && !section;
    const selectedSection = section ?? (sectionChoices.length === 1 ? sectionChoices[0].section_code : null);
    const slotRows = await db
        .prepare(
            `SELECT id, section, course_code, day_of_week, start_time, end_time, room, teacher_name, slot_type
             FROM routine_slots
             WHERE program = ? AND semester = ? AND (section = ? OR section IS NULL)
             ORDER BY day_of_week, start_time`,
        )
        .bind(program, semester, selectedSection)
        .all<LegacyRoutineSlot>();
    const hasExactSection = selectedSection !== null &&
        slotRows.results.some((slot) => slot.section === selectedSection);
    const slots = (splitNeedsSection ? [] : slotRows.results)
        // Keep shared (null-section) slots alongside the section's own:
        // a shared lecture + section lab must both show.
        .filter((slot) => !hasExactSection || slot.section === selectedSection || slot.section === null)
        .map((slot) => {
            const shortDay = normalizeShortDay(slot.day_of_week);
            return {
                ...slot,
                day_of_week: shortDay,
                section_short: formatSectionShort(program, semester, slot.section),
                course: courses.find((course) => String(course.code).toUpperCase() === slot.course_code),
            };
        })
        .sort(
            (a, b) =>
                compareShortDays(a.day_of_week, b.day_of_week) ||
                a.start_time.localeCompare(b.start_time),
        );

    const visibleCourses = splitNeedsSection
        ? []
        : courses.filter((course) => slots.some((slot) => slot.course_code === String(course.code).toUpperCase()));
    // No template courses but slots exist: synthesise entries from slot
    // codes so You/Visible Courses are not empty over a full timetable.
    const slotCourseCodes = [...new Set(slots.map((slot) => slot.course_code))];
    const synthesisedCourses = visibleCourses.length === 0 && !splitNeedsSection
        ? slotCourseCodes.map((code) => ({ code, name: code, credits: 0, has_lab: false }))
        : [];
    return {
        courses: [
            ...visibleCourses.map((course) => ({
                code: String(course.code ?? ''),
                name: String(course.name ?? course.title ?? ''),
                credits: Number(course.credits ?? 0),
                has_lab: Boolean(course.has_lab),
            })),
            ...synthesisedCourses,
        ],
        slots,
        term,
        options: [],
        groups: [],
        sectionChoices,
        needsSection: splitNeedsSection,
    };
}

routineRoutes.get('/api/studenthub/availability', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const rawProgram = c.req.query('program');
    const parsedProgram = rawProgram ? dayCodeSchema.safeParse(rawProgram) : null;
    if (parsedProgram && !parsedProgram.success) {
        return c.json({ error: 'Choose a valid program.' }, 400);
    }
    const requestedProgram = parsedProgram?.success ? parsedProgram.data : '';

    const rawSemester = c.req.query('semester');
    const requestedSemester = rawSemester ? Number(rawSemester) : NaN;
    if (rawSemester && (!Number.isInteger(requestedSemester) || requestedSemester <= 0)) {
        return c.json({ error: 'Choose a valid semester.' }, 400);
    }

    const term = await getActiveTerm(c.env.gpa_db);
    const availablePrograms = await getAvailablePrograms(c.env.gpa_db, term);
    const semesters = requestedProgram
        ? await getAvailableSemesters(c.env.gpa_db, term, requestedProgram)
        : [];
    const sectionChoices = requestedProgram && Number.isInteger(requestedSemester) && requestedSemester > 0
        ? await getSectionChoices(c.env.gpa_db, term, requestedProgram, requestedSemester)
        : [];

    return c.json({
        programs: availablePrograms,
        semesters,
        sectionChoices,
    });
});

routineRoutes.get('/api/studenthub/schedule', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const parsedProgram = dayCodeSchema.safeParse(c.req.query('program') ?? '');
    const program = parsedProgram.success ? parsedProgram.data : '';
    const semester = Number(c.req.query('semester'));
    const rawSection = c.req.query('section');
    const parsedSection = rawSection ? dayCodeSchema.safeParse(rawSection) : null;
    if (parsedSection && !parsedSection.success) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }
    const requestedSection = parsedSection?.success ? parsedSection.data : null;

    if (!program || !Number.isInteger(semester) || semester <= 0) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const term = await getActiveTerm(c.env.gpa_db);
    const availablePrograms = await getAvailablePrograms(c.env.gpa_db, term);
    if (availablePrograms.length && !availablePrograms.includes(program)) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const availableSemesters = await getAvailableSemesters(c.env.gpa_db, term, program);
    if (availableSemesters.length && !availableSemesters.includes(semester)) {
        return c.json({ error: 'Choose a valid program, semester, and section.' }, 400);
    }

    const sectionChoices = await getSectionChoices(c.env.gpa_db, term, program, semester);
    if (
        requestedSection &&
        sectionChoices.length &&
        !sectionChoices.some((choice) => choice.section_code === requestedSection)
    ) {
        return c.json({ error: 'That section is not available for this program and semester.' }, 400);
    }

    const options = term
        ? await loadRoutineOptions(c.env.gpa_db, term)
        : [];
    if (!term || !options.length) {
        return getLegacySchedule(c.env.gpa_db, program, semester, requestedSection, sectionChoices, term)
            .then((result) => c.json(result))
            .catch((error: unknown) =>
                c.json({ error: error instanceof Error ? error.message : 'Unable to load the timetable.' }, 500),
            );
    }

    const selectedChoice = requestedSection
        ? sectionChoices.find((choice) => choice.section_code === requestedSection)
        : sectionChoices.length === 1
            ? sectionChoices[0]
            : null;
    const needsSection = sectionChoices.length > 1 && !selectedChoice;
    const sectionShort = selectedChoice?.section_short ?? null;
    const defaults = sectionShort
        ? options.filter(
            (option) =>
                option.program === program &&
                option.semesterNo === semester &&
                option.sectionShort === sectionShort,
        )
        : [];

    const userId = await getSessionUserId(c);
    const overrides = userId
        ? await c.env.gpa_db
            .prepare(
                `SELECT course_code, action, option_id
                 FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ?`,
            )
            // No section imported for this program/semester: overrides are
            // stored under the canonical no-section key (e.g. "BCS-2"),
            // same as POST writes. Binding '' here made them unreadable.
            .bind(userId, term, program, semester, sectionShort ?? formatSectionShort(program, semester, null))
            .all<{ course_code: string; action: 'added' | 'edited' | 'dropped'; option_id: string | null }>()
        : { results: [] };
    const optionsById = new Map(options.map((option) => [option.id, option]));
    const overrideByCourse = new Map(overrides.results.map((override) => [override.course_code, override]));
    const groups: Array<{ option: RoutineOption; status: 'default' | 'added' | 'edited' | 'dropped' }> = [];
    const baseCourseCodes = new Set(defaults.map((option) => option.courseCode));

    for (const defaultOption of defaults) {
        const override = overrideByCourse.get(defaultOption.courseCode);
        if (!override || override.action === 'dropped') {
            groups.push({
                option: defaultOption,
                status: override?.action === 'dropped' ? 'dropped' : 'default',
            });
            continue;
        }
        const selectedOption = override.option_id ? optionsById.get(override.option_id) : null;
        groups.push({
            option: selectedOption ?? defaultOption,
            status: selectedOption ? override.action : 'default',
        });
    }
    for (const override of overrides.results) {
        if (override.action === 'dropped' && !baseCourseCodes.has(override.course_code)) {
            const droppedOption = options.find(
                (option) =>
                    option.courseCode === override.course_code &&
                    option.sectionShort === sectionShort,
            );
            if (droppedOption) groups.push({ option: droppedOption, status: 'dropped' });
            continue;
        }
        if (override.action !== 'added' || baseCourseCodes.has(override.course_code) || !override.option_id) continue;
        const addedOption = optionsById.get(override.option_id);
        if (addedOption) groups.push({ option: addedOption, status: 'added' });
    }

    // No section chosen yet: no courses are "yours" yet. Returning every
    // option here made You/Visible list the whole catalogue. Dropped
    // courses are excluded too, matching slots.
    const visibleGroups = needsSection
        ? []
        : groups.filter((group) => group.status !== 'dropped').map((group) => group.option);
    const courses = new Map<string, ReturnType<typeof makeCourse>>();
    for (const option of visibleGroups) courses.set(option.courseCode, makeCourse(option));

    const slots = needsSection
        ? []
        : groups
            .filter((group) => group.status !== 'dropped')
            .flatMap(({ option }) =>
                option.slots.map((slot, index) => {
                    const shortDay = normalizeShortDay(slot.day);
                    const sectionCodeFromOption = option.sectionShort.slice(`${option.program}-${option.semesterNo}`.length) || null;
                    return {
                        id: `${option.id}:${index}`,
                        section: sectionCodeFromOption,
                        section_short: option.sectionShort,
                        course_code: option.courseCode,
                        day_of_week: shortDay,
                        start_time: slot.from,
                        end_time: slot.to,
                        room: slot.room,
                        teacher_name: slot.type.toLowerCase().includes('lab')
                            ? option.labInstructor || option.theoryInstructor
                            : option.theoryInstructor,
                        slot_type: slot.type,
                        course: makeCourse(option),
                    };
                }),
            )
            .sort(
                (a, b) =>
                    compareShortDays(a.day_of_week, b.day_of_week) ||
                    a.start_time.localeCompare(b.start_time),
            );

    return c.json({
        term,
        courses: [...courses.values()],
        slots,
        options,
        groups,
        sectionChoices,
        needsSection,
    });
});

const routineOverrideSchema = z.object({
    program: dayCodeSchema,
    semester: z.number().int().positive(),
    section: dayCodeSchema.nullable(),
    action: z.enum(['add', 'edit', 'drop', 'restore']),
    courseCode: z.string().trim().min(1).max(30).transform((value) => value.toUpperCase()),
    optionId: z.string().trim().min(1).optional(),
});

routineRoutes.post('/api/studenthub/routine-overrides', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const parsed = routineOverrideSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid routine change.' }, 400);

    const { program, semester, section, action, courseCode, optionId } = parsed.data;
    const term = await getActiveTerm(c.env.gpa_db);
    if (!term) return c.json({ error: 'No active timetable has been imported.' }, 409);

    const availablePrograms = await getAvailablePrograms(c.env.gpa_db, term);
    if (availablePrograms.length && !availablePrograms.includes(program)) {
        return c.json({ error: 'Choose a valid program.' }, 400);
    }

    const availableSemesters = await getAvailableSemesters(c.env.gpa_db, term, program);
    if (availableSemesters.length && !availableSemesters.includes(semester)) {
        return c.json({ error: 'Choose a valid semester.' }, 400);
    }

    const sectionChoices = await getSectionChoices(c.env.gpa_db, term, program, semester);
    if (sectionChoices.length > 1 && !section) {
        return c.json({ error: 'Select your section before editing the timetable.' }, 400);
    }
    const selectedSection = section
        ? sectionChoices.find((choice) => choice.section_code === section)
        : sectionChoices[0];
    if (section && !selectedSection) {
        return c.json({ error: 'That section is not available for this program and semester.' }, 400);
    }

    let selectedOption: { id: string } | null = null;
    const sectionShort = selectedSection?.section_short ?? `${program}-${semester}`;
    if (action === 'restore') {
        // Per-course restore: delete just this course's override row,
        // back to the default routine for it.
        await c.env.gpa_db
            .prepare(
                `DELETE FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
            )
            .bind(c.get('user').id, term, program, semester, sectionShort, courseCode)
            .run();
        return c.json({ ok: true, action: 'restored' });
    }
    if (action !== 'drop') {
        if (!optionId) return c.json({ error: 'Choose a course option.' }, 400);
        // Allow adding or editing options from any program or semester within the active term.
        selectedOption = await c.env.gpa_db
            .prepare(
                `SELECT id FROM routine_options
                 WHERE id = ? AND term = ? AND course_code = ?`,
            )
            .bind(optionId, term, courseCode)
            .first<{ id: string }>();
        if (!selectedOption) return c.json({ error: 'That course option is no longer available.' }, 404);
    }

    const hasDefaultOption = await c.env.gpa_db
        .prepare(
            `SELECT id FROM routine_options
             WHERE term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
        )
        .bind(term, program, semester, sectionShort, courseCode)
        .first();

    if (action === 'drop' && !hasDefaultOption) {
        // Not a default course: it only exists via an 'added' override
        // (possibly from another program/semester, which Add allows).
        // Dropping it means deleting that override row.
        const existingOverride = await c.env.gpa_db
            .prepare(
                `SELECT action FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
            )
            .bind(c.get('user').id, term, program, semester, sectionShort, courseCode)
            .first<{ action: string }>();
        if (!existingOverride) {
            return c.json({ error: 'That course is not available in this timetable.' }, 404);
        }
        await c.env.gpa_db
            .prepare(
                `DELETE FROM user_routine_overrides
                 WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ? AND course_code = ?`,
            )
            .bind(c.get('user').id, term, program, semester, sectionShort, courseCode)
            .run();
        return c.json({ ok: true, action: 'dropped' });
    }

    const overrideAction = action === 'drop' ? 'dropped' : hasDefaultOption ? 'edited' : 'added';

    await c.env.gpa_db
        .prepare(
            `INSERT INTO user_routine_overrides
             (user_id, term, program, semester_no, section_short, course_code, action, option_id, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (user_id, term, program, semester_no, section_short, course_code)
             DO UPDATE SET action = excluded.action, option_id = excluded.option_id, updated_at = excluded.updated_at`,
        )
        .bind(
            c.get('user').id,
            term,
            program,
            semester,
            sectionShort,
            courseCode,
            overrideAction,
            selectedOption?.id ?? null,
            Date.now(),
        )
        .run();

    return c.json({ ok: true, action: overrideAction });
});

routineRoutes.delete('/api/studenthub/routine-overrides', async (c) => {
    await ensureProgramSchedule(c.env.gpa_db);
    const parsedProgram = dayCodeSchema.safeParse(c.req.query('program') ?? '');
    const program = parsedProgram.success ? parsedProgram.data : '';
    const semester = Number(c.req.query('semester'));
    if (!program || !Number.isInteger(semester) || semester <= 0) {
        return c.json({ error: 'Choose a valid program and semester.' }, 400);
    }
    const term = await getActiveTerm(c.env.gpa_db);
    if (term) {
        // Reset only the current section's overrides, not every section's.
        const rawSection = c.req.query('section');
        const parsedSection = rawSection ? dayCodeSchema.safeParse(rawSection) : null;
        const section = parsedSection?.success ? parsedSection.data : null;
        const sectionChoices = await getSectionChoices(c.env.gpa_db, term, program, semester);
        if (sectionChoices.length > 1 && !section) {
            return c.json({ error: 'Select your section before resetting the timetable.' }, 400);
        }
        const selectedSection = section
            ? sectionChoices.find((choice) => choice.section_code === section)
            : sectionChoices[0];
        if (section && !selectedSection) {
            return c.json({ error: 'That section is not available for this program and semester.' }, 400);
        }
        const sectionShort = selectedSection?.section_short ?? formatSectionShort(program, semester, null);
        await c.env.gpa_db
            .prepare('DELETE FROM user_routine_overrides WHERE user_id = ? AND term = ? AND program = ? AND semester_no = ? AND section_short = ?')
            .bind(c.get('user').id, term, program, semester, sectionShort)
            .run();
    }
    return c.json({ ok: true });
});
