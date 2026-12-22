// Study Plans V1 pure logic (Jim, 19 Dec 2026).
//
// One question: "What do I study today, and am I still on track?"
// Topics/day capacity (the planned timer handles minutes later),
// paste topics one per line, missed days rebalance three ways.
// Spaced revision passes and the timer are later bucket items.
//
// Dates are date-only strings (YYYY-MM-DD) in Asia/Karachi. All date
// math runs on UTC midnights so DST/timezone never shifts a day.

export interface StudyPlanItem {
  id: string;
  title: string;
  sortOrder: number;
  scheduledDate: string | null;
  done: boolean;
  doneAt: string | null;
}

export interface StudyPlanTag { title: string; color: string; group: string; }

export interface StudyPlan {
  id: string;
  name: string;
  /** Tags imported from the Tasks page (Jim, 20 Dec 2026). */
  tags: StudyPlanTag[];
  /** Exam / target date, or null for an open-ended plan. */
  targetDate: string | null;
  courseCode: string | null;
  topicsPerDay: number;
  /** Weekdays with no study, 0 = Sunday … 6 = Saturday. */
  restDays: number[];
  /** Days kept free for revision right before the target date. */
  revisionBufferDays: number;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  items: StudyPlanItem[];
}

export const MAX_PLAN_TOPICS = 500;
export const MAX_PLAN_NAME = 80;
export const MAX_TOPIC_TITLE = 200;

// --- Date-only helpers ----------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function toUtc(dateOnly: string): number {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function addDays(dateOnly: string, days: number): string {
  return new Date(toUtc(dateOnly) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

export function weekdayOf(dateOnly: string): number {
  return new Date(toUtc(dateOnly)).getUTCDay();
}

/** Today in Asia/Karachi as a date-only string. */
export function pktToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

// --- Topic paste ----------------------------------------------------------

/** One topic per line. Leading bullets/numbers stripped, blanks and
 *  case-insensitive duplicates dropped, order kept. */
export function cleanTopics(text: string): string[] {
  const seen = new Set<string>();
  const topics: string[] = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const title = rawLine
      .replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TOPIC_TITLE);
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    topics.push(title);
    if (topics.length >= MAX_PLAN_TOPICS) break;
  }
  return topics;
}

// --- Scheduling -----------------------------------------------------------

/** Last day topics may land: revision buffer days sit immediately
 *  before the target (exam 13 Jan, buffer 2 → topics end 10 Jan,
 *  11–12 Jan stay free for revision). */
export function lastTopicDate(plan: Pick<StudyPlan, 'targetDate' | 'revisionBufferDays'>): string | null {
  if (!plan.targetDate) return null;
  return addDays(plan.targetDate, -(plan.revisionBufferDays + 1));
}

function isStudyDay(dateOnly: string, restDays: number[]): boolean {
  return !restDays.includes(weekdayOf(dateOnly));
}

/** Study days from start to end inclusive, rest days excluded.
 *  Capped so a far-off target cannot loop forever. */
export function studyDaysBetween(start: string, end: string, restDays: number[]): string[] {
  const days: string[] = [];
  if (diffDays(start, end) < 0) return days;
  let cursor = start;
  for (let guard = 0; guard < 3660 && diffDays(cursor, end) >= 0; guard += 1) {
    if (isStudyDay(cursor, restDays)) days.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return days;
}

export interface CapacityCheck {
  fits: boolean;
  /** Study days available before the target (null = no target). */
  availableDays: number | null;
  /** Topics/day needed to finish in time (null = no target). */
  neededPerDay: number | null;
  /** Date topics finish at the chosen pace. */
  finishDate: string | null;
}

/** Spread `count` topics from `start` at topicsPerDay, skipping rest
 *  days. Returns one date per topic, in order. */
export function spreadDates(
  count: number,
  start: string,
  topicsPerDay: number,
  restDays: number[],
): string[] {
  const perDay = Math.max(1, Math.floor(topicsPerDay) || 1);
  const dates: string[] = [];
  let cursor = start;
  // All-rest-days guard: if every weekday is rest, treat all as study.
  const rest = restDays.length >= 7 ? [] : restDays;
  while (dates.length < count) {
    if (isStudyDay(cursor, rest)) {
      for (let i = 0; i < perDay && dates.length < count; i += 1) dates.push(cursor);
    }
    cursor = addDays(cursor, 1);
  }
  return dates;
}

export function capacityCheck(
  topicCount: number,
  start: string,
  plan: Pick<StudyPlan, 'targetDate' | 'topicsPerDay' | 'restDays' | 'revisionBufferDays'>,
): CapacityCheck {
  const dates = spreadDates(topicCount, start, plan.topicsPerDay, plan.restDays);
  const finishDate = dates.length ? dates[dates.length - 1] : null;
  const last = lastTopicDate(plan);
  if (!last) return { fits: true, availableDays: null, neededPerDay: null, finishDate };
  const availableDays = studyDaysBetween(start, last, plan.restDays).length;
  const neededPerDay = availableDays > 0 ? Math.ceil(topicCount / availableDays) : null;
  return {
    fits: availableDays > 0 && topicCount <= availableDays * Math.max(1, plan.topicsPerDay),
    availableDays,
    neededPerDay,
    finishDate,
  };
}

/** Assign dates to undone items from `start`; done items keep their
 *  date and done state untouched (exam-move re-spread rule). */
export function spreadPlanItems(plan: StudyPlan, start: string): StudyPlanItem[] {
  const undone = plan.items.filter((item) => !item.done);
  const dates = spreadDates(undone.length, start, plan.topicsPerDay, plan.restDays);
  const byId = new Map(undone.map((item, index) => [item.id, dates[index]]));
  return plan.items.map((item) =>
    item.done ? item : { ...item, scheduledDate: byId.get(item.id) ?? null });
}

// --- Stats ----------------------------------------------------------------

export type PlanStatus = 'done' | 'behind' | 'on-track' | 'no-target' | 'empty';

export interface PlanStats {
  total: number;
  doneCount: number;
  percent: number;
  daysLeft: number | null;
  todayItems: StudyPlanItem[];
  overdueItems: StudyPlanItem[];
  upcomingByDate: Array<{ date: string; items: StudyPlanItem[] }>;
  doneItems: StudyPlanItem[];
  finishDate: string | null;
  status: PlanStatus;
}

export function planStats(plan: StudyPlan, today: string): PlanStats {
  const items = [...plan.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const doneItems = items.filter((item) => item.done);
  const undone = items.filter((item) => !item.done);
  const overdueItems = undone.filter((item) => item.scheduledDate && item.scheduledDate < today);
  const todayItems = undone.filter((item) => item.scheduledDate === today);
  const upcoming = new Map<string, StudyPlanItem[]>();
  for (const item of undone) {
    if (!item.scheduledDate || item.scheduledDate <= today) continue;
    const list = upcoming.get(item.scheduledDate) ?? [];
    list.push(item);
    upcoming.set(item.scheduledDate, list);
  }
  const finishDate = undone.reduce<string | null>(
    (max, item) => (item.scheduledDate && (!max || item.scheduledDate > max) ? item.scheduledDate : max),
    null,
  );
  const last = lastTopicDate(plan);
  let status: PlanStatus;
  if (items.length === 0) status = 'empty';
  else if (undone.length === 0) status = 'done';
  else if (overdueItems.length > 0 || (last && finishDate && finishDate > last)) status = 'behind';
  // Undone topics with no scheduled date never show as overdue, so
  // a plan past its target could still report on-track.
  else if (plan.targetDate && today > plan.targetDate) status = 'behind';
  else if (!plan.targetDate) status = 'no-target';
  else status = 'on-track';
  return {
    total: items.length,
    doneCount: doneItems.length,
    percent: items.length ? Math.round((doneItems.length / items.length) * 100) : 0,
    daysLeft: plan.targetDate ? diffDays(today, plan.targetDate) : null,
    todayItems,
    overdueItems,
    upcomingByDate: [...upcoming.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([date, list]) => ({ date, items: list })),
    doneItems,
    finishDate,
    status,
  };
}

// --- Missed-day rebalance ---------------------------------------------------

export type RebalanceMode = 'spread' | 'catchup' | 'keep';

export interface RebalanceResult {
  items: StudyPlanItem[];
  moved: number;
  finishDate: string | null;
  /** Topics/day the spread option runs at (real numbers for the UI). */
  perDay: number;
}

/** Three ways back after missed days, each with real numbers:
 *  spread  — every undone topic re-spread from today at topics/day.
 *  catchup — overdue topics added on top of the next 3 study days,
 *            future dates kept.
 *  keep    — dates unchanged (overdue stays overdue). */
export function rebalancePlan(plan: StudyPlan, mode: RebalanceMode, today: string): RebalanceResult {
  const stats = planStats(plan, today);
  if (mode === 'keep' || stats.overdueItems.length === 0) {
    return { items: plan.items, moved: 0, finishDate: stats.finishDate, perDay: plan.topicsPerDay };
  }
  if (mode === 'spread') {
    const items = spreadPlanItems(plan, today);
    const moved = items.filter((item, index) => item.scheduledDate !== plan.items[index].scheduledDate).length;
    return { items, moved, finishDate: planStats({ ...plan, items }, today).finishDate, perDay: plan.topicsPerDay };
  }
  // catchup: next 3 study days absorb the overdue pile on top.
  const rest = plan.restDays.length >= 7 ? [] : plan.restDays;
  const days: string[] = [];
  let cursor = today;
  while (days.length < 3) {
    if (isStudyDay(cursor, rest)) days.push(cursor);
    cursor = addDays(cursor, 1);
  }
  const overdueIds = new Map(stats.overdueItems.map((item, index) => [item.id, days[index % days.length]]));
  const items = plan.items.map((item) =>
    overdueIds.has(item.id) ? { ...item, scheduledDate: overdueIds.get(item.id)! } : item);
  return {
    items,
    moved: stats.overdueItems.length,
    finishDate: planStats({ ...plan, items }, today).finishDate,
    perDay: plan.topicsPerDay,
  };
}

// --- Edit merge ---------------------------------------------------------------

/** Editing topics by paste: a title that already exists keeps its
 *  done state/date; new titles append undone; removed titles drop.
 *  Caller re-spreads undone from today, so done stays untouched. */
export function mergeEditedTopics(
  existing: StudyPlanItem[],
  titles: string[],
  makeId: () => string,
): StudyPlanItem[] {
  const byTitle = new Map(existing.map((item) => [item.title.toLowerCase(), item]));
  return titles.map((title, index) => {
    const kept = byTitle.get(title.toLowerCase());
    return kept
      ? { ...kept, title, sortOrder: index }
      : { id: makeId(), title, sortOrder: index, scheduledDate: null, done: false, doneAt: null };
  });
}

// --- Validation (client + server share this) ----------------------------------

export function validateStudyPlan(value: unknown): StudyPlan | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim().slice(0, MAX_PLAN_NAME) : '';
  if (!id || id.length > 64 || !name) return null;
  const targetDate = raw.targetDate === null || raw.targetDate === undefined ? null : raw.targetDate;
  if (targetDate !== null && !isValidDateOnly(targetDate)) return null;
  const topicsPerDay = Number(raw.topicsPerDay);
  if (!Number.isInteger(topicsPerDay) || topicsPerDay < 1 || topicsPerDay > 50) return null;
  const revisionBufferDays = Number(raw.revisionBufferDays ?? 0);
  if (!Number.isInteger(revisionBufferDays) || revisionBufferDays < 0 || revisionBufferDays > 30) return null;
  const restDays = Array.isArray(raw.restDays)
    ? [...new Set(raw.restDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [];
  if (!Array.isArray(raw.items) || raw.items.length > MAX_PLAN_TOPICS) return null;
  const items: StudyPlanItem[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw.items) {
    if (!entry || typeof entry !== 'object') return null;
    const item = entry as Record<string, unknown>;
    const itemId = typeof item.id === 'string' ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_TITLE) : '';
    if (!itemId || itemId.length > 64 || seenIds.has(itemId) || !title) return null;
    seenIds.add(itemId);
    const scheduledDate = item.scheduledDate === null || item.scheduledDate === undefined ? null : item.scheduledDate;
    if (scheduledDate !== null && !isValidDateOnly(scheduledDate)) return null;
    items.push({
      id: itemId,
      title,
      sortOrder: Number.isInteger(Number(item.sortOrder)) ? Number(item.sortOrder) : items.length,
      scheduledDate,
      done: item.done === true,
      doneAt: typeof item.doneAt === 'string' ? item.doneAt : null,
    });
  }
  items.sort((a, b) => a.sortOrder - b.sortOrder);
  items.forEach((item, index) => { item.sortOrder = index; });
  const tags: StudyPlanTag[] = [];
  if (Array.isArray(raw.tags)) {
    const seenTags = new Set<string>();
    for (const entry of raw.tags.slice(0, 6)) {
      if (!entry || typeof entry !== 'object') continue;
      const tag = entry as Record<string, unknown>;
      const title = typeof tag.title === 'string' ? tag.title.trim().slice(0, 40) : '';
      if (!title || seenTags.has(title.toLowerCase())) continue;
      seenTags.add(title.toLowerCase());
      const color = typeof tag.color === 'string' && (/^#[0-9a-f]{6}$/i.test(tag.color) || tag.color === 'none') ? tag.color : '#16336d';
      const group = ['Academic', 'Priority', 'Personal'].includes(String(tag.group)) ? String(tag.group) : 'Personal';
      tags.push({ title, color, group });
    }
  }
  return {
    id,
    name,
    tags,
    targetDate,
    courseCode: typeof raw.courseCode === 'string' && raw.courseCode.trim()
      ? raw.courseCode.trim().toUpperCase().slice(0, 20) : null,
    topicsPerDay,
    restDays,
    revisionBufferDays,
    archived: raw.archived === true,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    items,
  };
}

// --- Offline queue --------------------------------------------------------------
// Whole-plan upsert ops: the plan id is client-made, PUT is idempotent,
// latest snapshot per plan wins, delete cancels a queued upsert.

export type StudyPlanQueueOp =
  | { kind: 'upsert'; plan: StudyPlan; ownerId?: string }
  | { kind: 'delete'; planId: string; ownerId?: string };

/** Guest merge, same plan ID on both sides: newest updatedAt wins,
 *  so a newer guest edit is never discarded for an older account
 *  copy (and vice versa). Returns the merged cache plus the plans
 *  that must sync up (new or guest-newer). */
export function mergeGuestPlans(
  mine: StudyPlan[], guest: StudyPlan[],
): { merged: StudyPlan[]; toSync: StudyPlan[] } {
  const merged = [...mine];
  const toSync: StudyPlan[] = [];
  for (const plan of guest) {
    const index = merged.findIndex((own) => own.id === plan.id);
    if (index < 0) {
      merged.push(plan);
      toSync.push(plan);
    } else if (plan.updatedAt > merged[index].updatedAt) {
      merged[index] = plan;
      toSync.push(plan);
    }
  }
  return { merged, toSync };
}

/** Rewrite a queued plan op to its stable remapped ID (409: the ID
 *  belongs to another account). Reusing one remap means a repeated
 *  edit/replay updates the same server plan, never a duplicate. */
export function remapPlanOp(op: StudyPlanQueueOp, remappedId: string): StudyPlanQueueOp {
  return op.kind === 'upsert'
    ? { ...op, plan: { ...op.plan, id: remappedId } }
    : { ...op, planId: remappedId };
}

export function enqueueStudyPlanOp(queue: StudyPlanQueueOp[], op: StudyPlanQueueOp): StudyPlanQueueOp[] {
  const planId = op.kind === 'upsert' ? op.plan.id : op.planId;
  return [...queue.filter((item) => (item.kind === 'upsert' ? item.plan.id : item.planId) !== planId), op];
}

export function isValidStudyPlanQueue(value: unknown): value is StudyPlanQueueOp[] {
  if (!Array.isArray(value)) return false;
  return value.every((item) => {
    if (!item || typeof item !== 'object') return false;
    const op = item as Record<string, unknown>;
    if (op.ownerId !== undefined && typeof op.ownerId !== 'string') return false;
    if (op.kind === 'delete') return typeof op.planId === 'string';
    if (op.kind === 'upsert') return validateStudyPlan(op.plan) !== null;
    return false;
  });
}

const planOpId = (op: StudyPlanQueueOp) => (op.kind === 'upsert' ? op.plan.id : op.planId);

/** Merge one settled plan op into the CURRENT queue. A newer op for
 *  the same plan queued during replay (edit, toggle, delete, or a
 *  re-create after delete) is different from the settled op and
 *  stays queued; only an identical op is removed. Replay therefore
 *  never overwrites mutations queued while it ran. */
export function settleStudyPlanOp(
  current: StudyPlanQueueOp[],
  settled: StudyPlanQueueOp,
): StudyPlanQueueOp[] {
  return current.filter((op) => !(
    planOpId(op) === planOpId(settled)
    && JSON.stringify(op) === JSON.stringify(settled)
  ));
}

export interface ReplayStudyPlanOptions {
  load: () => StudyPlanQueueOp[];
  save: (queue: StudyPlanQueueOp[]) => void;
  apply: (op: StudyPlanQueueOp) => Promise<void>;
  isRetryable: (error: unknown) => boolean;
  /** Owner check before every op; false stops with queue intact. */
  shouldContinue?: () => boolean;
}

/** Storage-driven plan replay, same contract as the task queue:
 *  re-read after each op, merge, never snapshot-overwrite. */
export async function replayStudyPlanOps(
  options: ReplayStudyPlanOptions,
): Promise<{ applied: number; remaining: StudyPlanQueueOp[]; dropped: StudyPlanQueueOp[] }> {
  const { load, save, apply, isRetryable, shouldContinue } = options;
  let applied = 0;
  const dropped: StudyPlanQueueOp[] = [];
  for (;;) {
    if (shouldContinue && !shouldContinue()) break;
    const queue = load();
    if (!queue.length) break;
    const op = queue[0];
    try {
      await apply(op);
      applied += 1;
    } catch (error) {
      if (isRetryable(error)) break;
      dropped.push(op);
    }
    save(settleStudyPlanOp(load(), op));
  }
  return { applied, remaining: load(), dropped };
}
