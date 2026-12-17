import {
    canonSection,
    isSoleASection,
    resolveSectionAlias,
    sectionAliasVariants,
} from '../../shared/crSections.ts';

// Known section spellings for one programme/semester, unioned from
// every table that names a section. The timetable may store shared
// no-section slots while exams/registry say "2A"; only the union
// shows whether A is the sole lettered section (alias applies) or
// siblings exist (no alias). Tables that do not exist yet are
// skipped, same guard as the registry reads elsewhere.
export async function knownSectionCanons(
    db: D1Database,
    program: string,
    semester: number,
): Promise<Set<string>> {
    const known = new Set<string>();
    const queries = [
        `SELECT section FROM program_sections WHERE UPPER(program) = ? AND semester = ?`,
        `SELECT section_code AS section FROM routine_sections WHERE UPPER(program) = ? AND semester_no = ?`,
        `SELECT DISTINCT section FROM routine_slots WHERE UPPER(program) = ? AND semester = ?`,
        `SELECT DISTINCT section_short AS section FROM exam_slots
          WHERE UPPER(program) = ? AND semester_no = ?
            AND term IN (SELECT name FROM exam_terms WHERE is_active = 1)`,
        `SELECT DISTINCT section FROM tasks
          WHERE scope = 'section' AND UPPER(program) = ? AND semester = ?`,
        `SELECT DISTINCT section FROM makeup_classes WHERE UPPER(program) = ? AND semester = ?`,
        `SELECT DISTINCT section FROM cr_permissions WHERE UPPER(program) = ? AND semester = ?`,
    ];
    for (const sql of queries) {
        try {
            const rows = await db.prepare(sql).bind(program, semester).all();
            for (const row of rows.results as any[]) {
                const canon = canonSection(row.section, semester);
                if (canon) known.add(canon);
            }
        } catch { /* table may not exist yet */ }
    }
    return known;
}

// Resolve a section to its canonical form: the A form aliases to
// the bare semester form only when A is the sole lettered section.
// Sections that cannot be part of the alias skip the DB lookup.
export async function resolveSectionFor(
    db: D1Database,
    program: string,
    semester: number,
    section: string | null | undefined,
): Promise<string> {
    const canon = canonSection(section, semester) ?? String(semester);
    if (canon !== String(semester) && canon !== `${semester}A`) return canon;
    const known = await knownSectionCanons(db, program, semester);
    return resolveSectionAlias(section, semester, known);
}

export async function sectionVariantsFor(
    db: D1Database,
    program: string,
    semester: number,
    section: string | null | undefined,
): Promise<{ canon: string; variants: string[]; shorts: string[]; alias: boolean }> {
    const canon0 = canonSection(section, semester) ?? String(semester);
    if (canon0 !== String(semester) && canon0 !== `${semester}A`) {
        const variants = sectionAliasVariants(section, semester, []);
        return {
            canon: canon0,
            variants,
            shorts: [...new Set(variants.map((v) => `${program}-${canonSection(v, semester)}`))],
            alias: false,
        };
    }
    const known = await knownSectionCanons(db, program, semester);
    const alias = isSoleASection(known, semester);
    const variants = sectionAliasVariants(section, semester, known);
    return {
        canon: resolveSectionAlias(section, semester, known),
        variants,
        // section_short spellings ("BAI-2" / "BAI-2A") for exam and
        // routine-option rows written under either name.
        shorts: [...new Set(variants.map((v) => `${program}-${canonSection(v, semester)}`))],
        alias,
    };
}
