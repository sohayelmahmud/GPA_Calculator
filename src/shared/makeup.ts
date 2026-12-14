// Makeup class date/time logic (pure, shared by client + tests).
// Dates are local YYYY-MM-DD strings; string compare is date compare.

export type MakeupStatus = 'past' | 'today' | 'upcoming';

// Same types as regular timetable slots.
export const MAKEUP_TYPES = ['Lecture', 'Lab', 'Hybrid'] as const;
export type MakeupType = (typeof MAKEUP_TYPES)[number];

export function normalizeMakeupType(value: unknown): MakeupType {
    const raw = String(value ?? '').trim().toLowerCase();
    if (raw.includes('lab')) return 'Lab';
    if (raw.includes('hybrid')) return 'Hybrid';
    return 'Lecture';
}

export function makeupStatus(date: string, today: string): MakeupStatus {
    if (date < today) return 'past';
    if (date > today) return 'upcoming';
    return 'today';
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// Weekday abbreviation for a YYYY-MM-DD date, timezone-safe (UTC noon).
export function weekdayOfDate(date: string): string {
    const parsed = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return '';
    return WEEKDAYS[parsed.getUTCDay()];
}

export function localDateString(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Half-open overlap: back-to-back classes do not clash.
export function timesOverlap(
    aStart: string,
    aEnd: string,
    bStart: string,
    bEnd: string,
): boolean {
    if (!aStart || !aEnd || !bStart || !bEnd) return false;
    return aStart < bEnd && aEnd > bStart;
}

export interface MakeupLike {
    date: string;
    start: string;
}

// CR list order: today/upcoming first (soonest first), past last
// (most recent first, greyed in the UI, never auto-deleted).
export function sortMakeupForCr<T extends MakeupLike>(list: T[], today: string): T[] {
    return [...list].sort((a, b) => {
        const aPast = a.date < today;
        const bPast = b.date < today;
        if (aPast !== bPast) return aPast ? 1 : -1;
        const byDate = aPast ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date);
        return byDate || a.start.localeCompare(b.start);
    });
}
