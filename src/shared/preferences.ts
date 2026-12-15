// Per-account customization in one place: navbar tabs, theme and
// mode today, future keys later. Stored as one JSON object per user
// (user_preferences.prefs_json) so new customizations add a key,
// not a new table. Shared by web + worker so both validate alike.
import { validateNavTabs, type NavTab } from './navTabs.ts';

export type AppThemePref = 'glass' | 'primary'; // primary = Classic
export type AppModePref = 'light' | 'dark';

export interface UserPreferences {
  navTabs?: NavTab[];
  theme?: AppThemePref;
  mode?: AppModePref;
  onboardingSeen?: boolean;
  activeSemesterId?: string | null;
  /** Custom own-task group names (Personal is the built-in default). */
  taskGroups?: string[];
  /** Own-task manual order (task ids, first = top). */
  taskOrder?: number[];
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

export function validateTaskOrder(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > 500) return null;
  const seen = new Set<number>(); const order: number[] = [];
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) return null;
    if (!seen.has(item)) { seen.add(item); order.push(item); }
  }
  return order;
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
  if ('navTabs' in input) {
    const tabs = validateNavTabs(input.navTabs);
    if (!tabs) return null;
    prefs.navTabs = tabs;
  }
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
  if ('taskOrder' in input) {
    const order = validateTaskOrder(input.taskOrder);
    if (!order) return null;
    prefs.taskOrder = order;
  }
  return prefs;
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
  const tabs = validateNavTabs(input.navTabs);
  if (tabs) prefs.navTabs = tabs;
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
  const taskOrder = validateTaskOrder(input.taskOrder);
  if (taskOrder) prefs.taskOrder = taskOrder;
  return prefs;
}
