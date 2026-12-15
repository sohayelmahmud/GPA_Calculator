import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { requireAuth } from '../src/worker/middleware/auth.ts';
import { authRoutes } from '../src/worker/routes/auth.ts';
import { taskRoutes } from '../src/worker/routes/tasks.ts';
import { crRoutes } from '../src/worker/routes/cr.ts';
import { examRoutes } from '../src/worker/routes/exams.ts';
import { paperRoutes } from '../src/worker/routes/papers.ts';
import { mcpRoutes, setMcpDispatcher } from '../src/worker/routes/mcp.ts';
import { hashMcpToken } from '../src/worker/mcpTokens.ts';
import { parseMcpScopes } from '../src/shared/mcpScopes.ts';

// MCP: token scopes gate tools, CR appointment still gates CR
// writes, revoked/expired tokens die, and a token alone cannot
// call the REST API from outside.

const USERS: Record<string, any> = {
  cr1: { id: 'cr1', name: 'CR', roll: null, email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B', password_hash: null },
  u1: { id: 'u1', name: 'Stu', roll: null, email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B', password_hash: null },
  own1: { id: 'own1', name: 'Owner', roll: null, email: 'owner@x.test', program: 'BCS', semester: 2, section: '2B', password_hash: null },
};

function fakeDb() {
  const state = {
    tokens: [] as any[],
    crs: [{ user_id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' }] as any[],
    tasks: [
      { id: 11, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2B', title: 'Quiz 4', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: null, slot_ids_json: null, due_at: '2026-12-20T00:00:00.000Z', place: null, created_by: 'cr1', done: 0 },
      { id: 12, scope: 'personal', kind: 'study', program: null, semester: null, section: null, title: 'Revise DS', tag: '', tag_color: '#16336d', tags_json: '[]', course_code: null, slot_ids_json: null, due_at: '2026-12-21T00:00:00.000Z', place: null, created_by: 'cr1', done: 0 },
    ] as any[],
    slots: [] as any[],
    exams: [] as any[],
    makeups: [] as any[],
    nextTaskId: 100,
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM sessions')) {
        const user = USERS[String(args[0]).replace('sess-', '')];
        return user ? { ...user, expires_at: Date.now() + 86_400_000 } : null;
      }
      if (sql.includes('FROM mcp_tokens t JOIN users')) {
        const token = state.tokens.find((t) => t.token_hash === args[0]);
        if (!token) return null;
        const user = USERS[token.user_id];
        return { token_id: token.id, scopes_json: token.scopes_json, expires_at: token.expires_at, revoked_at: token.revoked_at, ...user };
      }
      if (sql.includes('COUNT(*) AS n FROM mcp_tokens')) {
        return { n: state.tokens.filter((t) => t.user_id === args[0] && !t.revoked_at).length };
      }
      if (sql.includes('FROM mcp_tokens WHERE id = ? AND user_id')) {
        return state.tokens.find((t) => t.id === args[0] && t.user_id === args[1]) ?? null;
      }
      if (sql.includes('FROM mcp_tokens WHERE id')) return state.tokens.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM preset_courses')) return { code: 'CSC241', name: 'Object Oriented Programming', credits: 4 };
      if (sql.includes('FROM routine_terms')) return null;
      if (sql.includes('FROM exam_terms')) return { name: 'FA26' };
      if (sql.includes('FROM routine_option_slots')) return null;
      if (sql.includes('FROM routine_slots WHERE id')) return state.slots.find((s) => s.id === args[0]) ?? null;
      if (sql.includes('FROM routine_slots')) return state.slots[0] ?? { id: 'known' };
      if (sql.includes('SELECT scope FROM tasks')) return state.tasks.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM tasks WHERE id')) return state.tasks.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM makeup_classes WHERE id')) return state.makeups.find((m) => m.id === args[0]) ?? null;
      if (sql.includes('FROM task_done')) return null;
      return null;
    },
    all: async () => {
      if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }] };
      if (sql.includes('FROM mcp_tokens WHERE user_id')) {
        return { results: state.tokens.filter((t) => t.user_id === args[0]) };
      }
      if (sql.includes('FROM cr_permissions')) {
        return { results: state.crs.filter((r) => r.user_id === args[0] || r.email.toLowerCase() === String(args[1]).toLowerCase()) };
      }
      if (sql.includes('FROM tasks t')) return { results: state.tasks };
      if (sql.includes('FROM exam_slots')) return { results: state.exams };
      if (sql.includes('FROM makeup_classes m')) return { results: state.makeups };
      if (sql.includes('FROM routine_slots s')) return { results: state.slots };
      return { results: [] };
    },
    run: async () => {
      let changes = 1;
      if (sql.startsWith('INSERT INTO mcp_tokens')) {
        state.tokens.push({ id: args[0], user_id: args[1], name: args[2], token_hash: args[3], token_hint: args[4], scopes_json: args[5], expires_at: args[6], created_at: args[7], last_used_at: null, revoked_at: null });
      } else if (sql.includes('SET last_used_at')) {
        const t = state.tokens.find((x) => x.id === args[1]); if (t) t.last_used_at = args[0];
      } else if (sql.includes('SET revoked_at')) {
        const t = state.tokens.find((x) => x.id === args[1] && x.user_id === args[2] && !x.revoked_at);
        if (t) t.revoked_at = args[0]; else changes = 0;
      } else if (sql.startsWith('UPDATE mcp_tokens SET name')) {
        const t = state.tokens.find((x) => x.id === args[3] && x.user_id === args[4]);
        if (t) { t.name = args[0]; t.scopes_json = args[1]; t.expires_at = args[2]; } else changes = 0;
      } else if (sql.startsWith('INSERT INTO tasks')) {
        state.tasks.push({ id: state.nextTaskId, scope: args[0], kind: args[1], program: args[2], semester: args[3], section: args[4], title: args[5], tag: args[6], tag_color: args[7], tags_json: args[8], course_code: args[9], slot_ids_json: args[10], due_at: args[11], place: args[12], created_by: args[13], done: 0 });
        return { meta: { last_row_id: state.nextTaskId++, changes } };
      } else if (sql.startsWith('UPDATE tasks SET')) {
        const t = state.tasks.find((x) => x.id === args[args.length - 1]); if (t) t.title = args[0]; else changes = 0;
      } else if (sql.startsWith('DELETE FROM tasks')) {
        state.tasks = state.tasks.filter((x) => x.id !== args[0]);
      } else if (sql.startsWith('INSERT INTO routine_slots')) {
        state.slots.push({ id: args[0], program: args[1], semester: args[2], section: args[3], course_code: args[4], day_of_week: args[5], start_time: args[6], end_time: args[7], room: args[8], teacher_name: args[9], slot_type: args[10] });
      } else if (sql.startsWith('INSERT INTO exam_slots')) {
        state.exams.push({ term: args[0], program: args[1], semester_no: args[2], section_short: args[3], course_code: args[4], course_title: args[5], teacher: args[6], date: args[7], start_time: args[8], end_time: args[9], rooms_json: args[10] });
      } else if (sql.startsWith('INSERT INTO makeup_classes')) {
        state.makeups.push({ id: args[0], program: args[1], semester: args[2], section: args[3], course_code: args[4], date: args[5], start_time: args[6], end_time: args[7], room: args[8], teacher: args[9], type: args[10], note: args[11] });
      }
      return { meta: { last_row_id: state.nextTaskId - 1, changes } };
    },
  });
  const db = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => { for (const s of stmts) await s.run(); return []; },
  };
  return { db, state };
}

function makeApp() {
  const app = new Hono<any>();
  app.use('/api/*', requireAuth);
  app.route('/', authRoutes);
  app.route('/', taskRoutes);
  app.route('/', crRoutes);
  app.route('/', examRoutes);
  app.route('/', paperRoutes);
  app.route('/', mcpRoutes);
  setMcpDispatcher((request, env) => app.request(request, undefined, env));
  return app;
}
const env = (db: any) => ({ gpa_db: db, ADMIN_EMAILS: 'owner@x.test', ASSETS: { fetch: async () => new Response('spa') } });

async function createToken(app: any, db: any, userId: string, scopes: string[], extra: any = {}) {
  const res = await app.request('/api/user/mcp-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `session_id=sess-${userId}` },
    body: JSON.stringify({ name: 'Assistant', scopes, expiryDays: 90, ...extra }),
  }, env(db));
  assert.equal(res.status, 201, await res.clone().text());
  return res.json() as Promise<any>;
}

async function rpc(app: any, db: any, token: string | null, method: string, params?: any) {
  const res = await app.request('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }, env(db));
  return { status: res.status, body: await res.json().catch(() => null) as any };
}
const callTool = (app: any, db: any, token: string, name: string, args: any = {}) =>
  rpc(app, db, token, 'tools/call', { name, arguments: args });

test('scope validation rejects unknown scopes', () => {
  assert.deepEqual(parseMcpScopes(['tasks:read', 'tasks:read']), ['tasks:read']);
  assert.equal(parseMcpScopes(['theme:read']), null);
  assert.equal(parseMcpScopes('tasks:read'), null);
});

test('token created once, stored hashed, listed without secret', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  assert.match(created.token, /^sh_mcp_[0-9a-f]{64}$/);
  assert.equal(state.tokens[0].token_hash, await hashMcpToken(created.token));
  assert.notEqual(state.tokens[0].token_hash, created.token);

  const list = await app.request('/api/user/mcp-tokens', {
    headers: { Cookie: 'session_id=sess-u1' },
  }, env(db));
  const data = await list.json() as any;
  assert.equal(data.tokens.length, 1);
  assert.equal(data.tokens[0].token, undefined);
  assert.equal(data.tokens[0].token_hash, undefined);
  assert.deepEqual(data.tokens[0].scopes, ['tasks:read']);
});

test('initialize + tools/list only shows scoped tools; no token is 401', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'deadlines:read']);
  const init = await rpc(app, db, token, 'initialize', { protocolVersion: '2025-03-26' });
  assert.equal(init.body.result.serverInfo.name, 'studenthub');
  const list = await rpc(app, db, token, 'tools/list');
  assert.deepEqual(list.body.result.tools.map((t: any) => t.name), ['list_deadlines', 'list_tasks']);
  const anon = await rpc(app, db, null, 'tools/list');
  assert.equal(anon.status, 401);
});

test('read tools filter tasks vs deadlines; write without scope is denied', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', ['tasks:read', 'deadlines:read']);
  const tasks = await callTool(app, db, token, 'list_tasks');
  assert.deepEqual(tasks.body.result.structuredContent.tasks.map((t: any) => t.title), ['Revise DS']);
  const deadlines = await callTool(app, db, token, 'list_deadlines');
  assert.deepEqual(deadlines.body.result.structuredContent.deadlines.map((t: any) => t.title), ['Quiz 4']);
  const denied = await callTool(app, db, token, 'create_task', { title: 'X', dueAt: '2026-12-22T00:00:00Z' });
  assert.equal(denied.body.result.isError, true);
  assert.match(denied.body.result.content[0].text, /tasks:write/);
  const gpa = await callTool(app, db, token, 'get_gpa');
  assert.equal(gpa.body.result.isError, true);
});

test('editing scopes on the same token grants write without a new token', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  const put = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: 'session_id=sess-u1' },
    body: JSON.stringify({ scopes: ['tasks:read', 'tasks:write'] }),
  }, env(db));
  assert.equal(put.status, 200, await put.clone().text());
  const made = await callTool(app, db, created.token, 'create_task', { title: 'New', dueAt: '2026-12-22T00:00:00Z', kind: 'study' });
  assert.equal(made.body.result.isError, undefined, JSON.stringify(made.body));
  assert.equal(made.body.result.structuredContent.task.title, 'New');
});

test('revoked and expired tokens are 401; last used is recorded', async () => {
  const { db, state } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['profile:read']);
  const ok = await callTool(app, db, created.token, 'get_profile');
  assert.equal(ok.body.result.structuredContent.email, 'u1@x.test');
  assert.ok(state.tokens[0].last_used_at > 0);

  state.tokens[0].expires_at = Date.now() - 1000;
  assert.equal((await rpc(app, db, created.token, 'tools/list')).status, 401);

  state.tokens[0].expires_at = Date.now() + 86_400_000;
  const revoke = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'DELETE', headers: { Cookie: 'session_id=sess-u1' },
  }, env(db));
  assert.equal(revoke.status, 200);
  assert.equal((await rpc(app, db, created.token, 'tools/list')).status, 401);
});

test('another user cannot edit or revoke your token', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const created = await createToken(app, db, 'u1', ['tasks:read']);
  const put = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: 'session_id=sess-cr1' },
    body: JSON.stringify({ scopes: ['tasks:write'] }),
  }, env(db));
  assert.equal(put.status, 404);
  const del = await app.request(`/api/user/mcp-tokens/${created.id}`, {
    method: 'DELETE', headers: { Cookie: 'session_id=sess-cr1' },
  }, env(db));
  assert.equal(del.status, 404);
});

test('token alone cannot call the REST API from outside', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read', 'tasks:write']);
  const res = await app.request('/api/studenthub/tasks', {
    headers: { Authorization: `Bearer ${token}` },
  }, env(db));
  assert.equal(res.status, 401);
});

const CR_SCOPES = ['cr:deadlines:write', 'cr:makeup:write', 'cr:timetable:write', 'cr:exams:write'];
const crCalls: Array<[string, any]> = [
  ['cr_create_deadline', { title: 'Quiz 5', dueAt: '2026-12-23T00:00:00Z' }],
  ['cr_create_makeup', { courseCode: 'CSC241', date: '2026-12-23', start: '10:00', end: '11:30', type: 'Lecture' }],
  ['cr_create_timetable_slot', { courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture' }],
  ['cr_create_exam', { courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30', rooms: ['107'] }],
];

test('CR tools: own section succeeds, other section is forbidden', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'cr1', CR_SCOPES);
  for (const [name, args] of crCalls) {
    const own = await callTool(app, db, token, name, { program: 'BCS', semester: 2, section: '2B', ...args });
    assert.equal(own.body.result.isError, undefined, `${name} own: ${JSON.stringify(own.body)}`);
    const other = await callTool(app, db, token, name, { program: 'BCS', semester: 2, section: '2A', ...args });
    assert.equal(other.body.result.isError, true, `${name} other should fail`);
    assert.match(other.body.result.content[0].text, /Forbidden|Only the section CR/);
  }
});

test('CR scope without appointment still cannot write; Owner can write any section', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const student = await createToken(app, db, 'u1', CR_SCOPES);
  const denied = await callTool(app, db, student.token, 'cr_create_deadline',
    { program: 'BCS', semester: 2, section: '2B', title: 'Quiz', dueAt: '2026-12-23T00:00:00Z' });
  assert.equal(denied.body.result.isError, true);

  const owner = await createToken(app, db, 'own1', CR_SCOPES);
  const allowed = await callTool(app, db, owner.token, 'cr_create_deadline',
    { program: 'BCS', semester: 2, section: '2A', title: 'Quiz', dueAt: '2026-12-23T00:00:00Z' });
  assert.equal(allowed.body.result.isError, undefined, JSON.stringify(allowed.body));
});

test('unknown tool and bad expiry are rejected', async () => {
  const { db } = fakeDb();
  const app = makeApp();
  const { token } = await createToken(app, db, 'u1', ['tasks:read']);
  const unknown = await callTool(app, db, token, 'get_theme');
  assert.equal(unknown.body.error.code, -32602);
  const bad = await app.request('/api/user/mcp-tokens', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'session_id=sess-u1' },
    body: JSON.stringify({ name: 'X', scopes: [], expiryDays: 9999 }),
  }, env(db));
  assert.equal(bad.status, 400);
});
