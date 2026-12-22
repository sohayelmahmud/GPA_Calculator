// QA Round 3 — broken flows and deletion/schema
// (report/06-fix-plan.md Round 3, report/02-backend-security.md,
// report/05-data-tests-build.md).
//
// Standalone (not in package.json "test" list — QA must not edit
// package.json; coordinator adds it when fixes land):
//   node --test tests/qa-round3.test.ts
//
// Labels: [R3-FAIL] fails on d15da2a and should turn green with the
// Round 3 fixes, without weakening the test. [R3-PASS] is a sanity
// guard that already passes and must keep passing.
//
// Unlike the fake-DB harnesses in cr-authz/auth tests, this suite
// runs the real worker app (src/worker/index.ts, so the body-limit
// middleware is exercised) against real SQLite (node:sqlite).
// index.ts uses extensionless imports (bundler resolution), so Node
// cannot import it directly; it is loaded through Vite's SSR module
// loader with configFile:false and root=src/worker (no web app, no
// plugins) — the exact module the worker bundle is built from.
// The DB is real SQLite behind a thin D1 shim, with the real
// migrations applied. That
// makes FK cascades, upsert conflicts and batch atomicity genuine
// instead of modelled. Every test DB gets all migrations plus the
// runtime-only tables exactly as the runtime DDL creates them
// (class_exceptions / mcp_tokens / mcp_activity /
// user_preferences), because module-level ensure flags only run
// once per process; the fresh-migration test is the one place that
// deliberately does NOT add them, to prove migrations record them.
//
// Contract decisions encoded here (from the Round 3 brief):
// - Account deletion: personal rows gone; shared section content
//   (section deadlines/tags, makeup, class exceptions) stays and
//   becomes ownerless (created_by NULL/empty, never the dead user
//   id, never cascade-deleted); CR authority (by user id AND by
//   email) and CR applications + their screenshot KV keys gone; a
//   re-registered account with the same email inherits no CR.
// - Upload limits are route-specific: the largest legitimate CR
//   screenshot upload (3 x just under 2 MB), a max-size study plan
//   and a max-size guest sync are accepted; oversized bodies are
//   still rejected with 413 (today bodyLimit's 413 is masked as a
//   generic 500 by app.onError), and an ordinary small route stays
//   capped.
// - Exam move: PUT identifies the source with
//   originalProgram/originalSemester/originalSection, mirroring the
//   existing originalCourseCode/originalDate convention (extra
//   originalTarget/from* spellings are sent too, so a fix reading
//   any of those names passes; the original* trio is the contract).
// - Concurrent writes: exactly one owner wins a plan id, guest
//   sync never attaches one account's rows to another's parents,
//   and concurrent preference patches lose no keys (top-level or
//   nested).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { hashPassword } from '../src/worker/utils/crypto.ts';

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

// ---------------------------------------------------------------------------
// Real SQLite behind a D1-shaped shim. `hook(kind, sql, args)` may
// return a promise to hold a statement/batch, which is how the
// concurrency tests force the interleaving the audit describes
// (both writers pass their check before either writes).
// ---------------------------------------------------------------------------
function makeDb({ runtimeTables = true, hook = null }: any = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const migrationFiles = readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort();
  for (const file of migrationFiles) {
    const sql = readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8');
    try {
      sqlite.exec(sql);
    } catch (error) {
      throw new Error(`migration ${file} failed on a fresh database: ${(error as Error).message}`);
    }
  }
  sqlite.exec('PRAGMA foreign_keys = ON');
  if (runtimeTables) {
    // Exact runtime DDL for the tables migrations do not record yet.
    // IF NOT EXISTS: once a Round 3 migration adds them (with FKs),
    // this is a no-op and the migrated shape is what gets tested.
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS class_exceptions (
        id TEXT PRIMARY KEY, program TEXT NOT NULL, semester INTEGER NOT NULL,
        section TEXT NOT NULL, slot_id TEXT NOT NULL, course_code TEXT NOT NULL,
        day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
        type TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT,
        permanent INTEGER NOT NULL DEFAULT 0, note TEXT, link TEXT,
        group_id TEXT, scope TEXT, created_by TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS mcp_tokens (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE, token_hint TEXT NOT NULL,
        scopes_json TEXT NOT NULL DEFAULT '[]', expires_at INTEGER,
        last_used_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS mcp_activity (
        id TEXT PRIMARY KEY, token_id TEXT NOT NULL, user_id TEXT NOT NULL,
        tool TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT,
        created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_mcp_activity_token
        ON mcp_activity(token_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS user_preferences (
        user_id TEXT PRIMARY KEY, prefs_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL);
    `);
  }

  const normArgs = (args: any[]) => args.map((a) =>
    a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a);
  const stmt = (sql: string, args: any[] = []): any => ({
    _sql: sql,
    _args: args,
    bind: (...a: any[]) => stmt(sql, a),
    _runSync: () => {
      const info: any = sqlite.prepare(sql).run(...normArgs(args));
      return { meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
    first: async () => {
      if (hook) await hook('first', sql, args);
      const row: any = sqlite.prepare(sql).get(...normArgs(args));
      return row ? { ...row } : null;
    },
    all: async () => {
      if (hook) await hook('all', sql, args);
      const rows: any[] = sqlite.prepare(sql).all(...normArgs(args));
      return { results: rows.map((r) => ({ ...r })) };
    },
    run: async () => {
      if (hook) await hook('run', sql, args);
      return stmt(sql, args)._runSync();
    },
  });
  const db: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      if (hook) await hook('batch', stmts.map((s) => s._sql).join('\n'), []);
      sqlite.exec('BEGIN');
      try {
        const results = stmts.map((s) => s._runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const raw = (sql: string, ...args: any[]) => sqlite.prepare(sql).run(...normArgs(args));
  const one = (sql: string, ...args: any[]) => {
    const row: any = sqlite.prepare(sql).get(...normArgs(args));
    return row ? { ...row } : null;
  };
  const all = (sql: string, ...args: any[]) =>
    (sqlite.prepare(sql).all(...normArgs(args)) as any[]).map((r) => ({ ...r }));
  const count = (sql: string, ...args: any[]) => Number(one(sql, ...args)?.n ?? 0);
  return { sqlite, db, raw, one, all, count };
}

function makeKv() {
  const store = new Map<string, any>();
  return {
    store,
    put: async (key: string, value: any) => { store.set(key, value); },
    get: async (key: string) => store.get(key) ?? null,
    delete: async (key: string) => { store.delete(key); },
    list: async ({ prefix = '' }: any = {}) => ({
      keys: [...store.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
}

const envFor = (db: any, kv: any = makeKv()) => ({
  gpa_db: db,
  PAPERS: kv,
  ADMIN_EMAILS: 'owner@x.test',
  ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
});

async function addUser(h: any, {
  id, email, program = 'BCS', semester = 2, section = '2B', password = 'correct horse',
}: any) {
  const { hash, salt } = await hashPassword(password, '00112233445566778899aabbccddeeff', 1000);
  h.raw(
    `INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, id, `ROLL-${id}`, email, hash, salt, Date.now(), program, semester, section,
  );
  h.raw('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
    `sess-${id}`, id, Date.now() + 60 * 60 * 1000);
  return { id, email, password, cookie: `session_id=sess-${id}` };
}

const req = (env: any, user: any, path: string, init: any = {}) =>
  app.request(path, {
    ...init,
    headers: { ...(user ? { Cookie: user.cookie } : {}), ...(init.headers ?? {}) },
  }, env);
const jsonReq = (env: any, user: any, method: string, path: string, body: any) =>
  req(env, user, path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

// Hold the first statement/batch matching `predicate` until released.
// If the first request finishes without ever hitting the gate (a fix
// changed the SQL shape), the second request simply runs after it —
// the invariants asserted still have to hold sequentially.
function gateFirst(predicate: (kind: string, sql: string) => boolean) {
  let release!: () => void;
  let entered!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const enteredPromise = new Promise<void>((r) => { entered = r; });
  let used = false;
  const hook = async (kind: string, sql: string) => {
    if (!used && predicate(kind, sql)) {
      used = true;
      entered();
      await held;
    }
  };
  const runPair = async (first: () => Promise<any>, second: () => Promise<any>) => {
    const firstPromise = first();
    await Promise.race([enteredPromise, firstPromise.catch(() => undefined)]);
    const secondRes = await second();
    release();
    const firstRes = await firstPromise;
    return [firstRes, secondRes];
  };
  return { hook, runPair };
}

// ---------------------------------------------------------------------------
// 1. Account-deletion matrix
// ---------------------------------------------------------------------------

test('[R3-FAIL] deletion: personal gone, shared ownerless, CR gone, no re-register inheritance', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h.db, kv);
  const victim = await addUser(h, { id: 'victim', email: 'victim@x.test' });
  const other = await addUser(h, { id: 'other', email: 'other@x.test' });

  h.raw(`INSERT INTO preset_courses (code, name, credits, theory_credits) VALUES ('CSC241', 'OOP', 4, 3)`);
  // Personal rows for the victim (and a couple for `other`, to prove
  // the delete is scoped).
  h.raw(`INSERT INTO semesters VALUES ('sem-v', 'victim', 'Sem 2', 0)`);
  h.raw(`INSERT INTO courses (id, user_id, semester_id, code, name, credits, has_lab, theory_credits, lab_credits, scheme)
         VALUES ('crs-v', 'victim', 'sem-v', 'CSC241', 'OOP', 4, 1, 3, 1, '{}')`);
  h.raw(`INSERT INTO marks VALUES ('mark-v', 'victim', 'crs-v', 'theory', 'mid', NULL, 20, 25, 0)`);
  h.raw(`INSERT INTO grade_scale VALUES ('gs-v', 'victim', 90, 4, 'A')`);
  h.raw(`INSERT INTO previous_semesters VALUES ('prev-v', 'victim', 'Sem 1', 15, 3.5)`);
  h.raw(`INSERT INTO user_preferences (user_id, prefs_json, updated_at) VALUES ('victim', '{"theme":"glass"}', 1)`);
  h.raw(`INSERT INTO user_hidden_courses VALUES ('victim', 'CSC241')`);
  h.raw(`INSERT INTO user_removed_courses VALUES ('victim', 'CSC241')`);
  h.raw(`INSERT INTO user_routine_overrides VALUES ('victim', 'legacy', 'BCS', 2, '2B', 'CSC241', 'dropped', NULL, 1)`);
  h.raw(`INSERT INTO papers (id, course_code, term, type, title, file_key, size_bytes)
         VALUES (7, 'CSC241', 'FA25', 'Final', 'OOP', 'papers/7.pdf', 10)`);
  kv.store.set('papers/7.pdf', 'pdf-bytes');
  h.raw(`INSERT INTO user_saved_papers VALUES ('victim', 7, '2026-12-01')`);
  h.raw(`INSERT INTO user_saved_papers VALUES ('other', 7, '2026-12-01')`);
  h.raw(`INSERT INTO tasks (id, scope, title, tag, due_at, created_by, created_at)
         VALUES (1, 'personal', 'My task', 'Personal', '2026-12-25', 'victim', '2026-12-01')`);
  h.raw(`INSERT INTO task_tags (id, scope, title, color, created_by)
         VALUES (1, 'personal', 'Mine', '#16336d', 'victim')`);
  h.raw(`INSERT INTO study_plans (id, user_id, name, created_at, updated_at)
         VALUES ('plan-v', 'victim', 'Finals', '2026-12-01', '2026-12-01')`);
  h.raw(`INSERT INTO study_plan_items (id, plan_id, title) VALUES ('item-v', 'plan-v', 'Topic')`);
  h.raw(`INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, created_at)
         VALUES ('tok-v', 'victim', 'AI', 'hash-v', 'hint', 1)`);
  h.raw(`INSERT INTO mcp_activity (id, token_id, user_id, tool, ok, created_at)
         VALUES ('act-v', 'tok-v', 'victim', 'list_tasks', 1, 1)`);
  h.raw(`INSERT INTO messages VALUES ('msg-v', 'victim', 'V', 'victim@x.test', 'hello', 1)`);
  h.raw(`INSERT INTO otp_codes (email, otp_hash, expires_at, attempts, purpose, user_id)
         VALUES ('victim@x.test', 'hash', 9999999999999, 0, 'delete-account', 'victim')`);
  h.raw(`INSERT INTO login_attempts VALUES ('user:victim|127.0.0.1', 3, 1)`);
  // Shared section content created by the victim as CR, plus the
  // same kinds created by someone else (must be untouched).
  h.raw(`INSERT INTO tasks (id, scope, program, semester, section, title, tag, due_at, created_by, created_at)
         VALUES (2, 'section', 'BCS', 2, '2B', 'Section deadline', 'OOP', '2026-12-25', 'victim', '2026-12-01')`);
  h.raw(`INSERT INTO tasks (id, scope, program, semester, section, title, tag, due_at, created_by, created_at)
         VALUES (3, 'section', 'BCS', 2, '2B', 'Other deadline', 'OOP', '2026-12-26', 'other', '2026-12-01')`);
  h.raw(`INSERT INTO task_done VALUES (2, 'victim', '2026-12-02')`);
  h.raw(`INSERT INTO task_done VALUES (2, 'other', '2026-12-02')`);
  h.raw(`INSERT INTO task_tags (id, scope, program, semester, section, title, color, created_by)
         VALUES (2, 'section', 'BCS', 2, '2B', 'OOP', '#16336d', 'victim')`);
  h.raw(`INSERT INTO makeup_classes (id, program, semester, section, course_code, date, start_time, end_time, created_by)
         VALUES ('mk-v', 'BCS', 2, '2B', 'CSC241', '2026-12-28', '10:00', '11:30', 'victim')`);
  h.raw(`INSERT INTO class_exceptions (id, program, semester, section, slot_id, course_code, day, start_time, end_time, type, start_date, created_by)
         VALUES ('ex-v', 'BCS', 2, '2B', 'slot-1', 'CSC241', 'Mon', '08:30', '10:00', 'cancelled', '2026-12-28', 'victim')`);
  h.raw(`INSERT INTO routine_slots (id, program, semester, section, course_code, day_of_week, start_time, end_time, room, teacher_name, slot_type)
         VALUES ('slot-1', 'BCS', 2, '2B', 'CSC241', 'Mon', '08:30', '10:00', '107', 'T', 'Lecture')`);
  // CR authority: one row bound by user id + email, one email-only
  // row (the inheritance vector), one row for somebody else.
  h.raw(`INSERT INTO cr_permissions (user_id, email, program, semester, section)
         VALUES ('victim', 'victim@x.test', 'BCS', 2, '2B')`);
  h.raw(`INSERT INTO cr_permissions (user_id, email, program, semester, section)
         VALUES (NULL, 'victim@x.test', 'BCS', 2, '2A')`);
  h.raw(`INSERT INTO cr_permissions (user_id, email, program, semester, section)
         VALUES ('other', 'other@x.test', 'BCS', 2, '2A')`);
  h.raw(`INSERT INTO cr_applications (id, user_id, email, program, semester, section, status, screenshots, created_at)
         VALUES (5, 'victim', 'victim@x.test', 'BCS', 2, '2B', 'pending', '["cr-verify/5/0.png"]', '2026-12-01')`);
  kv.store.set('cr-verify/5/0.png', 'screenshot-bytes');

  const res = await jsonReq(env, victim, 'DELETE', '/api/account',
    { currentPassword: victim.password });
  const failures: string[] = [];
  const check = (ok: boolean, label: string) => { if (!ok) failures.push(label); };
  check(res.status === 200, `DELETE /api/account -> ${res.status} ${await res.clone().text()}`);
  check(!h.one(`SELECT id FROM users WHERE id = 'victim'`), 'victim user row remains');
  check(Boolean(h.one(`SELECT id FROM users WHERE id = 'other'`)), 'other user row was deleted');

  const personal: [string, string][] = [
    ['sessions', `user_id = 'victim'`],
    ['semesters', `user_id = 'victim'`],
    ['courses', `user_id = 'victim'`],
    ['marks', `user_id = 'victim'`],
    ['grade_scale', `user_id = 'victim'`],
    ['previous_semesters', `user_id = 'victim'`],
    ['user_preferences', `user_id = 'victim'`],
    ['user_hidden_courses', `user_id = 'victim'`],
    ['user_removed_courses', `user_id = 'victim'`],
    ['user_routine_overrides', `user_id = 'victim'`],
    ['user_saved_papers', `user_id = 'victim'`],
    ['study_plans', `user_id = 'victim'`],
    ['study_plan_items', `plan_id = 'plan-v'`],
    ['mcp_tokens', `user_id = 'victim'`],
    ['mcp_activity', `user_id = 'victim'`],
    ['messages', `user_id = 'victim' OR LOWER(email) = 'victim@x.test'`],
    ['otp_codes', `user_id = 'victim' OR LOWER(email) = 'victim@x.test'`],
    ['login_attempts', `key LIKE 'user:victim|%'`],
    ['cr_applications', `user_id = 'victim' OR LOWER(email) = 'victim@x.test'`],
    ['cr_permissions', `user_id = 'victim' OR LOWER(email) = 'victim@x.test'`],
  ];
  for (const [table, where] of personal) {
    const n = h.count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`);
    check(n === 0, `personal/CR rows remain in ${table}: ${n}`);
  }
  check(h.count(`SELECT COUNT(*) AS n FROM tasks WHERE id = 1`) === 0,
    'personal task remains');
  check(h.count(`SELECT COUNT(*) AS n FROM task_tags WHERE id = 1`) === 0,
    'personal tag remains');
  check(h.count(`SELECT COUNT(*) AS n FROM task_done WHERE user_id = 'victim'`) === 0,
    'victim task_done rows remain');
  check(!kv.store.has('cr-verify/5/0.png'),
    'CR application screenshot KV key cr-verify/5/0.png remains');
  check(kv.store.has('papers/7.pdf'), 'shared paper file was deleted from KV');
  check(h.count(`SELECT COUNT(*) AS n FROM user_saved_papers WHERE user_id = 'other'`) === 1,
    "other student's saved paper was deleted");
  check(h.count(`SELECT COUNT(*) AS n FROM cr_permissions WHERE user_id = 'other'`) === 1,
    "other student's CR permission was deleted");

  // Shared content survives, ownerless; other people's stays theirs.
  const shared: [string, string][] = [
    ['tasks', 'id = 2'],
    ['task_tags', 'id = 2'],
    ['makeup_classes', `id = 'mk-v'`],
    ['class_exceptions', `id = 'ex-v'`],
  ];
  for (const [table, where] of shared) {
    const row = h.one(`SELECT created_by FROM ${table} WHERE ${where}`);
    check(Boolean(row), `shared row in ${table} (${where}) was deleted with the CR account`);
    if (row) {
      check(!row.created_by,
        `shared row in ${table} (${where}) still owned by ${JSON.stringify(row.created_by)}, not ownerless`);
    }
  }
  check(h.one(`SELECT created_by FROM tasks WHERE id = 3`)?.created_by === 'other',
    "other student's section deadline changed owner");
  check(h.count(`SELECT COUNT(*) AS n FROM task_done WHERE task_id = 2 AND user_id = 'other'`) === 1,
    "other student's done mark on the shared deadline was deleted");
  check(h.count(`SELECT COUNT(*) AS n FROM routine_slots WHERE id = 'slot-1'`) === 1,
    'shared timetable slot was deleted');

  // Re-register with the same email: no inherited CR authority.
  const reborn = await addUser(h, { id: 'reborn', email: 'victim@x.test' });
  const status = await req(env, reborn, '/api/studenthub/cr/status');
  const statusBody: any = await status.json().catch(() => ({}));
  check(status.status === 200 && (statusBody.crSections ?? []).length === 0
    && statusBody.isOwner === false,
  `re-registered same-email account inherited CR: ${JSON.stringify(statusBody)}`);
  const slotWrite = await jsonReq(env, reborn, 'POST', '/api/studenthub/cr/slots', {
    program: 'BCS', semester: 2, section: '2B', courseCode: 'CSC241',
    day: 'Mon', start: '08:30', end: '10:00', type: 'Lecture', room: '107', teacher: 'T',
  });
  check(slotWrite.status === 403,
    `re-registered same-email account could write CR slots: ${slotWrite.status}`);

  assert.deepEqual(failures, [], `deletion matrix failures:\n- ${failures.join('\n- ')}`);
});

// ---------------------------------------------------------------------------
// 2. Route-specific upload limits (through the real app middleware)
// ---------------------------------------------------------------------------

const pngFile = (size: number, name = 'shot.png') => {
  const bytes = new Uint8Array(size);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new File([bytes], name, { type: 'image/png' });
};

async function crApply(env: any, user: any, files: File[]) {
  const form = new FormData();
  form.append('message', 'I am the CR of BCS-2B');
  for (const file of files) form.append('screenshots', file);
  return req(env, user, '/api/studenthub/cr/apply', { method: 'POST', body: form });
}

test('[R3-FAIL] upload limits: one normal 600 KB CR screenshot is accepted', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h.db, kv);
  const user = await addUser(h, { id: 'applicant', email: 'applicant@x.test' });
  const res = await crApply(env, user, [pngFile(600 * 1024)]);
  assert.equal(res.status, 201,
    `600 KB screenshot (handler allows 2 MB) -> ${res.status} ${await res.clone().text()}`);
  assert.equal(kv.store.size, 1, 'screenshot was not stored in KV');
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM cr_applications WHERE user_id = 'applicant'`), 1);
});

test('[R3-FAIL] upload limits: largest legitimate CR upload (3 x just under 2 MB) is accepted', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h.db, kv);
  const user = await addUser(h, { id: 'applicant', email: 'applicant@x.test' });
  const files = [0, 1, 2].map((i) => pngFile(2 * 1024 * 1024 - 4096, `shot-${i}.png`));
  const res = await crApply(env, user, files);
  assert.equal(res.status, 201,
    `3 x ~2 MB screenshots (handler allows 3 x 2 MB) -> ${res.status} ${await res.clone().text()}`);
  assert.equal(kv.store.size, 3, 'screenshots were not all stored in KV');
});

test('[R3-FAIL] upload limits: a screenshot over the 2 MB handler cap is rejected, nothing stored', async () => {
  const h = makeDb();
  const kv = makeKv();
  const env = envFor(h.db, kv);
  const user = await addUser(h, { id: 'applicant', email: 'applicant@x.test' });
  const res = await crApply(env, user, [pngFile(2 * 1024 * 1024 + 1024)]);
  assert.ok(res.status === 400 || res.status === 413,
    `oversized screenshot -> ${res.status}, expected 400/413`);
  assert.equal(kv.store.size, 0, 'oversized screenshot reached KV');
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM cr_applications`), 0,
    'oversized screenshot left an application row');
});

const largePlan = () => ({
  id: 'plan-large',
  name: 'Finals',
  tags: [],
  targetDate: '2027-01-13',
  courseCode: 'CSC241',
  topicsPerDay: 2,
  restDays: [],
  revisionBufferDays: 0,
  archived: false,
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  // Max topics, max-length titles (Bangla, 3 bytes/char in UTF-8):
  // a legitimate payload the 500-topic cap allows.
  items: Array.from({ length: 500 }, (_, i) => ({
    id: `item-${i}`,
    title: 'অ'.repeat(200),
    sortOrder: i,
    scheduledDate: null,
    done: false,
    doneAt: null,
  })),
});

const largeGuestSync = () => ({
  semesters: [{ id: 'sem-guest', name: 'Semester 2', sort_order: 0 }],
  courses: Array.from({ length: 200 }, (_, i) => ({
    id: `course-guest-${i}`,
    semester_id: 'sem-guest',
    code: 'CSC241',
    name: `Course ${i} ${'x'.repeat(80)}`,
    credits: 3,
    has_lab: false,
    theory_credits: 3,
    lab_credits: null,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } },
  })),
  // Max marks the schema allows (2,000), realistic labels.
  marks: Array.from({ length: 2000 }, (_, i) => ({
    id: `mark-guest-${i}`,
    course_id: `course-guest-${i % 200}`,
    part: 'theory',
    kind: 'quiz',
    label: `Quiz ${i} ${'y'.repeat(40)}`,
    obtained: 8,
    max: 10,
    sort_order: i,
  })),
  previousSemesters: [],
});

test('[R3-FAIL] upload limits: max-size study plan (500 topics) is accepted', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, { id: 'planner', email: 'planner@x.test' });
  const body = JSON.stringify(largePlan());
  assert.ok(new TextEncoder().encode(body).length > 256 * 1024,
    'test payload must exceed the old 256 KB global cap to prove anything');
  const res = await jsonReq(env, user, 'PUT', '/api/studenthub/study-plans/plan-large', body);
  assert.equal(res.status, 200,
    `max-size plan -> ${res.status} ${await res.clone().text()}`);
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM study_plan_items WHERE plan_id = 'plan-large'`), 500);
});

test('[R3-FAIL] upload limits: max-size guest sync (200 courses, 2000 marks) is accepted', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, { id: 'guest', email: 'guest@x.test' });
  const body = JSON.stringify(largeGuestSync());
  assert.ok(new TextEncoder().encode(body).length > 256 * 1024,
    'test payload must exceed the old 256 KB global cap to prove anything');
  const res = await jsonReq(env, user, 'POST', '/api/sync-guest', body);
  assert.equal(res.status, 200,
    `max-size guest sync -> ${res.status} ${await res.clone().text()}`);
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM marks WHERE user_id = 'guest'`), 2000);
});

test('[R3-FAIL] upload limits: oversized bodies are still rejected on the raised routes', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, { id: 'planner', email: 'planner@x.test' });
  // Valid JSON padded with trailing whitespace: only a body limit
  // can reject these, the handlers would happily accept them.
  const pad = ' '.repeat(16 * 1024 * 1024);
  const planRes = await jsonReq(env, user, 'PUT', '/api/studenthub/study-plans/plan-large',
    JSON.stringify(largePlan()) + pad);
  assert.equal(planRes.status, 413, `16 MB padded plan -> ${planRes.status}, expected 413`);
  const guestRes = await jsonReq(env, user, 'POST', '/api/sync-guest',
    JSON.stringify(largeGuestSync()) + pad);
  assert.equal(guestRes.status, 413, `16 MB padded guest sync -> ${guestRes.status}, expected 413`);
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM study_plans`), 0,
    'oversized plan was stored anyway');
});

test('[R3-FAIL] upload limits: an ordinary small route stays capped (route-specific, not global raise)', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const user = await addUser(h, { id: 'planner', email: 'planner@x.test' });
  const body = JSON.stringify({ preferences: { theme: 'glass' } }) + ' '.repeat(1024 * 1024);
  const res = await jsonReq(env, user, 'PUT', '/api/user/preferences', body);
  assert.equal(res.status, 413, `1 MB padded preferences -> ${res.status}, expected 413`);
});

// ---------------------------------------------------------------------------
// 3. CR mirror failure, exam move, bulk exception delete
// ---------------------------------------------------------------------------

async function crFixture(h: any, { sections = ['2B'], mirrorSection = false } = {}) {
  const user = await addUser(h, { id: 'cr1', email: 'cr@x.test' });
  h.raw(`INSERT INTO preset_courses (code, name, credits, theory_credits) VALUES ('CSC241', 'OOP', 4, 3)`);
  for (const section of sections) {
    h.raw(`INSERT INTO cr_permissions (user_id, email, program, semester, section)
           VALUES ('cr1', 'cr@x.test', 'BCS', 2, ?)`, section);
  }
  // Imported routine term is live, with an existing option for 2A so
  // the mirror path is active. The 2B section row exists only when
  // mirrorSection is set; without it the mirror's routine_options
  // insert breaks the FK to routine_sections.
  h.raw(`INSERT INTO routine_terms (name, is_active, created_at) VALUES ('FA26', 1, 1)`);
  h.raw(`INSERT INTO routine_sections VALUES ('FA26', 'BCS', 2, 'BCS-2A', '2A', 0)`);
  if (mirrorSection) {
    h.raw(`INSERT INTO routine_sections VALUES ('FA26', 'BCS', 2, 'BCS-2B', '2B', 0)`);
  }
  h.raw(`INSERT INTO routine_options
           (id, term, course_code, course_title, credit_hours, section_short, program, semester_no, weekly_slot_count)
         VALUES ('opt-2a', 'FA26', 'CSC241', 'OOP', '4', 'BCS-2A', 'BCS', 2, 1)`);
  return user;
}

const slotBody = {
  program: 'BCS', semester: 2, section: '2B', courseCode: 'CSC241',
  day: 'Mon', start: '08:30', end: '10:00', type: 'Lecture', room: '107', teacher: 'T',
};

test('[R3-FAIL] CR mirror failure returns an error/retry state, not success', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await crFixture(h); // no BCS-2B routine_sections row: mirror insert FK-fails
  const res = await jsonReq(env, cr, 'POST', '/api/studenthub/cr/slots', slotBody);
  const body: any = await res.clone().json().catch(() => ({}));
  const surfaced = res.status >= 400
    || body.mirrorFailed === true || body.retry === true
    || typeof body.warning === 'string' || typeof body.error === 'string';
  assert.ok(surfaced,
    `mirror failed but slot create claimed success: ${res.status} ${JSON.stringify(body)} `
    + '(students read the imported term, so this slot is invisible to them)');
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM routine_option_slots`), 0,
    'fixture error: mirror unexpectedly wrote an option slot');
});

test('[R3-PASS] CR mirror success still creates the slot in both tables', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await crFixture(h, { mirrorSection: true });
  const res = await jsonReq(env, cr, 'POST', '/api/studenthub/cr/slots', slotBody);
  assert.equal(res.status, 201, `slot create -> ${res.status} ${await res.clone().text()}`);
  const { id } = await res.json() as any;
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM routine_slots WHERE id = ?`, id), 1);
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM routine_option_slots WHERE id = ?`, id), 1,
    'mirrored option slot missing');
});

async function examFixture(h: any, sections: string[]) {
  const cr = await crFixture(h, { sections });
  h.raw(`INSERT INTO exam_terms (name, is_active, created_at) VALUES ('FA26', 1, 1)`);
  h.raw(`INSERT INTO exam_slots
           (term, program, semester_no, section_short, course_code, course_title, teacher, date, start_time, end_time, rooms_json)
         VALUES ('FA26', 'BCS', 2, 'BCS-2B', 'CSC241', 'OOP', 'T', '2027-01-08', '08:30', '11:30', '["106"]')`);
  return cr;
}

test('[R3-FAIL] exam move: PUT to another section actually moves the exam', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await examFixture(h, ['2A', '2B']); // CR of both: source and destination rights
  const res = await jsonReq(env, cr, 'PUT', '/api/studenthub/cr/exams', {
    program: 'BCS', semester: 2, section: '2A',
    courseCode: 'CSC241', date: '2027-01-08', start: '08:30', end: '11:30',
    rooms: ['106'], teacher: 'T',
    originalCourseCode: 'CSC241', originalDate: '2027-01-08',
    originalProgram: 'BCS', originalSemester: 2, originalSection: '2B',
    originalTarget: { program: 'BCS', semester: 2, section: '2B' },
    fromProgram: 'BCS', fromSemester: 2, fromSection: '2B',
  });
  assert.equal(res.status, 200,
    `exam move 2B -> 2A -> ${res.status} ${await res.clone().text()}`);
  assert.equal(h.count(
    `SELECT COUNT(*) AS n FROM exam_slots WHERE section_short = 'BCS-2A' AND course_code = 'CSC241'`), 1,
  'exam is not in the destination section');
  assert.equal(h.count(
    `SELECT COUNT(*) AS n FROM exam_slots WHERE section_short = 'BCS-2B' AND course_code = 'CSC241'`), 0,
  'exam still in the source section (copied or never moved)');
});

test('[R3-PASS] exam edit in the same section still works', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await examFixture(h, ['2B']);
  const res = await jsonReq(env, cr, 'PUT', '/api/studenthub/cr/exams', {
    program: 'BCS', semester: 2, section: '2B',
    courseCode: 'CSC241', date: '2027-01-09', start: '09:00', end: '12:00',
    rooms: ['107'], teacher: 'T',
    originalCourseCode: 'CSC241', originalDate: '2027-01-08',
    originalProgram: 'BCS', originalSemester: 2, originalSection: '2B',
  });
  assert.equal(res.status, 200, `same-section exam edit -> ${res.status} ${await res.clone().text()}`);
  const row = h.one(`SELECT date, start_time FROM exam_slots WHERE section_short = 'BCS-2B'`);
  assert.deepEqual([row?.date, row?.start_time], ['2027-01-09', '09:00']);
});

test('[R3-PASS] exam move from a section the CR does not manage is refused, row untouched', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await examFixture(h, ['2A']); // destination only, not the source
  const res = await jsonReq(env, cr, 'PUT', '/api/studenthub/cr/exams', {
    program: 'BCS', semester: 2, section: '2A',
    courseCode: 'CSC241', date: '2027-01-08', start: '08:30', end: '11:30',
    rooms: ['106'], teacher: 'T',
    originalCourseCode: 'CSC241', originalDate: '2027-01-08',
    originalProgram: 'BCS', originalSemester: 2, originalSection: '2B',
    originalTarget: { program: 'BCS', semester: 2, section: '2B' },
    fromProgram: 'BCS', fromSemester: 2, fromSection: '2B',
  });
  assert.ok(res.status === 403 || res.status === 404,
    `unauthorized exam move -> ${res.status}, expected 403/404`);
  assert.equal(h.count(
    `SELECT COUNT(*) AS n FROM exam_slots WHERE section_short = 'BCS-2B' AND course_code = 'CSC241'`), 1,
  'source exam was moved/deleted without source rights');
  assert.equal(h.count(
    `SELECT COUNT(*) AS n FROM exam_slots WHERE section_short = 'BCS-2A'`), 0);
});

const exceptionRow = (h: any, id: string, section: string, groupId: string) =>
  h.raw(`INSERT INTO class_exceptions
           (id, program, semester, section, slot_id, course_code, day, start_time, end_time,
            type, start_date, end_date, permanent, group_id, scope, created_by)
         VALUES (?, 'BCS', 2, ?, ?, 'CSC241', 'Mon', '08:30', '10:00',
                 'cancelled', '2026-12-28', '2026-12-28', 0, ?, 'whole-day', 'cr1')`,
  id, section, `slot-${id}`, groupId);

test('[R3-FAIL] bulk exception delete: a row moved to another section is not deleted', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await crFixture(h, { sections: ['2B'] });
  // Whole-day group created for 2B; one row was later moved to 2A
  // (single-exception PUT keeps group_id). The 2B CR deleting the
  // group must not take the 2A row with it.
  exceptionRow(h, 'ex-1', '2B', 'grp-1');
  exceptionRow(h, 'ex-2', '2B', 'grp-1');
  exceptionRow(h, 'ex-moved', '2A', 'grp-1');
  const res = await req(env, cr, '/api/studenthub/cr/class-exceptions/bulk/grp-1',
    { method: 'DELETE' });
  assert.equal(res.status, 200, `bulk delete -> ${res.status} ${await res.clone().text()}`);
  const body: any = await res.json().catch(() => ({}));
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM class_exceptions WHERE section = '2B'`), 0,
    'own-section group rows were not deleted');
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM class_exceptions WHERE id = 'ex-moved'`), 1,
    'moved 2A row was deleted by the 2B bulk delete');
  if (typeof body.deleted === 'number') {
    assert.equal(body.deleted, 2, `deleted count claims ${body.deleted}, only 2 were theirs`);
  }
});

test('[R3-PASS] bulk exception delete: another section\'s group is refused', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const cr = await crFixture(h, { sections: ['2B'] });
  exceptionRow(h, 'ex-a1', '2A', 'grp-a');
  exceptionRow(h, 'ex-a2', '2A', 'grp-a');
  const res = await req(env, cr, '/api/studenthub/cr/class-exceptions/bulk/grp-a',
    { method: 'DELETE' });
  assert.equal(res.status, 403, `other-section bulk delete -> ${res.status}`);
  assert.equal(h.count(`SELECT COUNT(*) AS n FROM class_exceptions WHERE group_id = 'grp-a'`), 2);
});

// ---------------------------------------------------------------------------
// 4. Concurrent upsert ownership + preference merge
// ---------------------------------------------------------------------------

const planPayload = (id: string, name: string, itemTitle: string) => ({
  id, name, tags: [], targetDate: null, courseCode: null, topicsPerDay: 2,
  restDays: [], revisionBufferDays: 0, archived: false,
  createdAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z',
  items: [{
    id: 'item-1', title: itemTitle, sortOrder: 0,
    scheduledDate: null, done: false, doneAt: null,
  }],
});

test('[R3-FAIL] concurrent plan upsert: one owner wins the id, loser cannot overwrite content', async () => {
  const gate = gateFirst((kind, sql) => kind === 'batch' && sql.includes('study_plans'));
  const h = makeDb({ hook: gate.hook });
  const env = envFor(h.db);
  const a = await addUser(h, { id: 'user-a', email: 'a@x.test' });
  const b = await addUser(h, { id: 'user-b', email: 'b@x.test' });
  // A is held after its ownership check, B completes, then A writes.
  const [resA, resB] = await gate.runPair(
    () => jsonReq(env, a, 'PUT', '/api/studenthub/study-plans/plan-race',
      planPayload('plan-race', 'A plan', 'A topic')),
    () => jsonReq(env, b, 'PUT', '/api/studenthub/study-plans/plan-race',
      planPayload('plan-race', 'B plan', 'B topic')),
  );
  const winners = [
    { user: a, res: resA, name: 'A plan', topic: 'A topic' },
    { user: b, res: resB, name: 'B plan', topic: 'B topic' },
  ].filter((w) => w.res.status >= 200 && w.res.status < 300);
  assert.equal(winners.length, 1,
    `both concurrent first-writes claimed success (A=${resA.status}, B=${resB.status})`);
  const loser = winners[0].user === a ? resB : resA;
  assert.ok(loser.status === 403 || loser.status === 409,
    `losing plan upsert -> ${loser.status}, expected 403/409`);
  const row = h.one(`SELECT user_id, name FROM study_plans WHERE id = 'plan-race'`);
  assert.equal(row?.user_id, winners[0].user.id, 'plan owner is not the reported winner');
  assert.equal(row?.name, winners[0].name,
    `plan content was overwritten by the loser (name=${row?.name})`);
  const items = h.all(`SELECT title FROM study_plan_items WHERE plan_id = 'plan-race'`);
  assert.deepEqual(items.map((i: any) => i.title), [winners[0].topic],
    'plan items were replaced by the loser');
});

const guestPayload = (name: string, markId: string) => ({
  semesters: [{ id: 'sem-shared', name, sort_order: 0 }],
  courses: [{
    id: 'course-shared', semester_id: 'sem-shared', code: 'CSC241', name,
    credits: 3, has_lab: false, theory_credits: 3, lab_credits: null,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } },
  }],
  marks: [{
    id: markId, course_id: 'course-shared', part: 'theory', kind: 'mid',
    label: null, obtained: 20, max: 25, sort_order: 0,
  }],
  previousSemesters: [],
});

function crossAccountRows(h: any) {
  return {
    courses: h.all(
      `SELECT c.id, c.user_id, s.user_id AS semester_owner
       FROM courses c JOIN semesters s ON s.id = c.semester_id
       WHERE c.user_id <> s.user_id`),
    marks: h.all(
      `SELECT m.id, m.user_id, c.user_id AS course_owner
       FROM marks m JOIN courses c ON c.id = m.course_id
       WHERE m.user_id <> c.user_id`),
  };
}

test('[R3-FAIL] concurrent guest sync: same client ids cannot attach rows across accounts', async () => {
  const gate = gateFirst((kind, sql) => kind === 'batch' && sql.includes('semesters'));
  const h = makeDb({ hook: gate.hook });
  const env = envFor(h.db);
  const a = await addUser(h, { id: 'user-a', email: 'a@x.test' });
  const b = await addUser(h, { id: 'user-b', email: 'b@x.test' });
  const [resA, resB] = await gate.runPair(
    () => jsonReq(env, a, 'POST', '/api/sync-guest', guestPayload('A semester', 'mark-a')),
    () => jsonReq(env, b, 'POST', '/api/sync-guest', guestPayload('B semester', 'mark-b')),
  );
  const cross = crossAccountRows(h);
  assert.deepEqual(cross, { courses: [], marks: [] },
    `guest sync attached rows across accounts: ${JSON.stringify(cross)} `
    + `(A=${resA.status}, B=${resB.status})`);
  // The loser must be told, or its data remapped under its own
  // parents — silently dropping/attaching it is the bug. If both
  // claimed success, both accounts' marks must exist under their
  // own courses.
  if (resA.status === 200 && resB.status === 200) {
    for (const [user, markId] of [[a, 'mark-a'], [b, 'mark-b']] as const) {
      const row = h.one(
        `SELECT m.user_id, c.user_id AS course_owner FROM marks m
         JOIN courses c ON c.id = m.course_id WHERE m.id = ?`, markId);
      assert.ok(row && row.user_id === user.id && row.course_owner === user.id,
        `${markId} missing or not under ${user.id}'s own course after both syncs claimed success`);
    }
  } else {
    const loser = resA.status === 200 ? resB : resA;
    assert.ok(loser.status >= 400 && loser.status < 500,
      `losing guest sync -> ${loser.status}, expected a 4xx`);
  }
});

test('[R3-FAIL] guest sync id collision with an existing account: no cross-account attachment', async () => {
  const h = makeDb();
  const env = envFor(h.db);
  const a = await addUser(h, { id: 'user-a', email: 'a@x.test' });
  const b = await addUser(h, { id: 'user-b', email: 'b@x.test' });
  // B already owns the semester/course ids A is about to sync.
  h.raw(`INSERT INTO semesters VALUES ('sem-shared', 'user-b', 'B semester', 0)`);
  h.raw(`INSERT INTO courses (id, user_id, semester_id, code, name, credits, has_lab, theory_credits, lab_credits, scheme)
         VALUES ('course-shared', 'user-b', 'sem-shared', 'CSC241', 'B course', 3, 0, 3, NULL, '{}')`);
  const payload = guestPayload('A semester', 'mark-a');
  // Internally consistent payload whose ids collide with B's: the
  // semester and first course ids are B's, the mark references the
  // colliding course, and a second, genuinely new A course points
  // at the colliding semester.
  payload.courses.push({
    id: 'course-a-new', semester_id: 'sem-shared', code: 'CSC102',
    name: 'A new course', credits: 3, has_lab: false,
    theory_credits: 3, lab_credits: null,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } },
  });
  const res = await jsonReq(env, a, 'POST', '/api/sync-guest', payload);
  const cross = crossAccountRows(h);
  assert.deepEqual(cross, { courses: [], marks: [] },
    `guest sync attached A's rows to B's parents: ${JSON.stringify(cross)} (status ${res.status})`);
  const bCourse = h.one(`SELECT user_id, name FROM courses WHERE id = 'course-shared'`);
  assert.deepEqual([bCourse?.user_id, bCourse?.name], ['user-b', 'B course'],
    "B's course was overwritten");
  if (res.status === 200) {
    // Accepted means remapped: A's mark lives under A's own course.
    const row = h.one(
      `SELECT m.user_id, c.user_id AS course_owner FROM marks m
       JOIN courses c ON c.id = m.course_id WHERE m.id = 'mark-a'`);
    assert.ok(row && row.user_id === 'user-a' && row.course_owner === 'user-a',
      'sync claimed success but A\'s mark is missing or under another account\'s course');
  } else {
    assert.ok(res.status >= 400 && res.status < 500,
      `colliding guest sync -> ${res.status}, expected success-with-remap or a 4xx`);
  }
  void b;
});

test('[R3-FAIL] concurrent preference patches lose no top-level keys', async () => {
  const gate = gateFirst((kind, sql) =>
    kind === 'run' && sql.includes('INSERT INTO user_preferences'));
  const h = makeDb({ hook: gate.hook });
  const env = envFor(h.db);
  const user = await addUser(h, { id: 'user-a', email: 'a@x.test' });
  // First patch is held at its write, after reading the old prefs;
  // second patch completes in between (theme vs mode, two devices).
  const [resA, resB] = await gate.runPair(
    () => jsonReq(env, user, 'PUT', '/api/user/preferences', { preferences: { theme: 'glass' } }),
    () => jsonReq(env, user, 'PUT', '/api/user/preferences', { preferences: { mode: 'dark' } }),
  );
  assert.equal(resA.status, 200, `theme patch -> ${resA.status}`);
  assert.equal(resB.status, 200, `mode patch -> ${resB.status}`);
  const row = h.one(`SELECT prefs_json FROM user_preferences WHERE user_id = 'user-a'`);
  const prefs = JSON.parse(row?.prefs_json ?? '{}');
  assert.deepEqual(
    { theme: prefs.theme, mode: prefs.mode },
    { theme: 'glass', mode: 'dark' },
    `concurrent preference patch lost a key: ${JSON.stringify(prefs)}`);
});

test('[R3-FAIL] concurrent nested preference patches lose no sub-keys', async () => {
  const gate = gateFirst((kind, sql) =>
    kind === 'run' && sql.includes('INSERT INTO user_preferences'));
  const h = makeDb({ hook: gate.hook });
  const env = envFor(h.db);
  const user = await addUser(h, { id: 'user-a', email: 'a@x.test' });
  h.raw(`INSERT INTO user_preferences (user_id, prefs_json, updated_at) VALUES ('user-a', ?, 1)`,
    JSON.stringify({ taskSettings: { showDone: true, showOnHome: false } }));
  const [resA, resB] = await gate.runPair(
    () => jsonReq(env, user, 'PUT', '/api/user/preferences',
      { preferences: { taskSettings: { showDone: false } } }),
    () => jsonReq(env, user, 'PUT', '/api/user/preferences',
      { preferences: { taskSettings: { showOnHome: true } } }),
  );
  assert.equal(resA.status, 200, `showDone patch -> ${resA.status}`);
  assert.equal(resB.status, 200, `showOnHome patch -> ${resB.status}`);
  const row = h.one(`SELECT prefs_json FROM user_preferences WHERE user_id = 'user-a'`);
  const prefs = JSON.parse(row?.prefs_json ?? '{}');
  assert.deepEqual(
    { showDone: prefs.taskSettings?.showDone, showOnHome: prefs.taskSettings?.showOnHome },
    { showDone: false, showOnHome: true },
    `nested preference patch lost a sub-key: ${JSON.stringify(prefs)}`);
});

// ---------------------------------------------------------------------------
// 5. Fresh migrations on clean SQLite, incl. runtime tables
// ---------------------------------------------------------------------------

test('[R3-FAIL] fresh migrations: clean apply, runtime tables and columns recorded', () => {
  // makeDb throws with the file name if any migration fails, and
  // runtimeTables:false means only migrations can create tables.
  const h = makeDb({ runtimeTables: false });
  const tables = new Set(h.all(
    `SELECT name FROM sqlite_master WHERE type = 'table'`).map((r: any) => r.name));
  const expectedTables = [
    'users', 'otp_codes', 'messages', 'sessions', 'semesters', 'courses',
    'marks', 'grade_scale', 'previous_semesters', 'preset_courses',
    'course_templates', 'routine_slots', 'routine_terms', 'routine_sections',
    'routine_options', 'routine_option_slots', 'user_routine_overrides',
    'user_removed_courses', 'login_attempts', 'exam_terms', 'exam_slots',
    'papers', 'user_saved_papers', 'tasks', 'task_done', 'task_tags',
    'cr_permissions', 'makeup_classes', 'cr_applications',
    'user_hidden_courses', 'study_plans', 'study_plan_items',
    'otp_send_limits',
    // Created only by runtime DDL today (report/05): a fresh database
    // built from migrations must contain them without the worker
    // having served traffic first.
    'class_exceptions', 'mcp_tokens', 'mcp_activity', 'user_preferences',
  ];
  const failures: string[] = [];
  for (const table of expectedTables) {
    if (!tables.has(table)) failures.push(`table ${table} missing after fresh migrations`);
  }
  const expectedColumns: Record<string, string[]> = {
    tasks: ['tags_json', 'course_code', 'slot_ids_json', 'kind', 'client_id'],
    task_tags: ['base_title', 'deleted'],
    study_plans: ['tags_json'],
    otp_codes: ['attempts', 'purpose', 'user_id'],
    courses: ['code'],
    cr_applications: ['screenshots'],
    makeup_classes: ['type', 'note'],
    class_exceptions: ['group_id', 'scope', 'created_by'],
    mcp_tokens: ['user_id', 'token_hash', 'scopes_json', 'expires_at', 'revoked_at'],
    mcp_activity: ['token_id', 'user_id', 'tool'],
    user_preferences: ['user_id', 'prefs_json', 'updated_at'],
  };
  for (const [table, columns] of Object.entries(expectedColumns)) {
    if (!tables.has(table)) continue; // already reported above
    const present = new Set(h.all(`PRAGMA table_info(${table})`).map((r: any) => r.name));
    for (const column of columns) {
      if (!present.has(column)) failures.push(`column ${table}.${column} missing after fresh migrations`);
    }
  }
  const fkViolations = h.all(`PRAGMA foreign_key_check`);
  if (fkViolations.length) {
    failures.push(`foreign_key_check violations: ${JSON.stringify(fkViolations)}`);
  }
  const integrity = h.one(`PRAGMA integrity_check`);
  const integrityValue = integrity ? Object.values(integrity)[0] : null;
  if (integrityValue !== 'ok') failures.push(`integrity_check: ${integrityValue}`);
  assert.deepEqual(failures, [], `fresh-migration failures:\n- ${failures.join('\n- ')}`);
});
