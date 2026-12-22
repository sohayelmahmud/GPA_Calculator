import { pktToday } from './studyPlan.ts';

// Attendance calculator logic (Jim, 19 Dec 2026). Pure: the page
// stores only attended/missed inputs + required percent; every
// percentage / can-miss / must-attend value is calculated fresh.

export type AttendancePart = 'theory' | 'lab';

export interface AttendanceEntryInput {
  attended: number;
  missed: number;
}

export type AttendanceStatus =
  | 'no-classes'
  | 'can-miss'
  | 'exact'
  | 'must-attend'
  | 'impossible'
  | 'no-minimum';

export interface AttendanceResult {
  held: number;
  percent: number | null;
  status: AttendanceStatus;
  /** Classes that can still be missed while staying >= target. */
  canMiss: number | null;
  /** Consecutive classes that must be attended to reach target. */
  mustAttend: number | null;
}

export function attendanceResult(
  attended: number,
  missed: number,
  targetPercent: number,
): AttendanceResult {
  const held = attended + missed;
  const percent = held > 0 ? (attended / held) * 100 : null;
  if (held === 0) {
    return { held, percent, status: 'no-classes', canMiss: null, mustAttend: null };
  }
  const target = targetPercent / 100;
  if (target <= 0) {
    return { held, percent, status: 'no-minimum', canMiss: null, mustAttend: 0 };
  }
  if (target >= 1) {
    // 100% required: one miss can never be recovered.
    return missed > 0
      ? { held, percent, status: 'impossible', canMiss: 0, mustAttend: null }
      : { held, percent, status: 'exact', canMiss: 0, mustAttend: 0 };
  }
  if (percent !== null && percent >= targetPercent) {
    const canMiss = Math.max(0, Math.floor(attended / target - held + 1e-9));
    return {
      held, percent,
      status: canMiss > 0 ? 'can-miss' : 'exact',
      canMiss, mustAttend: 0,
    };
  }
  const mustAttend = Math.max(1, Math.ceil((target * held - attended) / (1 - target) - 1e-9));
  return { held, percent, status: 'must-attend', canMiss: 0, mustAttend };
}

export interface RemainingResult {
  status: 'secured' | 'can-miss' | 'exact' | 'must-attend' | 'impossible' | 'no-minimum';
  canMiss: number | null;
  mustAttend: number | null;
  /** Percent if every remaining class is attended / missed. */
  maxPercent: number | null;
  minPercent: number | null;
}

/** Exact outcome inside a known number of remaining sessions
 *  (future permanent-off date): secured if missing all remaining
 *  still meets target, impossible if attending all still misses it. */
export function attendanceWithRemaining(
  attended: number, missed: number, targetPercent: number, remaining: number,
): RemainingResult {
  const held = attended + missed;
  const total = held + remaining;
  const maxPercent = total > 0 ? ((attended + remaining) / total) * 100 : null;
  const minPercent = total > 0 ? (attended / total) * 100 : null;
  if (targetPercent <= 0) return { status: 'no-minimum', canMiss: remaining, mustAttend: 0, maxPercent, minPercent };
  if (maxPercent !== null && maxPercent < targetPercent) {
    return { status: 'impossible', canMiss: 0, mustAttend: null, maxPercent, minPercent };
  }
  if (minPercent !== null && minPercent >= targetPercent) {
    return { status: 'secured', canMiss: remaining, mustAttend: 0, maxPercent, minPercent };
  }
  if (total === 0) return { status: 'exact', canMiss: 0, mustAttend: 0, maxPercent, minPercent };
  // Exact end state: every remaining session will be held, so the
  // student must attend enough of them for the final total to meet
  // target. (0 attended / 0 held, 85%, 10 left -> attend 9, miss 1;
  // the old current-percent formula said exact 0/0 there.)
  const mustAttend = Math.max(0, Math.ceil((targetPercent / 100) * total - attended - 1e-9));
  const canMiss = remaining - mustAttend;
  const percent = held > 0 ? (attended / held) * 100 : null;
  const status = mustAttend === 0 ? 'secured'
    : percent === null || percent < targetPercent ? 'must-attend'
    : canMiss > 0 ? 'can-miss' : 'exact';
  return { status, canMiss, mustAttend, maxPercent, minPercent };
}

export interface AttendanceCourseLike {
  code: string;
  name: string;
  has_lab: boolean;
}

export interface AttendanceSlotLike {
  course_code: string;
  slot_type: string;
  day_of_week?: string;
  start_time?: string;
  end_time?: string;
  teacher_name?: string;
}

export interface AttendanceExceptionLike {
  courseCode: string;
  type: 'cancelled' | 'online' | 'off';
  startDate: string;
  endDate: string | null;
  permanent: boolean;
  day?: string;
  start?: string;
  end?: string;
}

export interface AttendanceMakeupLike {
  courseCode: string;
  type: string;
  date: string;
}

export interface AttendanceCard {
  key: string;
  code: string;
  name: string;
  part: AttendancePart;
  /** Class off state from CR classExceptions, if any covers today. */
  off: {
    kind: 'permanent' | 'range' | 'future-permanent';
    until: string | null;
    startDate?: string;
    remainingSessions?: number;
  } | null;
}

const partOfType = (slotType: string): AttendancePart | 'hybrid' | null => {
  const type = slotType.trim().toLowerCase();
  if (type.includes('hybrid') || type.includes('online')) return 'hybrid';
  if (type.includes('lab')) return 'lab';
  if (type.includes('lecture') || type.includes('theory')) return 'theory';
  return null;
};

/**
 * Hybrid signal (Jim, 19 Dec 2026): live EW slot is slot_type
 * "online", teacher_name "HYBRID", no day/time — checking only
 * slot_type "hybrid" missed it and a Theory card showed. Any of
 * the three signals marks the slot hybrid (no attendance needed).
 */
const isHybridSlot = (slot: AttendanceSlotLike): boolean =>
  partOfType(slot.slot_type) === 'hybrid'
  || (slot.teacher_name ?? '').trim().toUpperCase() === 'HYBRID'
  || (!slot.day_of_week?.trim() && !slot.start_time?.trim() && !slot.end_time?.trim());

const partOfSlot = (slot: AttendanceSlotLike): AttendancePart | 'hybrid' | null => {
  if (isHybridSlot(slot)) return 'hybrid';
  return partOfType(slot.slot_type);
};

/**
 * Cards from schedule courses: hybrid courses skipped (no attendance
 * requirement), lab separate from theory, dropped courses skipped,
 * hidden courses kept (attendance is still required). A part whose
 * slots are all permanently off (classExceptions covering today)
 * moves to the collapsed Classes off section; a range off pauses it.
 */
export function attendanceCards(
  courses: AttendanceCourseLike[],
  slots: AttendanceSlotLike[],
  droppedCodes: Iterable<string> = [],
  exceptions: AttendanceExceptionLike[] = [],
  today: string = pktToday(),
  makeupClasses: AttendanceMakeupLike[] = [],
): AttendanceCard[] {
  const dropped = new Set([...droppedCodes].map((code) => code.toUpperCase()));
  const cards: AttendanceCard[] = [];
  for (const course of courses) {
    const code = course.code.toUpperCase();
    if (dropped.has(code)) continue;
    const courseSlots = slots.filter((slot) => slot.course_code.toUpperCase() === code);
    const parts = new Set<AttendancePart>();
    for (const slot of courseSlots) {
      const part = partOfSlot(slot);
      if (part === 'theory' || part === 'lab') parts.add(part);
      // Unknown type but a real dated slot: count as theory.
      else if (part === null) parts.add('theory');
      // Hybrid slot: that part needs no attendance card; a
      // non-hybrid lab slot of the same course still shows.
    }
    // Every slot hybrid -> no card. No slots at all (hidden course
    // slots are filtered out upstream) -> theory card kept.
    if (parts.size === 0 && courseSlots.length > 0) continue;
    if (parts.size === 0) parts.add('theory');
    if (course.has_lab && parts.has('theory')) parts.add('lab');
    for (const part of (['theory', 'lab'] as AttendancePart[]).filter((p) => parts.has(p))) {
      cards.push({
        key: `${code}:${part.toUpperCase()}`, code, name: course.name, part,
        off: offStateFor(code, part, courseSlots, exceptions, today, makeupClasses),
      });
    }
  }
  return cards;
}

function offStateFor(
  code: string,
  part: AttendancePart,
  courseSlots: AttendanceSlotLike[],
  exceptions: AttendanceExceptionLike[],
  today: string,
  makeupClasses: AttendanceMakeupLike[] = [],
): AttendanceCard['off'] {
  const partSlots = courseSlots.filter((slot) => partOfSlot(slot) === part);
  if (partSlots.length === 0) return null;
  // An exception matches a slot by course + day/time when given;
  // course-only rows (bulk) match every slot of the course.
  const matches = (slot: AttendanceSlotLike, ex: AttendanceExceptionLike) =>
    ex.courseCode.toUpperCase() === code
    && (!ex.day || ex.day === slot.day_of_week)
    && (!ex.start || ex.start === slot.start_time)
    && (!ex.end || ex.end === slot.end_time);
  const active = exceptions.filter((ex) => ex.type === 'off'
    && ex.startDate <= today
    && (ex.permanent || !ex.endDate || ex.endDate >= today));
  const allOff = partSlots.every((slot) => active.some((ex) => matches(slot, ex)));
  if (!allOff) {
    // Future permanent off (Jim, 19 Dec 2026): every slot of the part
    // goes permanently off from a future date -> exact remaining
    // scheduled sessions until that date can be counted.
    const future = exceptions.filter((ex) => ex.type === 'off' && ex.permanent && ex.startDate > today);
    const futureStart = future
      .filter((ex) => partSlots.some((slot) => matches(slot, ex)))
      .map((ex) => ex.startDate).sort()[0];
    if (futureStart && partSlots.every((slot) => future.some((ex) => ex.startDate === futureStart && matches(slot, ex)))) {
      return {
        kind: 'future-permanent', until: null, startDate: futureStart,
        remainingSessions: countRemainingSessions(code, part, partSlots, exceptions, makeupClasses, today, futureStart),
      };
    }
    return null;
  }
  const covering = active.filter((ex) => partSlots.some((slot) => matches(slot, ex)));
  if (covering.some((ex) => ex.permanent)) return { kind: 'permanent', until: null };
  const until = covering.map((ex) => ex.endDate).filter(Boolean).sort().slice(-1)[0] ?? null;
  return { kind: 'range', until };
}

const DAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Scheduled sessions from today up to (not including) offStart:
 *  weekly slots by weekday, cancelled/off exception dates excluded,
 *  online counts, makeup sessions of this course/part added. */
export function countRemainingSessions(
  code: string,
  part: AttendancePart,
  partSlots: AttendanceSlotLike[],
  exceptions: AttendanceExceptionLike[],
  makeupClasses: AttendanceMakeupLike[],
  today: string,
  offStart: string,
): number {
  let count = 0;
  const start = new Date(`${today}T00:00:00Z`);
  const end = new Date(`${offStart}T00:00:00Z`);
  for (let day = new Date(start); day < end; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    const weekday = day.getUTCDay();
    for (const slot of partSlots) {
      if (DAY_INDEX[slot.day_of_week ?? ''] !== weekday) continue;
      const excluded = exceptions.some((ex) => (ex.type === 'cancelled' || ex.type === 'off')
        && ex.courseCode.toUpperCase() === code
        && (!ex.day || ex.day === slot.day_of_week)
        && (!ex.start || ex.start === slot.start_time)
        && (!ex.end || ex.end === slot.end_time)
        && ex.startDate <= date
        && (ex.permanent || !ex.endDate || ex.endDate >= date));
      if (!excluded) count += 1;
    }
  }
  for (const makeup of makeupClasses) {
    if (makeup.courseCode.toUpperCase() !== code) continue;
    if (partOfType(makeup.type) !== part) continue;
    if (makeup.date >= today && makeup.date < offStart) count += 1;
  }
  return count;
}
