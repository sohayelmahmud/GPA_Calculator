// Phone back-button rules (Jim):
// - Subpage (not in the navbar): back goes to where he came from.
// - Navbar page other than Home: back goes Home.
// - Home: back exits the app (browser default, we do nothing).
export type BackAction = 'parent' | 'home' | 'exit';

export function backAction(view: { tab: string; subpage?: string | null }): BackAction {
  if (view.subpage) return 'parent';
  if (view.tab !== 'Today') return 'home';
  return 'exit';
}

// History stack shape that implements the rules with real history
// entries: [Today] at the bottom, at most one navbar page above it,
// subpages pushed on top of their parent. Switching between navbar
// pages replaces the top entry instead of stacking, so back from any
// navbar page lands on Today, and back from Today exits.
export function tabHistoryMode(currentTab: string, nextTab: string): 'push' | 'replace' | 'back' | 'none' {
  if (nextTab === currentTab) return 'none';
  if (nextTab === 'Today') return 'back';
  if (currentTab === 'Today') return 'push';
  return 'replace';
}

// The bottom history entry may carry no tab state at all (the very
// first load). That entry is Home, so a pop landing on it must show
// Today — treating "no state" as "keep current tab" is what made the
// navbar Home button look dead.
export function tabForHistoryEntry(stateTab: unknown): string {
  return typeof stateTab === 'string' && stateTab ? stateTab : 'Today';
}

// Tapping Home pops straight to the bottom (Today) entry, however
// many entries sit above it (navbar page, or subpage on top of one).
// Returns 0 when already at the bottom (caller replaces instead).
export function homeTapDelta(currentIdx: number, bottomIdx: number | null): number {
  if (bottomIdx === null) return -1;
  return Math.min(0, bottomIdx - currentIdx);
}

// Raw pushState entries for in-page subviews (Settings pages, MCP
// token detail) must keep the router's own state (usr/idx/key).
// Replacing it with only our marker makes the router read the pop
// as an entry with no tab — Home — so back from a token detail
// landed on the app Home instead of the token list.
export function historyStateWith(
  current: unknown,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const base = current && typeof current === 'object'
    ? current as Record<string, unknown>
    : {};
  return { ...base, ...patch };
}

// Main tabs live in the URL too (?tab=calendar|tasks|plans|papers|gpa|target|attendance|you;
// bare / is always Home). History state alone made refresh, back and
// deep links unreliable, and a remembered last tab reopened Profile
// on a direct / — the URL is the source of truth, state only seeds
// the back stack shape below it.
const TAB_SEARCH: Record<string, string> = {
  Timetable: 'calendar', Tasks: 'tasks', Plans: 'plans', Papers: 'papers',
  Gpa: 'gpa', Target: 'target', Attendance: 'attendance', You: 'you', Notes: 'notes',
};
const SEARCH_TAB: Record<string, string> = Object.fromEntries(
  Object.entries(TAB_SEARCH).map(([tab, name]) => [name, tab]),
);

export function tabSearch(tab: string): string {
  const name = TAB_SEARCH[tab];
  return name ? `?tab=${name}` : '';
}

export function tabFromSearch(search: string): string | null {
  const name = new URLSearchParams(search).get('tab');
  return name ? SEARCH_TAB[name] ?? null : null;
}

export function hasInvalidTabSearch(search: string): boolean {
  const name = new URLSearchParams(search).get('tab');
  return name !== null && !(name in SEARCH_TAB);
}

// Settings subpages also live in the URL (?tab=you&settings=aiAccess&token=…),
// not only in history state: a refresh (or PWA relaunch) can drop
// history state and land back on Profile, but the URL survives.
export const SETTINGS_PAGES = [
  'menu', 'gradeScale', 'accountSecurity', 'contact', 'terms',
  'privacy', 'about', 'whatsNew', 'aiAccess',
] as const;
export type SettingsPageName = typeof SETTINGS_PAGES[number];

export function settingsFromSearch(search: string): { page: SettingsPageName | null; token: string | null } {
  const params = new URLSearchParams(search);
  const page = (SETTINGS_PAGES as readonly string[]).includes(params.get('settings') ?? '')
    ? params.get('settings') as SettingsPageName : null;
  // The token id belongs to the MCP page only: a bogus or non-MCP
  // settings link must not carry it into another page.
  return { page, token: page === 'aiAccess' ? params.get('token') : null };
}

export function settingsSearch(page: SettingsPageName, token?: string | null): string {
  if (page === 'menu') return tabSearch('You');
  const params = new URLSearchParams({ tab: 'you', settings: page });
  if (token && page === 'aiAccess') params.set('token', token);
  return `?${params.toString()}`;
}

// A settings value we do not know is a bad link (404), not Profile:
// silently opening Profile hid the broken URL.
export function hasInvalidSettingsSearch(search: string): boolean {
  const page = new URLSearchParams(search).get('settings');
  return page !== null && !(SETTINGS_PAGES as readonly string[]).includes(page);
}

// Bottom-sheet forms push one trap entry above their page: phone
// back pops the trap and closes only the form, staying on the page
// (CR deadlines/exam/timetable/makeup, Tasks); the next back then
// leaves the page as usual. The first back with the keyboard open
// is the OS closing the keyboard and never reaches history.
export function isBottomSheetTrapEntry(state: unknown, trapId: string): boolean {
    return Boolean(state && typeof state === 'object'
        && (state as Record<string, unknown>).bottomSheetTrap === trapId);
}

// Tasks tab long-press menu / tab reorder mode are one back layer
// above the Tasks page (Jim, 21 Dec 2026): phone back with the menu
// open closes only the menu; back in reorder mode acts as Done;
// the next back then leaves Tasks as usual (Home). Menu -> Reorder
// keeps the same trap entry (back exits reorder, it does not return
// to the menu), and closing either layer any other way (outside
// tap, Done, a menu action) pops the trap so repeated open/close
// never stacks dead entries.
export type TabLayer = 'menu' | 'reorder' | null;

export function tabLayerTrapAction(prev: TabLayer, next: TabLayer): 'push' | 'keep' | 'pop' | 'none' {
  if (!prev && next) return 'push';
  if (prev && !next) return 'pop';
  if (prev && next) return 'keep';
  return 'none';
}

// What phone back does while a tab layer is open. 'none' means no
// layer is open and back keeps its normal page behaviour.
export function tabLayerBackAction(layer: TabLayer): 'close-menu' | 'exit-reorder' | 'none' {
  if (layer === 'menu') return 'close-menu';
  if (layer === 'reorder') return 'exit-reorder';
  return 'none';
}
