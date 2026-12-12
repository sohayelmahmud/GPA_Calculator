// Cached per isolate: the DDL below only needs to run once per worker
// instance, not on every request. Cleared on failure so the next
// request retries instead of caching a broken state.
let ensurePromise: Promise<void> | null = null;

export function ensureProgramSchedule(db: D1Database): Promise<void> {
    if (!ensurePromise) {
        ensurePromise = runEnsureProgramSchedule(db).catch((error) => {
            ensurePromise = null;
            throw error;
        });
    }
    return ensurePromise;
}

async function runEnsureProgramSchedule(db: D1Database): Promise<void> {
    await db.prepare(`CREATE TABLE IF NOT EXISTS course_templates (
        id TEXT PRIMARY KEY,
        program TEXT NOT NULL,
        semester INTEGER NOT NULL,
        courses_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (program, semester)
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS routine_slots (
        id TEXT PRIMARY KEY,
        program TEXT NOT NULL,
        semester INTEGER NOT NULL,
        section TEXT,
        course_code TEXT NOT NULL,
        day_of_week TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        room TEXT NOT NULL DEFAULT '',
        teacher_name TEXT NOT NULL DEFAULT '',
        slot_type TEXT NOT NULL
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS routine_terms (
        name TEXT PRIMARY KEY,
        is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
        created_at INTEGER NOT NULL
    )`).run();
    await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_routine_terms_single_active ON routine_terms(is_active) WHERE is_active = 1').run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS routine_sections (
        term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
        program TEXT NOT NULL,
        semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
        section_short TEXT NOT NULL,
        section_code TEXT,
        is_split INTEGER NOT NULL CHECK (is_split IN (0, 1)),
        PRIMARY KEY (term, program, semester_no, section_short),
        UNIQUE (term, program, semester_no, section_code)
    )`).run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_routine_sections_program_semester ON routine_sections(term, program, semester_no, section_code)').run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS routine_options (
        id TEXT PRIMARY KEY,
        term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
        course_code TEXT NOT NULL,
        course_title TEXT NOT NULL,
        credit_hours TEXT NOT NULL,
        section_short TEXT NOT NULL,
        program TEXT NOT NULL,
        semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
        theory_instructor TEXT NOT NULL DEFAULT '',
        lab_instructor TEXT NOT NULL DEFAULT '',
        weekly_slot_count INTEGER NOT NULL CHECK (weekly_slot_count > 0),
        UNIQUE (term, program, semester_no, course_code, section_short),
        FOREIGN KEY (term, program, semester_no, section_short)
          REFERENCES routine_sections(term, program, semester_no, section_short)
          ON UPDATE CASCADE ON DELETE CASCADE
    )`).run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_routine_options_course ON routine_options(term, program, semester_no, course_code)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_routine_options_section ON routine_options(term, program, semester_no, section_short, course_code)').run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS routine_option_slots (
        id TEXT PRIMARY KEY,
        option_id TEXT NOT NULL REFERENCES routine_options(id) ON DELETE CASCADE,
        slot_order INTEGER NOT NULL,
        day TEXT NOT NULL CHECK (day IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday')),
        from_time TEXT NOT NULL,
        to_time TEXT NOT NULL,
        slot_type TEXT NOT NULL,
        room TEXT NOT NULL DEFAULT '',
        UNIQUE (option_id, slot_order)
    )`).run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_routine_option_slots_option ON routine_option_slots(option_id, slot_order)').run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS user_routine_overrides (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        term TEXT NOT NULL REFERENCES routine_terms(name) ON DELETE CASCADE,
        program TEXT NOT NULL,
        semester_no INTEGER NOT NULL CHECK (semester_no BETWEEN 1 AND 8),
        section_short TEXT NOT NULL,
        course_code TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('added', 'edited', 'dropped')),
        option_id TEXT REFERENCES routine_options(id) ON DELETE SET NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, term, program, semester_no, section_short, course_code)
    )`).run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_user_routine_overrides_profile ON user_routine_overrides(user_id, term, program, semester_no, section_short)').run();
    const columns = await db.prepare("PRAGMA table_info(courses)").all<{ name: string }>();
    if (!columns.results.some((column) => column.name === "code")) {
        await db.prepare("ALTER TABLE courses ADD COLUMN code TEXT").run();
    }
}
