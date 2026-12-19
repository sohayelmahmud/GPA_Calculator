// Round toggle button right of the floating pill (Jim, 20 Dec
// 2026). Its icon shows the destination, never a generic toggle:
// pair pages show the opposite page, academics cycle
// GPA -> Target GPA -> GPA (Attendance removed from the cycle,
// Jim 20 Dec 2026; its Explore card stays). Unbuilt pages are
// coming-soon toasts, never dead taps.
import { resolveNavDefaults, type NavDefaults } from './navTabs.ts';

export type NavDestination =
  | 'home' | 'timer' | 'calendar' | 'tasks' | 'plans'
  | 'papers' | 'notes' | 'explore' | 'gpa' | 'target' | 'attendance' | 'you' | 'settings';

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
  explore: { icon: 'compass', label: 'Explore', action: { kind: 'tab', tab: 'Explore' } },
  gpa: { icon: 'exam', label: 'GPA', action: { kind: 'route', path: '/gpa' } },
  target: { icon: 'target', label: 'Target GPA', action: { kind: 'route', path: '/target-gpa' } },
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
};

/**
 * Main slot destination: the pair slot shows the page the student
 * is currently on, and the toggle circle shows the other page —
 * tapping the circle swaps both (Jim, 20 Dec 2026). Away from the
 * pair, the slot falls back to the student's default choice.
 * GPA/Target GPA have no main slot (Explore stays Explore so it
 * stays reachable); their circle already swaps GPA <-> Target.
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
    case 'Explore': return 'explore';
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
    // Explore circle opens Settings, You returns Home.
    case 'calendar': return destinationMeta(d.home === 'home' ? 'timer' : 'home');
    case 'explore': return destinationMeta('settings');
    case 'settings': return destinationMeta('explore');
    case 'you': return destinationMeta(d.home);
  }
}

/**
 * Pair toggles replace the current history entry instead of
 * pushing each toggle (Jim, 20 Dec 2026): GPA <-> Target GPA and
 * Tasks <-> Plans share one entry, so back from either lands on
 * the page before the pair, never walks every toggle. Normal
 * navbar taps and unpaired toggles (Attendance -> GPA, Explore ->
 * Settings) keep pushing as before.
 */
export function toggleReplacesHistory(
  current: NavDestination,
  destination: NavDestination,
): boolean {
  return (current === 'gpa' && destination === 'target')
    || (current === 'target' && destination === 'gpa')
    || (current === 'tasks' && destination === 'plans')
    || (current === 'plans' && destination === 'tasks');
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
    case 'Explore': return 'explore';
    case 'You': return 'you';
    default: return 'home';
  }
}
