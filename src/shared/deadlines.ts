// Deadline vs task semantics (Jim, 14 Dec 2026):
// A section deadline is a fact about the section, not a personal
// task. Marking it submitted strikes it through in place; it stays
// visible until its calendar date has passed, then leaves student
// views. Own (Study/Personal) tasks keep task behaviour: done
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

/** Section deadline still shown to students (today or later). */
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
 * Home card entries: ONLY CR-added section deadlines (Jim, 14 Dec
 * 2026) — no personal/study tasks. Marked deadlines stay in place
 * until their date passes.
 */
export function homeEntries<T extends DeadlineLike>(tasks: T[], now = new Date()) {
  const visible = tasks
    .filter((task) => isVisibleDeadline(task, now))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return {
    next24: visible.filter((task) => isNext24Hours(task.dueAt, now)),
    upcoming: visible.filter((task) => !isNext24Hours(task.dueAt, now)),
  };
}

/** Own-task portion a personal row belongs to. Legacy rows: Personal. */
export function ownTaskKind(task: DeadlineLike): 'study' | 'personal' {
  return task.kind === 'study' ? 'study' : 'personal';
}
