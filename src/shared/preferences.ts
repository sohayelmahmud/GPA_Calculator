// Per-account customization in one place: theme and mode today,
// future keys later. (Navbar order/default keys from before
// 22 Dec 2026 are stale: ignored on read, never written.) Stored as one JSON object per user
// (user_preferences.prefs_json) so new customizations add a key,
// not a new table. Shared by web + worker so both validate alike.
import { validateGridFavourites, type GridFeature } from './gridMenu.ts';

export type AppThemePref = 'glass' | 'primary'; // primary = Classic
export type AppModePref = 'light' | 'dark';

export interface UserPreferences {
  theme?: AppThemePref;
  mode?: AppModePref;
  onboardingSeen?: boolean;
  activeSemesterId?: string | null;
  /** Custom own-task group names (Personal is the built-in default). */
  taskGroups?: string[];
  /** Tasks list tab order (custom slugs; Personal is constant first). */
  taskListOrder?: string[];
  /** Own-task manual order (task ids, first = top). */
  taskOrder?: number[];
  /** Tasks page settings (drawer). Partial: defaults fill gaps. */
  taskSettings?: TaskSettings;
  /** Study Plans settings (drawer). Partial: defaults fill gaps. */
  planSettings?: PlanSettings;
  /** Target GPA choices; clean shape for a later column migration. */
  targetGpa?: TargetGpaPreference;
  /** Attendance inputs; calculated values are never stored. */
  attendance?: AttendancePreference;
  /** Starred Home grid-menu features, pinned to the menu top. */
  gridFavourites?: GridFeature[];
}

export interface AttendancePreference {
  targetPercent: number;
  entries: Record<string, { attended: number; missed: number }>;
}

export const DEFAULT_ATTENDANCE: AttendancePreference = { targetPercent: 85, entries: {} };

export interface TargetGpaPreference {
  cgpa: number | null;
  semesterId: string | null;
  courseTargets: Record<string, string>;
}

export type TaskSwipeAction = 'none' | 'move' | 'tomorrow' | 'delete';

export interface TaskSettings {
  /** Legacy: custom default list, removed 21 Dec 2026 — Personal
   *  is constant. Kept in the shape so old stored values validate
   *  and resolve to 'personal' instead of breaking the settings. */
  defaultList?: string;
  showOverdue?: boolean;
  showDone?: boolean;
  /** Own tasks get their own Tasks card on Home, under Deadlines. */
  showOnHome?: boolean;
  /** Upcoming own tasks shown on Home (0 = Off; today always). */
  homeUpcomingCount?: number;
  /** Own tasks also appear on Calendar days (with dots). */
  showOnCalendar?: boolean;
  swipeLeft?: TaskSwipeAction;
  swipeRight?: TaskSwipeAction;
}

export type ResolvedTaskSettings = Required<TaskSettings>;

/** Study Plans drawer (Jim, 20 Dec 2026): shared structure with
 *  Task settings — Manage first, then these three, nothing else. */
export interface PlanSettings {
  /** Today's plan topics get their own card on Home. */
  showOnHome?: boolean;
  /** Done topics + archived/completed plans stay visible. */
  showDone?: boolean;
  /** Plan topics appear on Calendar days (with dots). */
  showOnCalendar?: boolean;
}

export type ResolvedPlanSettings = Required<PlanSettings>;

/** Same defaults as Tasks: Home/Calendar off, done shown. */
export const DEFAULT_PLAN_SETTINGS: ResolvedPlanSettings = {
  showOnHome: false,
  showDone: true,
  showOnCalendar: false,
};

export function resolvePlanSettings(settings?: PlanSettings | null): ResolvedPlanSettings {
  return { ...DEFAULT_PLAN_SETTINGS, ...(settings ?? {}) };
}

/** Partial plan settings; unknown keys dropped, bad known -> null. */
export function validatePlanSettings(value: unknown): PlanSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: PlanSettings = {};
  for (const key of ['showOnHome', 'showDone', 'showOnCalendar'] as const) {
    if (key in input) {
      if (typeof input[key] !== 'boolean') return null;
      out[key] = input[key] as boolean;
    }
  }
  return out;
}

/** Jim, 16 Dec 2026: overdue/done shown, Home/Calendar off,
 *  both swipes off until the user turns them on. */
export const DEFAULT_TASK_SETTINGS: ResolvedTaskSettings = {
  defaultList: 'personal',
  showOverdue: true,
  showDone: true,
  showOnHome: false,
  homeUpcomingCount: 5,
  showOnCalendar: false,
  swipeLeft: 'none',
  swipeRight: 'none',
};

export function resolveTaskSettings(settings?: TaskSettings | null): ResolvedTaskSettings {
  // Personal is constant: a stored custom default from before
  // 21 Dec 2026 resolves back to Personal, never pins another list.
  return { ...DEFAULT_TASK_SETTINGS, ...(settings ?? {}), defaultList: 'personal' };
}

const SWIPE_ACTIONS: TaskSwipeAction[] = ['none', 'move', 'tomorrow', 'delete'];

/** Partial task settings; unknown keys dropped, bad known -> null. */
export function validateTaskSettings(value: unknown): TaskSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: TaskSettings = {};
  if ('defaultList' in input) {
    const slug = typeof input.defaultList === 'string' ? input.defaultList.trim().toLowerCase() : '';
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug) || slug === 'deadline') return null;
    out.defaultList = slug;
  }
  for (const key of ['showOverdue', 'showDone', 'showOnHome', 'showOnCalendar'] as const) {
    if (key in input) {
      if (typeof input[key] !== 'boolean') return null;
      out[key] = input[key] as boolean;
    }
  }
  if ('homeUpcomingCount' in input) {
    if (![0, 3, 4, 5, 6, 10].includes(input.homeUpcomingCount as number)) return null;
    out.homeUpcomingCount = input.homeUpcomingCount as number;
  }
  for (const key of ['swipeLeft', 'swipeRight'] as const) {
    if (key in input) {
      if (!SWIPE_ACTIONS.includes(input[key] as TaskSwipeAction)) return null;
      out[key] = input[key] as TaskSwipeAction;
    }
  }
  return out;
}

export function validateTheme(value: unknown): AppThemePref | null {
  return value === 'glass' || value === 'primary' ? value : null;
}

export function validateMode(value: unknown): AppModePref | null {
  return value === 'light' || value === 'dark' ? value : null;
}

export function validateOnboardingSeen(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/** Semester id, or null to clear it (e.g. semester deleted). */
export function validateActiveSemesterId(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  return id && id.length <= 100 ? id : undefined;
}

/** Custom task group names: <=10, 1-24 chars, deduped, no Personal/deadline. */
export function validateTaskGroups(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 10) return null;
  const seen = new Set<string>(); const groups: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const name = item.trim().replace(/\s+/g, ' ');
    if (!name || name.length > 24) return null;
    const key = name.toLowerCase();
    if (key === 'personal' || key === 'deadline') return null;
    if (!seen.has(key)) { seen.add(key); groups.push(name); }
  }
  return groups;
}

/** List tab order slugs: <=50, deduped, Personal allowed, no deadline. */
export function validateTaskListOrder(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const seen = new Set<string>(); const order: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const slug = item.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug) || slug === 'deadline') return null;
    if (!seen.has(slug)) { seen.add(slug); order.push(slug); }
  }
  return order;
}

export function validateTaskOrder(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > 500) return null;
  const seen = new Set<number>(); const order: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) return null;
    if (!seen.has(item)) { seen.add(item); order.push(item); }
  }
  return order;
}

export function validateTargetGpa(value: unknown): TargetGpaPreference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  let cgpa: number | null = null;
  if ('cgpa' in input && input.cgpa !== null) {
    if (typeof input.cgpa !== 'number' || !Number.isFinite(input.cgpa) || input.cgpa < 0 || input.cgpa > 4) return null;
    cgpa = input.cgpa;
  }
  let semesterId: string | null = null;
  if ('semesterId' in input && input.semesterId !== null) {
    const id = validateActiveSemesterId(input.semesterId);
    if (!id) return null;
    semesterId = id;
  }
  const courseTargets: Record<string, string> = {};
  if ('courseTargets' in input) {
    if (!input.courseTargets || typeof input.courseTargets !== 'object' || Array.isArray(input.courseTargets)) return null;
    const entries = Object.entries(input.courseTargets as Record<string, unknown>);
    if (entries.length > 30) return null;
    for (const [courseId, letter] of entries) {
      const id = courseId.trim();
      const grade = typeof letter === 'string' ? letter.trim() : '';
      if (!id || id.length > 100 || !grade || grade.length > 3) return null;
      courseTargets[id] = grade;
    }
  }
  return { cgpa, semesterId, courseTargets };
}

export function validateAttendance(value: unknown): AttendancePreference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  let targetPercent = 85;
  if ('targetPercent' in input) {
    if (typeof input.targetPercent !== 'number' || !Number.isFinite(input.targetPercent)
      || input.targetPercent < 0 || input.targetPercent > 100) return null;
    targetPercent = input.targetPercent;
  }
  const entries: AttendancePreference['entries'] = {};
  if ('entries' in input) {
    if (!input.entries || typeof input.entries !== 'object' || Array.isArray(input.entries)) return null;
    const items = Object.entries(input.entries as Record<string, unknown>);
    if (items.length > 60) return null;
    for (const [key, entry] of items) {
      const courseKey = key.trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,20}:(THEORY|LAB)$/.test(courseKey)) return null;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const { attended, missed } = entry as Record<string, unknown>;
      const valid = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 999;
      if (!valid(attended) || !valid(missed)) return null;
      entries[courseKey] = { attended: attended as number, missed: missed as number };
    }
  }
  return { targetPercent, entries };
}

export function pruneTargetGpa(value: TargetGpaPreference, courseIds: Iterable<string>): TargetGpaPreference {
  const allowed = new Set(courseIds);
  return { ...value, courseTargets: Object.fromEntries(Object.entries(value.courseTargets).filter(([id]) => allowed.has(id))) };
}

/**
 * Validate an untrusted preferences patch. Known keys must be valid
 * (an invalid known key rejects the whole patch); unknown keys are
 * dropped, so junk never reaches storage. Returns null when the
 * input is not an object or a known key is invalid.
 */
export function validatePreferences(value: unknown): UserPreferences | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const prefs: UserPreferences = {};
  if ('theme' in input) {
    const theme = validateTheme(input.theme);
    if (!theme) return null;
    prefs.theme = theme;
  }
  if ('mode' in input) {
    const mode = validateMode(input.mode);
    if (!mode) return null;
    prefs.mode = mode;
  }
  if ('onboardingSeen' in input) {
    const seen = validateOnboardingSeen(input.onboardingSeen);
    if (seen === null) return null;
    prefs.onboardingSeen = seen;
  }
  if ('activeSemesterId' in input) {
    const id = validateActiveSemesterId(input.activeSemesterId);
    if (id === undefined) return null;
    prefs.activeSemesterId = id;
  }
  if ('taskGroups' in input) {
    const groups = validateTaskGroups(input.taskGroups);
    if (!groups) return null;
    prefs.taskGroups = groups;
  }
  if ('taskListOrder' in input) {
    const order = validateTaskListOrder(input.taskListOrder);
    if (!order) return null;
    prefs.taskListOrder = order;
  }
  if ('taskOrder' in input) {
    const order = validateTaskOrder(input.taskOrder);
    if (!order) return null;
    prefs.taskOrder = order;
  }
  if ('taskSettings' in input) {
    const settings = validateTaskSettings(input.taskSettings);
    if (!settings) return null;
    prefs.taskSettings = settings;
  }
  if ('planSettings' in input) {
    const settings = validatePlanSettings(input.planSettings);
    if (!settings) return null;
    prefs.planSettings = settings;
  }
  if ('targetGpa' in input) {
    const targetGpa = validateTargetGpa(input.targetGpa);
    if (!targetGpa) return null;
    prefs.targetGpa = targetGpa;
  }
  if ('attendance' in input) {
    const attendance = validateAttendance(input.attendance);
    if (!attendance) return null;
    prefs.attendance = attendance;
  }
  if ('gridFavourites' in input) {
    const gridFavourites = validateGridFavourites(input.gridFavourites);
    if (!gridFavourites) return null;
    prefs.gridFavourites = gridFavourites;
  }
  return prefs;
}

/**
 * Stored nested settings, per-key: one bad sub-key (e.g. an old
 * swipeLeft value) drops only itself, not the valid settings
 * beside it. Write validation stays strict (validate* above).
 */
function parseStoredNested<T>(value: unknown, validate: (v: unknown) => T | null): T | null {
  const whole = validate(value);
  if (whole) return whole;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kept: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (validate({ [key]: entry })) kept[key] = entry;
  }
  return Object.keys(kept).length ? validate(kept) : null;
}

/** Parse stored prefs_json tolerantly: bad JSON / bad keys -> {}. */
export function parseStoredPreferences(raw: unknown): UserPreferences {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return {}; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const prefs: UserPreferences = {};
  const theme = validateTheme(input.theme);
  if (theme) prefs.theme = theme;
  const mode = validateMode(input.mode);
  if (mode) prefs.mode = mode;
  const seen = validateOnboardingSeen(input.onboardingSeen);
  if (seen !== null) prefs.onboardingSeen = seen;
  const semesterId = validateActiveSemesterId(input.activeSemesterId);
  if (semesterId !== undefined) prefs.activeSemesterId = semesterId;
  const taskGroups = validateTaskGroups(input.taskGroups);
  if (taskGroups) prefs.taskGroups = taskGroups;
  const taskListOrder = validateTaskListOrder(input.taskListOrder);
  if (taskListOrder) prefs.taskListOrder = taskListOrder;
  const taskOrder = validateTaskOrder(input.taskOrder);
  if (taskOrder) prefs.taskOrder = taskOrder;
  const taskSettings = parseStoredNested(input.taskSettings, validateTaskSettings);
  if (taskSettings) prefs.taskSettings = taskSettings;
  const planSettings = parseStoredNested(input.planSettings, validatePlanSettings);
  if (planSettings) prefs.planSettings = planSettings;
  const targetGpa = parseStoredNested(input.targetGpa, validateTargetGpa);
  if (targetGpa) prefs.targetGpa = targetGpa;
  const attendance = parseStoredNested(input.attendance, validateAttendance);
  if (attendance) prefs.attendance = attendance;
  const gridFavourites = validateGridFavourites(input.gridFavourites);
  if (gridFavourites) prefs.gridFavourites = gridFavourites;
  return prefs;
}

/** Wire body for a preference save: the PATCH only, plus the base
 *  version it was made against when known. Never a stale full copy
 *  of every key — that overwrote newer keys saved by another
 *  device/tab. The server merges the patch (CAS on its version);
 *  on a 409 the client re-sends the same patch over the newest
 *  server copy. */
export function preferencePatchBody(
  patch: UserPreferences,
  version: string | number | undefined,
): { preferences: UserPreferences; version?: string | number } {
  return { preferences: patch, ...(version !== undefined ? { version } : {}) };
}
