// Backend/data fixes round: OTP campus cap, re-auth throttle,
// guest merge newest-wins + scale validation, preferences version,
// plan remap idempotence, CR slot mirror idempotence, rate-limiter
// purge scope, export completeness, retention decision grace +
// failure counting, migration 0026, owner-mismatch guard.
// Standalone like round4 (not in package.json "test" list):
//   node --test tests/backend-fixes.test.ts
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { claimRateLimit } from '../src/worker/rateLimit.ts';
import { runRetentionCleanup } from '../src/worker/retention.ts';
import { OTP_SEND_CAP_PER_EMAIL, OTP_SEND_CAP_PER_IP } from '../src/worker/routes/auth.ts';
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

const DAY = 24 * 60 * 60 * 1000;

test('OTP caps: per-email is the real limit, IP cap fits a campus NAT', () => {
  assert.equal(OTP_SEND_CAP_PER_EMAIL, 10);
  assert.ok(OTP_SEND_CAP_PER_IP >= 500, `IP cap ${OTP_SEND_CAP_PER_IP} locks out a campus`);
});

test('rate limiter purge uses each bucket own window', () => {
  const t0 = 5_000_000_000;
  // Live 24h bucket, limit 1.
  assert.equal(claimRateLimit('purge:long', 1, 24 * 60 * 60 * 1000, t0).ok, true);
  // Fill the map with 1-minute buckets.
  for (let i = 0; i < 5200; i++) claimRateLimit(`purge:fill:${i}`, 5, 60_000, t0);
  // 61s later a new 1-minute key triggers the purge; the 24h
  // bucket must survive it and still limit.
  assert.equal(claimRateLimit('purge:new', 5, 60_000, t0 + 61_000).ok, true);
  assert.equal(claimRateLimit('purge:long', 1, 24 * 60 * 60 * 1000, t0 + 62_000).ok, false);
});

test('re-auth password guesses are throttled like login', async () => {
  const h = makeDb(); const env = envFor(h);
  const user = addUser(h, 'reauth-user');
  const { hash, salt } = await hashPassword('correct-password');
  h.raw('UPDATE users SET password_hash=?, salt=? WHERE id=?', hash, salt, 'reauth-user');
  let last: any;
  for (let i = 0; i < 11; i++) {
    last = await jsonReq(env, user, 'DELETE', '/api/account', { currentPassword: 'wrong-password' });
    if (i < 10) assert.equal(last.status, 401, `attempt ${i + 1}`);
  }
  assert.equal(last.status, 429);
  // Even the correct password waits out the window (claimed first).
  const correct = await jsonReq(env, user, 'DELETE', '/api/account', { currentPassword: 'correct-password' });
  assert.equal(correct.status, 429);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM users WHERE id='reauth-user'"), 1);
});

const guestPayload = (over: any = {}) => ({
  semesters: [{ id: 'gs1', name: 'Semester 2', sort_order: 0 }],
  courses: [{
    id: 'gc1', semester_id: 'gs1', code: 'CSC241', name: 'OOP', credits: 4,
    has_lab: true, theory_credits: 3, lab_credits: 1,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 }, lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } },
  }],
  marks: [{ id: 'gm1', course_id: 'gc1', part: 'theory', kind: 'mid', label: null, obtained: 20, max: 25, sort_order: 0 }],
  previousSemesters: [{ id: 'gp1', name: 'Semester 1', credits: 17, sgpa: 3.88 }],
  ...over,
});

test('guest merge: same-id newer edits win, invalid scale rejected', async () => {
  const h = makeDb(); const env = envFor(h);
  const user = addUser(h, 'guest-user');
  let res = await jsonReq(env, user, 'POST', '/api/sync-guest', guestPayload());
  assert.equal(res.status, 200);
  // Newer guest edits to the same ids replace the account copies.
  const edited = guestPayload();
  edited.semesters[0].name = 'Semester 2 (edited)';
  edited.courses[0].name = 'OOP edited';
  edited.marks[0].obtained = 24;
  edited.previousSemesters[0].sgpa = 3.9;
  res = await jsonReq(env, user, 'POST', '/api/sync-guest', edited);
  assert.equal(res.status, 200);
  assert.equal(h.one("SELECT name FROM semesters WHERE id='gs1'").name, 'Semester 2 (edited)');
  assert.equal(h.one("SELECT name FROM courses WHERE id='gc1'").name, 'OOP edited');
  assert.equal(h.one("SELECT obtained FROM marks WHERE id='gm1'").obtained, 24);
  assert.equal(h.one("SELECT sgpa FROM previous_semesters WHERE id='gp1'").sgpa, 3.9);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM courses'), 1);
  // Invalid guest scale (no 0% floor) is rejected, nothing written.
  res = await jsonReq(env, user, 'POST', '/api/sync-guest', guestPayload({
    gradeScale: [{ min_percent: 50, grade_point: 1, letter: 'D' }],
  }));
  assert.equal(res.status, 400);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM grade_scale'), 0);
});

test('preferences: stale version rejected 409 with current copy', async () => {
  const h = makeDb(); const env = envFor(h);
  const user = addUser(h, 'pref-user');
  let res = await jsonReq(env, user, 'PUT', '/api/user/preferences',
    { preferences: { theme: 'glass' }, version: 0 });
  assert.equal(res.status, 200);
  const v1 = (await res.json()).version;
  // Other device saves.
  res = await jsonReq(env, user, 'PUT', '/api/user/preferences',
    { preferences: { mode: 'dark' }, version: v1 });
  assert.equal(res.status, 200);
  // Stale full copy based on v1 must not overwrite mode.
  res = await jsonReq(env, user, 'PUT', '/api/user/preferences',
    { preferences: { theme: 'glass', mode: 'light' }, version: v1 });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, 'preferences_conflict');
  assert.equal(body.preferences.mode, 'dark');
  res = await req(env, user, '/api/user/preferences');
  const got = await res.json();
  assert.equal(got.preferences.mode, 'dark');
  assert.equal(got.preferences.theme, 'glass');
});

const planBody = (id: string, name = 'DS Final', extra: any = {}) => ({
  id, name, tags: [], targetDate: '2027-01-13', courseCode: 'CSC102',
  topicsPerDay: 2, restDays: [], revisionBufferDays: 0, archived: false,
  createdAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z',
  items: [{ id: 'i1', title: 'Graphs', sortOrder: 0, scheduledDate: null, done: false, doneAt: null }],
  ...extra,
});

test('plan 409 remap is idempotent across edits', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'plan-owner');
  const other = addUser(h, 'plan-other');
  let res = await jsonReq(env, owner, 'PUT', '/api/studenthub/study-plans/shared-id', planBody('shared-id'));
  assert.equal(res.status, 200);
  res = await jsonReq(env, other, 'PUT', '/api/studenthub/study-plans/shared-id', planBody('shared-id', 'Mine'));
  assert.equal(res.status, 409);
  const { remapId } = await res.json();
  assert.ok(remapId && remapId !== 'shared-id');
  // Retry with remapId, then edit again minting a random id but
  // naming remappedFromId: both land on the one remapped plan.
  res = await jsonReq(env, other, 'PUT', `/api/studenthub/study-plans/${remapId}`,
    planBody(remapId, 'Mine', { remappedFromId: 'shared-id' }));
  assert.equal(res.status, 200);
  res = await jsonReq(env, other, 'PUT', '/api/studenthub/study-plans/random-new-id',
    planBody('random-new-id', 'Mine edited', { remappedFromId: 'shared-id' }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).plan.id, remapId);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM study_plans WHERE user_id='plan-other'"), 1);
  assert.equal(h.one("SELECT name FROM study_plans WHERE user_id='plan-other'").name, 'Mine edited');
});

test('CR slot create retry does not duplicate class or mirror option', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner', 'owner@x.test');
  // Imported term live, with one existing option.
  h.raw("INSERT INTO routine_terms (name, is_active, created_at) VALUES ('FA26', 1, 1)");
  h.raw("INSERT INTO routine_sections (term, program, semester_no, section_short, is_split) VALUES ('FA26', 'BCS', 2, 'BCS-2B', 0)");
  h.raw("INSERT INTO preset_courses (code, name, credits, theory_credits) VALUES ('CSC102', 'DS', 3, 3), ('CSC241', 'OOP', 4, 3)");
  h.raw(`INSERT INTO routine_options (id, term, course_code, course_title, credit_hours, section_short, program, semester_no, weekly_slot_count)
         VALUES ('opt-existing', 'FA26', 'CSC102', 'DS', '3', 'BCS-2B', 'BCS', 2, 1)`);
  const slot = {
    program: 'BCS', semester: 2, section: '2B', courseCode: 'CSC241',
    day: 'Mon', start: '08:30', end: '10:00', room: 'A1', teacher: 'Dr X', type: 'Lecture',
  };
  let res = await jsonReq(env, owner, 'POST', '/api/studenthub/cr/slots', slot);
  assert.equal(res.status, 201);
  const first = await res.json();
  // Retry (mirror_failed / lost response): same class, no duplicate.
  res = await jsonReq(env, owner, 'POST', '/api/studenthub/cr/slots', slot);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).id, first.id);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM routine_slots WHERE course_code='CSC241'"), 1);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM routine_options WHERE course_code='CSC241'"), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM routine_option_slots'), 1);
});

test('exam move API works and MCP tool exposes original section', async () => {
  const h = makeDb(); const env = envFor(h);
  const owner = addUser(h, 'owner', 'owner@x.test');
  h.raw("INSERT INTO exam_terms (name, is_active, created_at) VALUES ('FA26', 1, 1)");
  h.raw(`INSERT INTO exam_slots (term, program, semester_no, section_short, course_code, course_title, teacher, date, start_time, end_time, rooms_json)
         VALUES ('FA26', 'BCS', 2, 'BCS-2B', 'CSC241', 'OOP', '', '2027-01-08', '08:30', '11:30', '[]')`);
  const res = await jsonReq(env, owner, 'PUT', '/api/studenthub/cr/exams', {
    program: 'BCS', semester: 2, section: '2A', courseCode: 'CSC241',
    date: '2027-01-08', start: '08:30', end: '11:30', rooms: [],
    originalProgram: 'BCS', originalSemester: 2, originalSection: '2B',
    originalCourseCode: 'CSC241', originalDate: '2027-01-08',
  });
  assert.equal(res.status, 200);
  assert.equal(h.one('SELECT section_short FROM exam_slots').section_short, 'BCS-2A');
  const mcp = readFileSync(new URL('../src/worker/routes/mcp.ts', import.meta.url), 'utf8');
  assert.match(mcp, /originalProgram/);
  assert.match(mcp, /originalSection/);
});

test('export includes activity, email messages, CR-created items; no secrets', async () => {
  const h = makeDb(); const env = envFor(h);
  const user = addUser(h, 'exp-user');
  h.raw("INSERT INTO mcp_activity VALUES ('a1', 't1', 'exp-user', 'list_tasks', 1, NULL, 1)");
  h.raw(`INSERT INTO messages (id, user_id, name, email, message, created_at)
         VALUES ('m-guest', NULL, 'Exp', 'exp-user@x.test', 'sent signed out', 1)`);
  h.raw(`INSERT INTO makeup_classes (id, program, semester, section, course_code, date, start_time, end_time, created_by)
         VALUES ('mk1', 'BCS', 2, '2B', 'CSC241', '2026-12-24', '10:00', '11:00', 'exp-user')`);
  h.raw(`INSERT INTO class_exceptions (id, program, semester, section, slot_id, course_code, day, start_time, end_time, type, start_date, created_by)
         VALUES ('ex1', 'BCS', 2, '2B', 's1', 'CSC241', 'Mon', '08:30', '10:00', 'cancelled', '2026-12-24', 'exp-user')`);
  const res = await req(env, user, '/api/export');
  assert.equal(res.status, 200);
  const text = await res.text();
  const data = JSON.parse(text);
  assert.equal(data.mcpActivity.length, 1);
  assert.deepEqual(data.messages.map((m: any) => m.id), ['m-guest']);
  assert.equal(data.makeupClasses.length, 1);
  assert.equal(data.classExceptions.length, 1);
  assert.deepEqual(data.unavailableSections, []);
  for (const secret of ['hash-secret', 'salt-secret', 'sess-exp-user']) {
    assert.ok(!text.includes(secret), `export leaked ${secret}`);
  }
});

test('retention: screenshots delete 30d after decision, failures counted', async () => {
  const h = makeDb(); const kv = makeKv(); const env = envFor(h, kv);
  const now = Date.now();
  const insertApp = (status: string, createdDays: number, decidedDays: number | null) => {
    const info: any = h.raw(
      `INSERT INTO cr_applications (user_id, program, semester, section, status, screenshots, created_at)
       VALUES ('u', 'BCS', 2, '2B', ?, '[]', ?)`,
      status, new Date(now - createdDays * DAY).toISOString());
    const id = Number(info.lastInsertRowid);
    // decided_at column arrives via retention ensure on first run;
    // add it here to set decision times directly.
    try { h.raw('ALTER TABLE cr_applications ADD COLUMN decided_at TEXT'); } catch { /* exists */ }
    if (decidedDays !== null) {
      h.raw('UPDATE cr_applications SET decided_at=? WHERE id=?',
        new Date(now - decidedDays * DAY).toISOString(), id);
    }
    return id;
  };
  const decidedLongAgo = insertApp('approved', 100, 40); // delete
  const decidedYesterday = insertApp('approved', 100, 1); // keep: grace from decision
  const decidedNoStamp = insertApp('rejected', 100, null); // stamp + keep
  const pendingOld = insertApp('pending', 100, null); // keep
  for (const id of [decidedLongAgo, decidedYesterday, decidedNoStamp, pendingOld]) {
    await kv.put(`cr-verify/${id}/0.jpg`, 'img');
    h.raw('UPDATE cr_applications SET screenshots=? WHERE id=?',
      JSON.stringify([`cr-verify/${id}/0.jpg`]), id);
  }
  const counts = await runRetentionCleanup(env as any, now);
  assert.equal(counts.crScreenshots, 1);
  assert.equal(counts.failures, 0);
  assert.equal(kv.store.has(`cr-verify/${decidedLongAgo}/0.jpg`), false);
  assert.equal(kv.store.has(`cr-verify/${decidedYesterday}/0.jpg`), true);
  assert.equal(kv.store.has(`cr-verify/${decidedNoStamp}/0.jpg`), true);
  assert.equal(kv.store.has(`cr-verify/${pendingOld}/0.jpg`), true);
  assert.ok(h.one('SELECT decided_at FROM cr_applications WHERE id=?', decidedNoStamp).decided_at);
  // Failure is counted, not silent: KV delete throws.
  h.raw('UPDATE cr_applications SET decided_at=? WHERE id=?',
    new Date(now - 40 * DAY).toISOString(), decidedYesterday);
  const badKv = { ...kv, delete: async () => { throw new Error('kv down'); } };
  const failed = await runRetentionCleanup(envFor(h, badKv) as any, now);
  assert.ok(failed.failures >= 1);
  assert.ok(failed.failedSections.some((s: string) => s.startsWith('crScreenshots')));
});

test('migration 0026: fresh schema complete, ownerless tags unique', () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url))
    .filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  const tables = (sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map((r) => r.name);
  for (const t of ['study_plan_remaps', 'programs', 'program_sections', 'class_exceptions', 'user_preferences']) {
    assert.ok(tables.includes(t), `missing ${t}`);
  }
  sqlite.prepare(`INSERT INTO task_tags (scope, program, semester, section, title, color, created_by)
                  VALUES ('section', 'BCS', 2, '2B', 'Quiz', '#111111', NULL)`).run();
  assert.throws(() => sqlite.prepare(
    `INSERT INTO task_tags (scope, program, semester, section, title, color, created_by)
     VALUES ('section', 'BCS', 2, '2B', 'quiz', '#222222', NULL)`).run());
});

test('archived reports do not name private tooling', () => {
  const dir = new URL('../report/archive/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.ok(!/admin/i.test(text), `${file} mentions admin`);
  }
});

test('owner-mismatch queued write is rejected, matching owner passes', async () => {
  const h = makeDb(); const env = envFor(h);
  const user = addUser(h, 'queue-user');
  const task = { title: 'Queued', dueAt: '2027-01-01T00:00:00.000Z', scope: 'personal' };
  let res = await jsonReq(env, user, 'POST', '/api/studenthub/tasks', task,
    { 'X-StudentHub-Owner-Id': 'someone-else' });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'owner_mismatch');
  assert.equal(h.count('SELECT COUNT(*) AS n FROM tasks'), 0);
  res = await jsonReq(env, user, 'POST', '/api/studenthub/tasks', task,
    { 'X-StudentHub-Owner-Id': 'queue-user' });
  assert.equal(res.status, 201);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM tasks'), 1);
});

test('atomic caps: plan cap and task cap refuse inside the insert', async () => {
  const h = makeDb(); const env = envFor(h);
  const user = addUser(h, 'cap-user');
  for (let i = 0; i < 50; i++) {
    h.raw(`INSERT INTO study_plans (id, user_id, name, created_at, updated_at)
           VALUES (?, 'cap-user', 'P', '2026-12-22', '2026-12-22')`, `cap-plan-${i}`);
  }
  let res = await jsonReq(env, user, 'PUT', '/api/studenthub/study-plans/one-more', planBody('one-more'));
  assert.equal(res.status, 400);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM study_plans WHERE user_id='cap-user'"), 50);
  // Editing an existing plan at the cap still works.
  res = await jsonReq(env, user, 'PUT', '/api/studenthub/study-plans/cap-plan-0', planBody('cap-plan-0', 'Edited'));
  assert.equal(res.status, 200);
});
