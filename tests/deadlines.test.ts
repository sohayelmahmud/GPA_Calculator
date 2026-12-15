import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDeadlineDates, calendarDeadlinesOnDate, deadlineTag, homeEntries, isNext24Hours, isPastDeadlineDate, ownTaskKind } from '../src/shared/deadlines.ts';

const now = new Date(2026, 11, 14, 16, 0); // 14 Dec 2026 4pm local
const at = (day: number, hour = 23, minute = 59) => new Date(2026, 11, day, hour, minute).toISOString();

test('marked deadline stays until its date passes, then leaves', () => {
  const tasks = [
    { scope: 'section' as const, dueAt: at(15), done: true },
    { scope: 'section' as const, dueAt: at(13), done: false },
    { scope: 'section' as const, dueAt: at(14, 9, 0), done: true },
  ];
  const { next24, upcoming } = homeEntries(tasks, now);
  assert.equal(next24.length, 1); // today 9am marked, still in place
  assert.equal(upcoming.length, 1);
  assert.equal(isPastDeadlineDate(at(14, 9, 0), now), false);
  assert.equal(isPastDeadlineDate(at(13), now), true);
});

test('calendar keeps past deadlines; home still drops them', () => {
  const tasks = [
    { scope: 'section' as const, dueAt: at(13, 10, 0), done: true },
    { scope: 'section' as const, dueAt: at(13, 9, 0), done: false },
    { scope: 'personal' as const, dueAt: at(13, 8, 0), done: false },
    { scope: 'section' as const, dueAt: at(15), done: false },
  ];
  const past = calendarDeadlinesOnDate(tasks, '2026-12-13');
  assert.equal(past.length, 2); // section only, past included
  assert.deepEqual(past.map((t) => t.done), [false, true]); // due order, state kept
  assert.deepEqual([...calendarDeadlineDates(tasks)].sort(), ['2026-12-13', '2026-12-15']);
  const { next24, upcoming } = homeEntries(tasks, now);
  assert.equal(next24.length + upcoming.length, 1); // past never on Home
});

test('next 24 hours boundary', () => {
  assert.equal(isNext24Hours(at(15, 15, 59), now), true);
  assert.equal(isNext24Hours(at(15, 16, 1), now), false);
  assert.equal(isNext24Hours(at(13, 23, 59), now), false);
});

test('home shows only CR section deadlines, never own tasks', () => {
  const tasks = [
    { scope: 'personal' as const, kind: 'study', dueAt: at(15, 10, 0), done: false },
    { scope: 'personal' as const, kind: 'personal', dueAt: at(15, 10, 0), done: false },
    { scope: 'section' as const, dueAt: at(20), done: false },
  ];
  const { next24, upcoming } = homeEntries(tasks, now);
  assert.equal(next24.length, 0);
  assert.equal(upcoming.length, 1);
  assert.equal(ownTaskKind(tasks[1]), 'personal');
});

test('chip tag is the CR tag, none when untagged', () => {
  const base = { scope: 'section' as const, dueAt: at(15), done: false };
  assert.equal(deadlineTag({ ...base, tags: [{ title: 'Quiz', color: '#f00', group: 'Academic' }] }), 'Quiz');
  assert.equal(deadlineTag({ ...base, tag: 'Assignment' }), 'Assignment');
  assert.equal(deadlineTag({ ...base, tags: [{ title: 'Viva', color: '#00f', group: 'Academic' }] }), 'Viva');
  assert.equal(deadlineTag({ ...base, tags: [], tag: '' }), undefined);
  assert.equal(deadlineTag({ ...base }), undefined);
});

import { Hono } from 'hono';
import { taskRoutes } from '../src/worker/routes/tasks.ts';

function fakeDb() {
  const state = {
    crs: [{ user_id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' }] as any[],
    deadlines: [{
      id: 5, scope: 'section', kind: null, program: 'BCS', semester: 2, section: '2B',
      title: 'EW Assignment 4', tag: 'Assignment', tag_color: '#dc2626', tags_json: '[]',
      course_code: 'HUM120', slot_ids_json: null, due_at: '2026-12-15T18:59:00.000Z',
      place: 'Portal', created_by: 'cr1', done: 0,
    }] as any[],
    inserts: [] as any[],
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => null,
    all: async () => {
      if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }] };
      if (sql.includes('FROM cr_permissions')) {
        return { results: state.crs.filter((r) => r.user_id === args[0] || r.email.toLowerCase() === String(args[1]).toLowerCase()) };
      }
      if (sql.includes('FROM tasks t')) return { results: state.deadlines };
      return { results: [] };
    },
    run: async () => {
      if (sql.startsWith('INSERT INTO tasks')) state.inserts.push(args);
      return { meta: { last_row_id: 42 } };
    },
  });
  return { db: { prepare: (sql: string) => stmt(sql), batch: async () => [] }, state };
}
function appFor(user: any) {
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', user); await next(); });
  app.route('/', taskRoutes);
  return app;
}
const env = (db: any) => ({ gpa_db: db, ADMIN_EMAILS: 'owner@x.test' });

test('own task kind persists; legacy section row reads as deadline', async () => {
  const { db, state } = fakeDb();
  const student = { id: 'u1', email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B' };
  const created = await appFor(student).request('/api/studenthub/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: 'personal', kind: 'study', title: 'Revise DS', tags: [], dueAt: '2026-12-20T00:00:00.000Z' }),
  }, env(db));
  assert.equal(created.status, 201, await created.clone().text());
  assert.equal((await created.json() as any).task.kind, 'study');
  assert.equal(state.inserts[0][1], 'study');

  const cr = { id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
  const list = await appFor(cr).request('/api/studenthub/cr/deadlines?program=BCS&semester=2&section=2B', {}, env(db));
  assert.equal(list.status, 200, await list.clone().text());
  const body = await list.json() as any;
  assert.equal(body.tasks[0].title, 'EW Assignment 4');
  assert.equal(body.tasks[0].kind, 'deadline');

  const forbidden = await appFor(student).request('/api/studenthub/cr/deadlines?program=BCS&semester=2&section=2B', {}, env(db));
  assert.equal(forbidden.status, 403);
});
