// QA Round 2 — logic correctness (report/04-logic-correctness.md,
// P1 items: target tradeoff, attendance zero-held/PKT today,
// invisible section deadlines, provisional F/false secured,
// credit-split >100%).
//
// Round 2 fixes landed: every test should pass. (On a75f266 the [R2-FAIL] tests failed.)
// the [R2-PASS] sanity test passes. A fix should turn the
// [R2-FAIL] tests green without weakening them; where the report
// allows two fix shapes (consistency either way, normalize OR
// reject), the test accepts either.
//
// Standalone (not in package.json "test" list — QA must not edit
// package.json; coordinator adds it when fixes land):
//   node --test tests/qa-round2-logic.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Hono } from 'hono';
import { attendanceCards, attendanceWithRemaining } from '../src/shared/attendance.ts';
import { computeCourse } from '../src/shared/grade.ts';
import { pktToday } from '../src/shared/studyPlan.ts';
import { courseTarget } from '../src/shared/targetGpa.ts';
import { DEFAULT_GRADE_SCALE, type Course, type Mark } from '../src/shared/types.ts';
import { academicRoutes } from '../src/worker/routes/academic.ts';
import { taskRoutes } from '../src/worker/routes/tasks.ts';

const scale = DEFAULT_GRADE_SCALE.map((entry, i) => ({ ...entry, id: `g${i}`, user_id: 'u' }));
const course = (over: Partial<Course> = {}): Course => ({
  id: 'c1', user_id: 'u', semester_id: 's1', code: 'CSC241', name: 'OOP',
  credits: 4, has_lab: true, theory_credits: 3, lab_credits: 1,
  scheme: {
    theory: { assignment: 10, quiz: 15, mid: 25, final: 50 },
    lab: { assignment: 25, quiz: 0, mid: 25, final: 50 },
  },
  ...over,
});
let markId = 0;
const mark = (part: Mark['part'], kind: Mark['kind'], obtained: number | null, max: number): Mark => ({
  id: String(++markId), user_id: 'u', course_id: 'c1', part, kind,
  label: null, obtained, max, sort_order: markId,
});

// Theory earned 50 (10+15+25), final (50) remaining.
// Lab earned 0 (0/25 + 0/25), final (50) remaining.
const theory50Lab0 = () => [
  mark('theory', 'assignment', 10, 10), mark('theory', 'quiz', 15, 15),
  mark('theory', 'mid', 25, 25), mark('theory', 'final', null, 50),
  mark('lab', 'assignment', 0, 25), mark('lab', 'mid', 0, 25),
  mark('lab', 'final', null, 50),
];

// --- 1. Target: status / max-reachable / tradeoff must agree ---------

test('[R2-FAIL] target A-: status, max reachable and tradeoff are consistent', () => {
  // Current: status 'impossible' (lab alone cannot reach 80) yet
  // maxReachablePercent 87.5 / letter 'A' and every tradeoff column
  // feasible. Either the weighted view wins (not impossible) or the
  // per-part view wins (max < 80 and no feasible tradeoff column);
  // claiming both is the bug.
  const t = courseTarget(course(), theory50Lab0(), scale, 'A-');
  assert.ok(t);
  const feasibleColumns = (t.tradeoff?.columns ?? [])
    .filter((c) => c.labStatus !== 'impossible' && c.theoryFinal <= c.theoryMax);
  if (t.status === 'impossible') {
    assert.ok(t.maxReachablePercent < 80,
      `impossible A- but max reachable is ${t.maxReachablePercent}% (${t.maxReachableLetter})`);
    assert.equal(feasibleColumns.length, 0,
      `impossible A- but tradeoff shows feasible pairs ${JSON.stringify(feasibleColumns)}`);
  } else {
    assert.ok(t.maxReachablePercent >= 80,
      `${t.status} A- but max reachable is only ${t.maxReachablePercent}%`);
  }
});

test('[R2-FAIL] target D: no tradeoff column below the lab pass floor is feasible', () => {
  // Current default column: theory final 13 + lab final 11 claims D,
  // but lab percent is then 11% — separate-pass rule makes it F.
  // Pass floor = lowest passing grade (D = 50%). Here theory percent
  // = 50 + theoryFinal, lab percent = labNeed (both finals /50,
  // weight 50). Every column claimed feasible must clear BOTH floors.
  const t = courseTarget(course(), theory50Lab0(), scale, 'D');
  assert.ok(t?.tradeoff, 'tradeoff table expected when only finals remain');
  for (const c of t.tradeoff.columns) {
    if (c.labStatus === 'impossible') continue;
    const theoryPercent = 50 + c.theoryFinal;
    const labPercent = c.labNeed;
    assert.ok(theoryPercent >= 50 && labPercent >= 50,
      `column theory ${c.theoryFinal} + lab ${c.labNeed} claimed ${c.labStatus} for D `
      + `but percents are theory ${theoryPercent}% / lab ${labPercent}% (pass floor 50% each)`);
  }
  const dflt = t.tradeoff.columns[t.tradeoff.defaultIndex];
  assert.ok(!(dflt.theoryFinal === 13 && dflt.labNeed === 11 && dflt.labStatus !== 'impossible'),
    'default 13+11 column must not claim D');
});

// --- 2. Attendance: zero-held remaining + PKT today ------------------

test('[R2-FAIL] attendanceWithRemaining(0,0,85,10): must-attend 9, can-miss 1', () => {
  // 9/10 = 90% >= 85; 8/10 = 80% < 85. Current: exact, 0 / 0.
  const r = attendanceWithRemaining(0, 0, 85, 10);
  assert.equal(r.mustAttend, 9, `mustAttend=${r.mustAttend} status=${r.status}`);
  assert.equal(r.canMiss, 1, `canMiss=${r.canMiss} status=${r.status}`);
});

test('[R2-PASS] pktToday: 2026-12-22T20:00Z is 2026-12-23 in PKT', () => {
  assert.equal(pktToday(new Date('2026-12-22T20:00:00Z')), '2026-12-23');
});

test('[R2-FAIL] attendance today is PKT, not UTC (01:00 PKT 23 Dec)', () => {
  // Limitation: attendanceCards' `today` param is a plain string with
  // a UTC default and AttendancePage passes undefined, so there is no
  // injectable clock. Accept either fix shape: caller passes
  // pktToday(), or the shared default itself is PKT (checked with a
  // mocked Date at 2026-12-22T20:00Z = 01:00 PKT on 23 Dec, where a
  // permanent-off starting 23 Dec must already read 'permanent',
  // not 'future-permanent' as UTC-yesterday gives).
  const page = readFileSync(new URL('../src/web/components/attendance/AttendancePage.tsx', import.meta.url), 'utf8');
  const call = page.slice(page.indexOf('attendanceCards('));
  if (call.slice(0, call.indexOf(');')).includes('pktToday()')) return;

  const courses = [{ code: 'CSC102', name: 'DS', has_lab: false }];
  const slots = [{ course_code: 'CSC102', slot_type: 'Lecture', day_of_week: 'Sat', start_time: '11:30', end_time: '13:00' }];
  const exceptions = [{
    courseCode: 'CSC102', type: 'off' as const, startDate: '2026-12-23',
    endDate: null, permanent: true, day: 'Sat', start: '11:30', end: '13:00',
  }];
  test.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T20:00:00Z') });
  try {
    const cards = attendanceCards(courses, slots, [], exceptions);
    assert.equal(cards[0]?.off?.kind, 'permanent',
      `at 01:00 PKT 23 Dec attendance used today=${cards[0]?.off?.kind} `
      + '(future-permanent means it still thinks it is 22 Dec UTC)');
  } finally {
    test.mock.timers.reset();
  }
});

// --- 3. Section deadline with empty slot_ids must not hide -----------
// Worker-route logic, but unit-testable through the same Hono +
// fake-DB harness as tests/deadlines.test.ts.

test('[R2-FAIL] section deadline with slot_ids_json=[] stays visible to its section', async () => {
  const row = (id: number, title: string, slotIds: string | null) => ({
    id, scope: 'section', kind: 'deadline', program: 'BCS', semester: 2, section: '2B',
    title, tag: '', tag_color: '#16336d', tags_json: '[]', course_code: 'CSC241',
    slot_ids_json: slotIds, due_at: '2026-12-25T00:00:00.000Z', place: null,
    created_by: 'cr1', done: 0, done_at: null,
  });
  // Legacy null (visible today) + empty [] (stored when no routine
  // slot matched at create/edit — currently invisible to students).
  const rows = [row(5, 'Legacy deadline', null), row(6, 'Empty-slot deadline', '[]')];
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => null,
    all: async () => {
      if (sql.startsWith('PRAGMA')) return { results: [{ name: 'screenshots' }, { name: 'type' }, { name: 'note' }] };
      if (sql.includes('FROM tasks t')) return { results: rows };
      return { results: [] };
    },
    run: async () => ({ meta: { last_row_id: 42, changes: 1 } }),
  });
  const db = { prepare: (sql: string) => stmt(sql), batch: async () => [] };
  const app = new Hono<any>();
  const student = { id: 'u1', email: 'u1@x.test', program: 'BCS', semester: 2, section: '2B' };
  app.use('*', async (c, next) => { c.set('user', student); await next(); });
  app.route('/', taskRoutes);
  const res = await app.request('/api/studenthub/tasks?slotIds=slot-2b-oop', {},
    { gpa_db: db, ADMIN_EMAILS: 'owner@x.test' });
  assert.equal(res.status, 200, await res.clone().text());
  const titles = ((await res.json()) as any).tasks.map((t: any) => t.title);
  assert.ok(titles.includes('Legacy deadline'), `legacy null row missing: ${titles}`);
  assert.ok(titles.includes('Empty-slot deadline'),
    `empty slot_ids hid the deadline from its own section; visible: ${titles}`);
});

// --- 4. Provisional F / false secured --------------------------------

test('[R2-FAIL] provisional: theory complete 90%, lab first assignment 0/25 is not F/0', () => {
  // Lab percent is 0% from one assignment with mid+final still to
  // come; separate-pass F must wait for complete parts. (If the fix
  // instead keeps F but labels it provisional in the result, this
  // test is the place to encode that label — today there is none
  // beyond the generic provisional flag the grade display ignores.)
  const marks = [
    mark('theory', 'assignment', 9, 10), mark('theory', 'quiz', 13.5, 15),
    mark('theory', 'mid', 22.5, 25), mark('theory', 'final', 45, 50),
    mark('lab', 'assignment', 0, 25),
  ];
  const r = computeCourse(course(), marks, scale);
  assert.equal(r.provisional, true);
  assert.ok(!(r.letter === 'F' && r.gradePoint === 0),
    `mid-semester lab 0/25 already reads F/0 (coursePercent=${r.coursePercent})`);
});

test('[R2-FAIL] target not secured while a future quiz can pull the average down', () => {
  // Earned exactly 50 (10 + 15 + 25) before the final, so old code
  // said D secured. A future 0 quiz halves the quiz component
  // (15 -> 7.5) and drops earned below 50 — secured must wait until
  // the final is graded (semester over, averages closed).
  const theoryOnly = course({
    credits: 3, has_lab: false, theory_credits: 3, lab_credits: null,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } },
  });
  const marks = [
    mark('theory', 'assignment', 10, 10), mark('theory', 'quiz', 10, 10),
    mark('theory', 'mid', 25, 25),
  ];
  const t = courseTarget(theoryOnly, marks, scale, 'D');
  assert.ok(t);
  assert.notEqual(t.status, 'secured',
    'D claimed secured although a future 0 quiz drops earned below 50');
});

// --- 5. Credit-split mismatch must not exceed 100% -------------------

test('[R2-FAIL] credits 3 / theory 3 / lab 1, both 100%: not 133.3%', async () => {
  // Either computeCourse normalizes by theory+lab credits (<=100),
  // or course creation rejects the mismatched split. Current:
  // 133.3% and POST /api/courses accepts it (201).
  const full = [
    mark('theory', 'assignment', 10, 10), mark('theory', 'quiz', 15, 15),
    mark('theory', 'mid', 25, 25), mark('theory', 'final', 50, 50),
    mark('lab', 'assignment', 25, 25), mark('lab', 'mid', 25, 25),
    mark('lab', 'final', 50, 50),
  ];
  const percent = computeCourse(course({ credits: 3 }), full, scale).coursePercent;
  if (percent !== null && percent <= 100) return;

  const stmt = (sql: string): any => ({
    bind: () => stmt(sql),
    first: async () => ({ id: 's1' }),
    all: async () => ({ results: [] }),
    run: async () => ({ meta: { changes: 1, last_row_id: 1 } }),
  });
  const db = { prepare: (sql: string) => stmt(sql), batch: async () => [] };
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', { id: 'u1', email: 'u1@x.test' }); await next(); });
  app.route('/', academicRoutes);
  const res = await app.request('/api/courses', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      semester_id: 's1', name: 'OOP', credits: 3, has_lab: true,
      theory_credits: 3, lab_credits: 1,
      scheme: {
        theory: { assignment: 10, quiz: 15, mid: 25, final: 50 },
        lab: { assignment: 25, quiz: 0, mid: 25, final: 50 },
      },
    }),
  }, { gpa_db: db, ADMIN_EMAILS: 'owner@x.test' });
  assert.equal(res.status, 400,
    `coursePercent=${percent} and mismatched credit split accepted with ${res.status}`);
});
