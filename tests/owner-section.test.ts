import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { ownerRoutes } from '../src/worker/routes/owner.ts';

// Owner section (Jim, 26 Dec 2026): profile cards for storage,
// converter credits/routing, cache settings, Brevo, failed retry.
// Owner only, server-enforced on every route.

const fakeDb = () => ({
  prepare: () => {
    const stmt: any = {
      bind: () => stmt,
      first: async () => ({ n: 0, bytes: 0, files: 0, b2n: 0, b2bytes: 0, kvn: 0, kvbytes: 0 }),
      all: async () => ({ results: [] }),
      run: async () => ({ meta: { last_row_id: 1 } }),
    };
    return stmt;
  },
});

function appAs(email: string | null) {
  const app = new Hono<any>();
  app.use('*', async (c, next) => {
    if (email) c.set('user', { id: 'u1', email });
    await next();
  });
  app.route('/', ownerRoutes);
  return app;
}
const env = { gpa_db: fakeDb(), ADMIN_EMAILS: 'owner@x.test' };
const call = (app: any, path: string, init: any = {}) =>
  app.request(path, init, env, { waitUntil: () => {}, passThroughOnException: () => {} });

test('guest and other students get 403 on every owner route', async () => {
  for (const email of [null, 'student@x.test']) {
    const app = appAs(email);
    assert.equal((await call(app, '/api/owner/overview')).status, 403);
    assert.equal((await call(app, '/api/owner/conversion-config', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}',
    })).status, 403);
    assert.equal((await call(app, '/api/owner/storage-settings', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{}',
    })).status, 403);
    assert.equal((await call(app, '/api/owner/conversions/1/retry', { method: 'POST' })).status, 403);
  }
});

test('owner overview returns storage, providers, settings, brevo', async () => {
  const res = await call(appAs('owner@x.test'), '/api/owner/overview');
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.ok(body.storage.b2 && body.storage.kv && body.storage.db);
  assert.deepEqual(body.conversion.providers.map((p: any) => p.id),
    ['cloudconvert', 'convertapi', 'ilovepdf']);
  assert.equal(body.settings.cacheMode, 'always');
  assert.equal(body.brevo.configured, false);
  assert.ok(body.fetchedAt);
});

test('owner config + settings saves validate', async () => {
  const app = appAs('owner@x.test');
  const bad = await call(app, '/api/owner/conversion-config', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ order: ['cloudconvert'], disabled: [], force: null }),
  });
  assert.equal(bad.status, 400);
  const good = await call(app, '/api/owner/conversion-config', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      order: ['convertapi', 'cloudconvert', 'ilovepdf'],
      disabled: ['ilovepdf'], force: 'convertapi',
    }),
  });
  assert.equal(good.status, 200);
  const saved = await call(app, '/api/owner/storage-settings', {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      cacheMode: 'popular', popularityThreshold: 5,
      cacheBudgetMb: 500, cacheTtlDays: 14, maxUploadMb: 10,
    }),
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json() as any).settings.popularityThreshold, 5);
});

test('profile renders owner option rows only for owner, below teacher/course cards', () => {
  const you = readFileSync(new URL('../src/web/components/you/YouTab.tsx', import.meta.url), 'utf8');
  assert.match(you, /\{user && isOwner && <OwnerSection onOpen=\{openOwnerPage\} \/>\}/);
  assert.ok(you.indexOf('Visible courses') < you.indexOf('<OwnerSection onOpen'));
  // Tapping a row opens its own history subpage; back returns.
  assert.match(you, /studentHubOwnerPage: page/);
  assert.match(you, /<OwnerSection page=\{ownerPage\} onBack=\{closeCrPage\} \/>/);
});

test('owner profile shows option rows, details live on their own pages', () => {
  const owner = readFileSync(new URL('../src/web/components/you/OwnerSection.tsx', import.meta.url), 'utf8');
  for (const title of ['Storage', 'Converters', 'Cache settings', 'Email']) {
    assert.ok(owner.includes(`title: '${title}'`), title);
  }
  // No card data on the profile: cards render only on their page,
  // and the overview is fetched only when a page is open.
  for (const page of ['storage', 'converters', 'cache', 'email']) {
    assert.ok(owner.includes(`page === '${page}'`), page);
  }
  assert.match(owner, /if \(page\) void load\(\)/);
  assert.match(owner, /aria-label="Back to profile"/);
});

test('cache save stays faded until a value or mode changes', () => {
  const owner = readFileSync(new URL('../src/web/components/you/OwnerSection.tsx', import.meta.url), 'utf8');
  assert.match(owner, /const cacheDirty = Boolean\(data && draft/);
  assert.match(owner, /disabled=\{busy \|\| !cacheDirty\}/);
  assert.match(owner, /opacity-40/);
});

test('cache fields open only where relevant to the mode', () => {
  const owner = readFileSync(new URL('../src/web/components/you/OwnerSection.tsx', import.meta.url), 'utf8');
  // Always/Off: opener count irrelevant. Off: budget/TTL irrelevant.
  assert.match(owner, /key === 'popularityThreshold' && draft\.cacheMode !== 'popular'/);
  assert.match(owner, /key === 'cacheBudgetMb' \|\| key === 'cacheTtlDays'\) && draft\.cacheMode === 'off'/);
  assert.match(owner, /disabled=\{fieldDisabled\}/);
  // Max upload is never mode-disabled.
  assert.doesNotMatch(owner, /maxUploadMb' && draft\.cacheMode/);
});

test('converter reorder buttons: active solid navy, disabled truly faded', () => {
  const owner = readFileSync(new URL('../src/web/components/you/OwnerSection.tsx', import.meta.url), 'utf8');
  // Active: solid navy pill, white chevron. Disabled: near-white
  // pill, muted chevron, faded — the two must not look alike.
  assert.match(owner, /bg-\[#16336d\] px-2\.5 py-1 text-white/);
  assert.match(owner, /cursor-not-allowed rounded-full bg-\[#eef2fa\] px-2\.5 py-1 text-\[#aab4c4\] opacity-60/);
  // First row up / last row down disabled, middle rows both active.
  assert.match(owner, /disabled=\{busy \|\| index === 0\}/);
  assert.match(owner, /disabled=\{busy \|\| index === data\.conversion\.providers\.length - 1\}/);
  assert.match(owner, /className=\{reorderBtn\(busy \|\| index === 0\)\}/);
  assert.match(owner, /className=\{reorderBtn\(busy \|\| index === data\.conversion\.providers\.length - 1\)\}/);
});
