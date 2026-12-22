import { canonSection, isAppointed, type CrSection } from '../shared/crSections.ts';

export { canonSection, isAppointed, type CrSection };

// Cache only the success flag, never the promise (same rule as
// tasks.ts: a promise created in one request must not be awaited by
// another). Ensure failures are non-fatal; the real query below
// surfaces any genuine DB error.
let ensured = false;
export async function ensureCrTables(db: D1Database): Promise<void> {
    if (ensured) return;
    try {
        await db.batch([
            db.prepare(
                `CREATE TABLE IF NOT EXISTS cr_permissions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id TEXT,
                    email TEXT,
                    name TEXT,
                    program TEXT NOT NULL,
                    semester INTEGER NOT NULL,
                    section TEXT NOT NULL,
                    created_at TEXT
                )`,
            ),
            db.prepare(
                `CREATE TABLE IF NOT EXISTS makeup_classes (
                    id TEXT PRIMARY KEY,
                    program TEXT NOT NULL,
                    semester INTEGER NOT NULL,
                    section TEXT NOT NULL,
                    course_code TEXT NOT NULL,
                    date TEXT NOT NULL,
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    room TEXT,
                    teacher TEXT,
                    type TEXT DEFAULT 'Lecture',
                    note TEXT,
                    created_by TEXT,
                    created_at TEXT
                )`,
            ),
            db.prepare(
                `CREATE TABLE IF NOT EXISTS class_exceptions (
                    id TEXT PRIMARY KEY,
                    program TEXT NOT NULL,
                    semester INTEGER NOT NULL,
                    section TEXT NOT NULL,
                    slot_id TEXT NOT NULL,
                    course_code TEXT NOT NULL,
                    day TEXT NOT NULL,
                    start_time TEXT NOT NULL,
                    end_time TEXT NOT NULL,
                    type TEXT NOT NULL,
                    start_date TEXT NOT NULL,
                    end_date TEXT,
                    permanent INTEGER NOT NULL DEFAULT 0,
                    note TEXT,
                    link TEXT,
                    group_id TEXT,
                    scope TEXT,
                    created_by TEXT,
                    created_at TEXT
                )`,
            ),
            db.prepare(
                `CREATE TABLE IF NOT EXISTS cr_applications (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id TEXT NOT NULL,
                    email TEXT,
                    name TEXT,
                    program TEXT NOT NULL,
                    semester INTEGER NOT NULL,
                    section TEXT NOT NULL,
                    message TEXT,
                    status TEXT NOT NULL DEFAULT 'pending',
                    screenshots TEXT,
                    decided_at TEXT,
                    created_at TEXT NOT NULL
                )`,
            ),
        ]);
        // Verification screenshot KV keys (JSON array), added later.
        const cols = await db.prepare('PRAGMA table_info(cr_applications)').all<any>();
        if (!cols.results.some((r: any) => r.name === 'screenshots')) {
            await db.prepare('ALTER TABLE cr_applications ADD COLUMN screenshots TEXT').run();
        }
        // Decision time: screenshot retention runs 30 days from
        // the decision, not from filing (retention.ts). Whoever
        // approves/rejects should stamp this when deciding.
        if (!cols.results.some((r: any) => r.name === 'decided_at')) {
            await db.prepare('ALTER TABLE cr_applications ADD COLUMN decided_at TEXT').run();
        }
        // Bulk class-change group, added later.
        const exceptionCols = await db.prepare('PRAGMA table_info(class_exceptions)').all<any>();
        if (!exceptionCols.results.some((r: any) => r.name === 'group_id')) {
            await db.prepare('ALTER TABLE class_exceptions ADD COLUMN group_id TEXT').run();
        }
        if (!exceptionCols.results.some((r: any) => r.name === 'scope')) {
            await db.prepare('ALTER TABLE class_exceptions ADD COLUMN scope TEXT').run();
        }
        // Makeup type/note, added later.
        const makeupCols = await db.prepare('PRAGMA table_info(makeup_classes)').all<any>();
        if (!makeupCols.results.some((r: any) => r.name === 'type')) {
            await db.prepare("ALTER TABLE makeup_classes ADD COLUMN type TEXT DEFAULT 'Lecture'").run();
        }
        if (!makeupCols.results.some((r: any) => r.name === 'note')) {
            await db.prepare('ALTER TABLE makeup_classes ADD COLUMN note TEXT').run();
        }
        ensured = true;
    } catch (error) {
        console.error('cr ensure failed', error);
    }
}

export function isOwner(c: any): boolean {
    const allowed = (c.env.ADMIN_EMAILS ?? '')
        .split(',')
        .map((e: string) => e.trim().toLowerCase())
        .filter(Boolean);
    const email = c.get('user')?.email?.toLowerCase();
    return Boolean(email && allowed.includes(email));
}

export async function getCrSections(c: any): Promise<CrSection[]> {
    const user = c.get('user');
    if (!user) return [];
    await ensureCrTables(c.env.gpa_db);
    try {
        const rows = await c.env.gpa_db
            .prepare(
                `SELECT program, semester, section FROM cr_permissions
                 WHERE user_id = ? OR (email IS NOT NULL AND lower(email) = lower(?))
                 ORDER BY program, semester, section`,
            )
            .bind(user.id, user.email ?? '')
            .all();
        const seen = new Set<string>();
        const sections: CrSection[] = [];
        for (const row of rows.results as any[]) {
            const entry: CrSection = {
                program: String(row.program).trim().toUpperCase(),
                semester: Number(row.semester),
                section: canonSection(row.section, Number(row.semester)) ?? String(row.section),
            };
            const key = `${entry.program}-${entry.semester}-${entry.section}`;
            if (seen.has(key)) continue;
            seen.add(key);
            sections.push(entry);
        }
        return sections;
    } catch (error) {
        console.error('cr sections lookup failed', error);
        return [];
    }
}

export async function canManageSection(
    c: any,
    program: string | null | undefined,
    semester: number | null | undefined,
    section: string | null | undefined,
): Promise<boolean> {
    if (!program || !semester) return false;
    if (isOwner(c)) return true;
    return isAppointed(await getCrSections(c), program, semester, section);
}
