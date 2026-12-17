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

// A single-section programme can be named two ways at once: the
// timetable stores shared no-section slots ("BAI-2") while the exam
// datesheet calls the same class "BAI-2A". When A is the ONLY
// lettered section known for that programme/semester, the bare
// semester form and the A form are the same section and resolve to
// the bare form ("BAI-2"). When B (or any other letter) also exists they are
// real sibling sections: the bare form stays a phantom and must
// never alias into a sibling's data.
export function letteredSectionCanons(
    sections: Iterable<string | null | undefined>,
    semester: number,
): Set<string> {
    const letters = new Set<string>();
    for (const section of sections) {
        const canon = canonSection(section, semester);
        if (canon && canon !== String(semester)) letters.add(canon);
    }
    return letters;
}

export function isSoleASection(
    sections: Iterable<string | null | undefined>,
    semester: number,
): boolean {
    const letters = letteredSectionCanons(sections, semester);
    return letters.size === 1 && letters.has(`${semester}A`);
}

export function resolveSectionAlias(
    section: string | null | undefined,
    semester: number,
    knownSections: Iterable<string | null | undefined>,
): string {
    const canon = canonSection(section, semester) ?? String(semester);
    if (
        (canon === String(semester) || canon === `${semester}A`)
        && isSoleASection(knownSections, semester)
    ) {
        return String(semester);
    }
    return canon;
}

export function sectionsEquivalent(
    a: string | null | undefined,
    b: string | null | undefined,
    semester: number,
    knownSections: Iterable<string | null | undefined>,
): boolean {
    const known = [...knownSections];
    return resolveSectionAlias(a, semester, known)
        === resolveSectionAlias(b, semester, known);
}

// Every stored spelling that means this section, for SQL matching.
// Under the sole-A alias both spellings (plus the bare letter) count,
// so rows written before the alias existed keep matching.
export function sectionAliasVariants(
    section: string | null | undefined,
    semester: number,
    knownSections: Iterable<string | null | undefined>,
): string[] {
    const known = [...knownSections];
    const resolved = resolveSectionAlias(section, semester, known);
    if (resolved === String(semester) && isSoleASection(known, semester)) {
        return [String(semester), `${semester}A`, 'A'];
    }
    const bare = resolved.startsWith(String(semester))
        ? resolved.slice(String(semester).length)
        : resolved;
    return [...new Set([resolved, bare].filter(Boolean))];
}

// Canonical section list for pickers: dedupe spellings and resolve
// the sole-A alias to the bare form, so BAI shows one "2" choice,
// never both "2" and "2A". With real sibling sections (2A + 2B)
// the bare form is a phantom and drops out. A lone bare form
// (single-section programme) stays.
export function collapseSectionCanons(
    sections: Iterable<string | null | undefined>,
    semester: number,
): string[] {
    const canons = [...new Set(
        [...sections].map((s) => canonSection(s, semester)).filter(Boolean),
    )] as string[];
    const letters = letteredSectionCanons(canons, semester);
    if (letters.size >= 1 && !isSoleASection(canons, semester)) {
        return canons.filter((canon) => canon !== String(semester));
    }
    return [...new Set(canons.map((canon) => resolveSectionAlias(canon, semester, canons)))];
}
