import { matchTeachers } from '../../shared/teacherMatch.ts';

export async function ensureTeacherTables(db: D1Database) {
    await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS teachers (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
            designation TEXT, email TEXT, office_room TEXT, department_id INTEGER)`),
        db.prepare(`CREATE TABLE IF NOT EXISTS teacher_courses (
            teacher_id INTEGER NOT NULL, course_code TEXT NOT NULL,
            PRIMARY KEY (teacher_id, course_code))`),
    ]);
    // routine_slots.teacher_id: link to teachers row, name stays as
    // the official timetable spelling for display fallback.
    const cols = await db.prepare('PRAGMA table_info(routine_slots)').all<{ name: string }>().catch(() => null);
    if (cols && cols.results.length && !cols.results.some((c) => c.name === 'teacher_id')) {
        await db.prepare('ALTER TABLE routine_slots ADD COLUMN teacher_id INTEGER').run().catch(() => {});
    }
}

export type ResolveResult =
    | { ok: true; teacherId: number | null }
    | { ok: false; candidates: Array<{ id: number; name: string }> };

// Resolve a timetable teacher name to a teachers row, creating the
// teacher (full name only) and the teacher-course link when absent.
// Timetable spelling is official: a matched row's name is edited to
// the timetable version. Ambiguous close matches return candidates
// for the CR to pick instead of guessing.
export async function resolveTeacher(
    db: D1Database, name: string, courseCode: string, pickedId?: number | null,
): Promise<ResolveResult> {
    const clean = name.trim().slice(0, 120);
    await ensureTeacherTables(db);
    if (!clean) return { ok: true, teacherId: null };
    let teacherId = pickedId && Number.isInteger(pickedId) && pickedId > 0 ? pickedId : 0;
    if (teacherId) {
        const row = await db.prepare('SELECT id FROM teachers WHERE id = ?').bind(teacherId).first();
        if (!row) teacherId = 0;
    }
    if (!teacherId) {
        const rows = await db.prepare('SELECT id, name FROM teachers').all<{ id: number; name: string }>();
        const matches = matchTeachers(clean, rows.results ?? []);
        if (matches.length > 1) return { ok: false, candidates: matches };
        if (matches.length === 1) teacherId = matches[0].id;
    }
    if (!teacherId) {
        const ins = await db.prepare('INSERT INTO teachers (name) VALUES (?)').bind(clean).run();
        teacherId = Number(ins.meta.last_row_id);
    } else {
        // Official timetable spelling wins over the table version.
        await db.prepare('UPDATE teachers SET name = ? WHERE id = ? AND name <> ?')
            .bind(clean, teacherId, clean).run();
    }
    if (courseCode) {
        await db.prepare('INSERT OR IGNORE INTO teacher_courses (teacher_id, course_code) VALUES (?, ?)')
            .bind(teacherId, courseCode.toUpperCase()).run();
    }
    return { ok: true, teacherId };
}
