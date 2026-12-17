import { canonSection, isAppointed, resolveSectionAlias, type CrSection } from '../shared/crSections.ts';
import { knownSectionCanons, resolveSectionFor } from './utils/sectionAlias.ts';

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
                    created_at TEXT NOT NULL
                )`,
            ),
        ]);
        // Verification screenshot KV keys (JSON array), added later.
        const cols = await db.prepare('PRAGMA table_info(cr_applications)').all<any>();
        if (!cols.results.some((r: any) => r.name === 'screenshots')) {
            await db.prepare('ALTER TABLE cr_applications ADD COLUMN screenshots TEXT').run();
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
            const program = String(row.program).trim().toUpperCase();
            const semester = Number(row.semester);
            const entry: CrSection = {
                program,
                semester,
                // Sole-A alias: an appointment stored as "2A" displays
                // and acts as the canonical bare section ("BAI-2").
                section: await resolveSectionFor(c.env.gpa_db, program, semester, row.section),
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
    const sections = await getCrSections(c);
    if (isAppointed(sections, program, semester, section)) return true;
    // Sole-A alias: appointment and target may use opposite spellings
    // ("2A" vs "2") for the same single section. Sibling sections
    // never alias, so BCS-2A rights still cannot touch BCS-2B.
    const canon = canonSection(section, semester);
    if (canon !== String(semester) && canon !== `${semester}A`) return false;
    const known = await knownSectionCanons(c.env.gpa_db, program.toUpperCase(), semester);
    const resolved = resolveSectionAlias(section, semester, known);
    return sections.some((entry) =>
        entry.program === program.toUpperCase()
        && entry.semester === semester
        && resolveSectionAlias(entry.section, semester, known) === resolved
        && resolved === String(semester));
}
