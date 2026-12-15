import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { validateNavTabs } from '../src/shared/navTabs.ts';
import { validatePreferences, parseStoredPreferences } from '../src/shared/preferences.ts';
import { academicRoutes } from '../src/worker/routes/academic.ts';
import { requireAuth } from '../src/worker/middleware/auth.ts';

test('validateNavTabs: normalizes order, dedupes, pins Today/You', () => {
  assert.deepEqual(
    validateNavTabs(['You', 'Tasks', 'Today', 'Tasks', 'Papers']),
    ['Today', 'Tasks', 'Papers', 'You'],
  );
  assert.deepEqual(validateNavTabs(['Today', 'You']), ['Today', 'You']);
});

test('validateNavTabs: rejects unknown, missing required, over max, non-array', () => {
  assert.equal(validateNavTabs(['Today', 'Nope', 'You']), null);
  assert.equal(validateNavTabs(['Tasks', 'You']), null);
  assert.equal(validateNavTabs(['Today', 'Tasks']), null);
  assert.equal(
    validateNavTabs(['Today', 'Timetable', 'Tasks', 'Papers', 'Explore', 'You', 'Tasks']),
    null,
  );
  assert.equal(validateNavTabs('Today'), null);
  assert.equal(validateNavTabs(null), null);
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
  assert.deepEqual(await res.json(), { tabs: ['Today', 'Papers', 'Tasks', 'You'] });

  res = await app.request('/api/user/nav-tabs', {}, e);
  assert.deepEqual(await res.json(), { tabs: ['Today', 'Papers', 'Tasks', 'You'] });

  // Another account on the same DB has its own (empty) preference.
  res = await appFor({ id: 'u2' }).request('/api/user/nav-tabs', {}, e);
  assert.deepEqual(await res.json(), { tabs: null });
});

test('nav-tabs: PUT rejects invalid lists with 400 and stores nothing', async () => {
  const e = env();
  const app = appFor({ id: 'u1' });
  for (const tabs of [['Today', 'Nope', 'You'], ['Tasks', 'You'], 'x', null]) {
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
    { navTabs: ['Today', 'Tasks', 'You'], theme: 'glass', mode: 'dark' },
  );
  assert.equal(validatePreferences({ theme: 'neon' }), null);
  assert.equal(validatePreferences({ mode: 'auto' }), null);
  assert.equal(validatePreferences({ navTabs: ['Today'] }), null);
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
    preferences: { theme: 'primary', mode: 'dark', navTabs: ['Today', 'Papers', 'You'] },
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
  assert.deepEqual(await res.json(), { tabs: ['Today', 'Tasks', 'You'] });
  assert.deepEqual(JSON.parse(db.prefs.get('u1')), { navTabs: ['Today', 'Tasks', 'You'] });
  res = await app.request('/api/user/preferences', {}, e);
  assert.deepEqual(await res.json(), { preferences: { navTabs: ['Today', 'Tasks', 'You'] } });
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
