// Shared course search: GPA form and timetable Add use the same scoring
// over preset_courses (code, name, aliases). "oop" finds Object Oriented
// Programming, "p" finds Programming Fundamentals.
export interface SearchableCourse {
    code: string;
    name: string;
    aliases?: string[];
}

export function courseSearchScore(course: SearchableCourse, rawQuery: string): number {
    const query = rawQuery.trim().toLowerCase();
    if (!query) return 1;
    const acronym = course.name.split(/\s+/).map((w) => w[0]?.toLowerCase() ?? '').join('');
    const lowerName = course.name.toLowerCase();
    const lowerCode = course.code.toLowerCase();
    const aliases = course.aliases?.map((a) => a.toLowerCase()) ?? [];
    if (acronym === query || aliases.includes(query) || lowerCode === query) return 3;
    if (
        acronym.startsWith(query)
        || aliases.some((a) => a.startsWith(query))
        || lowerName.startsWith(query)
        || lowerCode.startsWith(query)
        || lowerName.split(/\s+/).some((word) => word.startsWith(query))
    ) return 2;
    if (lowerName.includes(query) || lowerCode.includes(query) || aliases.some((a) => a.includes(query))) return 1;
    return 0;
}

export function searchCourses<T extends SearchableCourse>(courses: T[], query: string, limit = 50): T[] {
    return courses
        .map((course) => ({ course, score: courseSearchScore(course, query) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.course.code.localeCompare(b.course.code))
        .slice(0, limit)
        .map((item) => item.course);
}
