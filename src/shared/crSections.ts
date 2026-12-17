// Pure helpers for CR section identity, shared by worker and web.
// A section is spelled several ways across tables: "B", "2B",
// "BCS-2B", or null for a single-section programme (canonical "1"
// in semester 1). Canonical form is semester + letter ("2B"), or
// just the semester number when there is no letter.
export interface CrSection {
    program: string;
    semester: number;
    section: string;
}

export function canonSection(
    section: string | null | undefined,
    semester: number | null | undefined,
): string | null {
    let s = (section ?? '').trim().toUpperCase();
    if (s.includes('-')) s = s.split('-').pop() ?? '';
    if (!s) return semester ? String(semester) : null;
    if (/^\d/.test(s)) return s;
    return semester ? `${semester}${s}` : s;
}

export function isAppointed(
    list: CrSection[],
    program: string | null | undefined,
    semester: number | null | undefined,
    section: string | null | undefined,
): boolean {
    if (!program || !semester) return false;
    const target = canonSection(section, semester);
    if (!target) return false;
    return list.some(
        (entry) =>
            entry.program.trim().toUpperCase() === program.trim().toUpperCase()
            && Number(entry.semester) === Number(semester)
            && canonSection(entry.section, entry.semester) === target,
    );
}

export function crSectionLabel(entry: {
    program: string;
    semester: number;
    section: string | null;
}): string {
    return `${entry.program.trim().toUpperCase()}-${canonSection(entry.section, entry.semester) ?? entry.semester}`;
}
