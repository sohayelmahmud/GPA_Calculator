// Round 4 backend: rate limits/caps (reports, tasks/tags, CR,
// public, MCP), cache headers, unknown-API JSON 404, maintenance
// mode, retention cleanup, complete account export.
// (report/06-fix-plan.md Round 4, report/02-backend-security.md)
//
// Real worker app (src/worker/index.ts via Vite SSR, like
// qa-round3) against real SQLite behind a D1-shaped shim.
// Standalone (not in package.json "test" list):
//   node --test tests/round4-backend.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { claimRateLimit } from '../src/worker/rateLimit.ts';
import { runRetentionCleanup } from '../src/worker/retention.ts';
import { authenticateMcpToken, createMcpToken } from '../src/worker/mcpTokens.ts';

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
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  sqlite.exec('PRAGMA foreign_keys = ON');
  const norm = (args: any[]) => args.map((a) => (a === undefined ? null : a));
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    run: async () => {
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
  });
  const db: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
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
    put: async (key: string, value: any) => { store.set(key, value); },
    get: async (key: string) => store.get(key) ?? null,
    delete: async (key: string) => { store.delete(key); },
    list: async ({ prefix = '' }: any = {}) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

const envFor = (h: any, kv: any = makeKv(), extra: any = {}) => ({
  gpa_db: h.db,
  PAPERS: kv,
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: { fetch: async () => new Response('spa', { status: 200 }) },
  ...extra,
});

function addUser(h: any, id: string, email = `${id}@x.test`) {
  h.raw(
    `INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
     VALUES (?, ?, ?, ?, 'hash-secret', 'salt-secret', ?, 'BCS', 2, '2B')`,
    id, id, `ROLL-${id}`, email, Date.now(),
  );
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 3600_000);
  return { id, email, cookie: `session_id=sess-${id}` };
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

// --- Rate limiter unit ---------------------------------------------

test('claimRateLimit: fixed window, retry-after, reset', () => {
  const t0 = 1_000_000;
  assert.equal(claimRateLimit('unit:a', 2, 60_000, t0).ok, true);
  assert.equal(claimRateLimit('unit:a', 2, 60_000, t0 + 1000).ok, true);
  const denied = claimRateLimit('unit:a', 2, 60_000, t0 + 2000);
  assert.equal(denied.ok, false);
  assert.equal(denied.retryAfterSec, 58);
  // Other keys unaffected; window expiry resets.
  assert.equal(claimRateLimit('unit:b', 2, 60_000, t0 + 2000).ok, true);
  assert.equal(claimRateLimit('unit:a', 2, 60_000, t0 + 60_000).ok, true);
});

// --- Cache headers / 404 / maintenance -----------------------------

test('cache: public GETs keep public cache, private stays no-store', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h, kv);
  const user = addUser(h, 'cache-user');
  h.raw(`INSERT INTO papers (course_code, term, type, title, file_key, size_bytes)
         VALUES ('CSC241', 'FA26', 'Final', NULL, 'CSC241/FA26-Final', 123)`);
  await kv.put('CSC241/FA26-Final', new TextEncoder().encode('%PDF-fake').buffer);
  h.raw("INSERT INTO exam_terms (name, is_active, created_at) VALUES ('FA26', 1, 0)");

  for (const path of [
    '/api/preset-courses',
    '/api/studenthub/availability',
    '/api/studenthub/exams?program=BCS&semester=2&section=2B',
    '/api/studenthub/papers?codes=CSC241',
    '/api/studenthub/papers/1/file',
  ]) {
    const res = await req(env, null, path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('Cache-Control') ?? '', /public/, path);
  }
  // Schedule merges personal overrides; export/me/saved are personal.
  for (const path of [
    '/api/studenthub/schedule?program=BCS&semester=2&section=2B',
    '/api/export',
    '/api/auth/me',
    '/api/studenthub/papers/saved',
    '/api/studenthub/tasks',
  ]) {
    const res = await req(env, user, path);
    assert.equal(res.headers.get('Cache-Control'), 'no-store', path);
  }
  // A public route answering an error is not publicly cached.
  const bad = await req(env, null, '/api/studenthub/exams');
  assert.equal(bad.status, 400);
  assert.equal(bad.headers.get('Cache-Control'), 'no-store');
});

test('unknown API route is JSON 404; maintenance mode is 503', async () => {
  const h = makeDb();
  const env = envFor(h);
  const res = await req(env, null, '/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('Content-Type') ?? '', /application\/json/);
  assert.equal((await res.json() as any).error, 'Not found');

  const maint = envFor(h, makeKv(), { MAINTENANCE_MODE: '1' });
  const down = await req(maint, null, '/api/preset-courses');
  assert.equal(down.status, 503);
  assert.match((await down.json() as any).error, /maintenance/i);
  assert.equal(down.headers.get('Cache-Control'), 'no-store');
});

// --- Paper reports: dedupe + IP rate limit --------------------------

test('paper report: identical reports dedupe to one row per day', async () => {
  const h = makeDb();
  const env = envFor(h);
  h.raw(`INSERT INTO papers (course_code, term, type, file_key)
         VALUES ('CSC102', 'FA26', 'Mid', 'CSC102/FA26-Mid')`);
  const ip = { 'CF-Connecting-IP': '203.0.113.10' };
  for (let i = 0; i < 3; i++) {
    const res = await jsonReq(env, null, 'POST', '/api/studenthub/papers/1/report',
      { reason: 'Duplicate' }, ip);
    assert.equal(res.status, 200);
  }
  assert.equal(h.count("SELECT COUNT(*) AS n FROM messages WHERE name='Paper report'"), 1);
  // A different reason is a different signal.
  await jsonReq(env, null, 'POST', '/api/studenthub/papers/1/report',
    { reason: 'Illegible' }, ip);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM messages WHERE name='Paper report'"), 2);
});

test('paper report: 11th report in an hour from one IP is 429', async () => {
  const h = makeDb();
  const env = envFor(h);
  h.raw(`INSERT INTO papers (course_code, term, type, file_key)
         VALUES ('CSC102', 'FA26', 'Mid', 'CSC102/FA26-Mid')`);
  const ip = { 'CF-Connecting-IP': '203.0.113.11' };
  let last: any;
  for (let i = 0; i < 11; i++) {
    last = await jsonReq(env, null, 'POST', '/api/studenthub/papers/1/report',
      { reason: 'Other' }, ip);
  }
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('Retry-After')) > 0);
  // Another IP is unaffected.
  const other = await jsonReq(env, null, 'POST', '/api/studenthub/papers/1/report',
    { reason: 'Other' }, { 'CF-Connecting-IP': '203.0.113.12' });
  assert.equal(other.status, 200);
});

test('CR apply: 6th attempt in a day is 429', async () => {
  const h = makeDb();
  const env = envFor(h);
  const user = addUser(h, 'applicant');
  let last: any;
  for (let i = 0; i < 6; i++) {
    last = await jsonReq(env, user, 'POST', '/api/studenthub/cr/apply', {});
  }
  assert.equal(last.status, 429);
});

// --- MCP rate limit --------------------------------------------------

test('MCP: tokenless probing and per-token bursts are 429', async () => {
  const h = makeDb();
  const env = envFor(h);
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  let last: any;
  for (let i = 0; i < 61; i++) {
    last = await req(env, null, '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.20' },
      body,
    });
  }
  assert.equal(last.status, 429);
  assert.equal((await last.json() as any).error.code, -32029);

  for (let i = 0; i < 121; i++) {
    last = await req(env, null, '/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sh_mcp_faketokenfaketokenfaketoken1234',
      },
      body,
    });
  }
  assert.equal(last.status, 429);
});

test('MCP last_used_at touches at most every 5 minutes', async () => {
  const h = makeDb();
  addUser(h, 'mcp-user');
  const { token, row } = await createMcpToken(h.db, 'mcp-user', 't', [], null);
  const auth = await authenticateMcpToken(h.db, token);
  assert.ok(auth);
  const firstTouch = h.one('SELECT last_used_at FROM mcp_tokens WHERE id=?', row.id).last_used_at;
  assert.ok(firstTouch > 0);
  await authenticateMcpToken(h.db, token);
  assert.equal(
    h.one('SELECT last_used_at FROM mcp_tokens WHERE id=?', row.id).last_used_at,
    firstTouch,
  );
  h.raw('UPDATE mcp_tokens SET last_used_at=? WHERE id=?', Date.now() - 6 * 60_000, row.id);
  await authenticateMcpToken(h.db, token);
  assert.ok(
    h.one('SELECT last_used_at FROM mcp_tokens WHERE id=?', row.id).last_used_at > firstTouch - 1000,
  );
});

// --- Task/tag caps ---------------------------------------------------

test('task cap: personal create 409 at cap, idempotent replay still returns task', async () => {
  const h = makeDb();
  const env = envFor(h);
  const user = addUser(h, 'task-user');
  // One real task with a clientId (the replay target), then fill to cap.
  const created = await jsonReq(env, user, 'POST', '/api/studenthub/tasks', {
    title: 'Real task', dueAt: '2027-01-01T00:00:00.000Z', clientId: 'client-replay-1',
  });
  assert.equal(created.status, 201);
  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 1999)
         INSERT INTO tasks (scope, title, tag, due_at, created_by, created_at)
         SELECT 'personal', 'filler ' || n, '', '2027-01-01', 'task-user', '2026-12-22' FROM seq`);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM tasks WHERE created_by='task-user'"), 2000);

  const blocked = await jsonReq(env, user, 'POST', '/api/studenthub/tasks', {
    title: 'One too many', dueAt: '2027-01-02T00:00:00.000Z',
  });
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json() as any).error, /maximum number of tasks/);

  const replay = await jsonReq(env, user, 'POST', '/api/studenthub/tasks', {
    title: 'Real task', dueAt: '2027-01-01T00:00:00.000Z', clientId: 'client-replay-1',
  });
  assert.equal(replay.status, 200);
  assert.equal((await replay.json() as any).deduped, true);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM tasks WHERE created_by='task-user'"), 2000);
});

test('tag cap: new tag 409 at cap, existing tag re-create stays ok', async () => {
  const h = makeDb();
  const env = envFor(h);
  const user = addUser(h, 'tag-user');
  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 200)
         INSERT INTO task_tags (scope, title, color, created_by)
         SELECT 'personal', 'tag ' || n, '#16336d', 'tag-user' FROM seq`);
  const blocked = await jsonReq(env, user, 'POST', '/api/studenthub/tasks/tags', {
    title: 'brand new', color: '#16336d',
  });
  assert.equal(blocked.status, 409);
  const again = await jsonReq(env, user, 'POST', '/api/studenthub/tasks/tags', {
    title: 'tag 1', color: '#16336d',
  });
  assert.equal(again.status, 201);
  // PUT upsert create path is capped too; rename of existing is not.
  const putNew = await jsonReq(env, user, 'PUT', '/api/studenthub/tasks/tags', {
    title: 'another new', color: '#16336d',
  });
  assert.equal(putNew.status, 409);
});

test('section deadline cap: CR create 409 at 1000 section tasks', async () => {
  const h = makeDb();
  const env = envFor(h);
  const owner = addUser(h, 'owner', 'owner@x.test');
  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 1000)
         INSERT INTO tasks (scope, program, semester, section, title, tag, due_at, created_by, created_at)
         SELECT 'section', 'BCS', 2, '2B', 'deadline ' || n, '', '2027-01-01', 'owner', '2026-12-22' FROM seq`);
  const res = await jsonReq(env, owner, 'POST', '/api/studenthub/tasks', {
    scope: 'section', program: 'BCS', semester: 2, section: '2B',
    title: 'One too many', dueAt: '2027-01-02T00:00:00.000Z',
  });
  assert.equal(res.status, 409);
  assert.match((await res.json() as any).error, /maximum number of deadlines/);
});

// --- CR caps ----------------------------------------------------------

test('CR caps: slots/exams/makeup/exceptions 409 at section cap', async () => {
  const h = makeDb();
  const env = envFor(h);
  const owner = addUser(h, 'owner', 'owner@x.test');
  h.raw(`INSERT INTO preset_courses (code, name, credits, theory_credits)
         VALUES ('CSC241', 'OOP', 4, 3)`);
  const target = { program: 'BCS', semester: 2, section: '2B' };

  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 300)
         INSERT INTO routine_slots (id, program, semester, section, course_code, day_of_week, start_time, end_time, slot_type)
         SELECT 'slot-' || n, 'BCS', 2, 'B', 'CSC241', 'Mon', '08:30', '10:00', 'Lecture' FROM seq`);
  const slot = await jsonReq(env, owner, 'POST', '/api/studenthub/cr/slots', {
    ...target, courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture',
  });
  assert.equal(slot.status, 409);

  h.raw("INSERT INTO exam_terms (name, is_active, created_at) VALUES ('FA26', 1, 0)");
  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 200)
         INSERT INTO exam_slots (term, program, semester_no, section_short, course_code, date, start_time, end_time)
         SELECT 'FA26', 'BCS', 2, 'BCS-2B', 'C' || n, '2027-01-01', '08:30', '11:30' FROM seq`);
  const examBody = {
    ...target, courseCode: 'CSC241', date: '2027-01-08', start: '08:30', end: '11:30',
  };
  assert.equal((await jsonReq(env, owner, 'POST', '/api/studenthub/cr/exams', examBody)).status, 409);
  // Editing an existing exam row at the cap still works (upsert).
  const edit = await jsonReq(env, owner, 'POST', '/api/studenthub/cr/exams', {
    ...target, courseCode: 'C1', date: '2027-01-01', start: '09:00', end: '12:00',
  });
  assert.equal(edit.status, 201);

  // Runtime tables (created by ensureCrTables on first CR call above
  // for makeup/exceptions paths; create explicitly to seed).
  h.raw(`CREATE TABLE IF NOT EXISTS makeup_classes (
    id TEXT PRIMARY KEY, program TEXT NOT NULL, semester INTEGER NOT NULL,
    section TEXT NOT NULL, course_code TEXT NOT NULL, date TEXT NOT NULL,
    start_time TEXT NOT NULL, end_time TEXT NOT NULL, room TEXT, teacher TEXT,
    type TEXT DEFAULT 'Lecture', note TEXT, created_by TEXT, created_at TEXT)`);
  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 500)
         INSERT INTO makeup_classes (id, program, semester, section, course_code, date, start_time, end_time)
         SELECT 'mk-' || n, 'BCS', 2, '2B', 'CSC241', '2027-01-01', '08:30', '10:00' FROM seq`);
  const makeup = await jsonReq(env, owner, 'POST', '/api/studenthub/cr/makeup', {
    ...target, courseCode: 'CSC241', date: '2027-01-03', start: '08:30', end: '10:00',
  });
  assert.equal(makeup.status, 409);

  h.raw(`CREATE TABLE IF NOT EXISTS class_exceptions (
    id TEXT PRIMARY KEY, program TEXT NOT NULL, semester INTEGER NOT NULL,
    section TEXT NOT NULL, slot_id TEXT NOT NULL, course_code TEXT NOT NULL,
    day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
    type TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT,
    permanent INTEGER NOT NULL DEFAULT 0, note TEXT, link TEXT,
    group_id TEXT, scope TEXT, created_by TEXT, created_at TEXT)`);
  h.raw(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 1000)
         INSERT INTO class_exceptions (id, program, semester, section, slot_id, course_code, day, start_time, end_time, type, start_date)
         SELECT 'ex-' || n, 'BCS', 2, '2B', 'slot-1', 'CSC241', 'Mon', '08:30', '10:00', 'off', '2027-01-01' FROM seq`);
  const exception = await jsonReq(env, owner, 'POST', '/api/studenthub/cr/class-exceptions', {
    ...target, slotId: 'slot-1', courseCode: 'CSC241', day: 'Mon',
    start: '08:30', end: '10:00', type: 'off', startDate: '2027-01-04',
  });
  assert.equal(exception.status, 409);
});

// --- Retention --------------------------------------------------------

test('retention: expired rows cleaned in bounded batches, live rows kept', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h, kv);
  const now = Date.now();
  const DAY = 24 * 3600_000;
  addUser(h, 'keep-user');
  for (let i = 0; i < 5; i++) {
    h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
      `expired-${i}`, 'keep-user', now - 1000);
  }
  h.raw("INSERT INTO otp_codes (email, otp_hash, expires_at) VALUES ('a@x.test', 'h', ?)", now - 1000);
  h.raw("INSERT INTO otp_codes (email, otp_hash, expires_at) VALUES ('b@x.test', 'h', ?)", now + 60_000);
  h.raw(`CREATE TABLE IF NOT EXISTS login_attempts
         (key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)`);
  h.raw(`CREATE TABLE IF NOT EXISTS otp_send_limits
         (key TEXT PRIMARY KEY, sends INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL)`);
  h.raw("INSERT INTO login_attempts VALUES ('old', 3, ?)", now - 2 * DAY);
  h.raw("INSERT INTO login_attempts VALUES ('fresh', 3, ?)", now - 60_000);
  h.raw("INSERT INTO otp_send_limits VALUES ('otp:email:a@x.test', 10, ?)", now - 2 * DAY);
  h.raw("INSERT INTO otp_send_limits VALUES ('otp:email:b@x.test', 10, ?)", now - 60_000);
  h.raw(`CREATE TABLE IF NOT EXISTS mcp_tokens (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE, token_hint TEXT NOT NULL,
    scopes_json TEXT NOT NULL DEFAULT '[]', expires_at INTEGER,
    last_used_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL)`);
  h.raw(`CREATE TABLE IF NOT EXISTS mcp_activity (
    id TEXT PRIMARY KEY, token_id TEXT NOT NULL, user_id TEXT NOT NULL,
    tool TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT, created_at INTEGER NOT NULL)`);
  h.raw("INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, revoked_at, created_at) VALUES ('t-old', 'keep-user', 'x', 'h1', '…1', ?, ?)",
    now - 31 * DAY, now - 90 * DAY);
  h.raw("INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, revoked_at, created_at) VALUES ('t-recent', 'keep-user', 'x', 'h2', '…2', ?, ?)",
    now - DAY, now - 90 * DAY);
  h.raw("INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, expires_at, created_at) VALUES ('t-expired', 'keep-user', 'x', 'h3', '…3', ?, ?)",
    now - 31 * DAY, now - 90 * DAY);
  h.raw("INSERT INTO mcp_activity VALUES ('a-old', 't-recent', 'keep-user', 'x', 1, NULL, ?)", now - 91 * DAY);
  h.raw("INSERT INTO mcp_activity VALUES ('a-new', 't-recent', 'keep-user', 'x', 1, NULL, ?)", now - DAY);
  h.raw(`CREATE TABLE IF NOT EXISTS cr_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, email TEXT,
    name TEXT, program TEXT NOT NULL, semester INTEGER NOT NULL,
    section TEXT NOT NULL, message TEXT, status TEXT NOT NULL DEFAULT 'pending',
    screenshots TEXT, created_at TEXT NOT NULL)`);
  const oldIso = new Date(now - 31 * DAY).toISOString();
  const recentIso = new Date(now - DAY).toISOString();
  const insertApp = (status: string, created: string) => {
    const info: any = h.raw(
      `INSERT INTO cr_applications (user_id, program, semester, section, status, screenshots, created_at)
       VALUES ('keep-user', 'BCS', 2, '2B', ?, '[]', ?)`, status, created);
    return Number(info.lastInsertRowid);
  };
  const decidedOld = insertApp('approved', oldIso);
  const pendingOld = insertApp('pending', oldIso);
  const decidedRecent = insertApp('rejected', recentIso);
  for (const id of [decidedOld, pendingOld, decidedRecent]) {
    await kv.put(`cr-verify/${id}/0.jpg`, 'img');
    h.raw('UPDATE cr_applications SET screenshots=? WHERE id=?',
      JSON.stringify([`cr-verify/${id}/0.jpg`]), id);
  }

  // Messages: contact rows are epoch-ms, paper reports ISO text;
  // both older than a year go, fresh stays.
  h.raw("INSERT INTO messages VALUES ('m-old-int', NULL, 'A', 'a@x.test', 'old', ?)", now - 366 * DAY);
  h.raw("INSERT INTO messages VALUES ('m-old-iso', NULL, 'Paper report', '', 'old', ?)",
    new Date(now - 366 * DAY).toISOString());
  h.raw("INSERT INTO messages VALUES ('m-fresh', NULL, 'A', 'a@x.test', 'fresh', ?)", now - DAY);

  // Bounded: limit 2 deletes only 2 of the 5 expired sessions.
  const first = await runRetentionCleanup(env as any, now, 2);
  assert.equal(first.sessions, 2);
  // Decided rows have no decided_at yet: stamped on first
  // observation, grace runs from the decision, not filing.
  assert.equal(first.crScreenshots, 0);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM sessions WHERE id LIKE 'expired-%'"), 3);

  const counts = await runRetentionCleanup(env as any, now);
  assert.equal(counts.sessions, 3);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM sessions WHERE id='sess-keep-user'"), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM otp_codes'), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM login_attempts'), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM otp_send_limits'), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM mcp_tokens'), 1);
  assert.equal(h.one('SELECT id FROM mcp_tokens').id, 't-recent');
  assert.equal(h.count('SELECT COUNT(*) AS n FROM mcp_activity'), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM messages'), 1);
  assert.equal(h.one('SELECT id FROM messages').id, 'm-fresh');
  // Filed long ago but decided_at only just stamped: screenshots
  // stay until 30 days after the decision. Pending/recent too.
  assert.equal(counts.crScreenshots, 0);
  assert.equal(kv.store.has(`cr-verify/${decidedOld}/0.jpg`), true);
  assert.equal(kv.store.has(`cr-verify/${pendingOld}/0.jpg`), true);
  assert.equal(kv.store.has(`cr-verify/${decidedRecent}/0.jpg`), true);
  assert.ok(h.one('SELECT screenshots FROM cr_applications WHERE id=?', decidedOld).screenshots);
  assert.ok(h.one('SELECT decided_at FROM cr_applications WHERE id=?', decidedOld).decided_at);
  assert.ok(h.one('SELECT screenshots FROM cr_applications WHERE id=?', pendingOld).screenshots);
});

// --- Export -----------------------------------------------------------

test('export: complete account data, no secrets', async () => {
  const h = makeDb();
  const env = envFor(h);
  const user = addUser(h, 'export-user');
  const other = addUser(h, 'other-user');
  h.raw("INSERT INTO semesters (id, user_id, name) VALUES ('sem1', 'export-user', 'Semester 2')");
  h.raw(`INSERT INTO tasks (scope, title, tag, due_at, created_by, created_at)
         VALUES ('personal', 'My task', '', '2027-01-01', 'export-user', '2026-12-22')`);
  h.raw(`INSERT INTO tasks (scope, title, tag, due_at, created_by, created_at)
         VALUES ('personal', 'Other task', '', '2027-01-01', 'other-user', '2026-12-22')`);
  const taskId = h.one("SELECT id FROM tasks WHERE title='My task'").id;
  h.raw("INSERT INTO task_done (task_id, user_id, done_at) VALUES (?, 'export-user', '2026-12-22')", taskId);
  h.raw(`CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY, prefs_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0)`);
  h.raw(`INSERT INTO user_preferences VALUES ('export-user', '{"theme":"dark"}', 1, 1)`);
  h.raw("INSERT INTO user_hidden_courses VALUES ('export-user', 'CSC241')");
  h.raw(`INSERT INTO study_plans (id, user_id, name, created_at, updated_at)
         VALUES ('plan1', 'export-user', 'Finals', '2026-12-22', '2026-12-22')`);
  h.raw(`INSERT INTO study_plan_items (id, plan_id, title) VALUES ('item1', 'plan1', 'Graphs')`);
  h.raw(`INSERT INTO papers (course_code, term, type, file_key)
         VALUES ('CSC241', 'FA26', 'Final', 'CSC241/FA26-Final')`);
  h.raw(`INSERT INTO user_saved_papers (user_id, paper_id, created_at)
         VALUES ('export-user', 1, '2026-12-22')`);
  h.raw(`INSERT INTO messages (id, user_id, name, email, message, created_at)
         VALUES ('m1', 'export-user', 'Export', 'export-user@x.test', 'hello', 1)`);
  const { row: tokenRow } = await createMcpToken(h.db, 'export-user', 'ai', [], null);
  h.raw(`CREATE TABLE IF NOT EXISTS cr_applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, email TEXT,
    name TEXT, program TEXT NOT NULL, semester INTEGER NOT NULL,
    section TEXT NOT NULL, message TEXT, status TEXT NOT NULL DEFAULT 'pending',
    screenshots TEXT, created_at TEXT NOT NULL)`);
  h.raw(`INSERT INTO cr_applications (user_id, email, program, semester, section, status, screenshots, created_at)
         VALUES ('export-user', 'export-user@x.test', 'BCS', 2, '2B', 'approved',
                 '["cr-verify/9/0.jpg"]', '2026-12-01')`);

  const res = await req(env, user, '/api/export');
  assert.equal(res.status, 200);
  const text = await res.text();
  const data = JSON.parse(text);
  assert.equal(data.exportVersion, 3);
  assert.equal(data.semesters.length, 1);
  assert.deepEqual(data.tasks.map((t: any) => t.title), ['My task']);
  assert.equal(data.taskDone.length, 1);
  assert.equal(data.preferences.theme, 'dark');
  assert.deepEqual(data.hiddenCourses, ['CSC241']);
  assert.equal(data.studyPlans.length, 1);
  assert.equal(data.studyPlanItems.length, 1);
  assert.equal(data.savedPapers[0].course_code, 'CSC241');
  assert.equal(data.messages.length, 1);
  assert.equal(data.mcpTokens.length, 1);
  assert.equal(data.mcpTokens[0].id, tokenRow.id);
  assert.equal(data.crApplications.length, 1);
  assert.equal(data.crApplications[0].status, 'approved');
  // No secret material anywhere in the payload.
  for (const secret of [
    'hash-secret', 'salt-secret', 'sess-export-user',
    'cr-verify/9/0.jpg', 'token_hash', 'password_hash',
  ]) {
    assert.ok(!text.includes(secret), `export leaked ${secret}`);
  }
  assert.ok(other); // other account exists; its task must not appear
  assert.ok(!text.includes('Other task'));
});
