// Round 3 backend: route body limits, account-deletion matrix,
// schema record migration, CR mirror/exam-move/bulk-delete, and
// ownership-guarded concurrent upserts + preference merge.
//
// Real SQLite (node:sqlite) behind a thin D1-shaped shim, with
// foreign_keys ON, so cascades and constraints behave as in D1.
// Standalone (not in package.json "test" list):
//   node --test tests/round3-backend.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { apiBodyLimit } from '../src/worker/bodyLimits.ts';
import { academicRoutes } from '../src/worker/routes/academic.ts';
import { authRoutes } from '../src/worker/routes/auth.ts';
import { crRoutes } from '../src/worker/routes/cr.ts';
import { studyPlanRoutes } from '../src/worker/routes/studyPlans.ts';
import { ensureTasksSchema } from '../src/worker/routes/tasks.ts';
import { hashPassword } from '../src/worker/utils/crypto.ts';

const MIGRATIONS = readdirSync(new URL('../migrations', import.meta.url))
  .filter((name) => name.endsWith('.sql'))
  .sort();

function sqliteDb(upTo?: string) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  for (const name of MIGRATIONS) {
    if (upTo && name > upTo) break;
    raw.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    run: async () => {
      const result: any = raw.prepare(sql).run(...args);
      return { meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
    },
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
  });
  const db: any = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => {
      raw.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        raw.exec('COMMIT');
        return out;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const one = (sql: string, ...args: any[]) => raw.prepare(sql).get(...args) as any;
  const all = (sql: string, ...args: any[]) => raw.prepare(sql).all(...args) as any[];
  const exec = (sql: string) => raw.exec(sql);
  return { raw, db, one, all, exec };
}

function kvFake() {
  const store = new Map<string, unknown>();
  return {
    store,
    put: async (key: string, value: unknown) => { store.set(key, value); },
    get: async (key: string) => store.get(key) ?? null,
    delete: async (key: string) => { store.delete(key); },
    list: async ({ prefix }: { prefix: string }) => ({
      keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
    }),
  };
}

let currentUser: any = null;
function makeApp() {
  const testApp = new Hono<any>();
  testApp.use('*', async (c, next) => { c.set('user', currentUser); await next(); });
  testApp.route('/', authRoutes);
  testApp.route('/', academicRoutes);
  testApp.route('/', crRoutes);
  testApp.route('/', studyPlanRoutes);
  return testApp;
}
const req = (testApp: any, env: any, method: string, path: string, body?: any) =>
  testApp.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env);

// --- 1. Route-specific body limits --------------------------------

test('body limits: CR screenshots / guest sync / large plans pass, others stay capped', async () => {
  // Same wiring as index.ts: body limit in front of auth. The stub
  // auth answers 401, so 401 = passed the limit, 413 = stopped by it.
  const limitApp = new Hono<any>();
  limitApp.use('/api/*', apiBodyLimit);
  limitApp.all('/api/*', (c) => c.json({ error: 'Unauthorized' }, 401));
  const big = (kb: number) => new Uint8Array(kb * 1024).fill(97);
  const post = (path: string, body: Uint8Array, method = 'POST') =>
    limitApp.request(path, { method, headers: { 'Content-Type': 'application/json' }, body }, {});
  // Over the old 256 KB global cap but within each route's own cap:
  // reaches auth (401, no session) instead of dying at 413.
  assert.equal((await post('/api/studenthub/cr/apply', big(300))).status, 401);
  assert.equal((await post('/api/sync-guest', big(300))).status, 401);
  assert.equal((await post('/api/studenthub/study-plans/plan-1', big(300), 'PUT')).status, 401);
  // Over each route's own cap: 413 with a JSON error.
  for (const [path, body, method] of [
    ['/api/studenthub/cr/apply', big(8 * 1024), 'POST'],
    ['/api/sync-guest', big(3 * 1024), 'POST'],
    ['/api/studenthub/study-plans/plan-1', big(2 * 1024), 'PUT'],
    ['/api/user/preferences', big(300), 'PUT'],
  ] as const) {
    const res = await post(path, body, method);
    assert.equal(res.status, 413, path);
    assert.match((await res.json() as any).error, /too large/);
  }
});

// --- 3. Schema record migration ------------------------------------

test('fresh migrations reproduce the runtime schema; 0025 is re-runnable', () => {
  const { raw, one, all } = sqliteDb();
  const tables = new Set(all("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name));
  for (const table of ['class_exceptions', 'user_preferences', 'mcp_tokens', 'mcp_activity']) {
    assert.ok(tables.has(table), table);
  }
  assert.ok(all('PRAGMA table_info(user_preferences)').some((c) => c.name === 'version'));
  for (const table of ['tasks', 'task_tags']) {
    const creator = all(`PRAGMA table_info(${table})`).find((c) => c.name === 'created_by');
    assert.equal(creator.notnull, 0, `${table}.created_by nullable`);
    assert.equal(all(`PRAGMA foreign_key_list(${table})`).length, 0, `${table} has no cascade FK`);
  }
  assert.ok(one("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_mcp_activity_token'"));
  // Applying 0025 again (existing DB that already has everything)
  // must not fail on duplicate columns/tables.
  raw.exec(readFileSync(new URL('../migrations/0025_runtime_schema_record.sql', import.meta.url), 'utf8'));
});

test('runtime ensure rebuilds pre-0025 tasks/task_tags to nullable creator, rows kept', async () => {
  const { db, exec, one, all } = sqliteDb('0024_otp_binding_and_task_client_id.sql');
  exec(`INSERT INTO users (id, name, roll, email, created_at) VALUES ('cr1', 'CR', 'R1', 'cr@x.test', 1)`);
  exec(`INSERT INTO tasks (scope, program, semester, section, title, tag, due_at, created_by, created_at, client_id)
        VALUES ('section', 'BCS', 2, '2B', 'Quiz', 'Academic', '2026-12-20', 'cr1', '2026-12-01', 'c-1')`);
  exec(`INSERT INTO task_done (task_id, user_id, done_at) VALUES (1, 'cr1', '2026-12-02')`);
  exec(`INSERT INTO task_tags (scope, program, semester, section, title, color, created_by)
        VALUES ('section', 'BCS', 2, '2B', 'Quiz', '#111111', 'cr1')`);
  await ensureTasksSchema(db);
  assert.equal(all('PRAGMA table_info(tasks)').find((c) => c.name === 'created_by').notnull, 0);
  assert.equal(one('SELECT title, client_id FROM tasks WHERE id = 1').title, 'Quiz');
  assert.equal(one('SELECT COUNT(*) AS n FROM task_done').n, 1);
  exec(`UPDATE tasks SET created_by = NULL WHERE id = 1`);
  exec(`UPDATE task_tags SET created_by = NULL`);
  assert.equal(one('SELECT created_by FROM tasks WHERE id = 1').created_by, null);
  // Second ensure is a no-op.
  await ensureTasksSchema(db);
});

// --- 2. Account deletion matrix ------------------------------------

test('account deletion: personal gone, shared ownerless, no CR inheritance', async () => {
  // Pre-0025 schema + runtime-only tables in their old shape: the
  // deletion must work with no manual migration step.
  const { db, exec, one } = sqliteDb('0024_otp_binding_and_task_client_id.sql');
  exec(`CREATE TABLE class_exceptions (id TEXT PRIMARY KEY, program TEXT NOT NULL, semester INTEGER NOT NULL,
    section TEXT NOT NULL, slot_id TEXT NOT NULL, course_code TEXT NOT NULL, day TEXT NOT NULL,
    start_time TEXT NOT NULL, end_time TEXT NOT NULL, type TEXT NOT NULL, start_date TEXT NOT NULL,
    end_date TEXT, permanent INTEGER NOT NULL DEFAULT 0, note TEXT, link TEXT, group_id TEXT,
    scope TEXT, created_by TEXT, created_at TEXT)`);
  exec(`CREATE TABLE user_preferences (user_id TEXT PRIMARY KEY, prefs_json TEXT NOT NULL, updated_at INTEGER NOT NULL)`);
  exec(`CREATE TABLE mcp_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE, token_hint TEXT NOT NULL, scopes_json TEXT NOT NULL DEFAULT '[]',
    expires_at INTEGER, last_used_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL)`);
  exec(`CREATE TABLE mcp_activity (id TEXT PRIMARY KEY, token_id TEXT NOT NULL, user_id TEXT NOT NULL,
    tool TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT, created_at INTEGER NOT NULL)`);
  exec(`CREATE TABLE user_nav_tabs (user_id TEXT PRIMARY KEY, tabs_json TEXT)`);

  const { hash, salt } = await hashPassword('correct horse');
  exec(`INSERT INTO users (id, name, roll, email, password_hash, salt, created_at, program, semester, section)
        VALUES ('cr1', 'CR One', 'R1', 'cr@x.test', '${hash}', '${salt}', 1, 'BCS', 2, '2B'),
               ('u2', 'Other', 'R2', 'other@x.test', NULL, NULL, 1, 'BCS', 2, '2B')`);
  const seed = [
    `INSERT INTO sessions VALUES ('s1', 'cr1', 9999999999999)`,
    `INSERT INTO semesters VALUES ('sem1', 'cr1', 'Fall', 0)`,
    `INSERT INTO courses (id, user_id, semester_id, name, credits, has_lab, scheme)
       VALUES ('crs1', 'cr1', 'sem1', 'OOP', 4, 1, '{}')`,
    `INSERT INTO marks (id, user_id, course_id, part, kind, max) VALUES ('m1', 'cr1', 'crs1', 'theory', 'quiz', 10)`,
    `INSERT INTO grade_scale VALUES ('g1', 'cr1', 90, 4, 'A')`,
    `INSERT INTO previous_semesters VALUES ('p1', 'cr1', 'Prev', 15, 3.5)`,
    `INSERT INTO user_removed_courses VALUES ('cr1', 'MTH092')`,
    `INSERT INTO user_hidden_courses VALUES ('cr1', 'HUM120')`,
    `INSERT INTO routine_terms VALUES ('FA26', 1, 1)`,
    `INSERT INTO user_routine_overrides (user_id, term, program, semester_no, section_short, course_code, action, updated_at)
       VALUES ('cr1', 'FA26', 'BCS', 2, 'BCS-2B', 'CSC241', 'dropped', 1)`,
    `INSERT INTO user_preferences (user_id, prefs_json, updated_at) VALUES ('cr1', '{"theme":"glass"}', 1)`,
    `INSERT INTO user_nav_tabs VALUES ('cr1', '[]')`,
    `INSERT INTO papers (id, course_code, term, type, file_key, size_bytes) VALUES (7, 'CSC241', 'FA25', 'Final', 'k7', 10)`,
    `INSERT INTO user_saved_papers VALUES ('cr1', 7, '2026-12-01'), ('u2', 7, '2026-12-01')`,
    `INSERT INTO tasks (id, scope, program, semester, section, title, tag, due_at, created_by, created_at)
       VALUES (1, 'section', 'BCS', 2, '2B', 'Section quiz', 'Academic', '2026-12-20', 'cr1', '2026-12-01'),
              (2, 'personal', NULL, NULL, NULL, 'My task', 'Personal', '2026-12-20', 'cr1', '2026-12-01'),
              (3, 'personal', NULL, NULL, NULL, 'Other task', 'Personal', '2026-12-20', 'u2', '2026-12-01')`,
    `INSERT INTO task_done VALUES (1, 'cr1', '2026-12-02'), (1, 'u2', '2026-12-02')`,
    `INSERT INTO task_tags (id, scope, program, semester, section, title, color, created_by)
       VALUES (1, 'section', 'BCS', 2, '2B', 'Quiz', '#111111', 'cr1'),
              (2, 'personal', NULL, NULL, NULL, 'Mine', '#222222', 'cr1')`,
    `INSERT INTO study_plans (id, user_id, name, created_at, updated_at) VALUES ('plan1', 'cr1', 'Finals', '2026-12-01', '2026-12-01')`,
    `INSERT INTO study_plan_items (id, plan_id, title) VALUES ('i1', 'plan1', 'Topic')`,
    `INSERT INTO mcp_tokens (id, user_id, name, token_hash, token_hint, created_at) VALUES ('t1', 'cr1', 'AI', 'h1', '…1', 1)`,
    `INSERT INTO mcp_activity VALUES ('a1', 't1', 'cr1', 'tool', 1, NULL, 1)`,
    `INSERT INTO cr_permissions (user_id, email, program, semester, section) VALUES ('cr1', 'cr@x.test', 'BCS', 2, '2B')`,
    `INSERT INTO cr_permissions (user_id, email, program, semester, section) VALUES (NULL, 'CR@x.test', 'BCS', 2, '2A')`,
    `INSERT INTO cr_applications (id, user_id, email, program, semester, section, status, screenshots, created_at)
       VALUES (5, 'cr1', 'cr@x.test', 'BCS', 2, '2B', 'pending', '["cr-verify/5/0.jpg"]', '2026-12-01')`,
    `INSERT INTO makeup_classes (id, program, semester, section, course_code, date, start_time, end_time, created_by)
       VALUES ('mk1', 'BCS', 2, '2B', 'CSC241', '2026-12-22', '10:00', '11:30', 'cr1')`,
    `INSERT INTO class_exceptions (id, program, semester, section, slot_id, course_code, day, start_time, end_time, type, start_date, created_by)
       VALUES ('ex1', 'BCS', 2, '2B', 'slot1', 'CSC241', 'Mon', '08:30', '10:00', 'cancelled', '2026-12-21', 'cr1')`,
    `INSERT INTO messages VALUES ('msg1', 'cr1', 'CR', 'cr@x.test', 'hello', 1)`,
    `INSERT INTO otp_codes (email, otp_hash, expires_at, attempts, purpose, user_id)
       VALUES ('cr@x.test', 'h', 9999999999999, 0, 'delete-account', 'cr1')`,
    `INSERT INTO login_attempts VALUES ('user:cr1|1.2.3.4', 2, 1)`,
    `INSERT INTO otp_send_limits VALUES ('email:cr@x.test', 3, 1)`,
  ];
  for (const sql of seed) exec(sql);

  const kv = kvFake();
  kv.store.set('cr-verify/5/0.jpg', 'img');
  kv.store.set('cr-verify/5/1.png', 'img2'); // not in stored JSON: prefix sweep
  kv.store.set('CSC241/FA25-Final', 'paper');

  currentUser = { id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
  const testApp = makeApp();
  const env = { gpa_db: db, PAPERS: kv, ADMIN_EMAILS: '' };
  const res = await req(testApp, env, 'DELETE', '/api/account', { currentPassword: 'correct horse' });
  assert.equal(res.status, 200, await res.clone().text());

  const count = (table: string, where = '') =>
    one(`SELECT COUNT(*) AS n FROM ${table} ${where}`).n;
  assert.equal(count('users', "WHERE id = 'cr1'"), 0);
  for (const table of ['sessions', 'semesters', 'courses', 'marks', 'grade_scale',
    'previous_semesters', 'user_removed_courses', 'user_hidden_courses',
    'user_routine_overrides', 'user_preferences', 'user_nav_tabs', 'study_plans',
    'study_plan_items', 'mcp_tokens', 'mcp_activity', 'cr_applications',
    'cr_permissions', 'otp_codes', 'login_attempts', 'messages']) {
    assert.equal(count(table), 0, `${table} emptied`);
  }
  assert.equal(count('user_saved_papers', "WHERE user_id = 'cr1'"), 0);
  assert.equal(count('user_saved_papers', "WHERE user_id = 'u2'"), 1, 'other student untouched');
  assert.equal(count('tasks', "WHERE scope = 'personal' AND created_by = 'cr1'"), 0);
  assert.equal(count('task_tags', "WHERE scope = 'personal'"), 0);
  assert.equal(count('task_done', "WHERE user_id = 'cr1'"), 0);
  // Shared section content survives, ownerless.
  assert.equal(one('SELECT created_by FROM tasks WHERE id = 1').created_by, null);
  assert.equal(one('SELECT created_by FROM task_tags WHERE id = 1').created_by, null);
  assert.equal(one("SELECT created_by FROM makeup_classes WHERE id = 'mk1'").created_by, null);
  assert.equal(one("SELECT created_by FROM class_exceptions WHERE id = 'ex1'").created_by, null);
  assert.equal(count('task_done', "WHERE user_id = 'u2'"), 1, 'section done marks of others stay');
  assert.equal(count('otp_send_limits'), 1, 'daily send cap survives delete-and-recreate');
  assert.deepEqual([...kv.store.keys()], ['CSC241/FA25-Final'], 'screenshots deleted, papers kept');

  // Re-registering with the same email inherits no CR authority.
  exec(`INSERT INTO users (id, name, roll, email, created_at, program, semester, section)
        VALUES ('cr2', 'CR Again', 'R9', 'cr@x.test', 2, 'BCS', 2, '2B')`);
  currentUser = { id: 'cr2', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
  const status = await req(testApp, env, 'GET', '/api/studenthub/cr/status');
  assert.deepEqual((await status.json() as any).crSections, []);
});

// --- 4. CR mirror / exam move / bulk delete ------------------------

function crSeed() {
  const ctx = sqliteDb();
  ctx.exec(`INSERT INTO users (id, name, roll, email, created_at, program, semester, section)
    VALUES ('cr1', 'CR', 'R1', 'cr@x.test', 1, 'BCS', 2, '2B'),
           ('own1', 'Owner', 'R2', 'owner@x.test', 1, 'BCS', 2, '2B')`);
  ctx.exec(`INSERT INTO cr_permissions (user_id, email, program, semester, section)
    VALUES ('cr1', 'cr@x.test', 'BCS', 2, '2B')`);
  ctx.exec(`INSERT INTO preset_courses (code, name, credits, theory_credits) VALUES ('CSC241', 'OOP', 4, 3)`);
  return ctx;
}
const crUser = { id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
const ownerUser = { id: 'own1', email: 'owner@x.test', program: 'BCS', semester: 2, section: '2B' };

test('CR slot mirror failure returns 502 mirror_failed, retry via PUT publishes', async () => {
  const { db, exec, one } = crSeed();
  exec(`INSERT INTO routine_terms VALUES ('FA26', 1, 1)`);
  exec(`INSERT INTO routine_sections VALUES ('FA26', 'BCS', 2, 'BCS-2B', '2B', 0)`);
  exec(`INSERT INTO routine_options (id, term, course_code, course_title, credit_hours, section_short, program, semester_no, weekly_slot_count)
        VALUES ('opt1', 'FA26', 'CSC241', 'OOP', '4', 'BCS-2B', 'BCS', 2, 1)`);
  exec(`DROP TABLE routine_option_slots`); // mirror target broken
  const testApp = makeApp();
  const env = { gpa_db: db, ADMIN_EMAILS: 'owner@x.test' };
  currentUser = crUser;
  const slot = { program: 'BCS', semester: 2, section: '2B', courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture', room: '107', teacher: 'T' };
  const res = await req(testApp, env, 'POST', '/api/studenthub/cr/slots', slot);
  assert.equal(res.status, 502);
  const body: any = await res.json();
  assert.equal(body.code, 'mirror_failed');
  assert.ok(body.id, 'id returned for retry');
  assert.equal(one('SELECT COUNT(*) AS n FROM routine_slots').n, 1, 'legacy row saved');

  exec(`CREATE TABLE routine_option_slots (id TEXT PRIMARY KEY, option_id TEXT NOT NULL,
    slot_order INTEGER NOT NULL, day TEXT NOT NULL, from_time TEXT NOT NULL, to_time TEXT NOT NULL,
    slot_type TEXT NOT NULL, room TEXT NOT NULL DEFAULT '', UNIQUE (option_id, slot_order))`);
  const retry = await req(testApp, env, 'PUT', `/api/studenthub/cr/slots/${body.id}`, slot);
  assert.equal(retry.status, 200, await retry.clone().text());
  assert.equal(one('SELECT COUNT(*) AS n FROM routine_option_slots').n, 1, 'mirror published on retry');
});

test('exam move updates program/semester/section and needs rights on both ends', async () => {
  const { db, exec, one } = crSeed();
  exec(`INSERT INTO exam_terms VALUES ('FA26', '', 1, 1)`);
  exec(`INSERT INTO exam_slots VALUES ('FA26', 'BCS', 2, 'BCS-2B', 'CSC241', 'OOP', 'T', '2027-01-08', '08:30', '11:30', '["106"]')`);
  const testApp = makeApp();
  const env = { gpa_db: db, ADMIN_EMAILS: 'owner@x.test' };
  const move = {
    program: 'BCS', semester: 2, section: '2A', courseCode: 'CSC241', date: '2027-01-09',
    start: '08:30', end: '11:30', rooms: ['107'],
    originalProgram: 'BCS', originalSemester: 2, originalSection: '2B',
    originalCourseCode: 'CSC241', originalDate: '2027-01-08',
  };
  currentUser = crUser; // CR of 2B only: destination 2A is not theirs
  assert.equal((await req(testApp, env, 'PUT', '/api/studenthub/cr/exams', move)).status, 403);
  currentUser = ownerUser;
  const res = await req(testApp, env, 'PUT', '/api/studenthub/cr/exams', move);
  assert.equal(res.status, 200, await res.clone().text());
  const row = one('SELECT * FROM exam_slots');
  assert.equal(row.section_short, 'BCS-2A');
  assert.equal(row.date, '2027-01-09');
  // In-place edit without original target fields still works.
  const edit = await req(testApp, env, 'PUT', '/api/studenthub/cr/exams', {
    program: 'BCS', semester: 2, section: '2A', courseCode: 'CSC241', date: '2027-01-09',
    start: '09:00', end: '12:00', rooms: ['108'],
    originalCourseCode: 'CSC241', originalDate: '2027-01-09',
  });
  assert.equal(edit.status, 200, await edit.clone().text());
  assert.equal(one('SELECT start_time FROM exam_slots').start_time, '09:00');
});

test('bulk exception group delete removes own-section rows, spares moved rows', async () => {
  const { db, exec, one } = crSeed();
  const insert = (id: string, section: string) => exec(
    `INSERT INTO class_exceptions (id, program, semester, section, slot_id, course_code, day,
       start_time, end_time, type, start_date, group_id, scope, created_by)
     VALUES ('${id}', 'BCS', 2, '${section}', 'slot-${id}', 'CSC241', 'Mon', '08:30', '10:00',
       'cancelled', '2026-12-21', 'grp1', 'whole-day', 'cr1')`);
  insert('ex-b', '2B');
  insert('ex-a', '2A'); // moved row retaining the group id
  const testApp = makeApp();
  const env = { gpa_db: db, ADMIN_EMAILS: 'owner@x.test' };
  currentUser = crUser;
  const scoped = await req(testApp, env, 'DELETE', '/api/studenthub/cr/class-exceptions/bulk/grp1');
  assert.equal(scoped.status, 200);
  assert.equal((await scoped.json() as any).deleted, 1, 'only the own-section row');
  assert.equal(one('SELECT COUNT(*) AS n FROM class_exceptions').n, 1, 'moved row spared');
  currentUser = ownerUser;
  const ok = await req(testApp, env, 'DELETE', '/api/studenthub/cr/class-exceptions/bulk/grp1');
  assert.equal(ok.status, 200);
  assert.equal((await ok.json() as any).deleted, 1);
});

// --- 5. Concurrent upserts + preference merge ----------------------

test('guest sync: foreign ids conflict with 409, clean sync is idempotent', async () => {
  const { db, exec, one } = sqliteDb();
  exec(`INSERT INTO users (id, name, roll, email, created_at) VALUES
    ('me', 'Me', 'R1', 'me@x.test', 1), ('other', 'Other', 'R2', 'o@x.test', 1)`);
  exec(`INSERT INTO semesters VALUES ('sem-x', 'other', 'Fall', 0)`);
  const testApp = makeApp();
  const env = { gpa_db: db, ADMIN_EMAILS: '' };
  currentUser = { id: 'me', email: 'me@x.test' };
  const payload = (semId: string) => ({
    semesters: [{ id: semId, name: 'Fall', sort_order: 0 }],
    courses: [{
      id: 'crs-1', semester_id: semId, code: 'CSC241', name: 'OOP', credits: 4,
      has_lab: true, theory_credits: 3, lab_credits: 1,
      scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 }, lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } },
    }],
    marks: [{ id: 'mk-1', course_id: 'crs-1', part: 'theory', kind: 'quiz', label: null, obtained: 8, max: 10, sort_order: 0 }],
    previousSemesters: [],
  });
  const conflict = await req(testApp, env, 'POST', '/api/sync-guest', payload('sem-x'));
  assert.equal(conflict.status, 409);
  const conflictBody: any = await conflict.json();
  assert.equal(conflictBody.code, 'guest_sync_conflict');
  assert.deepEqual(conflictBody.conflicts.semesters, ['sem-x']);
  assert.equal(one("SELECT COUNT(*) AS n FROM courses WHERE user_id = 'me'").n, 0, 'nothing attached to other student');
  assert.equal(one("SELECT COUNT(*) AS n FROM marks").n, 0);

  const ok = await req(testApp, env, 'POST', '/api/sync-guest', payload('sem-me'));
  assert.equal(ok.status, 200, await ok.clone().text());
  const again = await req(testApp, env, 'POST', '/api/sync-guest', payload('sem-me'));
  assert.equal(again.status, 200, 're-sync idempotent');
  assert.equal(one("SELECT COUNT(*) AS n FROM courses WHERE user_id = 'me'").n, 1);
  assert.equal(one("SELECT COUNT(*) AS n FROM marks WHERE user_id = 'me'").n, 1);
});

test('study plan upsert: other account gets 409, race loser touches nothing', async () => {
  const { db, exec, one } = sqliteDb();
  exec(`INSERT INTO users (id, name, roll, email, created_at) VALUES
    ('me', 'Me', 'R1', 'me@x.test', 1), ('other', 'Other', 'R2', 'o@x.test', 1)`);
  const plan = (name: string) => ({
    id: 'plan-x', name, targetDate: null, courseCode: null, topicsPerDay: 2,
    restDays: [], revisionBufferDays: 0, tags: [], archived: false,
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    items: [{ id: 'i1', title: 'Topic', sortOrder: 0, scheduledDate: null, done: false, doneAt: null }],
  });
  const testApp = makeApp();
  const env = { gpa_db: db, ADMIN_EMAILS: '' };

  // Race: the other account first-writes the same id between our
  // ownership check and our batch. The guarded upsert must lose
  // cleanly without wiping their items.
  let raced = false;
  const racyDb = {
    ...db,
    batch: async (stmts: any[]) => {
      if (!raced) {
        raced = true;
        exec(`INSERT INTO study_plans (id, user_id, name, created_at, updated_at)
              VALUES ('plan-x', 'other', 'Theirs', '2026-12-01', '2026-12-01')`);
        exec(`INSERT INTO study_plan_items (id, plan_id, title) VALUES ('i1', 'plan-x', 'Their topic')`);
      }
      return db.batch(stmts);
    },
  };
  currentUser = { id: 'me', email: 'me@x.test' };
  const lost = await req(testApp, { ...env, gpa_db: racyDb }, 'PUT', '/api/studenthub/study-plans/plan-x', plan('Mine'));
  assert.equal(lost.status, 409);
  assert.equal((await lost.json() as any).code, 'plan_conflict');
  assert.equal(one("SELECT name FROM study_plans WHERE id = 'plan-x'").name, 'Theirs');
  assert.equal(one("SELECT title FROM study_plan_items WHERE plan_id = 'plan-x'").title, 'Their topic');

  // Settled other-owned plan: same 409 shape.
  const settled = await req(testApp, env, 'PUT', '/api/studenthub/study-plans/plan-x', plan('Mine'));
  assert.equal(settled.status, 409);
  // Owner update still works.
  currentUser = { id: 'other', email: 'o@x.test' };
  const own = await req(testApp, env, 'PUT', '/api/studenthub/study-plans/plan-x', plan('Theirs v2'));
  assert.equal(own.status, 200, await own.clone().text());
  assert.equal(one("SELECT name FROM study_plans WHERE id = 'plan-x'").name, 'Theirs v2');
});

test('preferences: concurrent patches merge without losing keys, version advances', async () => {
  const { db, exec, one } = sqliteDb();
  exec(`INSERT INTO users (id, name, roll, email, created_at) VALUES ('me', 'Me', 'R1', 'me@x.test', 1)`);
  const testApp = makeApp();
  const env = { gpa_db: db, ADMIN_EMAILS: '' };
  currentUser = { id: 'me', email: 'me@x.test' };
  const patches = [
    { theme: 'glass' }, { mode: 'dark' }, { onboardingSeen: true },
    { taskGroups: ['Study'] }, { taskOrder: [3, 1] },
  ];
  const responses = await Promise.all(patches.map((patch) =>
    req(testApp, env, 'PUT', '/api/user/preferences', { preferences: patch })));
  for (const res of responses) assert.equal(res.status, 200, await res.clone().text());
  const stored = JSON.parse(one("SELECT prefs_json FROM user_preferences WHERE user_id = 'me'").prefs_json);
  assert.deepEqual(stored, {
    theme: 'glass', mode: 'dark', onboardingSeen: true, taskGroups: ['Study'], taskOrder: [3, 1],
  });
  assert.equal(one("SELECT version FROM user_preferences WHERE user_id = 'me'").version, 5);
  const got = await req(testApp, env, 'GET', '/api/user/preferences');
  const gotBody: any = await got.json();
  assert.equal(gotBody.version, 5);
  assert.equal(gotBody.preferences.theme, 'glass');
});
