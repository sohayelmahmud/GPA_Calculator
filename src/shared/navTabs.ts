// Navbar customization, shared by web + worker. Jim, 20 Dec 2026,
// updated 22 Dec 2026: five fixed slots Home / Calendar / Tasks /
// Papers / GPA. Home first is pinned; the other four rearrange
// (nothing can be unchecked) — GPA is movable like the rest now
// that it replaced Explore (Explore was pinned last, GPA is not).
// Each pair slot has a default page, GPA/Target included; the
// round toggle button shows the opposite.
export const NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa', 'You'] as const;
export type NavTab = (typeof NAV_TABS)[number];
export const MAIN_NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa'] as const;
export type MainNavTab = (typeof MAIN_NAV_TABS)[number];
export const MOVABLE_NAV_TABS = ['Timetable', 'Tasks', 'Papers', 'Gpa'] as const;
export const MAX_NAV_TABS = 6;

export interface NavDefaults {
  home: 'home' | 'timer';
  tasks: 'tasks' | 'plans';
  papers: 'papers' | 'notes';
  gpa: 'gpa' | 'target';
}
export const DEFAULT_NAV_DEFAULTS: NavDefaults = { home: 'home', tasks: 'tasks', papers: 'papers', gpa: 'gpa' };

export function isNavTab(value: unknown): value is NavTab {
  // 'Explore' is the pre-22-Dec name of the last slot; old saved
  // lists still validate and migrate to GPA below.
  return typeof value === 'string'
    && ((NAV_TABS as readonly string[]).includes(value) || value === 'Explore');
}

/**
 * Fixed five: Home first, the other four in chosen order. Old
 * saved lists (Explore pinned last, GPA last, tabs unchecked)
 * keep their relative order — 'Explore' reads as GPA where it
 * sat — and any missing tab is appended in default order.
 */
export function normalizeNavTabs(tabs: readonly string[]): MainNavTab[] {
  const movable: Array<(typeof MOVABLE_NAV_TABS)[number]> = [];
  for (const tab of tabs) {
    const name = tab === 'Explore' ? 'Gpa' : tab;
    if ((MOVABLE_NAV_TABS as readonly string[]).includes(name)
      && !movable.includes(name as (typeof MOVABLE_NAV_TABS)[number])) {
      movable.push(name as (typeof MOVABLE_NAV_TABS)[number]);
    }
  }
  for (const tab of MOVABLE_NAV_TABS) if (!movable.includes(tab)) movable.push(tab);
  return ['Today', ...movable];
}

/**
 * Validate an untrusted tab list, migrating old saved lists (You
 * pinned last, tabs unchecked) to the fixed five, keeping the
 * student's chosen order. Null only for non-array/unknown/over-max.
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
  if ('gpa' in input) {
    if (input.gpa !== 'gpa' && input.gpa !== 'target') return null;
    out.gpa = input.gpa;
  }
  return out;
}

export function resolveNavDefaults(value?: Partial<NavDefaults> | null): NavDefaults {
  return { ...DEFAULT_NAV_DEFAULTS, ...(value ?? {}) };
}
