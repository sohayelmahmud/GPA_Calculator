// Round toggle button right of the floating pill (Jim, 20 Dec
// 2026). Its icon shows the destination, never a generic toggle:
// pair pages show the opposite page, academics cycle
// GPA -> Target GPA -> GPA only, never a third page (Jim,
// 21 Dec 2026; Attendance lives in the Home grid menu). Unbuilt pages are
// coming-soon toasts, never dead taps.
import { resolveNavDefaults, type NavDefaults } from './navTabs.ts';

export type NavDestination =
  | 'home' | 'timer' | 'calendar' | 'tasks' | 'plans'
  | 'papers' | 'notes' | 'gpa' | 'target' | 'attendance' | 'you' | 'settings';

export type SecondaryAction =
  | { kind: 'coming-soon'; message: string }
  | { kind: 'route'; path: string }
  | { kind: 'tab'; tab: string };

export interface SecondaryNav {
  destination: NavDestination;
  icon: string;
  label: string;
  action: SecondaryAction;
}

const META: Record<NavDestination, { icon: string; label: string; action: SecondaryAction }> = {
  home: { icon: 'home', label: 'Home', action: { kind: 'tab', tab: 'Today' } },
  timer: { icon: 'clock', label: 'Timer', action: { kind: 'coming-soon', message: 'Timer — coming soon' } },
  calendar: { icon: 'calendar', label: 'Calendar', action: { kind: 'tab', tab: 'Timetable' } },
  tasks: { icon: 'check', label: 'Tasks', action: { kind: 'tab', tab: 'Tasks' } },
  plans: { icon: 'plan', label: 'Plans', action: { kind: 'tab', tab: 'Plans' } },
  papers: { icon: 'book', label: 'Papers', action: { kind: 'tab', tab: 'Papers' } },
  notes: { icon: 'note', label: 'Notes', action: { kind: 'coming-soon', message: 'Notes — coming soon' } },
  gpa: { icon: 'exam', label: 'GPA', action: { kind: 'route', path: '/gpa' } },
  // Navbar label is just "Target" (Jim, 22 Dec 2026): "Target
  // GPA" squeezed against the other slot labels at phone width.
  target: { icon: 'target', label: 'Target', action: { kind: 'route', path: '/target-gpa' } },
  attendance: { icon: 'attendance', label: 'Attendance', action: { kind: 'route', path: '/attendance' } },
  you: { icon: 'user', label: 'You', action: { kind: 'tab', tab: 'You' } },
  settings: { icon: 'settings', label: 'Settings', action: { kind: 'tab', tab: 'You' } },
};

export function destinationMeta(destination: NavDestination): SecondaryNav {
  return { destination, ...META[destination] };
}

const SLOT_PAIRS: Record<string, [NavDestination, NavDestination]> = {
  Today: ['home', 'timer'],
  Tasks: ['tasks', 'plans'],
  Papers: ['papers', 'notes'],
  Gpa: ['gpa', 'target'],
};

/**
 * Main slot destination: the pair slot shows the page the student
 * is currently on, and the toggle circle shows the other page —
 * tapping the circle swaps both (Jim, 20 Dec 2026). Away from the
 * pair, the slot falls back to the student's default choice.
 * GPA/Target is a pair like the rest (Jim, 22 Dec 2026): the
 * default can be Target, and on either page the slot shows it
 * while the circle offers the other.
 */
export function slotDestination(
  tab: string,
  defaults?: Partial<NavDefaults> | null,
  current?: NavDestination | null,
): NavDestination {
  const pair = SLOT_PAIRS[tab];
  if (pair && current && pair.includes(current)) return current;
  const d = resolveNavDefaults(defaults);
  switch (tab) {
    case 'Today': return d.home;
    case 'Tasks': return d.tasks;
    case 'Papers': return d.papers;
    case 'Timetable': return 'calendar';
    case 'Gpa': return d.gpa;
    default: return 'you';
  }
}

export function secondaryForDestination(
  current: NavDestination,
  defaults?: Partial<NavDefaults> | null,
): SecondaryNav {
  const d = resolveNavDefaults(defaults);
  switch (current) {
    case 'home': return destinationMeta('timer');
    case 'timer': return destinationMeta('home');
    case 'tasks': return destinationMeta('plans');
    case 'plans': return destinationMeta('tasks');
    case 'papers': return destinationMeta('notes');
    case 'notes': return destinationMeta('papers');
    case 'gpa': return destinationMeta('target');
    case 'target': return destinationMeta('gpa');
    // Attendance is outside the cycle; from there the circle
    // returns to GPA.
    case 'attendance': return destinationMeta('gpa');
    // Unpaired pages: Calendar toggles to the Home pair opposite,
    // Settings/You return to the Home default.
    case 'calendar': return destinationMeta(d.home === 'home' ? 'timer' : 'home');
    case 'settings': return destinationMeta(d.home);
    case 'you': return destinationMeta(d.home);
  }
}

/**
 * Pair pages hold two fixed history levels, and the levels flip
 * with the student's chosen default (Jim, 20 + 22 Dec 2026):
 * the DEFAULT page is the base level, the other page sits one
 * level above it. Toggling default -> other pushes the upper
 * page; toggling back pops to the default entry already below
 * — so however many times he toggles, back from the upper page
 * lands on the default, then on the page before the pair
 * (never walks every toggle, never skips the default).
 *
 * The upper entry carries pairLevel: 1 plus pairBase: the
 * default destination actually sitting below it. Pop is only
 * safe when pairBase matches: a default page opened straight
 * from the navbar is a base entry, and an upper page reached
 * some other way (deep link, Attendance -> GPA) has no default
 * below it — toggling from either must land on the pair page,
 * never pop to whatever page came before (Jim's video,
 * 22 Dec 2026: Target default, toggle landed Home/Tasks).
 * Those cases replace the entry with the default instead.
 * Normal navbar taps and unpaired toggles keep their usual
 * history behaviour.
 */
export type PairToggleMode = 'push' | 'pop' | 'replace' | 'normal';

const PAIR_OF: Partial<Record<NavDestination, [NavDestination, NavDestination]>> = {
  tasks: ['tasks', 'plans'],
  plans: ['tasks', 'plans'],
  gpa: ['gpa', 'target'],
  target: ['gpa', 'target'],
};

/** The student's default page of the pair `destination` belongs to. */
export function pairDefaultFor(
  destination: NavDestination,
  defaults?: Partial<NavDefaults> | null,
): NavDestination | null {
  const d = resolveNavDefaults(defaults);
  if (destination === 'tasks' || destination === 'plans') return d.tasks;
  if (destination === 'gpa' || destination === 'target') return d.gpa;
  return null;
}

export function pairToggleMode(
  current: NavDestination,
  destination: NavDestination,
  currentPairLevel?: unknown,
  defaults?: Partial<NavDefaults> | null,
  currentPairBase?: unknown,
): PairToggleMode {
  const pair = PAIR_OF[current];
  if (!pair || !pair.includes(destination) || destination === current) return 'normal';
  const def = pairDefaultFor(current, defaults);
  if (current === def) return 'push';
  // Upper page -> default: pop only when the default entry is
  // really below this one (pairBase proves it); otherwise
  // replace, so the toggle always lands on the pair page.
  return currentPairLevel === 1 && currentPairBase === destination ? 'pop' : 'replace';
}

/** History-state level for a pair destination entry: default 0, other 1. */
export function pairLevelFor(
  destination: NavDestination,
  defaults?: Partial<NavDefaults> | null,
): 0 | 1 | null {
  const def = pairDefaultFor(destination, defaults);
  if (!def) return null;
  return destination === def ? 0 : 1;
}

export function destinationForPath(pathname: string): NavDestination | null {
  switch (pathname) {
    case '/study-plans': return 'plans';
    case '/gpa': return 'gpa';
    case '/target-gpa': return 'target';
    case '/attendance': return 'attendance';
    default: return null;
  }
}

export function destinationForTab(tab: string | null): NavDestination {
  switch (tab) {
    case 'Timetable': return 'calendar';
    case 'Tasks': return 'tasks';
    case 'Plans': return 'plans';
    case 'Papers': return 'papers';
    case 'Gpa': return 'gpa';
    case 'You': return 'you';
    default: return 'home';
  }
}

/**
 * Toggle-circle animation direction (Jim, 22 Dec 2026): default
 * page -> toggle page spreads out from the toggle button; toggle
 * page -> default page shrinks in reverse back to the button.
 * Only pair swaps reverse; unpaired toggles (Attendance -> GPA,
 * Calendar/Settings -> Home pair) keep spreading out.
 */
export function toggleSpreadDirection(
  current: NavDestination,
  destination: NavDestination,
  defaults?: Partial<NavDefaults> | null,
): 'out' | 'in' {
  const d = resolveNavDefaults(defaults);
  const pairDefault: Partial<Record<NavDestination, NavDestination>> = {
    home: d.home, timer: d.home,
    tasks: d.tasks, plans: d.tasks,
    papers: d.papers, notes: d.papers,
    gpa: d.gpa, target: d.gpa,
  };
  const def = pairDefault[current];
  if (!def || pairDefault[destination] !== def) return 'out';
  return destination === def ? 'in' : 'out';
}
