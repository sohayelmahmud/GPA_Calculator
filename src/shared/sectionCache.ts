// Per-program section list cache payload. The profile picker asks
// for one program at a time; caching that program's semesters and
// section choices keeps the picker fast without serving another
// program's sections.
export type SectionChoice = {
    section_short: string;
    section_code: string | null;
};

export type ProgramSectionsCache = {
    term: string;
    semesters: number[];
    sections: Record<string, SectionChoice[]>;
};

export const SECTION_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;

export function sectionCacheKey(program: string): string {
    return `sections:v1:${program.trim().toUpperCase()}`;
}

export function parseProgramSectionsCache(
    value: unknown,
    term: string,
): ProgramSectionsCache | null {
    if (!value || typeof value !== 'object') return null;
    const cache = value as Partial<ProgramSectionsCache>;
    if (cache.term !== term) return null;
    if (!Array.isArray(cache.semesters)
        || !cache.semesters.every((n) => Number.isInteger(n) && n > 0)) return null;
    if (!cache.sections || typeof cache.sections !== 'object') return null;
    for (const choices of Object.values(cache.sections)) {
        if (!Array.isArray(choices)) return null;
        for (const choice of choices) {
            if (!choice || typeof choice.section_short !== 'string'
                || (choice.section_code !== null && typeof choice.section_code !== 'string')) {
                return null;
            }
        }
    }
    return cache as ProgramSectionsCache;
}
