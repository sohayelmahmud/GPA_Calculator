import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { crRoutes } from '../src/worker/routes/cr.ts';
import { taskRoutes } from '../src/worker/routes/tasks.ts';

// Route-level CR authorization: a CR appointed to BCS-2B only must
// get 403 on every write to BCS-2A (deadlines, timetable slots,
// exams, makeup), succeed on 2B; a normal student gets 403
// everywhere; the Owner (ADMIN_EMAILS) succeeds anywhere.
// Permission is tied to the appointment, not the profile section.

function fakeDb() {
  const state = {
    crs: [{ user_id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' }] as any[],
    tasks: [
      { id: 11, scope: 'section', program: 'BCS', semester: 2, section: '2A', title: 'A deadline', created_by: 'someone' },
      { id: 12, scope: 'section', program: 'BCS', semester: 2, section: '2B', title: 'B deadline', created_by: 'someone' },
    ] as any[],
    slots: [
      { id: 'slot-a', program: 'BCS', semester: 2, section: '2A', course_code: 'CSC241', day_of_week: 'Mon', start_time: '08:30', end_time: '10:00', room: '107', teacher_name: 'T', slot_type: 'Lecture' },
      { id: 'slot-b', program: 'BCS', semester: 2, section: '2B', course_code: 'CSC241', day_of_week: 'Mon', start_time: '08:30', end_time: '10:00', room: '107', teacher_name: 'T', slot_type: 'Lecture' },
    ] as any[],
    exams: [
      { term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2A', course_code: 'CSC241', course_title: 'OOP', teacher: 'T', date: '2027-01-08', start_time: '08:30', end_time: '11:30', rooms_json: '["106"]' },
      { term: 'FA26', program: 'BCS', semester_no: 2, section_short: 'BCS-2B', course_code: 'CSC241', course_title: 'OOP', teacher: 'T', date: '2027-01-08', start_time: '08:30', end_time: '11:30', rooms_json: '["106"]' },
    ] as any[],
    makeups: [
      { id: 'mk-a', program: 'BCS', semester: 2, section: '2A', course_code: 'CSC241', date: '2026-12-20', start_time: '10:00', end_time: '11:30', room: '107', teacher: 'T', type: 'Lecture', note: '' },
      { id: 'mk-b', program: 'BCS', semester: 2, section: '2B', course_code: 'CSC241', date: '2026-12-20', start_time: '10:00', end_time: '11:30', room: '107', teacher: 'T', type: 'Lecture', note: '' },
    ] as any[],
    exceptions: [
      { id: 'ex-a', program: 'BCS', semester: 2, section: '2A', slot_id: 'slot-a', course_code: 'CSC241', day: 'Mon', start_time: '08:30', end_time: '10:00', type: 'cancelled', start_date: '2026-12-21', end_date: '2026-12-21', permanent: 0, note: '', link: '' },
      { id: 'ex-b', program: 'BCS', semester: 2, section: '2B', slot_id: 'slot-b', course_code: 'CSC241', day: 'Mon', start_time: '08:30', end_time: '10:00', type: 'cancelled', start_date: '2026-12-21', end_date: '2026-12-21', permanent: 0, note: '', link: '' },
      { id: 'ex-ga', program: 'BCS', semester: 2, section: '2A', slot_id: 'slot-a', course_code: 'CSC241', day: 'Mon', start_time: '08:30', end_time: '10:00', type: 'cancelled', start_date: '2026-12-28', end_date: '2026-12-28', permanent: 0, note: '', link: '', group_id: 'grp-a', scope: 'whole-day' },
      { id: 'ex-gb', program: 'BCS', semester: 2, section: '2B', slot_id: 'slot-b', course_code: 'CSC241', day: 'Mon', start_time: '08:30', end_time: '10:00', type: 'cancelled', start_date: '2026-12-28', end_date: '2026-12-28', permanent: 0, note: '', link: '', group_id: 'grp-b', scope: 'whole-day' },
    ] as any[],
    nextTaskId: 100,
  };
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => {
      if (sql.includes('FROM cr_permissions')) return null;
      if (sql.includes('FROM preset_courses')) return { code: 'CSC241', name: 'Object Oriented Programming', credits: 4 };
      if (sql.includes('FROM routine_terms')) return null; // legacy mode, no mirror
      if (sql.includes('FROM exam_terms')) return { name: 'FA26' };
      if (sql.includes('FROM routine_option_slots')) return null;
      if (sql.includes('COALESCE(UPPER(section)')) {
        // Idempotent-create dedupe lookup: id or exact tuple.
        return state.slots.find((s) => s.id === args[0]
          || (s.program === args[1] && s.semester === args[2] && s.section === args[3]
            && s.course_code === args[4] && s.day_of_week === args[5]
            && s.start_time === args[6] && s.end_time === args[7]
            && s.slot_type === args[8] && s.room === args[9] && s.teacher_name === args[10])) ?? null;
      }
      if (sql.includes('FROM routine_slots WHERE id')) return state.slots.find((s) => s.id === args[0]) ?? null;
      if (sql.includes('FROM routine_slots')) return state.slots[0] ?? null;
      if (sql.includes('FROM tasks WHERE id')) return state.tasks.find((t) => t.id === args[0]) ?? null;
      if (sql.includes('FROM makeup_classes WHERE id')) return state.makeups.find((m) => m.id === args[0]) ?? null;
      if (sql.includes('FROM class_exceptions WHERE group_id')) return state.exceptions.find((e) => e.group_id === args[0]) ?? null;
      if (sql.includes('FROM class_exceptions WHERE id')) return state.exceptions.find((e) => e.id === args[0]) ?? null;
      return null;
    },
    all: async () => {
      if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }, { name: 'group_id' }, { name: 'scope' }] };
      if (sql.includes('FROM cr_permissions')) {
        return { results: state.crs.filter((r) => r.user_id === args[0] || (r.email && r.email.toLowerCase() === String(args[1]).toLowerCase())) };
      }
      if (sql.includes('FROM routine_slots')) {
        return { results: state.slots.filter((r) => r.program === args[0] && r.semester === args[1]
          && args.slice(2).includes(r.section)) };
      }
      if (sql.includes('FROM class_exceptions WHERE group_id')) {
        return { results: state.exceptions.filter((r) => r.group_id === args[0]) };
      }
      if (sql.includes('FROM class_exceptions')) {
        return { results: state.exceptions.filter((r) => r.program === args[0] && r.semester === args[1]) };
      }
      return { results: [] };
    },
    run: async () => {
      let changes = 1;
      if (sql.startsWith('INSERT INTO tasks')) {
        state.tasks.push({ id: state.nextTaskId, scope: args[0], program: args[2], semester: args[3], section: args[4], title: args[5], created_by: args[13] });
        return { meta: { last_row_id: state.nextTaskId++, changes } };
      } else if (sql.startsWith('UPDATE tasks SET')) {
        const t = state.tasks.find((x) => x.id === args[args.length - 1]); if (t) t.title = args[0]; else changes = 0;
      } else if (sql.startsWith('DELETE FROM tasks')) {
        state.tasks = state.tasks.filter((x) => x.id !== args[0]);
      } else if (sql.startsWith('INSERT INTO routine_slots')) {
        state.slots.push({ id: args[0], program: args[1], semester: args[2], section: args[3], course_code: args[4] });
      } else if (sql.startsWith('UPDATE routine_slots')) {
        const s = state.slots.find((x) => x.id === args[args.length - 1]); if (s) s.section = args[2]; else changes = 0;
      } else if (sql.startsWith('DELETE FROM routine_slots')) {
        state.slots = state.slots.filter((x) => x.id !== args[0]);
      } else if (sql.startsWith('INSERT INTO exam_slots')) {
        const row = { term: args[0], program: args[1], semester_no: args[2], section_short: args[3], course_code: args[4], course_title: args[5], teacher: args[6], date: args[7], start_time: args[8], end_time: args[9], rooms_json: args[10] };
        const i = state.exams.findIndex((e) => e.term === row.term && e.section_short === row.section_short && e.course_code === row.course_code && e.date === row.date);
        if (i >= 0) state.exams[i] = row; else state.exams.push(row);
      } else if (sql.startsWith('UPDATE exam_slots')) {
        const e = state.exams.find((x) => x.term === args[10] && x.program === args[11] && x.semester_no === args[12] && x.section_short === args[13] && x.course_code === args[14] && x.date === args[15]);
        if (e) { e.program = args[0]; e.semester_no = args[1]; e.section_short = args[2]; e.course_code = args[3]; e.date = args[6]; } else changes = 0;
      } else if (sql.startsWith('DELETE FROM exam_slots')) {
        const before = state.exams.length;
        state.exams = state.exams.filter((x) => !(x.term === args[0] && x.section_short === args[1] && x.course_code === args[2] && x.date === args[3]));
        changes = before - state.exams.length;
      } else if (sql.startsWith('INSERT INTO makeup_classes')) {
        state.makeups.push({ id: args[0], program: args[1], semester: args[2], section: args[3], course_code: args[4], date: args[5] });
      } else if (sql.startsWith('UPDATE makeup_classes')) {
        const m = state.makeups.find((x) => x.id === args[args.length - 1]); if (m) m.section = args[2]; else changes = 0;
      } else if (sql.startsWith('DELETE FROM makeup_classes')) {
        state.makeups = state.makeups.filter((x) => x.id !== args[0]);
      } else if (sql.startsWith('INSERT INTO class_exceptions')) {
        state.exceptions.push({ id: args[0], program: args[1], semester: args[2], section: args[3], slot_id: args[4], course_code: args[5], day: args[6], start_time: args[7], end_time: args[8], type: args[9], start_date: args[10], end_date: args[11], permanent: args[12], note: args[13], link: args[14], group_id: args[15], scope: args[16] });
      } else if (sql.startsWith('UPDATE class_exceptions')) {
        const e = state.exceptions.find((x) => x.id === args[args.length - 1]); if (e) e.section = args[2]; else changes = 0;
      } else if (sql.startsWith('DELETE FROM class_exceptions WHERE group_id')) {
        const before = state.exceptions.length;
        state.exceptions = state.exceptions.filter((x) => x.group_id !== args[0]);
        changes = before - state.exceptions.length;
      } else if (sql.startsWith('DELETE FROM class_exceptions')) {
        state.exceptions = state.exceptions.filter((x) => x.id !== args[0] && x.slot_id !== args[0]);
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

function appFor(user: any) {
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', user); await next(); });
  app.route('/', crRoutes);
  app.route('/', taskRoutes);
  return app;
}
const env = (db: any) => ({ gpa_db: db, ADMIN_EMAILS: 'owner@x.test' });
const req = (app: any, db: any, method: string, path: string, body?: any) =>
  app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, env(db));

const cr = { id: 'cr1', email: 'cr@x.test', program: 'BCS', semester: 2, section: '2B' };
const student = { id: 'u1', email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B' };
const owner = { id: 'own1', email: 'owner@x.test', program: 'BCS', semester: 2, section: '2B' };

// Each op is parameterized by target section ('2A' other / '2B' own).
const target = (section: string) => ({ program: 'BCS', semester: 2, section });
const ops: Array<{ name: string; ok: number; run: (app: any, db: any, section: string) => Promise<Response> }> = [
  {
    name: 'deadline create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/tasks',
      { scope: 'section', ...target(s), title: 'Quiz 5', dueAt: '2026-12-20T00:00:00.000Z', tags: [] }),
  },
  {
    name: 'deadline edit', ok: 200,
    run: (app, db, s) => req(app, db, 'PUT', `/api/studenthub/tasks/${s === '2A' ? 11 : 12}`,
      { ...target(s), title: 'Edited', dueAt: '2026-12-21T00:00:00.000Z', tags: [] }),
  },
  {
    name: 'deadline delete', ok: 200,
    run: (app, db, s) => req(app, db, 'DELETE', `/api/studenthub/tasks/${s === '2A' ? 11 : 12}`),
  },
  {
    name: 'timetable slot create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/cr/slots',
      { ...target(s), courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture', room: '107', teacher: 'T' }),
  },
  {
    name: 'timetable slot edit', ok: 200,
    run: (app, db, s) => req(app, db, 'PUT', `/api/studenthub/cr/slots/slot-${s === '2A' ? 'a' : 'b'}`,
      { ...target(s), courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture', room: '108', teacher: 'T' }),
  },
  {
    name: 'timetable slot delete', ok: 200,
    run: (app, db, s) => req(app, db, 'DELETE', `/api/studenthub/cr/slots/slot-${s === '2A' ? 'a' : 'b'}`),
  },
  {
    name: 'exam create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/cr/exams',
      { ...target(s), courseCode: 'CSC102', date: '2027-01-13', start: '08:30', end: '11:30', rooms: ['107'], teacher: 'T' }),
  },
  {
    name: 'exam edit', ok: 200,
    run: (app, db, s) => req(app, db, 'PUT', '/api/studenthub/cr/exams',
      { ...target(s), courseCode: 'CSC241', date: '2027-01-08', start: '09:00', end: '12:00', rooms: ['106'], teacher: 'T', originalCourseCode: 'CSC241', originalDate: '2027-01-08' }),
  },
  {
    name: 'exam delete', ok: 200,
    run: (app, db, s) => req(app, db, 'DELETE', '/api/studenthub/cr/exams',
      { ...target(s), courseCode: 'CSC241', date: '2027-01-08' }),
  },
  {
    name: 'makeup create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/cr/makeup',
      { ...target(s), courseCode: 'CSC241', date: '2026-12-22', start: '10:00', end: '11:30', type: 'Lecture', room: '107', teacher: 'T' }),
  },
  {
    name: 'makeup edit', ok: 200,
    run: (app, db, s) => req(app, db, 'PUT', `/api/studenthub/cr/makeup/mk-${s === '2A' ? 'a' : 'b'}`,
      { ...target(s), courseCode: 'CSC241', date: '2026-12-23', start: '10:00', end: '11:30', type: 'Lab', room: 'CL-8', teacher: 'T' }),
  },
  {
    name: 'makeup delete', ok: 200,
    run: (app, db, s) => req(app, db, 'DELETE', `/api/studenthub/cr/makeup/mk-${s === '2A' ? 'a' : 'b'}`),
  },
  {
    name: 'class change create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/cr/class-exceptions',
      { ...target(s), slotId: `slot-${s === '2A' ? 'a' : 'b'}`, courseCode: 'CSC241', day: 'Mon', start: '08:30', end: '10:00', type: 'online', startDate: '2026-12-21', endDate: '2026-12-21', note: '', link: '' }),
  },
  {
    name: 'class change edit', ok: 200,
    run: (app, db, s) => req(app, db, 'PUT', `/api/studenthub/cr/class-exceptions/ex-${s === '2A' ? 'a' : 'b'}`,
      { ...target(s), slotId: `slot-${s === '2A' ? 'a' : 'b'}`, courseCode: 'CSC241', day: 'Mon', start: '08:30', end: '10:00', type: 'off', startDate: '2026-12-21', permanent: true, note: '', link: '' }),
  },
  {
    name: 'whole-day bulk create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/cr/class-exceptions/bulk',
      { ...target(s), scope: 'whole-day', type: 'cancelled', startDate: '2026-12-21', note: 'Closed', link: '' }),
  },
  {
    name: 'classes-off bulk create', ok: 201,
    run: (app, db, s) => req(app, db, 'POST', '/api/studenthub/cr/class-exceptions/bulk',
      { ...target(s), scope: 'classes-off', type: 'off', startDate: '2027-01-20', endDate: '2027-02-01', permanent: false, note: 'Break', link: '' }),
  },
  {
    name: 'bulk group delete', ok: 200,
    run: (app, db, s) => req(app, db, 'DELETE', `/api/studenthub/cr/class-exceptions/bulk/grp-${s === '2A' ? 'a' : 'b'}`),
  },
  {
    name: 'class change delete', ok: 200,
    run: (app, db, s) => req(app, db, 'DELETE', `/api/studenthub/cr/class-exceptions/ex-${s === '2A' ? 'a' : 'b'}`),
  },
];

for (const op of ops) {
  test(`CR of BCS-2B: ${op.name} on BCS-2A is 403, on own 2B succeeds`, async () => {
    const other = fakeDb();
    const forbidden = await op.run(appFor(cr), other.db, '2A');
    assert.equal(forbidden.status, 403, `${op.name} on 2A: ${await forbidden.text()}`);

    const own = fakeDb();
    const allowed = await op.run(appFor(cr), own.db, '2B');
    assert.equal(allowed.status, op.ok, `${op.name} on 2B: ${await allowed.text()}`);
  });

  test(`normal student: ${op.name} is 403 even on own section`, async () => {
    const { db } = fakeDb();
    const res = await op.run(appFor(student), db, '2B');
    assert.equal(res.status, 403, `${op.name}: ${await res.text()}`);
  });

  test(`Owner: ${op.name} succeeds on any section (2A)`, async () => {
    const { db } = fakeDb();
    const res = await op.run(appFor(owner), db, '2A');
    assert.equal(res.status, op.ok, `${op.name}: ${await res.text()}`);
  });
}

test('profile-hopping does not grant rights: CR profile in 2A, appointed 2B only', async () => {
  const hopper = { ...cr, section: '2A' };
  const a = fakeDb();
  const forbidden = await ops[0].run(appFor(hopper), a.db, '2A');
  assert.equal(forbidden.status, 403, await forbidden.text());
  const b = fakeDb();
  const allowed = await ops[0].run(appFor(hopper), b.db, '2B');
  assert.equal(allowed.status, 201, await allowed.text());
});

test('moving own deadline/slot/makeup into another section is 403', async () => {
  // Deadline: edit 2B row but destination 2A.
  const d = fakeDb();
  const deadline = await req(appFor(cr), d.db, 'PUT', '/api/studenthub/tasks/12',
    { ...target('2A'), title: 'Moved', dueAt: '2026-12-21T00:00:00.000Z', tags: [] });
  assert.equal(deadline.status, 403, await deadline.text());

  const s = fakeDb();
  const slot = await req(appFor(cr), s.db, 'PUT', '/api/studenthub/cr/slots/slot-b',
    { ...target('2A'), courseCode: 'CSC241', day: 'Tue', start: '08:30', end: '10:00', type: 'Lecture', room: '107', teacher: 'T' });
  assert.equal(slot.status, 403, await slot.text());

  const m = fakeDb();
  const makeup = await req(appFor(cr), m.db, 'PUT', '/api/studenthub/cr/makeup/mk-b',
    { ...target('2A'), courseCode: 'CSC241', date: '2026-12-23', start: '10:00', end: '11:30', type: 'Lecture', room: '107', teacher: 'T' });
  assert.equal(makeup.status, 403, await makeup.text());

  const e = fakeDb();
  const exception = await req(appFor(cr), e.db, 'PUT', '/api/studenthub/cr/class-exceptions/ex-b',
    { ...target('2A'), slotId: 'slot-b', courseCode: 'CSC241', day: 'Mon', start: '08:30', end: '10:00', type: 'cancelled', startDate: '2026-12-21', endDate: '2026-12-21', note: '', link: '' });
  assert.equal(exception.status, 403, await exception.text());
});

test('bulk whole-day dedupes exact marks and reports created/skipped', async () => {
  const { db, state } = fakeDb();
  const body = { ...target('2B'), scope: 'whole-day', type: 'online', startDate: '2026-12-21', note: '', link: '' };
  const first = await req(appFor(cr), db, 'POST', '/api/studenthub/cr/class-exceptions/bulk', body);
  assert.equal(first.status, 201, await first.clone().text());
  const firstJson: any = await first.json();
  assert.equal(firstJson.created, 1);
  assert.equal(firstJson.skipped, 0);
  assert.ok(firstJson.groupId);
  const second = await req(appFor(cr), db, 'POST', '/api/studenthub/cr/class-exceptions/bulk', body);
  const secondJson: any = await second.json();
  assert.equal(secondJson.created, 0);
  assert.equal(secondJson.skipped, 1);
  assert.equal(state.exceptions.filter((e) => e.group_id === firstJson.groupId).length, 1);
});
