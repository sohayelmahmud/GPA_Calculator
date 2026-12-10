export async function ensureProgramSchedule(db: D1Database): Promise<void> {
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
    const columns = await db.prepare("PRAGMA table_info(courses)").all<{ name: string }>();
    if (!columns.results.some((column) => column.name === "code")) {
        await db.prepare("ALTER TABLE courses ADD COLUMN code TEXT").run();
    }
}
