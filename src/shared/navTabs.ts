// Navbar tab customization, shared by web + worker so both validate
// identically. Home (Today) and You are required and pinned to the
// ends; the middle tabs keep the student's chosen order.
export const NAV_TABS = ['Today', 'Timetable', 'Tasks', 'Papers', 'Explore', 'You'] as const;
export type NavTab = (typeof NAV_TABS)[number];
export const MAX_NAV_TABS = 6;

export function isNavTab(value: unknown): value is NavTab {
  return typeof value === 'string' && (NAV_TABS as readonly string[]).includes(value);
}

/** Normalize a valid list: dedupe, Today first, You last. */
export function normalizeNavTabs(tabs: readonly NavTab[]): NavTab[] {
  const middle = [...new Set(tabs)].filter((tab) => tab !== 'Today' && tab !== 'You');
  return ['Today', ...middle, 'You'];
}

/**
 * Validate an untrusted tab list. Returns normalized tabs, or null
 * when invalid: not an array, over the max, an unknown tab, or a
 * required tab (Today/You) missing.
 */
export function validateNavTabs(value: unknown): NavTab[] | null {
  if (!Array.isArray(value) || value.length > MAX_NAV_TABS) return null;
  if (!value.every(isNavTab)) return null;
  if (!value.includes('Today') || !value.includes('You')) return null;
  return normalizeNavTabs(value);
}
