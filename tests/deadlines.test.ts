import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarDeadlineDates, crDeadlineGroups, calendarDeadlinesOnDate, deadlineTag, homeEntries, homeTaskEntries, isNext24Hours, isPastDeadlineDate, movedDueAt, ownTaskKind } from '../src/shared/deadlines.ts';

// Campus dates are PKT (Round 2): build instants from PKT wall clock
// (UTC+5, no DST) so tests pass in any runner timezone.
const now = new Date(Date.UTC(2026, 11, 14, 16 - 5, 0)); // 14 Dec 2026 4pm PKT
const at = (day: number, hour = 23, minute = 59) => new Date(Date.UTC(2026, 11, day, hour - 5, minute)).toISOString();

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

test('home next24: all visible, marked sink last', () => {
  const tasks = [
    { scope: 'section' as const, dueAt: at(14, 18, 0), done: true, title: 'marked-early' },
    { scope: 'section' as const, dueAt: at(14, 20, 0), done: false, title: 'pending-late' },
    { scope: 'section' as const, dueAt: at(14, 17, 0), done: false, title: 'pending-early' },
    { scope: 'section' as const, dueAt: at(15, 9, 0), done: true, title: 'marked-late' },
  ] as any[];
  const { next24 } = homeEntries(tasks, now);
  assert.deepEqual(next24.map((t) => t.title),
    ['pending-early', 'pending-late', 'marked-early', 'marked-late']);
});

test('home upcoming: marked inside top5 shown last, beyond top5 hidden short', () => {
  const mk = (day: number, done: boolean, title: string) =>
    ({ scope: 'section' as const, dueAt: at(day), done, title }) as any;
  // 4 pending + 1 marked earliest: marked sinks to 5th, still shown.
  const inside = homeEntries([
    mk(16, true, 'marked'), mk(17, false, 'p1'), mk(18, false, 'p2'),
    mk(19, false, 'p3'), mk(20, false, 'p4'),
  ], now).upcoming;
  assert.deepEqual(inside.slice(0, 5).map((t: any) => t.title),
    ['p1', 'p2', 'p3', 'p4', 'marked']);
  // 5 pending + 1 marked earliest: marked sinks to 6th, hidden in
  // the short top 5, present last when expanded (full list).
  const beyond = homeEntries([
    mk(16, true, 'marked'), mk(17, false, 'p1'), mk(18, false, 'p2'),
    mk(19, false, 'p3'), mk(20, false, 'p4'), mk(21, false, 'p5'),
  ], now).upcoming;
  assert.deepEqual(beyond.slice(0, 5).map((t: any) => t.title),
    ['p1', 'p2', 'p3', 'p4', 'p5']);
  assert.equal(beyond[beyond.length - 1].title, 'marked');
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
    updates: [] as any[],
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => (sql.startsWith('SELECT * FROM tasks WHERE id=?') ? state.deadlines[0] ?? null : null),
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
      if (sql.startsWith('UPDATE tasks SET')) state.updates.push(args);
      return { meta: { last_row_id: 42, changes: 1 } };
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

test('own task groups: overdue/today/today-done/upcoming/done', async () => {
  const { ownTaskGroups } = await import('../src/shared/deadlines.ts');
  const t = (id: number, dueDay: number, done = false, doneDay?: number) => ({
    id, scope: 'personal' as const, dueAt: at(dueDay, 18), done,
    doneAt: doneDay ? at(doneDay, 10) : null,
  });
  const g = ownTaskGroups([
    t(1, 13),            // overdue
    t(2, 14),            // today pending
    t(3, 14, true, 14),  // marked today -> bottom of Today
    t(4, 12, true, 14),  // scheduled day passed -> Done collapse, even marked today
    t(5, 15),            // upcoming
    t(6, 13, true, 13),  // done yesterday -> Done collapse
    t(7, 14, true),      // legacy no doneAt, due today -> today-done
    t(8, 15, true, 14),  // tomorrow's task marked done today -> stays tomorrow, faded bottom
    t(9, 16, true, 14),  // day after, also done early
    t(10, 16),           // day after pending -> above its done task
  ], now);
  assert.deepEqual(g.overdue.map((x) => x.id), [1]);
  assert.deepEqual(g.today.map((x) => x.id), [2]);
  assert.deepEqual(g.todayDone.map((x) => x.id).sort(), [3, 7]);
  assert.deepEqual(g.upcoming.map((x) => x.id), [5, 8, 10, 9]); // done at bottom of its own day
  assert.deepEqual(g.done.map((x) => x.id).sort(), [4, 6]);
  // Next day: scheduled day passed -> Done collapse; unfinished
  // today -> Overdue; tomorrow's early-done task is now today-done.
  const next = ownTaskGroups([t(2, 14), t(3, 14, true, 14), t(8, 15, true, 14)], new Date(2026, 11, 15, 9, 0));
  assert.deepEqual(next.overdue.map((x) => x.id), [2]);
  assert.deepEqual(next.done.map((x) => x.id), [3]);
  assert.deepEqual(next.todayDone.map((x) => x.id), [8]);
  assert.equal(next.upcoming.length, 0);
});

test('task groups: slug mapping is backward compatible', async () => {
  const { ownTaskKind: kind, taskGroupSlug, taskGroupName } = await import('../src/shared/deadlines.ts');
  assert.equal(taskGroupSlug('Study'), 'study');
  assert.equal(taskGroupSlug('My Work!'), 'my-work');
  assert.equal(taskGroupName('study'), 'Study');
  assert.equal(kind({ scope: 'personal', dueAt: at(14), done: false, kind: 'study' }), 'study');
  assert.equal(kind({ scope: 'personal', dueAt: at(14), done: false, kind: 'my-work' }), 'my-work');
  assert.equal(kind({ scope: 'personal', dueAt: at(14), done: false }), 'personal');
  assert.equal(kind({ scope: 'personal', dueAt: at(14), done: false, kind: 'deadline' }), 'personal');
  assert.equal(kind({ scope: 'personal', dueAt: at(14), done: false, kind: 'BAD KIND!' }), 'personal');
});

test('taskGroups preference validates and round-trips', async () => {
  const { validatePreferences, parseStoredPreferences } = await import('../src/shared/preferences.ts');
  assert.deepEqual(validatePreferences({ taskGroups: ['Study', 'Work', 'study'] })?.taskGroups, ['Study', 'Work']);
  assert.equal(validatePreferences({ taskGroups: ['Personal'] }), null);
  assert.equal(validatePreferences({ taskGroups: 'Study' }), null);
  assert.deepEqual(parseStoredPreferences(JSON.stringify({ taskGroups: ['Study'] })).taskGroups, ['Study']);
});

test('task order: manual order wins, unlisted fall back to due', async () => {
  const { ownTaskGroups } = await import('../src/shared/deadlines.ts');
  const t = (id: number, hour: number) => ({ id, scope: 'personal' as const, dueAt: at(14, hour), done: false, doneAt: null });
  const g = ownTaskGroups([t(1, 9), t(2, 10), t(3, 11), t(4, 8)], now, [3, 1]);
  assert.deepEqual(g.today.map((x) => x.id), [3, 1, 4, 2]);
});

test('taskOrder preference validates and round-trips', async () => {
  const { validatePreferences, parseStoredPreferences } = await import('../src/shared/preferences.ts');
  assert.deepEqual(validatePreferences({ taskOrder: [3, 1, 3] })?.taskOrder, [3, 1]);
  assert.equal(validatePreferences({ taskOrder: [0] }), null);
  assert.equal(validatePreferences({ taskOrder: 'x' }), null);
  assert.deepEqual(parseStoredPreferences(JSON.stringify({ taskOrder: [2] })).taskOrder, [2]);
});

test('CR deadlines: upcoming on top, past collapsed most-recent first', () => {
  const tasks = [
    { scope: 'section' as const, dueAt: at(12), done: false },
    { scope: 'section' as const, dueAt: at(17), done: false },
    { scope: 'section' as const, dueAt: at(13), done: true },
    { scope: 'section' as const, dueAt: at(14, 9, 0), done: false },
    { scope: 'section' as const, dueAt: at(15), done: false },
  ];
  const { upcoming, past } = crDeadlineGroups(tasks, now);
  assert.deepEqual(upcoming.map((t) => t.dueAt), [at(14, 9, 0), at(15), at(17)]);
  assert.deepEqual(past.map((t) => t.dueAt), [at(13), at(12)]);
});

test('move keeps time of day, changes only the day', () => {
  const moved = movedDueAt(new Date(2026, 11, 16, 18, 30).toISOString(), '2026-12-20'); // own-task move is local-time
  const d = new Date(moved!);
  assert.equal(d.getDate(), 20);
  assert.equal(d.getHours(), 18);
  assert.equal(d.getMinutes(), 30);
  assert.equal(movedDueAt('junk', '2026-12-20'), undefined);
  assert.equal(movedDueAt(at(16), 'junk'), undefined);
});

test('task settings: defaults overdue/done on, home/calendar/swipes off', async () => {
  const { DEFAULT_TASK_SETTINGS, resolveTaskSettings, validatePreferences, parseStoredPreferences } =
    await import('../src/shared/preferences.ts');
  assert.deepEqual(DEFAULT_TASK_SETTINGS, {
    defaultList: 'personal', showOverdue: true, showDone: true,
    showOnHome: false, homeUpcomingCount: 5, showOnCalendar: false, swipeLeft: 'none', swipeRight: 'none',
  });
  assert.equal(resolveTaskSettings(null).swipeLeft, 'none');
  assert.equal(resolveTaskSettings({ swipeRight: 'move' }).swipeRight, 'move');
  assert.equal(resolveTaskSettings({ swipeRight: 'move' }).showOverdue, true);
  const prefs = validatePreferences({ taskSettings: { defaultList: 'study', showOnHome: true, swipeLeft: 'delete', swipeRight: 'tomorrow', junk: 1 } });
  assert.deepEqual(prefs?.taskSettings, { defaultList: 'study', showOnHome: true, swipeLeft: 'delete', swipeRight: 'tomorrow' });
  // Personal is constant (21 Dec 2026): a stored custom default resolves to Personal.
  assert.equal(resolveTaskSettings(prefs?.taskSettings).defaultList, 'personal');
  assert.equal(validatePreferences({ taskSettings: { swipeLeft: 'fling' } }), null);
  assert.equal(validatePreferences({ taskSettings: { showDone: 'yes' } }), null);
  assert.equal(validatePreferences({ taskSettings: { defaultList: 'deadline' } }), null);
  assert.equal(validatePreferences({ taskSettings: { homeUpcomingCount: 0 } })?.taskSettings?.homeUpcomingCount, 0);
  assert.equal(validatePreferences({ taskSettings: { homeUpcomingCount: 7 } }), null);
  assert.deepEqual(
    parseStoredPreferences('{"taskSettings":{"showOnCalendar":true}}').taskSettings,
    { showOnCalendar: true },
  );
});

test('home/calendar: deadlines and own tasks in separate sections', () => {
  const tasks = [
    { scope: 'section' as const, dueAt: at(15), done: false },
    { scope: 'personal' as const, dueAt: at(14, 10, 0), done: false },
    { scope: 'personal' as const, dueAt: at(14, 11, 0), done: true },
    { scope: 'personal' as const, dueAt: at(13, 10, 0), done: false },
    { scope: 'personal' as const, dueAt: at(17, 10, 0), done: false },
    { scope: 'personal' as const, dueAt: at(18, 10, 0), done: false },
    { scope: 'personal' as const, dueAt: at(19, 10, 0), done: false },
  ];
  // Deadlines card never mixes own tasks in.
  const deadlines = homeEntries(tasks, now);
  assert.equal(deadlines.next24.length + deadlines.upcoming.length, 1);
  // Tasks card: today always (pending only, overdue off),
  // upcoming capped by picker count, 0 = Off.
  assert.equal(homeTaskEntries(tasks, now, 5).today.length, 1);
  assert.equal(homeTaskEntries(tasks, now, 5).upcoming.length, 3);
  assert.equal(homeTaskEntries(tasks, now, 3).upcoming.length, 3);
  assert.equal(homeTaskEntries(tasks, now, 0).upcoming.length, 0);
  assert.equal(homeTaskEntries(tasks, now, 0).today.length, 1);
  // Calendar sections split the same way.
  assert.equal(calendarDeadlinesOnDate(tasks, '2026-12-15').length, 1);
  assert.equal(calendarDeadlinesOnDate(tasks.filter((t) => t.scope === 'personal'), '2026-12-14', true).length, 2);
  assert.deepEqual([...calendarDeadlineDates(tasks)].sort(), ['2026-12-15']);
  assert.deepEqual([...calendarDeadlineDates(tasks, true)].sort(), ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-17', '2026-12-18', '2026-12-19']);
});

test('round2: empty slot list never hides a section deadline; slotWarning surfaces', async () => {
  const { db, state } = fakeDb();
  const student = { id: 'u1', email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B' };
  // Stored [] (no routine slots matched at create/edit time): the
  // ordinary section student must still see it, flagged slotWarning.
  state.deadlines[0].slot_ids_json = '[]';
  let body = await (await appFor(student).request('/api/studenthub/tasks', {}, env(db))).json() as any;
  assert.equal(body.tasks.length, 1);
  assert.equal(body.tasks[0].slotWarning, true);
  // Legacy null: visible as before, also flagged (slots unknown).
  state.deadlines[0].slot_ids_json = null;
  body = await (await appFor(student).request('/api/studenthub/tasks', {}, env(db))).json() as any;
  assert.equal(body.tasks.length, 1);
  assert.equal(body.tasks[0].slotWarning, true);
  // Known slots that are not the student's: still narrowed away.
  state.deadlines[0].slot_ids_json = '["slot-x"]';
  body = await (await appFor(student).request('/api/studenthub/tasks', {}, env(db))).json() as any;
  assert.equal(body.tasks.length, 0);
  body = await (await appFor(student).request('/api/studenthub/tasks?slotIds=slot-x', {}, env(db))).json() as any;
  assert.equal(body.tasks.length, 1);
  assert.equal(body.tasks[0].slotWarning, false);
});

test('round2: CR create/edit with no matching slots stores null, warns, stays visible', async () => {
  const { db, state } = fakeDb();
  const cr = { id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
  const created = await appFor(cr).request('/api/studenthub/tasks', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: 'section', program: 'BCS', semester: 2, section: '2B', title: 'DS Assignment', tags: [], courseCode: 'CSC102', dueAt: '2026-12-22T18:59:00.000Z' }),
  }, env(db));
  assert.equal(created.status, 201, await created.clone().text());
  const createdBody = await created.json() as any;
  assert.equal(createdBody.task.slotWarning, true);
  assert.equal(state.inserts[0][10], null); // slot_ids_json: null, never '[]'

  // Editing a legacy visible deadline must not hide it either.
  state.deadlines[0].slot_ids_json = null;
  const edited = await appFor(cr).request('/api/studenthub/tasks/5', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: 'section', program: 'BCS', semester: 2, section: '2B', title: 'EW Assignment 4 (edited)', tags: [], courseCode: 'HUM120', dueAt: '2026-12-15T18:59:00.000Z' }),
  }, env(db));
  assert.equal(edited.status, 200, await edited.clone().text());
  assert.equal((await edited.json() as any).slotWarning, true);
  assert.equal(state.updates[0][5], null); // slot_ids_json stays null
});
