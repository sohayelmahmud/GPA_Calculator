import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { FIXED_NAV_TABS } from '../src/shared/navTabs.ts';
import { destinationForTab, pairLevelFor, pairToggleMode, secondaryForDestination, slotDestination, toggleSpreadDirection } from '../src/shared/secondaryNav.ts';
import { validatePreferences, parseStoredPreferences, resolvePlanSettings, validatePlanSettings } from '../src/shared/preferences.ts';
import { gridMenuSections, toggleGridFavourite, validateGridFavourites } from '../src/shared/gridMenu.ts';
import { academicRoutes } from '../src/worker/routes/academic.ts';
import { requireAuth } from '../src/worker/middleware/auth.ts';

test('fixed navbar: Home Calendar Tasks Papers GPA, no edit/rearrange/defaults', () => {
  assert.deepEqual(FIXED_NAV_TABS, ['Today', 'Timetable', 'Tasks', 'Papers', 'Gpa']);
  assert.equal(slotDestination('Today', 'calendar'), 'home');
  assert.equal(slotDestination('Timetable', 'home'), 'calendar');
  assert.equal(slotDestination('Tasks', 'calendar'), 'tasks');
  assert.equal(slotDestination('Papers', 'gpa'), 'papers');
  assert.equal(slotDestination('Gpa', 'home'), 'gpa');
  assert.equal(slotDestination('Tasks', 'plans'), 'plans');
  assert.equal(secondaryForDestination('plans').destination, 'tasks');
  assert.equal(slotDestination('Today', 'timer'), 'timer');
  assert.equal(secondaryForDestination('home').label, 'Timer');
  assert.equal(slotDestination('Papers', 'notes'), 'notes');
  assert.deepEqual(secondaryForDestination('papers').action, { kind: 'tab', tab: 'Notes' });
  assert.equal(slotDestination('Gpa', 'target'), 'target');
  assert.equal(secondaryForDestination('gpa').destination, 'target');
  assert.equal(secondaryForDestination('target').destination, 'gpa');
  assert.equal(secondaryForDestination('attendance').destination, 'gpa');
  assert.equal(secondaryForDestination('calendar').destination, 'timer');
  assert.equal(secondaryForDestination('settings').destination, 'home');
  assert.equal(secondaryForDestination('you').destination, 'home');
  assert.equal(destinationForTab('Gpa'), 'gpa');
  assert.equal(destinationForTab('Target'), 'target');
  assert.equal(destinationForTab('Attendance'), 'attendance');
});

test('fixed navbar wiring: no editor card/popup, no order/default prefs', () => {
  const you = readFileSync(new URL('../src/web/components/you/YouTab.tsx', import.meta.url), 'utf8');
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../src/web/lib/studentHubApi.ts', import.meta.url), 'utf8');
  const academic = readFileSync(new URL('../src/worker/routes/academic.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(you, /Edit navbar|TabBarCustomizer|navigationTabs/);
  assert.match(nav, /const order = FIXED_NAV_TABS;/);
  assert.doesNotMatch(nav, /visibleTabs|normalizeNavTabs/);
  assert.doesNotMatch(hub, /navigationTabs|updateNavigationTabs/);
  assert.doesNotMatch(api, /NavTabs|TAB_BAR|nav-tabs/);
  assert.doesNotMatch(academic, /nav-tabs|validateNavTabs|user_nav_tabs/);
});

function fakeDb() {
  const prefs = new Map<string, string>();
  const versions = new Map<string, number>();
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM user_preferences')) {
        const value = prefs.get(args[0]);
        return value ? { prefs_json: value, version: versions.get(args[0]) ?? 0 } : null;
      }
      return null;
    },
    all: async () => ({ results: sql.startsWith('PRAGMA') ? [{ name: 'version' }] : [] }),
    run: async () => {
      // Version compare-and-swap writes (Round 3 preference merge).
      if (sql.includes('INSERT INTO user_preferences')) {
        if (prefs.has(args[0])) return { meta: { changes: 0 } };
        prefs.set(args[0], args[1]); versions.set(args[0], 1);
        return { meta: { changes: 1 } };
      }
      if (sql.includes('UPDATE user_preferences')) {
        if ((versions.get(args[2]) ?? 0) !== args[3]) return { meta: { changes: 0 } };
        prefs.set(args[2], args[0]); versions.set(args[2], args[3] + 1);
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 1 } };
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
test('stale navbar prefs ignored: validate/parse drop navTabs + navDefaults', () => {
  assert.deepEqual(
    validatePreferences({ theme: 'glass', mode: 'dark', navTabs: ['Papers', 'Tasks'], navDefaults: { tasks: 'plans' }, junk: 1 }),
    { theme: 'glass', mode: 'dark' },
  );
  assert.deepEqual(validatePreferences({ navDefaults: { papers: 'x' }, mode: 'dark' }), { mode: 'dark' });
  assert.deepEqual(validatePreferences({ navTabs: 'nope' }), {});
  assert.deepEqual(
    parseStoredPreferences('{"navTabs":["Papers","Tasks"],"navDefaults":{"tasks":"plans"},"theme":"primary"}'),
    { theme: 'primary' },
  );
  assert.equal(validatePreferences({ theme: 'neon' }), null);
  assert.equal(validatePreferences({ mode: 'auto' }), null);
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

test('preferences: PUT merges keys, stale navbar keys never stored', async () => {
  const e = env();
  const app = appFor({ id: 'u1' });
  const putPrefs = (preferences: unknown) => app.request('/api/user/preferences', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferences }),
  }, e);
  let res = await app.request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: null, version: 0 });
  res = await putPrefs({ theme: 'primary', mode: 'dark', navTabs: ['Papers'], navDefaults: { tasks: 'plans' } });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).preferences, { theme: 'primary', mode: 'dark' });
  res = await putPrefs({ mode: 'light' });
  assert.deepEqual((await res.json()).preferences, { theme: 'primary', mode: 'light' });
  res = await putPrefs({ navTabs: ['Tasks'], navDefaults: { home: 'timer' } });
  assert.equal(res.status, 400);
  res = await putPrefs({ theme: 'neon' });
  assert.equal(res.status, 400);
  res = await putPrefs({});
  assert.equal(res.status, 400);
  res = await appFor({ id: 'u2' }).request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: null, version: 0 });
});

test('nav-tabs endpoint removed; stored stale keys dropped on read + next write', async () => {
  const db = fakeDb();
  db.prefs.set('u1', JSON.stringify({ navTabs: ['Papers', 'Tasks'], navDefaults: { tasks: 'plans' }, theme: 'primary' }));
  const e = { gpa_db: db };
  const app = appFor({ id: 'u1' });
  let res = await app.request('/api/user/nav-tabs', {}, e);
  assert.equal(res.status, 404);
  res = await app.request('/api/user/nav-tabs', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tabs: ['Today'] }),
  }, e);
  assert.equal(res.status, 404);
  res = await app.request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: { theme: 'primary' }, version: 0 });
  res = await app.request('/api/user/preferences', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferences: { mode: 'dark' } }),
  }, e);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(db.prefs.get('u1')), { theme: 'primary', mode: 'dark' });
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
  assert.deepEqual(await res.json(), { preferences: null, version: 0 });
});

test('toggle circle page change reuses dark circular spread, reduced-motion fallback', () => {
  const theme = readFileSync(new URL('../src/web/lib/theme.ts', import.meta.url), 'utf8');
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  assert.match(theme, /export function circularSpread/);
  assert.match(theme, /prefers-reduced-motion: reduce/);
  assert.match(theme, /spreadMode[\s\S]*circularSpread/);
  assert.match(nav, /circularSpread\(\s*\(\) => flushSync/);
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
  assert.match(nav, /toggleSpreadDirection\(current, secondary\.destination\)/);
  // Default -> toggle page out, toggle -> default page in.
  assert.equal(toggleSpreadDirection('gpa', 'target'), 'out');
  assert.equal(toggleSpreadDirection('target', 'gpa'), 'in');
  assert.equal(toggleSpreadDirection('tasks', 'plans'), 'out');
  assert.equal(toggleSpreadDirection('plans', 'tasks'), 'in');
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
  // useEffect-based index (approved pre-change timing).
  assert.match(nav, /if \(selectedIndex >= 0\) setSliderIndex\(selectedIndex\)/);
  assert.doesNotMatch(nav, /lastSliderIndex|sliderReady/);
  // Buttons stay above the capsule; original container values intact.
  assert.match(nav, /relative z-10 flex min-w-0 flex-1 flex-col/);
  assert.match(nav, /border-\[#e7e8e3\] bg-\[#f7f8f6\]\/95 px-1\.5 py-1\.5 shadow-\[0_8px_30px_rgba\(31,41,55,0\.16\)\] backdrop-blur-md/);
  // Slider fill per theme/mode; slide easing from main's active line.
  assert.match(css, /\.app-bottom-nav \.nav-slider \{\n  background: #e8edf7;\n  transition: transform 320ms cubic-bezier\(0\.4, 0, 0\.2, 1\)/);
  assert.match(css, /html\[data-theme="glass"\] \.app-bottom-nav \.nav-slider \{ background: rgba\(255, 255, 255, 0\.55\); \}/);
  assert.match(css, /html\[data-mode="dark"\] \.app-bottom-nav \.nav-slider \{ background: rgba\(147, 178, 255, 0\.16\); \}/);
  assert.match(css, /html\[data-theme="glass"\]\[data-mode="dark"\] \.app-bottom-nav \.nav-slider \{ background: rgba\(147, 178, 255, 0\.22\); \}/);
});

test('pair toggle holds two fixed levels, back never walks toggles', () => {
  // Jim, 20 Dec 2026: prev -> GPA (level 3) -> Target
  // (level 4); back Target -> GPA -> prev, however many times
  // he toggled. Same for Tasks (base) -> Plans (upper).
  assert.equal(pairToggleMode('gpa', 'target'), 'push');
  assert.equal(pairToggleMode('target', 'gpa', 1), 'pop');
  assert.equal(pairToggleMode('target', 'gpa', null), 'replace');
  assert.equal(pairToggleMode('tasks', 'plans'), 'push');
  assert.equal(pairToggleMode('plans', 'tasks', 1), 'pop');
  assert.equal(pairToggleMode('plans', 'tasks', null), 'replace');
  assert.equal(pairToggleMode('attendance', 'gpa'), 'normal');
  assert.equal(pairToggleMode('settings', 'home'), 'normal');
  assert.equal(pairLevelFor('target'), 1);
  assert.equal(pairLevelFor('gpa'), 0);
  assert.equal(pairLevelFor('plans'), 1);
  assert.equal(pairLevelFor('tasks'), 0);

  // Simulate a real history stack: entries + index, push
  // truncates forward entries, pop/back move the index.
  type Entry = { page: string; pairLevel: number | null };
  const simulate = (initial: Entry[]) => {
    const stack = [...initial];
    let idx = stack.length - 1;
    return {
      get page() { return stack[idx].page; },
      get depth() { return idx + 1; },
      toggle(to: string) {
        const mode = pairToggleMode(
          stack[idx].page as never, to as never, stack[idx].pairLevel,
        );
        if (mode === 'pop') { idx -= 1; return; }
        const entry = { page: to, pairLevel: pairLevelFor(to as never) };
        if (mode === 'replace') { stack[idx] = entry; return; }
        stack.length = idx + 1;
        stack.push(entry);
        idx += 1;
      },
      back() { idx -= 1; },
    };
  };

  // GPA pair: toggle five times, stack never grows past 4.
  const gpa = simulate([
    { page: 'home', pairLevel: null },
    { page: 'calendar', pairLevel: null },
    { page: 'gpa', pairLevel: 0 },
  ]);
  for (const to of ['target', 'gpa', 'target', 'gpa', 'target']) gpa.toggle(to);
  assert.equal(gpa.page, 'target');
  assert.equal(gpa.depth, 4);
  gpa.back(); assert.equal(gpa.page, 'gpa');
  gpa.back(); assert.equal(gpa.page, 'calendar');

  // Tasks pair: same, back Plans -> Tasks -> Home.
  const tasks = simulate([
    { page: 'home', pairLevel: null },
    { page: 'tasks', pairLevel: 0 },
  ]);
  for (const to of ['plans', 'tasks', 'plans', 'tasks', 'plans']) tasks.toggle(to);
  assert.equal(tasks.page, 'plans');
  assert.equal(tasks.depth, 3);
  tasks.back(); assert.equal(tasks.page, 'tasks');
  tasks.back(); assert.equal(tasks.page, 'home');

  // Upper page reached directly (no base below): toggle down
  // replaces with the base, then the pair holds two levels.
  const direct = simulate([
    { page: 'home', pairLevel: null },
    { page: 'plans', pairLevel: null },
  ]);
  direct.toggle('tasks'); assert.equal(direct.page, 'tasks');
  assert.equal(direct.depth, 2);
  direct.toggle('plans'); assert.equal(direct.depth, 3);
  direct.back(); assert.equal(direct.page, 'tasks');
  direct.back(); assert.equal(direct.page, 'home');

  // Wiring: toggle circle pops/pushes by pair mode, direct
  // Target seeds GPA below it in StudentHub seeding, Plans/
  // Target push carries pairLevel.
  const nav = readFileSync(new URL('../src/web/components/nav/BottomNavBar.tsx', import.meta.url), 'utf8');
  assert.match(nav, /pairToggleMode\(current, destination, routeState\.pairLevel\)/);
  assert.match(nav, /if \(pairMode === 'pop'\) \{[\s\S]*?navigate\(typeof routeState\.planDetail === 'string' \|\| notesCourseOpen \? -2 : -1\);/);
  assert.match(nav, /go\(secondary\.destination, true\)/);
  assert.match(nav, /onClick=\{\(\) => go\(destination\)\}/);
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  assert.match(hub, /const selectTab = \(tab: StudentHubTab, pairMode\?: PairToggleMode\)/);
  assert.match(hub, /pairLevel: \(tab === 'Plans' \|\| tab === 'Target' \|\| tab === 'Notes'\) && pairMode === 'push' \? 1/);
  assert.match(hub, /navigate\('\/\?tab=gpa', \{ state: \{ activeTab: 'Gpa', pairLevel: 0, seeded: true \} \}\);/);
  assert.match(hub, /navigate\('\/\?tab=target', \{ state: \{ activeTab: 'Target', pairLevel: 1, seeded: true \} \}\);/);
  assert.match(hub, /const pairUpperOpen = routeState\.pairLevel === 1 && !pairMode;/);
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
