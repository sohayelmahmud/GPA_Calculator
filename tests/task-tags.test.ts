import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { taskRoutes } from '../src/worker/routes/tasks.ts';

// Minimal in-memory D1 stand-in covering the statements the tag
// routes (and CR lookup) issue.
function fakeDb() {
  const state = {
    tags: [
      { id: 1, scope: 'personal', program: null, semester: null, section: null, title: 'Gym', color: '#2563eb', created_by: 'u1', base_title: null, deleted: 0 },
      { id: 2, scope: 'section', program: 'BCS', semester: 2, section: '2B', title: 'Project', color: '#dc2626', created_by: 'cr1', base_title: null, deleted: 0 },
    ] as any[],
    crs: [{ user_id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' }] as any[],
    tasks: [
      { id: 9, scope: 'personal', program: null, semester: null, section: null, title: 'Old', created_by: 'u1' },
    ] as any[],
    nextTagId: 100,
    nextTaskId: 50,
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM task_tags WHERE id=?')) return state.tags.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM tasks WHERE id=?')) return state.tasks.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('t.client_id=?')) {
        const t = state.tasks.find((x) => x.created_by === args[1] && x.client_id === args[2]);
        return t ? { ...t, done: 0, done_at: null } : null;
      }
      return null;
    },
    all: async () => {
      if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }] };
      if (sql.includes('FROM cr_permissions')) {
        return { results: state.crs.filter((r) => r.user_id === args[0] || (r.email && r.email.toLowerCase() === String(args[1]).toLowerCase())) };
      }
      return { results: [] };
    },
    run: async () => {
      let changes = 1;
      if (sql.startsWith('INSERT INTO tasks')) {
        const cols = sql.match(/\(([^)]+)\)/)![1].split(',').map((x) => x.trim());
        const row: any = { id: state.nextTaskId };
        cols.forEach((col, i) => { row[col] = args[i]; });
        if (row.client_id && state.tasks.some((t) => t.created_by === row.created_by && t.client_id === row.client_id)) {
          changes = 0; // ON CONFLICT (created_by, client_id) DO NOTHING
        } else {
          state.tasks.push(row);
          state.nextTaskId += 1;
        }
        return { meta: { changes, last_row_id: row.id } };
      } else if (sql.startsWith('UPDATE task_tags SET title=')) {
        const t = state.tags.find((x) => x.id === args[2]); if (t) { t.title = args[0]; t.color = args[1]; t.deleted = 0; }
      } else if (sql.startsWith('UPDATE task_tags SET deleted=1')) {
        const t = state.tags.find((x) => x.id === args[0]); if (t) t.deleted = 1;
      } else if (sql.startsWith('DELETE FROM task_tags')) {
        state.tags = state.tags.filter((x) => x.id !== args[0]);
      } else if (sql.startsWith('INSERT INTO task_tags')) {
        state.tags.push({ id: state.nextTagId++, scope: args[0], program: args[1], semester: args[2], section: args[3], title: args[4], color: args[5], created_by: args[6], base_title: args[7], deleted: args[8] ?? 0 });
      } else if (sql.startsWith('UPDATE tasks SET title=')) {
        const t = state.tasks.find((x) => x.id === args[args.length - 1]); if (t) t.title = args[0];
      }
      return { meta: { changes, last_row_id: state.nextTagId - 1 } };
    },
  });
  const db = {
    prepare: (sql: string) => stmt(sql),
    batch: async (stmts: any[]) => { for (const s of stmts) await s.run(); return []; },
  };
  return { db, state };
}

function appFor(user: any) {
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', user); await next(); });
  app.route('/', taskRoutes);
  return app;
}
const env = (db: any) => ({ gpa_db: db, ADMIN_EMAILS: 'owner@x.test' });
const req = (app: any, db: any, method: string, body: any, path = '/api/studenthub/tasks/tags') =>
  app.request(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, env(db));

const student = { id: 'u1', email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B' };
const cr = { id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
const owner = { id: 'own1', email: 'owner@x.test', program: 'BCS', semester: 2, section: '2B' };
const other = { id: 'u2', email: 'u2@x.test', program: 'BCS', semester: 2, section: '2B' };

test('personal tag edit and delete reach the tag handler', async () => {
  const { db, state } = fakeDb();
  const app = appFor(student);
  const edit = await req(app, db, 'PUT', { id: 1, scope: 'personal', title: 'Workout', color: '#059669' });
  assert.equal(edit.status, 200, await edit.text());
  assert.equal(state.tags.find((t) => t.id === 1)?.title, 'Workout');
  const del = await req(app, db, 'DELETE', { id: 1, scope: 'personal', title: 'Workout', color: '#059669' });
  assert.equal(del.status, 200, await del.text());
  assert.equal(state.tags.some((t) => t.id === 1), false);
});

test('section tag: CR can edit, normal student cannot, owner can delete', async () => {
  const { db, state } = fakeDb();
  const edit = await req(appFor(cr), db, 'PUT', { id: 2, scope: 'section', title: 'Final Project', color: '#7c3aed', program: 'BCS', semester: 2, section: '2B' });
  assert.equal(edit.status, 200, await edit.text());
  assert.equal(state.tags.find((t) => t.id === 2)?.title, 'Final Project');

  const forbidden = await req(appFor(other), db, 'PUT', { id: 2, scope: 'section', title: 'Hacked', color: '#7c3aed', program: 'BCS', semester: 2, section: '2B' });
  assert.equal(forbidden.status, 403);
  const forbiddenDel = await req(appFor(other), db, 'DELETE', { id: 2, scope: 'section', title: 'Final Project', color: '#7c3aed', program: 'BCS', semester: 2, section: '2B' });
  assert.equal(forbiddenDel.status, 403);

  const del = await req(appFor(owner), db, 'DELETE', { id: 2, scope: 'section', title: 'Final Project', color: '#7c3aed', program: 'BCS', semester: 2, section: '2B' });
  assert.equal(del.status, 200, await del.text());
  assert.equal(state.tags.some((t) => t.id === 2), false);
});

test('built-in academic tag rename/delete via baseTitle override', async () => {
  const { db, state } = fakeDb();
  const app = appFor(owner);
  const edit = await req(app, db, 'PUT', { scope: 'section', title: 'Quizzz', color: '#2563eb', baseTitle: 'Quiz', program: 'BCS', semester: 2, section: '2B' });
  assert.equal(edit.status, 200, await edit.text());
  const row = state.tags.find((t) => t.base_title === 'Quiz');
  assert.equal(row?.title, 'Quizzz');
  const del = await req(app, db, 'DELETE', { id: row.id, scope: 'section', title: 'Quizzz', color: '#2563eb', baseTitle: 'Quiz', program: 'BCS', semester: 2, section: '2B' });
  assert.equal(del.status, 200, await del.text());
  assert.equal(state.tags.find((t) => t.id === row.id)?.deleted, 1);
});

test('numeric task edit still routes to the task handler', async () => {
  const { db, state } = fakeDb();
  const res = await req(appFor(student), db, 'PUT',
    { scope: 'personal', title: 'New', tags: [], dueAt: '2026-12-20T00:00:00.000Z' },
    '/api/studenthub/tasks/9');
  assert.equal(res.status, 200, await res.text());
  assert.equal(state.tasks[0].title, 'New');
});

test('task create with clientId is idempotent across offline replay', async () => {
  const { db, state } = fakeDb();
  const app = appFor(student);
  const body = {
    scope: 'personal', title: 'Revise DS', dueAt: '2026-12-30T10:00:00.000Z',
    clientId: 'queue-op-abc123',
  };
  const first = await req(app, db, 'POST', body, '/api/studenthub/tasks');
  assert.equal(first.status, 201, await first.clone().text());
  const firstData = await first.json();
  // Replay after a lost response: same clientId, no duplicate.
  const replay = await req(app, db, 'POST', body, '/api/studenthub/tasks');
  assert.equal(replay.status, 200, await replay.clone().text());
  const replayData = await replay.json();
  assert.equal(replayData.deduped, true);
  assert.equal(replayData.id, firstData.id);
  assert.equal(replayData.task.title, 'Revise DS');
  assert.equal(state.tasks.filter((t: any) => t.client_id === 'queue-op-abc123').length, 1);

  // The same clientId under another account is a different task.
  const otherApp = appFor(other);
  const otherRes = await req(otherApp, db, 'POST', body, '/api/studenthub/tasks');
  assert.equal(otherRes.status, 201, await otherRes.clone().text());
  assert.notEqual((await otherRes.json()).id, firstData.id);

  // Malformed clientId is rejected rather than silently ignored.
  const bad = await req(app, db, 'POST', { ...body, clientId: 'x' }, '/api/studenthub/tasks');
  assert.equal(bad.status, 400);
});
