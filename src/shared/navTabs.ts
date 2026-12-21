// Navbar customization, shared by web + worker. Jim, 20 Dec 2026:
// five fixed slots Home / Calendar / Tasks / Papers / GPA.
// Home first and GPA last are pinned; the middle three only
// rearrange (nothing can be unchecked). Each pair slot has a
// default page; the round toggle button shows the opposite.
export const NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa', 'You'] as const;
export type NavTab = (typeof NAV_TABS)[number];
export const MAIN_NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa'] as const;
export type MainNavTab = (typeof MAIN_NAV_TABS)[number];
export const MIDDLE_NAV_TABS = ['Timetable', 'Tasks', 'Papers'] as const;
export const MAX_NAV_TABS = 6;

export interface NavDefaults {
  home: 'home' | 'timer';
  tasks: 'tasks' | 'plans';
  papers: 'papers' | 'notes';
}
export const DEFAULT_NAV_DEFAULTS: NavDefaults = { home: 'home', tasks: 'tasks', papers: 'papers' };

export function isNavTab(value: unknown): value is NavTab {
  // 'Explore' is the pre-22-Dec name of the pinned last slot; old
  // saved lists still validate and migrate to GPA below.
  return typeof value === 'string'
    && ((NAV_TABS as readonly string[]).includes(value) || value === 'Explore');
}

/** Fixed five: Home first, GPA last, middle three in chosen order. */
export function normalizeNavTabs(tabs: readonly string[]): MainNavTab[] {
  const middle = [...new Set(tabs)].filter(
    (tab): tab is (typeof MIDDLE_NAV_TABS)[number] =>
      (MIDDLE_NAV_TABS as readonly string[]).includes(tab),
  );
  for (const tab of MIDDLE_NAV_TABS) if (!middle.includes(tab)) middle.push(tab);
  return ['Today', ...middle, 'Gpa'];
}

/**
 * Validate an untrusted tab list, migrating old saved lists (You
 * pinned last, tabs unchecked) to the fixed five, keeping the
 * student's middle order. Null only for non-array/unknown/over-max.
 */
export function validateNavTabs(value: unknown): MainNavTab[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_NAV_TABS) return null;
  if (!value.every(isNavTab)) return null;
  return normalizeNavTabs(value);
}

export function validateNavDefaults(value: unknown): NavDefaults | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: NavDefaults = { ...DEFAULT_NAV_DEFAULTS };
  if ('home' in input) {
    if (input.home !== 'home' && input.home !== 'timer') return null;
    out.home = input.home;
  }
  if ('tasks' in input) {
    if (input.tasks !== 'tasks' && input.tasks !== 'plans') return null;
    out.tasks = input.tasks;
  }
  if ('papers' in input) {
    if (input.papers !== 'papers' && input.papers !== 'notes') return null;
    out.papers = input.papers;
  }
  return out;
}

export function resolveNavDefaults(value?: Partial<NavDefaults> | null): NavDefaults {
  return { ...DEFAULT_NAV_DEFAULTS, ...(value ?? {}) };
}
