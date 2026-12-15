import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { validateNavTabs } from '../src/shared/navTabs.ts';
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

function fakeDb() {
  const rows = new Map<string, string>();
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM user_nav_tabs')) {
        const tabs = rows.get(args[0]);
        return tabs ? { tabs_json: tabs } : null;
      }
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => {
      if (sql.includes('INSERT INTO user_nav_tabs')) rows.set(args[0], args[1]);
      return {};
    },
  });
  return { prepare: (sql: string) => stmt(sql), batch: async () => [] };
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
