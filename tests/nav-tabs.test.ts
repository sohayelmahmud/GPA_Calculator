import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { normalizeNavTabs, validateNavDefaults, validateNavTabs } from '../src/shared/navTabs.ts';
import { destinationForTab, destinationMeta, pairDefaultFor, pairLevelFor, pairToggleMode, secondaryForDestination, slotDestination, toggleSpreadDirection } from '../src/shared/secondaryNav.ts';
import { validatePreferences, parseStoredPreferences, resolvePlanSettings, validatePlanSettings } from '../src/shared/preferences.ts';
import { gridMenuSections, toggleGridFavourite, validateGridFavourites } from '../src/shared/gridMenu.ts';
import { academicRoutes } from '../src/worker/routes/academic.ts';
import { requireAuth } from '../src/worker/middleware/auth.ts';

test('validateNavTabs: fixed five, Home first pinned, GPA movable like the rest', () => {
  assert.deepEqual(
    validateNavTabs(['You', 'Papers', 'Today', 'Tasks']),
    ['Today', 'Papers', 'Tasks', 'Timetable', 'Gpa'],
  );
  assert.deepEqual(validateNavTabs(['Today', 'You']),
    ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa']);
  assert.deepEqual(normalizeNavTabs(['Tasks', 'Timetable']),
    ['Today', 'Tasks', 'Timetable', 'Papers', 'Gpa']);
  // GPA rearranges anywhere after Home (Jim, 22 Dec 2026) and a
  // saved GPA position survives a reload/save round trip.
  assert.deepEqual(
    validateNavTabs(['Today', 'Gpa', 'Papers', 'Timetable', 'Tasks']),
    ['Today', 'Gpa', 'Papers', 'Timetable', 'Tasks'],
  );
  assert.deepEqual(normalizeNavTabs(['Gpa', 'Today', 'Tasks']),
    ['Today', 'Gpa', 'Tasks', 'Timetable', 'Papers']);
});

test('validateNavTabs: rejects unknown, over max, non-array, empty', () => {
  assert.equal(validateNavTabs(['Today', 'Nope', 'You']), null);
  assert.equal(validateNavTabs([]), null);
  assert.equal(
    validateNavTabs(['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa', 'You', 'Tasks']),
    null,
  );
  assert.equal(validateNavTabs('Today'), null);
  assert.equal(validateNavTabs(null), null);
});

test('navDefaults: validate + slot/secondary mapping', () => {
  assert.deepEqual(validateNavDefaults({ tasks: 'plans' }),
    { home: 'home', tasks: 'plans', papers: 'papers', gpa: 'gpa' });
  // GPA/Target default is changeable like the other pairs, and
  // old saved defaults without it resolve to GPA.
  assert.deepEqual(validateNavDefaults({ gpa: 'target' }),
    { home: 'home', tasks: 'tasks', papers: 'papers', gpa: 'target' });
  assert.equal(validateNavDefaults({ gpa: 'attendance' }), null);
  assert.equal(validateNavDefaults({ home: 'nope' }), null);
  assert.equal(slotDestination('Tasks', { home: 'home', tasks: 'plans', papers: 'notes' }), 'plans');
  assert.equal(slotDestination('Papers', { home: 'timer', tasks: 'tasks', papers: 'notes' }), 'notes');
  assert.equal(secondaryForDestination('home').label, 'Timer');
  assert.equal(secondaryForDestination('plans').destination, 'tasks');
  assert.equal(secondaryForDestination('papers').action.kind, 'coming-soon');
  assert.equal(secondaryForDestination('gpa').destination, 'target');
  // Attendance removed from the GPA cycle (Jim, 20 Dec 2026):
  // GPA -> Target GPA -> GPA only.
  assert.equal(secondaryForDestination('target').destination, 'gpa');
  assert.equal(secondaryForDestination('attendance').destination, 'gpa');
  // Navbar label is just Target, not squeezed Target GPA.
  assert.equal(destinationMeta('target').label, 'Target');
  assert.equal(secondaryForDestination('settings').destination, 'home');
});

test('pair swap: slot shows current page, circle shows the other (Jim, 20 Dec 2026)', () => {
  const defaults = { home: 'home', tasks: 'tasks', papers: 'papers', gpa: 'gpa' } as const;
  // On Plans the Tasks slot becomes Plans; circle offers Tasks.
  assert.equal(slotDestination('Tasks', defaults, 'plans'), 'plans');
  assert.equal(secondaryForDestination('plans').destination, 'tasks');
  // Back on Tasks the slot is Tasks again; circle offers Plans.
  assert.equal(slotDestination('Tasks', defaults, 'tasks'), 'tasks');
  assert.equal(secondaryForDestination('tasks').destination, 'plans');
  // Same swap for the other pairs, whatever the saved default is.
  assert.equal(slotDestination('Today', defaults, 'timer'), 'timer');
  assert.equal(secondaryForDestination('timer').destination, 'home');
  assert.equal(slotDestination('Papers', defaults, 'notes'), 'notes');
  assert.equal(secondaryForDestination('notes').destination, 'papers');
  assert.equal(
    slotDestination('Tasks', { home: 'home', tasks: 'plans', papers: 'papers' }, 'tasks'),
    'tasks',
  );
  // Away from the pair the slot falls back to the saved default.
  assert.equal(slotDestination('Tasks', defaults, 'calendar'), 'tasks');
  assert.equal(
    slotDestination('Tasks', { home: 'home', tasks: 'plans', papers: 'papers' }, 'gpa'),
    'plans',
  );
  // GPA/Target pair (Jim, 22 Dec 2026): slot shows the current
  // pair page, circle swaps GPA <-> Target only, and away from
  // the pair the slot falls back to the chosen default.
  assert.equal(slotDestination('Gpa', defaults, 'gpa'), 'gpa');
  assert.equal(slotDestination('Gpa', defaults, 'target'), 'target');
  assert.equal(slotDestination('Gpa', defaults, 'home'), 'gpa');
  const targetDefault = { ...defaults, gpa: 'target' } as const;
  assert.equal(slotDestination('Gpa', targetDefault, 'home'), 'target');
  assert.equal(slotDestination('Gpa', targetDefault, 'gpa'), 'gpa');
  assert.equal(destinationForTab('Gpa'), 'gpa');
  assert.equal(secondaryForDestination('gpa').destination, 'target');
  assert.equal(secondaryForDestination('target').destination, 'gpa');
});

function fakeDb(legacy: Record<string, string> = {}) {
  const prefs = new Map<string, string>();
  const legacyRows = new Map(Object.entries(legacy));
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM user_preferences')) {
        const value = prefs.get(args[0]);
        return value ? { prefs_json: value } : null;
      }
      if (sql.includes('FROM user_nav_tabs')) {
        if (legacyRows.size === 0 && !('__exists' in legacy)) throw new Error('no such table: user_nav_tabs');
        const tabs = legacyRows.get(args[0]);
        return tabs ? { tabs_json: tabs } : null;
      }
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => {
      if (sql.includes('INSERT INTO user_preferences')) prefs.set(args[0], args[1]);
      return {};
    },
  });
  return { prepare: (sql: string) => stmt(sql), batch: async () => [], prefs };
}

function appFor(user: any) {
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', user); await next(); });
  app.route('/', academicRoutes);
  return app;
}

const env = () => ({ gpa_db: fakeDb() });
const put = (app: any, e: any, tabs: unknown) => app.request(
  '/api/user/nav-tabs',
  { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tabs }) },
  e,
);

test('nav-tabs: GET null before save, PUT then GET round-trips per user', async () => {
  const e = env();
  const app = appFor({ id: 'u1' });
  let res = await app.request('/api/user/nav-tabs', {}, e);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { tabs: null });

  res = await put(app, e, ['Today', 'Papers', 'Tasks', 'You']);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { tabs: ['Today', 'Papers', 'Tasks', 'Timetable', 'Gpa'] });

  res = await app.request('/api/user/nav-tabs', {}, e);
  assert.deepEqual(await res.json(), { tabs: ['Today', 'Papers', 'Tasks', 'Timetable', 'Gpa'] });

  // Another account on the same DB has its own (empty) preference.
  res = await appFor({ id: 'u2' }).request('/api/user/nav-tabs', {}, e);
  assert.deepEqual(await res.json(), { tabs: null });
});

test('nav-tabs: PUT rejects invalid lists with 400 and stores nothing', async () => {
  const e = env();
  const app = appFor({ id: 'u1' });
  for (const tabs of [['Today', 'Nope', 'You'], [], 'x', null]) {
    const res = await put(app, e, tabs);
    assert.equal(res.status, 400, JSON.stringify(tabs));
  }
  const res = await app.request('/api/user/nav-tabs', {}, e);
  assert.deepEqual(await res.json(), { tabs: null });
});

test('nav-tabs: guest gets 401 through requireAuth', async () => {
  const app = new Hono<any>();
  app.use('/api/*', requireAuth);
  app.route('/', academicRoutes);
  const res = await app.request('/api/user/nav-tabs', {}, env());
  assert.equal(res.status, 401);
});

test('preferences: validate theme/mode/navTabs, drop unknown, reject invalid known', () => {
  assert.deepEqual(
    validatePreferences({ theme: 'glass', mode: 'dark', navTabs: ['Today', 'Tasks', 'You'], junk: 1 }),
    { navTabs: ['Today', 'Tasks', 'Timetable', 'Papers', 'Gpa'], theme: 'glass', mode: 'dark' },
  );
  assert.equal(validatePreferences({ theme: 'neon' }), null);
  assert.equal(validatePreferences({ mode: 'auto' }), null);
  assert.deepEqual(validatePreferences({ navTabs: ['Today'], navDefaults: { tasks: 'plans' } })?.navDefaults,
    { home: 'home', tasks: 'plans', papers: 'papers', gpa: 'gpa' });
  assert.equal(validatePreferences({ navDefaults: { papers: 'x' } }), null);
  assert.equal(validatePreferences('x'), null);
  assert.deepEqual(parseStoredPreferences('{bad json'), {});
  assert.deepEqual(parseStoredPreferences('{"theme":"primary","mode":"nope"}'), { theme: 'primary' });
  assert.deepEqual(
    validatePreferences({ onboardingSeen: true, activeSemesterId: ' sem-1 ' }),
    { onboardingSeen: true, activeSemesterId: 'sem-1' },
  );
  assert.deepEqual(validatePreferences({ onboardingSeen: false, activeSemesterId: null }),
    { onboardingSeen: false, activeSemesterId: null });
  assert.equal(validatePreferences({ onboardingSeen: 'yes' }), null);
  assert.equal(validatePreferences({ activeSemesterId: '' }), null);
  assert.equal(validatePreferences({ activeSemesterId: 42 }), null);
  assert.equal(validatePreferences({ activeSemesterId: 'x'.repeat(101) }), null);
  assert.deepEqual(
    parseStoredPreferences('{"onboardingSeen":true,"activeSemesterId":"s1","mode":"nope"}'),
    { onboardingSeen: true, activeSemesterId: 's1' },
  );
});

test('preferences: PUT merges keys without wiping others, per user', async () => {
  const e = env();
  const app = appFor({ id: 'u1' });
  const putPrefs = (preferences: unknown) => app.request('/api/user/preferences', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferences }),
  }, e);
  let res = await app.request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: null });
  res = await putPrefs({ theme: 'primary', mode: 'dark' });
  assert.equal(res.status, 200);
  res = await put(app, e, ['Today', 'Papers', 'You']);
  assert.equal(res.status, 200);
  res = await app.request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), {
    preferences: { theme: 'primary', mode: 'dark', navTabs: ['Today', 'Papers', 'Timetable', 'Tasks', 'Gpa'] },
  });
  res = await putPrefs({ mode: 'light' });
  assert.deepEqual((await res.json()).preferences.mode, 'light');
  res = await putPrefs({ theme: 'neon' });
  assert.equal(res.status, 400);
  res = await putPrefs({});
  assert.equal(res.status, 400);
  res = await appFor({ id: 'u2' }).request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: null });
});

test('preferences: legacy user_nav_tabs migrates into prefs on first read', async () => {
  const db = fakeDb({ u1: JSON.stringify(['Today', 'Tasks', 'You']) });
  const e = { gpa_db: db };
  const app = appFor({ id: 'u1' });
  let res = await app.request('/api/user/nav-tabs', {}, e);
  assert.deepEqual(await res.json(), { tabs: ['Today', 'Tasks', 'Timetable', 'Papers', 'Gpa'] });
  assert.deepEqual(JSON.parse(db.prefs.get('u1')), { navTabs: ['Today', 'Tasks', 'Timetable', 'Papers', 'Gpa'] });
  res = await app.request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: { navTabs: ['Today', 'Tasks', 'Timetable', 'Papers', 'Gpa'] } });
});

test('preferences: onboardingSeen + activeSemesterId merge without wiping, per user', async () => {
  const e = env();
  const app = appFor({ id: 'u1' });
  const putPrefs = (preferences: unknown) => app.request('/api/user/preferences', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferences }),
  }, e);
  let res = await putPrefs({ theme: 'glass', onboardingSeen: true });
  assert.equal(res.status, 200);
  res = await putPrefs({ activeSemesterId: 'sem-2' });
  assert.deepEqual((await res.json()).preferences,
    { theme: 'glass', onboardingSeen: true, activeSemesterId: 'sem-2' });
  res = await putPrefs({ activeSemesterId: null });
  assert.deepEqual((await res.json()).preferences,
    { theme: 'glass', onboardingSeen: true, activeSemesterId: null });
  res = await putPrefs({ onboardingSeen: 'yes' });
  assert.equal(res.status, 400);
  res = await appFor({ id: 'u2' }).request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: null });
});

test('toggle circle page change reuses dark circular spread, reduced-motion fallback', () => {
  const theme = readFileSync(new URL('../src/web/lib/theme.ts', import.meta.url), 'utf8');
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  assert.match(theme, /export function circularSpread/);
  assert.match(theme, /prefers-reduced-motion: reduce/);
  assert.match(theme, /spreadMode[\s\S]*circularSpread/);
  assert.match(nav, /circularSpread\([\s\S]*?\(\) => flushSync\(\(\) => go\(secondary\.destination, true, pairMode\)\)/);
  assert.match(nav, /onClick=\{goSecondary\}/);
});

test('reverse circular: dark out, light shrinks in; toggle default out, back in', () => {
  const theme = readFileSync(new URL('../src/web/lib/theme.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  // Dark spreads out, light = dark shrinking in (old snapshot on
  // top, clipped radius -> 0 into the button).
  assert.match(theme, /mode === 'dark' \? 'out' : 'in'/);
  assert.match(theme, /direction === 'in'[\s\S]*::view-transition-old\(root\)/);
  assert.match(theme, /vt-shrink/);
  assert.match(css, /html\.vt-shrink::view-transition-old\(root\) \{ z-index: 2; \}/);
  assert.match(css, /html\.vt-shrink::view-transition-new\(root\) \{ z-index: 1; \}/);
  // No end blast: final clip held (fill forwards) until snapshot
  // teardown, and only the latest transition cleans the class up.
  assert.match(theme, /fill: 'forwards'/);
  assert.match(theme, /mine !== circularSpreadSeq/);
  // Retained fill must not leak into the next transition (blank
  // spread-out after a shrink): clip animation is tracked and
  // cancelled on finish and before a new spread starts.
  assert.match(theme, /circularClipAnimation = document\.documentElement\.animate\(/);
  assert.match(theme, /circularClipAnimation\?\.cancel\(\)/);
  // Lag fix (Jim, 22 Dec 2026: Plans/Tasks toggle laggy):
  // glass backdrop blur drops for the transition only
  // (vt-running, navbar keeps its blur), colour transitions
  // pause, and a history-pop toggle renders before the new
  // snapshot is captured instead of mid-animation.
  const api = readFileSync(new URL('../src/web/lib/studentHubApi.ts', import.meta.url), 'utf8');
  assert.match(theme, /classList\.add\('vt-running'\)/);
  assert.match(theme, /classList\.remove\('vt-running', 'vt-shrink'/);
  assert.match(css, /html\.vt-running :not\(\.app-bottom-nav\) \{[\s\S]*?backdrop-filter: none !important;/);
  assert.match(nav, /pairMode === 'pop'[\s\S]*?requestAnimationFrame\(\(\) => requestAnimationFrame\(resolve\)\)/);
  assert.match(api, /preferencesCache/);
  assert.match(api, /Date\.now\(\) - preferencesCache\.at < 30_000/);
  assert.match(nav, /toggleSpreadDirection\(current, secondary\.destination, navDefaults\)/);
  // Default -> toggle page out, toggle -> default page in.
  assert.equal(toggleSpreadDirection('gpa', 'target'), 'out');
  assert.equal(toggleSpreadDirection('target', 'gpa'), 'in');
  assert.equal(toggleSpreadDirection('tasks', 'plans'), 'out');
  assert.equal(toggleSpreadDirection('plans', 'tasks'), 'in');
  // Student-chosen default flips the pair direction.
  const plansDefault = { home: 'home', tasks: 'plans', papers: 'papers', gpa: 'gpa' } as const;
  assert.equal(toggleSpreadDirection('plans', 'tasks', plansDefault), 'out');
  assert.equal(toggleSpreadDirection('tasks', 'plans', plansDefault), 'in');
  const targetDefault = { home: 'home', tasks: 'tasks', papers: 'papers', gpa: 'target' } as const;
  assert.equal(toggleSpreadDirection('target', 'gpa', targetDefault), 'out');
  assert.equal(toggleSpreadDirection('gpa', 'target', targetDefault), 'in');
  // Unpaired toggles keep spreading out.
  assert.equal(toggleSpreadDirection('attendance', 'gpa'), 'out');
  assert.equal(toggleSpreadDirection('calendar', 'timer'), 'out');
  assert.equal(toggleSpreadDirection('settings', 'home'), 'out');
});

test('target icon: exact target-dart SVG, used by GPA toggle', () => {
  const shared = readFileSync(new URL('../src/web/components/shared.tsx', import.meta.url), 'utf8');
  assert.match(shared, /case 'target':[\s\S]*viewBox=\"0 0 16 16\" fill=\"currentColor\"/);
  assert.match(shared, /fillRule=\"evenodd\" clipRule=\"evenodd\" d=\"M13\.293 0c\.39 0 \.707\.317\.707\.707V2h1\.293/);
  assert.match(shared, /2\.5 2\.5 0 1 1-2\.63-2\.686/);
  assert.equal(secondaryForDestination('gpa').icon, 'target');
});

test('plan icon: exact clipboard-pencil SVG, used by Plans nav/toggle and Plan settings', () => {
  const shared = readFileSync(new URL('../src/web/components/shared.tsx', import.meta.url), 'utf8');
  const plansPage = readFileSync(new URL('../src/web/components/study/StudyPlansPage.tsx', import.meta.url), 'utf8');
  assert.match(shared, /case 'plan':[\s\S]*strokeWidth=\{2\}[\s\S]*M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5/);
  assert.match(shared, /m9 12 1\.5 1\.5L13 11[\s\S]*m9 16 1\.5 1\.5L13 15/);
  assert.match(shared, /m18\.5 13\.5 2\.5 2\.5-5\.5 5\.5H13v-2\.5l5\.5-5\.5z/);
  assert.equal(secondaryForDestination('tasks').icon, 'plan');
  assert.match(plansPage, /<Icon name="plan" className="h-5 w-5 text-\[#16336d\]" \/> Plan settings/);
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  assert.match(nav, /h-\[58px\] w-\[58px\] shrink-0/);
  // Curved round title removed (Jim: looks odd) — icon centred in
  // the round circle, destination kept as aria-label + title.
  assert.doesNotMatch(nav, /textPath|toggle-title-arc|-translate-y-\[7px\]/);
  assert.match(nav, /aria-label=\{`Switch to \$\{secondary\.label\}`\}/);
  assert.match(nav, /title=\{secondary\.label\}/);
  assert.match(nav, /items-center justify-center rounded-full/);
});

test('plans is a major tab: pair toggle swaps Tasks/Plans tabs, no route', () => {
  assert.equal(destinationForTab('Plans'), 'plans');
  assert.deepEqual(secondaryForDestination('tasks').action, { kind: 'tab', tab: 'Plans' });
  assert.deepEqual(secondaryForDestination('plans').action, { kind: 'tab', tab: 'Tasks' });
  assert.equal(secondaryForDestination('gpa').icon, 'target');
});

test('planSettings: defaults mirror tasks, validation drops junk, rejects bad', () => {
  assert.deepEqual(resolvePlanSettings(null),
    { showOnHome: false, showDone: true, showOnCalendar: false });
  assert.deepEqual(validatePlanSettings({ showOnHome: true, swipeLeft: 'delete' }),
    { showOnHome: true });
  assert.equal(validatePlanSettings({ showDone: 'yes' }), null);
  assert.deepEqual(
    validatePreferences({ planSettings: { showOnCalendar: true } })?.planSettings,
    { showOnCalendar: true });
  assert.equal(validatePreferences({ planSettings: { showOnHome: 1 } }), null);
  assert.deepEqual(
    parseStoredPreferences(JSON.stringify({ planSettings: { showDone: false } })).planSettings,
    { showDone: false });
});

test('nav slider: selected capsule slides between slots, only re-added value', () => {
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');
  // Capsule element behind the slots, translated by selected index.
  assert.match(nav, /className="nav-slider pointer-events-none absolute bottom-1\.5 left-1\.5 top-1\.5 rounded-full"/);
  assert.match(nav, /width: 'calc\(\(100% - 12px\) \/ 5\)'/);
  assert.match(nav, /transform: `translateX\(\$\{sliderIndex \* 100\}%\)`/);
  // No slot selected (Attendance/Settings): fade out, keep last place.
  assert.match(nav, /opacity: selectedIndex >= 0 \? 1 : 0/);
  assert.match(nav, /if \(selectedIndex >= 0\) setSliderIndex\(selectedIndex\)/);
  // Buttons stay above the capsule; original container values intact.
  assert.match(nav, /relative z-10 flex min-w-0 flex-1 flex-col/);
  assert.match(nav, /border-\[#e7e8e3\] bg-\[#f7f8f6\]\/95 px-1\.5 py-1\.5 shadow-\[0_8px_30px_rgba\(31,41,55,0\.16\)\] backdrop-blur-md/);
  // Slider fill per theme/mode; slide easing from main's active line.
  assert.match(css, /\.app-bottom-nav \.nav-slider \{\n  background: #e8edf7;\n  transition: transform 320ms cubic-bezier\(0\.4, 0, 0\.2, 1\)/);
  assert.match(css, /html\[data-theme="glass"\] \.app-bottom-nav \.nav-slider \{ background: rgba\(255, 255, 255, 0\.55\); \}/);
  assert.match(css, /html\[data-mode="dark"\] \.app-bottom-nav \.nav-slider \{ background: rgba\(147, 178, 255, 0\.16\); \}/);
  assert.match(css, /html\[data-theme="glass"\]\[data-mode="dark"\] \.app-bottom-nav \.nav-slider \{ background: rgba\(147, 178, 255, 0\.22\); \}/);
});

test('pair toggle holds two fixed levels, flipped by chosen default', () => {
  // Jim, 20 + 22 Dec 2026: the DEFAULT page is the base level,
  // the other page sits above it. Toggle default -> other
  // pushes, toggle back pops to the default below, back from
  // the upper page lands on the default, then the page before
  // the pair — however many times he toggled, whichever page
  // he chose as default.
  const gpaDefault = { home: 'home', tasks: 'tasks', papers: 'papers', gpa: 'gpa' } as const;
  const targetDefault = { home: 'home', tasks: 'plans', papers: 'papers', gpa: 'target' } as const;
  assert.equal(pairDefaultFor('target', targetDefault), 'target');
  assert.equal(pairDefaultFor('tasks', targetDefault), 'plans');
  assert.equal(pairLevelFor('gpa', gpaDefault), 0);
  assert.equal(pairLevelFor('target', gpaDefault), 1);
  assert.equal(pairLevelFor('target', targetDefault), 0);
  assert.equal(pairLevelFor('gpa', targetDefault), 1);
  assert.equal(pairLevelFor('plans', targetDefault), 0);
  assert.equal(pairLevelFor('tasks', targetDefault), 1);
  assert.equal(pairToggleMode('gpa', 'target', 0, gpaDefault), 'push');
  assert.equal(pairToggleMode('target', 'gpa', 1, gpaDefault, 'gpa'), 'pop');
  assert.equal(pairToggleMode('target', 'gpa', 0, targetDefault), 'push');
  assert.equal(pairToggleMode('gpa', 'target', 1, targetDefault, 'target'), 'pop');
  assert.equal(pairToggleMode('plans', 'tasks', 0, targetDefault), 'push');
  assert.equal(pairToggleMode('tasks', 'plans', 1, targetDefault, 'plans'), 'pop');
  // Jim's video bug: default page opened from the navbar is a
  // base entry (level 0, no pairBase) — toggle must push the
  // other page, never pop to Home/Tasks. An upper entry with
  // no proven default below replaces instead of popping.
  assert.equal(pairToggleMode('target', 'gpa', 1, targetDefault, null), 'push');
  assert.equal(pairToggleMode('gpa', 'target', 1, targetDefault, null), 'replace');
  assert.equal(pairToggleMode('gpa', 'target', null, targetDefault, null), 'replace');
  assert.equal(pairToggleMode('plans', 'tasks', null, targetDefault, null), 'push');
  assert.equal(pairToggleMode('tasks', 'plans', 1, targetDefault, null), 'replace');
  assert.equal(pairToggleMode('attendance', 'gpa'), 'normal');
  assert.equal(pairToggleMode('settings', 'home'), 'normal');

  // Simulate a real history stack: entries + index, push
  // truncates forward entries, pop/back move the index.
  type Entry = { page: string; pairLevel: number | null; pairBase: string | null };
  const simulate = (initial: Entry[], defaults: typeof gpaDefault | typeof targetDefault) => {
    const stack = [...initial];
    let idx = stack.length - 1;
    return {
      get page() { return stack[idx].page; },
      get depth() { return idx + 1; },
      toggle(to: string) {
        const mode = pairToggleMode(
          stack[idx].page as never, to as never,
          stack[idx].pairLevel, defaults, stack[idx].pairBase,
        );
        if (mode === 'pop') { idx -= 1; return; }
        const entry = {
          page: to,
          pairLevel: pairLevelFor(to as never, defaults),
          pairBase: mode === 'push' ? stack[idx].page : null,
        };
        if (mode === 'replace') { stack[idx] = entry; return; }
        stack.length = idx + 1;
        stack.push(entry);
        idx += 1;
      },
      back() { idx -= 1; },
    };
  };
  const base = (page: string): Entry => ({ page, pairLevel: 0, pairBase: null });
  const plain = (page: string): Entry => ({ page, pairLevel: null, pairBase: null });

  // GPA default: prev -> GPA -> Target, toggle five times,
  // stack never grows past the upper level.
  const gpa = simulate([plain('home'), plain('calendar'), base('gpa')], gpaDefault);
  for (const to of ['target', 'gpa', 'target', 'gpa', 'target']) gpa.toggle(to);
  assert.equal(gpa.page, 'target');
  assert.equal(gpa.depth, 4);
  gpa.back(); assert.equal(gpa.page, 'gpa');
  gpa.back(); assert.equal(gpa.page, 'calendar');

  // Target default (Jim's video): Tasks -> Target from the
  // navbar, toggle lands GPA — never back on Tasks/Home.
  const target = simulate([plain('home'), plain('tasks'), base('target')], targetDefault);
  target.toggle('gpa'); assert.equal(target.page, 'gpa');
  assert.equal(target.depth, 4);
  target.toggle('target'); assert.equal(target.page, 'target');
  assert.equal(target.depth, 3);
  target.toggle('gpa'); assert.equal(target.page, 'gpa');
  target.back(); assert.equal(target.page, 'target');
  target.back(); assert.equal(target.page, 'tasks');

  // Plans default: Home -> Plans, toggle lands Tasks, back
  // Tasks -> Plans -> Home.
  const plans = simulate([plain('home'), base('plans')], targetDefault);
  for (const to of ['tasks', 'plans', 'tasks', 'plans', 'tasks']) plans.toggle(to);
  assert.equal(plans.page, 'tasks');
  assert.equal(plans.depth, 3);
  plans.back(); assert.equal(plans.page, 'plans');
  plans.back(); assert.equal(plans.page, 'home');

  // Upper page reached directly (no default below): toggle
  // replaces with the default, then the pair holds two levels.
  const direct = simulate([plain('home'), plain('gpa')], targetDefault);
  direct.toggle('target'); assert.equal(direct.page, 'target');
  assert.equal(direct.depth, 2);
  direct.toggle('gpa'); assert.equal(direct.depth, 3);
  direct.back(); assert.equal(direct.page, 'target');
  direct.back(); assert.equal(direct.page, 'home');

  // Wiring: toggle pops only with a proven pairBase, upper
  // route pages seed the chosen default below, tab entries
  // carry flipped level + pairBase, toast clears on navigation.
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  assert.match(nav, /pairToggleMode\(current, destination, routeState\.pairLevel, navDefaults, routeState\.pairBase\)/);
  assert.match(nav, /if \(pairMode === 'pop'\) \{[\s\S]*?navigate\(typeof routeState\.planDetail === 'string' \? -2 : -1\);/);
  assert.match(nav, /pairLevel: pairLevelFor\(destination, navDefaults\)/);
  assert.match(nav, /pairBase: pairMode === 'push' \? current : null/);
  assert.match(nav, /const def = pairDefaultFor\(dest, navDefaults\);/);
  assert.match(nav, /routeState\.pairBase === def/);
  assert.match(nav, /useEffect\(\(\) => \{ clearToast\(\); \}, \[location\.key, activeTab\]\);/);
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  assert.match(hub, /const selectTab = \(tab: StudentHubTab, pairMode\?: PairToggleMode\)/);
  assert.match(hub, /pairLevel: pairLevelFor\(destinationForTab\(tab\), navDefaults\)/);
  assert.match(hub, /pairBase: pairMode === 'push'/);
  assert.match(hub, /const pairUpperOpen = routeState\.pairLevel === 1 && !pairMode;/);
});

test('circular transition: opaque top snapshot, FAB excluded', () => {
  const theme = readFileSync(new URL('../src/web/lib/theme.ts', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');
  // Top snapshot mode class; dark/light both top-dark.
  assert.match(theme, /vt-top-dark/);
  assert.match(theme, /topMode: AppMode = loadMode\(\)/);
  assert.match(theme, /mode === 'dark' \? 'out' : 'in', 'dark'\)/);
  // Opaque background behind top snapshot only, per mode/theme.
  assert.match(css, /html\.vt-top-light:not\(\.vt-shrink\)::view-transition-new\(root\)/);
  assert.match(css, /html\.vt-top-light\.vt-shrink::view-transition-old\(root\) \{ background: #f3f4f1; \}/);
  assert.match(css, /html\[data-theme="glass"\]\.vt-top-dark\.vt-shrink::view-transition-old\(root\)/);
  // Floating + excluded from both snapshots on pair pages.
  assert.match(css, /\.vt-fab \{ view-transition-name: vt-fab; \}/);
  assert.match(css, /::view-transition-old\(vt-fab\), ::view-transition-new\(vt-fab\) \{ display: none; \}/);
  for (const file of ['tasks/TasksPage.tsx', 'study/StudyPlansPage.tsx']) {
    const page = readFileSync(new URL(`../src/web/components/${file}`, import.meta.url), 'utf8');
    assert.match(page, /className="vt-fab fixed bottom-24 right-5/);
  }
});

test('old Explore saved lists migrate to GPA slot, chosen order kept', () => {
  assert.deepEqual(
    validateNavTabs(['Today', 'Papers', 'Tasks', 'Timetable', 'Explore']),
    ['Today', 'Papers', 'Tasks', 'Timetable', 'Gpa'],
  );
  assert.deepEqual(
    parseStoredPreferences('{"navTabs":["Today","Tasks","Timetable","Papers","Explore"]}').navTabs,
    ['Today', 'Tasks', 'Timetable', 'Papers', 'Gpa'],
  );
});

test('navbar customizer: no subtitles, default toggle on title line, title/icon follow default', () => {
  const sheet = readFileSync(new URL('../src/web/components/nav/TabBarCustomizerSheet.tsx', import.meta.url), 'utf8');
  // Subtitles removed (Jim, 22 Dec 2026).
  assert.doesNotMatch(sheet, /detail/);
  assert.doesNotMatch(sheet, /First, fixed|Last, fixed/);
  // Only Home pinned; GPA gets a drag grip like Calendar/Papers/Tasks.
  assert.match(sheet, /const pinned = name === 'Today';/);
  assert.match(sheet, /if \(j <= 0 \|\| j >= cur\.length\) return cur;/);
  // GPA/Target default toggle exists; title + icon follow chosen.
  assert.match(sheet, /key: 'gpa', options: \[\s*\{ value: 'gpa', label: 'GPA', icon: 'exam' \},\s*\{ value: 'target', label: 'Target', icon: 'target' \}/);
  assert.match(sheet, /const title = chosen\?\.label \?\? label;/);
  assert.match(sheet, /const titleIcon = chosen\?\.icon \?\? icon;/);
});

test('grid menu: starred pin above More features, nested list lists all, star toggles, preference validates', () => {
  assert.deepEqual(gridMenuSections([]),
    { favourites: [], features: ['attendance', 'resources', 'timer'] });
  // Starred sit in the middle above More features; the nested
  // list still lists every feature so stars toggle there too.
  assert.deepEqual(gridMenuSections(['timer', 'attendance']),
    { favourites: ['attendance', 'timer'], features: ['attendance', 'resources', 'timer'] });
  assert.deepEqual(gridMenuSections(['attendance', 'resources', 'timer']),
    { favourites: ['attendance', 'resources', 'timer'], features: ['attendance', 'resources', 'timer'] });
  assert.deepEqual(toggleGridFavourite([], 'timer'), ['timer']);
  assert.deepEqual(toggleGridFavourite(['timer'], 'attendance'), ['attendance', 'timer']);
  assert.deepEqual(toggleGridFavourite(['attendance', 'timer'], 'timer'), ['attendance']);
  assert.deepEqual(validateGridFavourites(['timer', 'timer', 'attendance']), ['attendance', 'timer']);
  assert.equal(validateGridFavourites(['gpa']), null);
  assert.equal(validateGridFavourites('timer'), null);
  assert.deepEqual(validatePreferences({ gridFavourites: ['timer'] })?.gridFavourites, ['timer']);
  assert.equal(validatePreferences({ gridFavourites: ['nope'] }), null);
  assert.deepEqual(parseStoredPreferences('{"gridFavourites":["resources"]}').gridFavourites, ['resources']);
});

test('grid menu + Home header wiring, GPA cards removed (Jim, 22 Dec 2026)', () => {
  const today = readFileSync(new URL('../src/web/components/schedule/TodayTab.tsx', import.meta.url), 'utf8');
  const you = readFileSync(new URL('../src/web/components/you/YouTab.tsx', import.meta.url), 'utf8');
  const menu = readFileSync(new URL('../src/web/components/nav/GridMenu.tsx', import.meta.url), 'utf8');
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  assert.match(today, /grid-cols-\[36px_1fr_36px\]/);
  assert.match(today, /<GridMenu userId=\{userId\} \/>/);
  assert.doesNotMatch(today, /GPA Calculator|to="\/gpa"/);
  assert.doesNotMatch(you, /GPA calculator|to="\/gpa"/);
  assert.doesNotMatch(hub, /ExploreTab/);
  assert.match(menu, /picker-overlay absolute left-0 top-11/);
  assert.doesNotMatch(menu, />Favourites</);
  assert.match(menu, /name="star"/);
  assert.match(menu, /Dark mode|Light mode/);
  assert.match(menu, /Notifications/);
  assert.match(menu, />More features</);
  assert.doesNotMatch(menu, /New Features|grid-cols-3|featureTile/);
  // Nested list (Jim's video): back header, rows, star right.
  assert.match(menu, /aria-label="Back to menu"/);
  assert.match(menu, /sections\.features\.map\(\(feature\) => featureRow\(feature, true\)\)/);
  // Main-menu starred rows show no star (Jim, 22 Dec): stars
  // live only inside More features.
  assert.match(menu, /sections\.favourites\.map\(\(feature\) => featureRow\(feature, false\)\)/);
  assert.match(menu, /showStar &&/);
  // Panel width auto by longest name, capped to phone width,
  // never a fixed width.
  assert.match(menu, /w-max max-w-\[calc\(100vw-2rem\)\]/);
  assert.doesNotMatch(menu, /w-\[248px\]/);
  assert.match(menu, /featuresOpenRef/);
  assert.match(menu, /Settings/);
  // Section order (Jim, 22 Dec): Dark, Notifications top; starred
  // rows then More features middle; Settings last section. (The
  // nested list markup sits before the main sections in source,
  // so order is checked on the main-menu markers only.)
  const order = ["'Dark mode'", '>Notifications<', 'sections.favourites.map', 'setFeaturesOpen(true)', '>Settings<']
    .map((marker) => menu.indexOf(marker));
  assert.ok(order.every((i) => i >= 0), 'all grid menu sections present');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'grid menu section order');
  assert.match(menu, /bottomSheetTrap/);
  assert.doesNotMatch(menu, /Card/);
});
