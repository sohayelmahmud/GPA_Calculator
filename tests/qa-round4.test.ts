// QA Round 4 — abuse, cost, papers, headers/404, retention/export,
// SW dirty-form reload, error pages, signup consent
// (report/06-fix-plan.md Round 4 + approved error-page/consent work).
//
// Standalone (not in package.json "test" list — QA must not edit
// package.json; coordinator adds it when fixes land):
//   node --test tests/qa-round4.test.ts
//
// Labels: [R4-FAIL] fails on 624906f and should turn green with the
// Round 4 fixes, without weakening the test. [R4-PASS] is a sanity
// guard that already passes and must keep passing.
//
// Backend tests run the real worker app (src/worker/index.ts)
// against real SQLite (node:sqlite) behind a thin D1 shim, loaded
// through Vite's SSR loader (index.ts uses extensionless imports) —
// same harness shape as qa-round3. Frontend/SW behaviour has no DOM
// harness in this repo, so those are source contracts with several
// accepted spellings, never one exact implementation.
//
// Contract decisions encoded here:
// - A burst far beyond any sane per-minute budget must see 429
//   (with Retry-After) and must not create one row per call. Exact
//   thresholds are the fix's choice; budgets below are generous.
// - Public paper/preset responses keep their intended public cache;
//   private API responses stay no-store. Unknown /api/* is JSON 404
//   for guests and signed-in users alike (never SPA HTML, never 401).
// - Retention may run as a scheduled handler OR opportunistically
//   on ordinary requests; either must clear long-expired rows/KV
//   and keep fresh ones.
// - Export is the whole account (tasks, tags, plans, preferences,
//   saved papers, hidden courses), with no password/token secrets.
// - Signup consent is enforced server-side BEFORE the OTP is
//   consumed, so retrying with consent and the same code still
//   works; the register form shows the approved small text under
//   Create Account (no checkbox — see the UI test below).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { hashOtp, hashPassword } from '../src/worker/utils/crypto.ts';
import { hashMcpToken } from '../src/worker/mcpTokens.ts';

let app: any;
let viteServer: any;
test.before(async () => {
  viteServer = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('../src/worker/', import.meta.url)),
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  app = (await viteServer.ssrLoadModule('/index.ts')).default;
});
test.after(async () => { await viteServer?.close(); });

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const files = readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
    try { sqlite.exec(sql); } catch (e) {
      throw new Error(`migration ${file} failed: ${(e as Error).message}`);
    }
  }
  sqlite.exec('PRAGMA foreign_keys = ON');
  const norm = (args: any[]) => args.map((a) =>
    a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a);
  const stmt = (sql: string, args: any[] = []): any => ({
    _sql: sql, _args: args,
    bind: (...a: any[]) => stmt(sql, a),
    _runSync: () => {
      const info: any = sqlite.prepare(sql).run(...norm(args));
      return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
    first: async () => {
      const row: any = sqlite.prepare(sql).get(...norm(args));
      return row ? { ...row } : null;
    },
    all: async () => ({
      results: (sqlite.prepare(sql).all(...norm(args)) as any[]).map((r) => ({ ...r })),
    }),
    run: async () => stmt(sql, args)._runSync(),
  });
  const db: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      // D1 batch returns one result per statement, SELECTs included.
      sqlite.exec('BEGIN');
      try {
        const results = stmts.map((s) => /^\s*select/i.test(s._sql)
          ? { results: (sqlite.prepare(s._sql).all(...norm(s._args)) as any[]).map((r) => ({ ...r })) }
          : s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    },
  };
  const raw = (sql: string, ...args: any[]) => sqlite.prepare(sql).run(...norm(args));
  const one = (sql: string, ...args: any[]) => {
    const row: any = sqlite.prepare(sql).get(...norm(args));
    return row ? { ...row } : null;
  };
  const count = (sql: string, ...args: any[]) => Number(one(sql, ...args)?.n ?? 0);
  return { sqlite, db, raw, one, count };
}

function makeKv() {
  const store = new Map<string, any>();
  return {
    store,
    put: async (k: string, v: any) => { store.set(k, v); },
    get: async (k: string) => store.get(k) ?? null,
    delete: async (k: string) => { store.delete(k); },
    list: async ({ prefix = '' }: any = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

const envFor = (db: any, kv: any = makeKv()) => ({
  gpa_db: db,
  PAPERS: kv,
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: {
    fetch: async () => new Response('<!doctype html><title>StudentHub</title>', {
      headers: { 'Content-Type': 'text/html' },
    }),
  },
});

async function addUser(h: any, id: string) {
  const { hash, salt } = await hashPassword('correct horse', '00112233445566778899aabbccddeeff', 1000);
  h.raw(`INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'BCS', 2, '2B')`,
    id, id, `ROLL-${id}`, `${id}@x.test`, hash, salt, Date.now());
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 3600_000);
  return { id, cookie: `session_id=sess-${id}` };
}

const req = (env: any, user: any, path: string, init: any = {}) =>
  app.request(path, {
    ...init,
    headers: { ...(user ? { Cookie: user.cookie } : {}), ...(init.headers ?? {}) },
  }, env);
const jsonReq = (env: any, user: any, method: string, path: string, body: any, headers: any = {}) =>
  req(env, user, path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
function readTree(rel: string): string {
  const dir = new URL(`../${rel}/`, import.meta.url);
  let out = '';
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out += readTree(`${rel}/${entry.name}`);
    else if (/\.(ts|tsx|js)$/.test(entry.name)) out += read(`${rel}/${entry.name}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Rate limits / caps
// ---------------------------------------------------------------------------

test('[R4-FAIL] rate limit: unauthenticated paper-report burst gets 429, rows capped', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  h.raw(`INSERT INTO papers (id, course_code, term, type, title, file_key, size_bytes)
         VALUES (7, 'CSC241', 'FA25', 'Final', 'OOP', 'papers/7.pdf', 10)`);
  const statuses: number[] = [];
  let retryAfter: string | null = null;
  for (let i = 0; i < 30; i++) {
    const res = await jsonReq(env, null, 'POST', '/api/studenthub/papers/7/report',
      { reason: 'Duplicate' }, { 'CF-Connecting-IP': '203.0.113.9' });
    statuses.push(res.status);
    retryAfter ??= res.headers.get('Retry-After');
  }
  assert.equal(statuses[0], 200, `first legitimate report -> ${statuses[0]}`);
  assert.ok(statuses.includes(429), `no 429 in 30 rapid reports: ${statuses.join(',')}`);
  assert.ok(retryAfter, '429 must carry Retry-After');
  assert.ok(h.count(`SELECT COUNT(*) AS n FROM messages`) < 30,
    'every report inserted a row — no cap');
});

test('[R4-FAIL] rate limit: task-create burst gets 429, rows capped', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, 'burst');
  const statuses: number[] = [];
  for (let i = 0; i < 200; i++) {
    const res = await jsonReq(env, user, 'POST', '/api/studenthub/tasks',
      { title: `Task ${i}`, dueAt: '2027-01-20T10:00:00.000Z' },
      { 'CF-Connecting-IP': '203.0.113.10' });
    statuses.push(res.status);
    if (res.status === 429) break;
  }
  assert.ok(statuses.includes(429), `no 429 in ${statuses.length} rapid task creates`);
  assert.ok(h.count(`SELECT COUNT(*) AS n FROM tasks WHERE created_by = 'burst'`) < 200);
});

test('[R4-FAIL] rate limit: public-read burst gets 429', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const statuses: number[] = [];
  for (let i = 0; i < 300; i++) {
    const res = await req(env, null, '/api/preset-courses',
      { headers: { 'CF-Connecting-IP': '203.0.113.11' } });
    statuses.push(res.status);
    if (res.status === 429) break;
  }
  assert.ok(statuses.includes(429), `no 429 in ${statuses.length} rapid public reads`);
});

test('[R4-FAIL] rate limit: MCP call burst gets 429 and stops writing activity per call', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, 'mcpuser');
  h.raw(`INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, created_at)
         VALUES ('tok1', ?, 'AI', ?, 'hint', '["tasks:read"]', ?)`,
    user.id, await hashMcpToken('sh_test_token'), Date.now());
  const statuses: number[] = [];
  for (let i = 0; i < 200; i++) {
    const res = await jsonReq(env, null, 'POST', '/mcp',
      { jsonrpc: '2.0', id: i, method: 'tools/list' },
      { Authorization: 'Bearer sh_test_token', 'CF-Connecting-IP': '203.0.113.12' });
    statuses.push(res.status);
    if (res.status === 429) break;
  }
  assert.ok(statuses.includes(429), `no 429 in ${statuses.length} rapid MCP calls`);
  assert.ok(h.count(`SELECT COUNT(*) AS n FROM mcp_activity`) < 200,
    'activity row written for every burst call');
});

// ---------------------------------------------------------------------------
// 2. Cache headers + unknown API 404
// ---------------------------------------------------------------------------

test('[R4-FAIL] headers: public paper/preset cache preserved, private API no-store', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h.db, kv);
  const user = await addUser(h, 'hdr');
  h.raw(`INSERT INTO papers (id, course_code, term, type, title, file_key, size_bytes)
         VALUES (7, 'CSC241', 'FA25', 'Final', 'OOP', 'papers/7.pdf', 10)`);
  kv.store.set('papers/7.pdf', new TextEncoder().encode('%PDF-1.4').buffer);

  const preset = await req(env, null, '/api/preset-courses');
  assert.equal(preset.status, 200);
  assert.match(preset.headers.get('Cache-Control') ?? '', /public/,
    `preset-courses Cache-Control: ${preset.headers.get('Cache-Control')}`);

  const file = await req(env, null, '/api/studenthub/papers/7/file');
  assert.equal(file.status, 200);
  assert.match(file.headers.get('Cache-Control') ?? '', /public|max-age=[1-9]/,
    `paper file Cache-Control: ${file.headers.get('Cache-Control')}`);
  assert.doesNotMatch(file.headers.get('Cache-Control') ?? '', /no-store/);

  const priv = await req(env, user, '/api/data');
  assert.equal(priv.status, 200);
  assert.match(priv.headers.get('Cache-Control') ?? '', /no-store/,
    'private API data must stay no-store');
  assert.equal(priv.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('[R4-FAIL] 404: unknown /api/* is JSON 404 for guest and signed-in, never SPA HTML', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, 'nf');
  for (const who of [null, user]) {
    const res = await req(env, who, '/api/definitely-not-a-route');
    assert.equal(res.status, 404, `unknown api (${who ? 'user' : 'guest'}) -> ${res.status}`);
    assert.match(res.headers.get('Content-Type') ?? '', /application\/json/);
    const body = await res.json().catch(() => null);
    assert.ok(body && typeof body.error === 'string', 'JSON error body expected');
  }
  const wrongMethod = await req(env, user, '/api/preset-courses', { method: 'DELETE' });
  assert.ok([404, 405].includes(wrongMethod.status),
    `DELETE on a GET-only api route -> ${wrongMethod.status}`);
  assert.match(wrongMethod.headers.get('Content-Type') ?? '', /application\/json/);
});

// ---------------------------------------------------------------------------
// 3. Retention + complete export
// ---------------------------------------------------------------------------

test('[R4-FAIL] retention: long-expired sessions/OTP/attempts/messages/tokens/screenshots cleaned, fresh kept', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h.db, kv);
  const user = await addUser(h, 'keep');
  const old = Date.now() - 2 * 365 * 24 * 3600_000;
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', 'sess-old', user.id, old);
  h.raw(`INSERT INTO otp_codes (email, otp_hash, expires_at, attempts, purpose, user_id)
         VALUES ('old@x.test', 'h', ?, 0, 'register', NULL)`, old);
  h.raw('INSERT INTO login_attempts VALUES (?, 9, ?)', 'user:old|203.0.113.1', old);
  h.raw('INSERT INTO otp_send_limits VALUES (?, 9, ?)', 'old@x.test', old);
  h.raw('INSERT INTO messages VALUES (?, NULL, ?, ?, ?, ?)',
    'msg-old', 'Old', 'old@x.test', 'ancient', old);
  h.raw('INSERT INTO messages VALUES (?, NULL, ?, ?, ?, ?)',
    'msg-new', 'New', 'new@x.test', 'fresh', Date.now());
  h.raw(`INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, revoked_at, created_at)
         VALUES ('tok-old', ?, 'AI', 'hash-old', 'hint', '[]', ?, ?)`, user.id, old, old);
  h.raw(`INSERT INTO cr_applications (id, user_id, email, program, semester, section, status, screenshots, created_at)
         VALUES (5, ?, 'keep@x.test', 'BCS', 2, '2B', 'rejected', '["cr-verify/5/0.png"]', ?)`,
    user.id, new Date(old).toISOString());
  kv.store.set('cr-verify/5/0.png', 'screenshot-bytes');
  // Screenshots go 30 days after the DECISION, not after filing:
  // this one was decided long ago, so it is cleaned this run.
  try { h.raw('ALTER TABLE cr_applications ADD COLUMN decided_at TEXT'); } catch { /* exists */ }
  h.raw('UPDATE cr_applications SET decided_at = ? WHERE id = 5', new Date(old).toISOString());

  // Scheduled handler if the fix adds one; otherwise ordinary
  // traffic must trigger opportunistic cleanup.
  const scheduled = (app as any).scheduled ?? (app as any).default?.scheduled;
  if (typeof scheduled === 'function') {
    const waits: Promise<any>[] = [];
    await scheduled({ scheduledTime: Date.now(), cron: '* * * * *' }, env,
      { waitUntil: (p: Promise<any>) => waits.push(p), passThroughOnException: () => {} });
    await Promise.all(waits);
  } else {
    await req(env, user, '/api/auth/me');
    await req(env, null, '/api/studenthub/papers?codes=CSC241');
    await req(env, user, '/api/data');
  }

  const gone: [string, string][] = [
    ['expired session', `SELECT id FROM sessions WHERE id = 'sess-old'`],
    ['expired OTP', `SELECT email FROM otp_codes WHERE email = 'old@x.test'`],
    ['stale login attempts', `SELECT key FROM login_attempts WHERE key LIKE 'user:old%'`],
    ['stale OTP send limits', `SELECT key FROM otp_send_limits WHERE key = 'old@x.test'`],
    ['ancient message', `SELECT id FROM messages WHERE id = 'msg-old'`],
    ['long-revoked MCP token', `SELECT id FROM mcp_tokens WHERE id = 'tok-old'`],
  ];
  for (const [label, sql] of gone) assert.ok(!h.one(sql), `${label} was not cleaned`);
  assert.ok(!kv.store.has('cr-verify/5/0.png'), 'old CR screenshot KV key was not cleaned');
  assert.ok(h.one(`SELECT id FROM sessions WHERE id = 'sess-keep'`), 'fresh session deleted');
  assert.ok(h.one(`SELECT id FROM messages WHERE id = 'msg-new'`), 'fresh message deleted');
});

test('[R4-FAIL] export: whole account (tasks/tags/plans/prefs/saved/hidden), no secrets', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, 'exp');
  const other = await addUser(h, 'expother');
  h.raw(`INSERT INTO tasks (id, scope, title, tag, due_at, created_by, created_at)
         VALUES (1, 'personal', 'Export task marker', 'Personal', '2027-01-20', ?, '2026-12-01')`, user.id);
  h.raw(`INSERT INTO tasks (id, scope, title, tag, due_at, created_by, created_at)
         VALUES (2, 'personal', 'Other user marker', 'Personal', '2027-01-20', ?, '2026-12-01')`, other.id);
  h.raw(`INSERT INTO task_tags (id, scope, title, color, created_by)
         VALUES (1, 'personal', 'Export tag marker', '#16336d', ?)`, user.id);
  h.raw(`INSERT INTO study_plans (id, user_id, name, created_at, updated_at)
         VALUES ('plan-exp', ?, 'Export plan marker', '2026-12-01', '2026-12-01')`, user.id);
  h.raw(`INSERT INTO study_plan_items (id, plan_id, title) VALUES ('item-exp', 'plan-exp', 'Export topic marker')`);
  h.raw(`INSERT INTO user_preferences (user_id, prefs_json, updated_at)
         VALUES (?, '{"theme":"glass","attendance":{"marker":"Export attendance marker"}}', 1)`, user.id);
  h.raw(`INSERT INTO papers (id, course_code, term, type, title, file_key, size_bytes)
         VALUES (7, 'CSC241', 'FA25', 'Final', 'OOP', 'papers/7.pdf', 10)`);
  h.raw(`INSERT INTO user_saved_papers VALUES (?, 7, '2026-12-01')`, user.id);
  h.raw(`INSERT INTO user_hidden_courses VALUES (?, 'HUM120')`, user.id);
  h.raw(`INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, scopes_json, created_at)
         VALUES ('tok-exp', ?, 'AI', 'SECRET_TOKEN_HASH', 'hint', '[]', 1)`, user.id);

  const res = await req(env, user, '/api/export');
  assert.equal(res.status, 200);
  const text = await res.text();
  for (const marker of ['Export task marker', 'Export tag marker', 'Export plan marker',
    'Export topic marker', 'Export attendance marker', 'HUM120']) {
    assert.ok(text.includes(marker), `export is missing: ${marker}`);
  }
  assert.ok(/saved/i.test(text) && text.includes('7'), 'export is missing saved papers');
  assert.ok(!text.includes('Other user marker'), 'export leaked another user\'s task');
  assert.ok(!/password_hash|SECRET_TOKEN_HASH|"salt"/.test(text), 'export leaked secrets');
});

// ---------------------------------------------------------------------------
// 4. Papers cache + SW dirty-form reload (source contracts)
// ---------------------------------------------------------------------------

test('[R4-FAIL] papers cache: bounded, best-effort put, shell install independent, nav cache guarded', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /MAX|LIMIT|trim|evict|prune/i,
    'papers cache has no size/count bound');
  assert.match(sw, /cache\.keys\(\)[\s\S]{0,400}cache\.delete/,
    'papers cache never evicts old entries');
  const papersBranch = sw.slice(sw.indexOf('papers'), sw.indexOf("startsWith('/api/')"));
  assert.match(papersBranch, /cache\.put\([^)]*\)\s*\.catch|try\s*\{[^}]*cache\.put/s,
    'paper cache.put failure must not reject the fetch (quota)');
  assert.doesNotMatch(sw, /cache\.addAll\(APP_SHELL\)/,
    'one missing shell asset must not fail SW install');
  assert.match(sw, /text\/html|content-type|studenthub|id="root"|<title>/i,
    'navigation caching must only keep recognizable app-shell HTML');
});

test('[R4-PASS] papers cache: logout/account switch clears opened papers', () => {
  const web = readTree('src/web');
  assert.match(web, /caches\.delete\(['"]studenthub-papers/);
});

test('[R4-FAIL] SW update: reload deferred while a form is dirty/unsaved', () => {
  const main = read('src/web/main.tsx');
  const web = readTree('src/web');
  assert.match(web, /dirty|unsaved/i, 'no dirty-form tracking anywhere');
  const handler = main.slice(main.indexOf('controllerchange'));
  assert.ok(handler.length > 0, 'controllerchange handler missing');
  assert.match(handler, /dirty|unsaved|pending|defer|visibility|focus|submit/i,
    'controllerchange reloads unconditionally over unsaved form state');
});

// ---------------------------------------------------------------------------
// 5. Error pages + signup consent
// ---------------------------------------------------------------------------

test('[R4-FAIL] error pages: unknown route shows a not-found page, render errors show a recovery page', () => {
  const appTsx = read('src/web/App.tsx');
  const web = readTree('src/web');
  assert.doesNotMatch(appTsx, /path="\*"\s+element=\{<Navigate/,
    'catch-all route silently redirects home instead of a 404 page');
  assert.match(web, /404|not found|page (?:doesn'?t|does not) exist/i,
    'no not-found copy anywhere');
  assert.match(web, /ErrorBoundary|componentDidCatch|getDerivedStateFromError/,
    'no error boundary — a render crash is a blank page');
  assert.match(web, /something went wrong/i, 'no error-page copy');
});

test('[R4-FAIL] signup consent: register without consent rejected before OTP burn, with consent succeeds', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const email = 'newstudent@x.test';
  h.raw(`INSERT INTO otp_codes (email, otp_hash, expires_at, attempts, purpose, user_id)
         VALUES (?, ?, ?, 0, 'register', NULL)`,
    email, await hashOtp(email, '123456', 'register', null), Date.now() + 600_000);
  const base = { name: 'New Student', email, otp: '123456', password: 'correct horse battery' };

  const refused = await jsonReq(env, null, 'POST', '/api/auth/register', base);
  assert.ok([400, 403, 422].includes(refused.status),
    `register without consent -> ${refused.status}, expected rejection`);
  assert.ok(!h.one('SELECT id FROM users WHERE email = ?', email),
    'account created without consent');

  // Same OTP must still work once consent is given (not burned above).
  const accepted = await jsonReq(env, null, 'POST', '/api/auth/register', {
    ...base,
    consent: true, acceptedTerms: true, termsAccepted: true,
    agreeToTerms: true, acceptedPrivacy: true,
  });
  assert.equal(accepted.status, 201,
    `register with consent -> ${accepted.status} ${await accepted.clone().text()}`);
  assert.ok(h.one('SELECT id FROM users WHERE email = ?', email));
});

test('signup consent UI: exact small text under Create Account, no checkbox', () => {
  // Approved design (Jim, 22 Dec 2026): small text under the
  // Create Account button; only Terms/Privacy linked, essential
  // cookies plain text, no checkbox and no banner. The old
  // checkbox expectation was stale and must not come back.
  const auth = read('src/web/pages/Auth.tsx');
  const buttonAt = auth.indexOf("'Create Account'");
  const consentAt = auth.indexOf('By continuing, you agree to our');
  assert.ok(buttonAt >= 0 && consentAt > buttonAt,
    'consent text is not under the Create Account button');
  assert.match(auth, /By continuing, you agree to our\{' '\}\s*<Link to="\/terms"[^>]*>Terms of Service<\/Link>,\{' '\}\s*<Link to="\/privacy"[^>]*>Privacy Policy<\/Link>, and use of essential cookies\./,
    'exact approved consent line changed');
  assert.doesNotMatch(auth, /<Link[^>]*>[^<]*essential cookies/i,
    'essential cookies must stay plain text, not a link');
  assert.doesNotMatch(auth, /type="checkbox"|role="checkbox"/,
    'signup must not gain a consent checkbox');
  assert.match(auth, /consent: true,/,
    'register submit sends consent with the approved implicit-consent text');
});
