// Deadline vs task semantics (Jim, 14 Dec 2026):
// A section deadline is a fact about the section, not a personal
// task. Marking it submitted strikes it through in place. On Home
// it stays until its calendar date has passed, then leaves; on
// Calendar past days keep their deadlines (Jim, 15 Dec 2026) so a
// student can look back at what was due and whether they marked it.
// Own (Study/Personal) tasks keep task behaviour: done
// leaves the open lists.

export interface DeadlineLike {
  scope: 'section' | 'personal';
  kind?: string | null;
  dueAt: string;
  done: boolean;
  tag?: string | null;
  tags?: Array<{ title: string; color?: string; group?: string }>;
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** True once the deadline's calendar date is before today. */
export function isPastDeadlineDate(dueAt: string, now = new Date()): boolean {
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return false;
  return startOfLocalDay(due).getTime() < startOfLocalDay(now).getTime();
}

/** Section deadline still shown on Home (today or later). */
export function isVisibleDeadline(task: DeadlineLike, now = new Date()): boolean {
  return task.scope === 'section' && !isPastDeadlineDate(task.dueAt, now);
}

/**
 * Due within the next 24 hours. Includes earlier today (the date
 * has not passed yet); excludes anything whose date already passed.
 */
export function isNext24Hours(dueAt: string, now = new Date()): boolean {
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return false;
  if (isPastDeadlineDate(dueAt, now)) return false;
  return due.getTime() <= now.getTime() + 24 * 60 * 60 * 1000;
}

/**
 * The tag the CR added to a deadline (Quiz/Assignment/Lab/custom),
 * shown in the bottom-right chip. No tag -> no chip. Priority tags
 * are own-task machinery, never the deadline chip.
 */
export function deadlineTag(task: DeadlineLike): string | undefined {
  const main = task.tags?.find(
    (tag) => tag.title && tag.group !== 'Priority' && !/^(high|mid|low)$/i.test(tag.title),
  );
  return main?.title ?? (task.tag?.trim() ? task.tag : undefined);
}

/**
 * Home Deadlines card: ONLY CR-added section deadlines (Jim,
 * 14 Dec 2026). Own tasks get their own Tasks card under it
 * when Show on Home is on (Jim, 16 Dec 2026) — never mixed in.
 */
export function homeEntries<T extends DeadlineLike>(tasks: T[], now = new Date()) {
  // Marked deadlines sink to the bottom of their group, still
  // visible faded (Jim, 17 Dec 2026): Next 24 hours shows all,
  // pending first; Upcoming is sliced to the short top 5 AFTER
  // sinking, so a marked one shows only if still in the top 5.
  const byPendingThenDue = (a: T, b: T) =>
    Number(a.done) - Number(b.done) || a.dueAt.localeCompare(b.dueAt);
  const visible = tasks.filter((task) => isVisibleDeadline(task, now));
  return {
    next24: visible.filter((task) => isNext24Hours(task.dueAt, now)).sort(byPendingThenDue),
    upcoming: visible.filter((task) => !isNext24Hours(task.dueAt, now)).sort(byPendingThenDue),
  };
}

/**
 * Home Tasks card (Show on Home on): today's own pending tasks
 * always show; upcoming (after today) capped at the user's
 * picker count (0 = Off). Done and overdue own tasks stay off.
 */
export function homeTaskEntries<T extends DeadlineLike>(tasks: T[], now = new Date(), upcomingCount = 5) {
  const todayStart = startOfLocalDay(now).getTime();
  const dueDay = (t: T) => { const d = new Date(t.dueAt); return Number.isNaN(d.getTime()) ? -1 : startOfLocalDay(d).getTime(); };
  const open = tasks
    .filter((t) => t.scope === 'personal' && !t.done)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return {
    today: open.filter((t) => dueDay(t) === todayStart),
    upcoming: upcomingCount > 0 ? open.filter((t) => dueDay(t) > todayStart).slice(0, upcomingCount) : [],
  };
}

/**
 * CR deadlines page (Jim, 16 Dec 2026): upcoming (today or later)
 * on top in due order; past ones collapse under a simple "Past"
 * section, most recent first — not mixed into the upcoming list.
 */
export function crDeadlineGroups<T extends DeadlineLike>(tasks: T[], now = new Date()) {
  const upcoming = tasks
    .filter((task) => !isPastDeadlineDate(task.dueAt, now))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const past = tasks
    .filter((task) => isPastDeadlineDate(task.dueAt, now))
    .sort((a, b) => b.dueAt.localeCompare(a.dueAt));
  return { upcoming, past };
}

/** Own-task portion a personal row belongs to. Legacy rows: Personal. */
export const TASK_GROUP_SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * Own-task group slug stored in tasks.kind. Personal is the
 * default; Study and user-created groups are their slug, so
 * existing study tasks land in a Study group unchanged. Legacy
 * rows without a valid kind read as Personal.
 */
export function ownTaskKind(task: DeadlineLike): string {
  const kind = typeof task.kind === 'string' ? task.kind.trim().toLowerCase() : '';
  return kind && kind !== 'deadline' && TASK_GROUP_SLUG.test(kind) ? kind : 'personal';
}

/** Group display name -> kind slug ("Study" -> "study"). */
export function taskGroupSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

/** Kind slug -> display name when no saved group name is known. */
export function taskGroupName(slug: string): string {
  return slug.split('-').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') || 'Personal';
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local YYYY-MM-DD key for a deadline's due date. */
export function deadlineDateKey(dueAt: string): string | undefined {
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return undefined;
  return `${due.getFullYear()}-${pad2(due.getMonth() + 1)}-${pad2(due.getDate())}`;
}

/**
 * Calendar only: every section deadline on that local date,
 * past included, in due order. Home/Tasks keep their own filters.
 */
export function calendarDeadlinesOnDate<T extends DeadlineLike>(tasks: T[], dateKey: string, includeOwn = false): T[] {
  return tasks
    .filter((task) => (task.scope === 'section' || (includeOwn && task.scope === 'personal'))
      && deadlineDateKey(task.dueAt) === dateKey)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

/** Calendar only: dates carrying a deadline dot, past included. */
export function calendarDeadlineDates(tasks: DeadlineLike[], includeOwn = false): Set<string> {
  const dates = new Set<string>();
  for (const task of tasks) {
    if (task.scope !== 'section' && !(includeOwn && task.scope === 'personal')) continue;
    const key = deadlineDateKey(task.dueAt);
    if (key) dates.add(key);
  }
  return dates;
}

/** Move a task to another local day, keeping its time of day. */
export function movedDueAt(dueAt: string, dateKey: string): string | undefined {
  const due = new Date(dueAt);
  const [y, m, d] = dateKey.split('-').map(Number);
  if (Number.isNaN(due.getTime()) || !y || !m || !d) return undefined;
  return new Date(y, m - 1, d, due.getHours(), due.getMinutes(), 0, 0).toISOString();
}

export interface OwnTaskLike extends DeadlineLike { doneAt?: string | null }

// Previous logic (kept, Jim 16 Dec 2026): a task marked done
// today moved into Today whatever its scheduled day was.
// /**
//  * Own Tasks page groups (Jim, 16 Dec 2026): Overdue collapsed at
//  * top (ignored tasks stay out of the way), Today pending first
//  * with tasks marked done today at the bottom of Today (faded),
//  * Upcoming, then Done collapsed (previous days only). After
//  * today passes, today-done moves to Done and unfinished Today
//  * tasks move to Overdue — both fall out of the date checks.
//  */
// export function ownTaskGroups<T extends OwnTaskLike & { id?: number }>(tasks: T[], now = new Date(), order: number[] = []) {
//   const todayStart = startOfLocalDay(now).getTime();
//   const tomorrowStart = todayStart + 86400000;
//   const dueDay = (t: T) => { const d = new Date(t.dueAt); return Number.isNaN(d.getTime()) ? todayStart : startOfLocalDay(d).getTime(); };
//   const doneToday = (t: T) => {
//     if (!t.done) return false;
//     const at = t.doneAt ? new Date(t.doneAt).getTime() : NaN;
//     if (!Number.isNaN(at)) return at >= todayStart && at < tomorrowStart;
//     // Legacy/cache rows without doneAt: due today counts as today.
//     return dueDay(t) === todayStart;
//   };
//   const rank = new Map(order.map((id, i) => [id, i]));
//   const byDue = (a: T, b: T) => {
//     const ra = a.id !== undefined ? rank.get(a.id) : undefined;
//     const rb = b.id !== undefined ? rank.get(b.id) : undefined;
//     if (ra !== undefined && rb !== undefined) return ra - rb;
//     if (ra !== undefined) return -1;
//     if (rb !== undefined) return 1;
//     return a.dueAt.localeCompare(b.dueAt);
//   };
//   const open = tasks.filter((t) => !t.done);
//   return {
//     overdue: open.filter((t) => dueDay(t) < todayStart).sort(byDue),
//     today: open.filter((t) => dueDay(t) === todayStart).sort(byDue),
//     todayDone: tasks.filter(doneToday).sort((a, b) => String(a.doneAt ?? a.dueAt).localeCompare(String(b.doneAt ?? b.dueAt))),
//     upcoming: open.filter((t) => dueDay(t) > todayStart).sort(byDue),
//     done: tasks.filter((t) => t.done && !doneToday(t)).sort(byDue),
//   };
// }
/**
 * Own Tasks page groups (Jim, 16 Dec 2026): a done task stays in
 * its scheduled day's section, faded at the bottom of that day —
 * marking tomorrow's task done today does not pull it into Today.
 * Only once the scheduled day passes does it move to the Done
 * collapse. Overdue collapsed at top holds unfinished past tasks.
 */
export function ownTaskGroups<T extends OwnTaskLike & { id?: number }>(tasks: T[], now = new Date(), order: number[] = []) {
  const todayStart = startOfLocalDay(now).getTime();
  const dueDay = (t: T) => { const d = new Date(t.dueAt); return Number.isNaN(d.getTime()) ? todayStart : startOfLocalDay(d).getTime(); };
  const rank = new Map(order.map((id, i) => [id, i]));
  const byDue = (a: T, b: T) => {
    const ra = a.id !== undefined ? rank.get(a.id) : undefined;
    const rb = b.id !== undefined ? rank.get(b.id) : undefined;
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.dueAt.localeCompare(b.dueAt);
  };
  // Within a day: pending first, done faded at the bottom.
  const byDayThenDone = (a: T, b: T) => dueDay(a) - dueDay(b) || Number(a.done) - Number(b.done) || byDue(a, b);
  return {
    overdue: tasks.filter((t) => !t.done && dueDay(t) < todayStart).sort(byDue),
    today: tasks.filter((t) => !t.done && dueDay(t) === todayStart).sort(byDue),
    todayDone: tasks.filter((t) => t.done && dueDay(t) === todayStart).sort(byDue),
    upcoming: tasks.filter((t) => dueDay(t) > todayStart).sort(byDayThenDone),
    done: tasks.filter((t) => t.done && dueDay(t) < todayStart).sort(byDue),
  };
}
