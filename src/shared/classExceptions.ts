// Class changes (cancelled / online / class off) — pure logic shared
// by client, worker and tests. Dates are local YYYY-MM-DD strings;
// string compare is date compare.
//
// A class exception targets one weekly timetable slot. It matches by
// slot id, or by course+day+start+end when the id differs (the same
// class can be stored as a section slot and a shared slot with
// different ids). Cancelled needs no replacement date — a makeup
// class is added separately only if the teacher gives one. Online
// keeps the same day/time, only the room changes. Class off hides
// the slot from its start date until its end date, or permanently;
// dates before the start stay normal history.

export const CLASS_EXCEPTION_TYPES = ['cancelled', 'online', 'off'] as const;
export type ClassExceptionType = (typeof CLASS_EXCEPTION_TYPES)[number];

export interface ClassException {
    id: string;
    program: string;
    semester: number;
    section: string | null;
    slotId: string;
    courseCode: string;
    day: string;
    start: string;
    end: string;
    type: ClassExceptionType;
    startDate: string;
    endDate: string | null;
    permanent: boolean;
    note: string;
    link: string;
    // Bulk marks (whole day / classes-off period) create one row
    // per affected slot sharing a group id, so the whole mark can
    // be listed and removed together. Single marks have no group.
    groupId?: string;
    scope?: 'single' | 'whole-day' | 'classes-off';
}

export interface ExceptionSlotLike {
    id: string;
    course_code: string;
    day_of_week: string;
    start_time: string;
    end_time: string;
    room: string;
}

export type ClassStatus = 'cancelled' | 'online';

export function normalizeClassExceptionType(value: unknown): ClassExceptionType | null {
    const raw = String(value ?? '').trim().toLowerCase();
    return (CLASS_EXCEPTION_TYPES as readonly string[]).includes(raw)
        ? (raw as ClassExceptionType)
        : null;
}

export function exceptionCoversDate(
    exception: Pick<ClassException, 'startDate' | 'endDate' | 'permanent'>,
    date: string,
): boolean {
    if (date < exception.startDate) return false;
    if (exception.permanent) return true;
    return !exception.endDate || date <= exception.endDate;
}

function exceptionMatchesSlot(exception: ClassException, slot: ExceptionSlotLike): boolean {
    if (exception.slotId && exception.slotId === slot.id) return true;
    return exception.courseCode.toUpperCase() === slot.course_code.toUpperCase()
        && exception.day.slice(0, 3).toLowerCase() === slot.day_of_week.slice(0, 3).toLowerCase()
        && exception.start === slot.start_time
        && exception.end === slot.end_time;
}

// When several changes cover the same class on the same date, the
// strongest wins: off hides it, cancelled greys it, online moves it.
const TYPE_PRIORITY: Record<ClassExceptionType, number> = { online: 1, cancelled: 2, off: 3 };

export function matchingException(
    exceptions: ClassException[],
    slot: ExceptionSlotLike,
    date: string,
): ClassException | null {
    let best: ClassException | null = null;
    for (const exception of exceptions) {
        if (!exceptionCoversDate(exception, date)) continue;
        if (!exceptionMatchesSlot(exception, slot)) continue;
        if (!best || TYPE_PRIORITY[exception.type] > TYPE_PRIORITY[best.type]) best = exception;
    }
    return best;
}

export type WithClassStatus<T extends ExceptionSlotLike> = T & {
    classStatus?: ClassStatus;
    exceptionNote?: string;
    exceptionLink?: string;
};

// Apply one date's class changes to that date's slots: off slots are
// removed, cancelled slots stay greyed (tagged by the UI), online
// slots keep day/time with room "Online".
export function applyClassExceptions<T extends ExceptionSlotLike>(
    slots: T[],
    exceptions: ClassException[],
    date: string,
): Array<WithClassStatus<T>> {
    if (!exceptions.length) return slots;
    const result: Array<WithClassStatus<T>> = [];
    for (const slot of slots) {
        const exception = matchingException(exceptions, slot, date);
        if (!exception) {
            result.push(slot);
        } else if (exception.type === 'off') {
            continue;
        } else if (exception.type === 'cancelled') {
            result.push({
                ...slot,
                classStatus: 'cancelled',
                exceptionNote: exception.note,
                exceptionLink: exception.link,
            });
        } else {
            result.push({
                ...slot,
                room: 'Online',
                classStatus: 'online',
                exceptionNote: exception.note,
                exceptionLink: exception.link,
            });
        }
    }
    return result;
}

// Hero/next-class picks skip cancelled classes (off classes are
// already removed by applyClassExceptions).
export function isHeroEligible(slot: { classStatus?: ClassStatus }): boolean {
    return slot.classStatus !== 'cancelled';
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isValidDateString = (value: unknown): value is string => {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
    // Round-trip: Date.parse rolls 2026-02-31 over to March, so a
    // NaN check alone accepts impossible dates.
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

// Shared validation for create/update bodies. Returns the cleaned
// fields or null when invalid. Permanent only applies to class off;
// cancelled/online always carry a date range (end defaults to start).
export function parseClassExceptionFields(body: any): {
    type: ClassExceptionType;
    startDate: string;
    endDate: string | null;
    permanent: boolean;
    note: string;
    link: string;
} | null {
    const type = normalizeClassExceptionType(body?.type);
    const startDate = typeof body?.startDate === 'string' ? body.startDate.trim() : '';
    if (!type || !isValidDateString(startDate)) return null;
    const permanent = type === 'off' && body?.permanent === true;
    let endDate: string | null = null;
    if (!permanent) {
        const rawEnd = typeof body?.endDate === 'string' && body.endDate.trim()
            ? body.endDate.trim()
            : startDate;
        if (!isValidDateString(rawEnd) || rawEnd < startDate) return null;
        endDate = rawEnd;
    }
    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const link = typeof body?.link === 'string' ? body.link.trim().slice(0, 500) : '';
    if (link && !/^https?:\/\/\S+$/.test(link)) return null;
    return { type, startDate, endDate, permanent, note, link };
}

export type BulkClassChangeScope = 'whole-day' | 'classes-off';

export interface BulkSlotLike {
    day: string;
    start: string;
    end: string;
    type: string;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Which weekly slots a bulk mark touches. Whole day: every regular
// class on that date's weekday (hybrid/no-day slots have no dated
// occurrence, so they are left out). Classes-off period: every
// dated class in the section; the exception's own date range or
// permanent flag decides which dates hide, past stays history.
export function selectBulkSlots<T extends BulkSlotLike>(
    slots: T[],
    scope: BulkClassChangeScope,
    startDate: string,
): T[] {
    const dated = slots.filter((slot) =>
        slot.type !== 'Hybrid' && slot.day && slot.start && slot.end && slot.end > slot.start);
    if (scope === 'classes-off') return dated;
    const parsed = new Date(`${startDate}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return [];
    const weekday = WEEKDAY_NAMES[parsed.getUTCDay()];
    return dated.filter((slot) => slot.day.slice(0, 3) === weekday);
}
