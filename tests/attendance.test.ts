import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceCards, attendanceResult } from '../src/shared/attendance.ts';
import { validateAttendance, validatePreferences } from '../src/shared/preferences.ts';

test('attendance: can-miss, must-attend, exact, no data', () => {
  // 23/25 = 92% at 85%: floor(23/0.85 - 25) = 2 more misses.
  assert.deepEqual(attendanceResult(23, 2, 85),
    { held: 25, percent: 92, status: 'can-miss', canMiss: 2, mustAttend: 0 });
  // 7/9 = 77.8% at 85%: ceil((0.85*9-7)/0.15) = 5.
  const below = attendanceResult(7, 2, 85);
  assert.equal(below.status, 'must-attend'); assert.equal(below.mustAttend, 5);
  // 17/20 = 85% exactly: missing one drops below.
  assert.deepEqual(attendanceResult(17, 3, 85),
    { held: 20, percent: 85, status: 'exact', canMiss: 0, mustAttend: 0 });
  assert.equal(attendanceResult(0, 0, 85).status, 'no-classes');
  assert.equal(attendanceResult(0, 0, 85).percent, null);
});

test('attendance: 100 and 0 target edges', () => {
  assert.equal(attendanceResult(10, 0, 100).status, 'exact');
  assert.equal(attendanceResult(10, 1, 100).status, 'impossible');
  assert.equal(attendanceResult(0, 5, 0).status, 'no-minimum');
});

const courses = [
  { code: 'CSC241', name: 'OOP', has_lab: true },
  { code: 'HUM120', name: 'EW', has_lab: false },
  { code: 'MTH092', name: 'Pre-Calculus', has_lab: false },
  { code: 'CSC102', name: 'DS', has_lab: false },
];
const slots = [
  { course_code: 'CSC241', slot_type: 'Lecture', day_of_week: 'Thu', start_time: '14:30', end_time: '16:00' },
  { course_code: 'CSC241', slot_type: 'Lab', day_of_week: 'Fri', start_time: '10:00', end_time: '13:00' },
  { course_code: 'HUM120', slot_type: 'Hybrid', day_of_week: 'Sat', start_time: '', end_time: '' },
  { course_code: 'MTH092', slot_type: 'Lecture', day_of_week: 'Sat', start_time: '08:30', end_time: '11:30' },
  { course_code: 'CSC102', slot_type: 'Lecture', day_of_week: 'Sat', start_time: '11:30', end_time: '13:00' },
];

test('attendance cards: hybrid skipped, lab separate, dropped skipped', () => {
  const cards = attendanceCards(courses, slots, ['MTH092'], [], '2026-12-19');
  assert.deepEqual(cards.map((c) => c.key), ['CSC241:THEORY', 'CSC241:LAB', 'CSC102:THEORY']);
  assert.ok(cards.every((c) => c.off === null));
});

test('attendance cards: hybrid signals online/HYBRID teacher/no day-time skipped', () => {
  // Live EW shape (Jim screenshot 19 Dec): slot_type "online",
  // teacher_name "HYBRID", no day/time — must not show a card.
  const ew = [{ code: 'HUM120', name: 'Expository Writing', has_lab: false }];
  const ewSlot = [{ course_code: 'HUM120', slot_type: 'online', day_of_week: '', start_time: '', end_time: '', teacher_name: 'HYBRID' }];
  assert.deepEqual(attendanceCards(ew, ewSlot, [], [], '2026-12-19'), []);
  // Each signal alone is enough.
  for (const slot of [
    { course_code: 'HUM120', slot_type: 'Lecture', day_of_week: 'Sat', start_time: '09:00', end_time: '10:30', teacher_name: 'HYBRID' },
    { course_code: 'HUM120', slot_type: 'Lecture', day_of_week: '', start_time: '', end_time: '', teacher_name: 'Mr. Mehmood Anwar' },
    { course_code: 'HUM120', slot_type: 'online', day_of_week: 'Sat', start_time: '09:00', end_time: '10:30', teacher_name: 'Mr. Mehmood Anwar' },
  ]) assert.deepEqual(attendanceCards(ew, [slot], [], [], '2026-12-19'), []);
  // Hybrid theory + real lab: lab card still shows, theory does not.
  const mixed = attendanceCards(
    [{ code: 'CSC241', name: 'OOP', has_lab: true }],
    [
      { course_code: 'CSC241', slot_type: 'online', day_of_week: '', start_time: '', end_time: '', teacher_name: 'HYBRID' },
      { course_code: 'CSC241', slot_type: 'Lab', day_of_week: 'Fri', start_time: '10:00', end_time: '13:00', teacher_name: 'Ms. Sajida Kalsoom' },
    ], [], [], '2026-12-19');
  assert.deepEqual(mixed.map((c) => c.key), ['CSC241:LAB']);
  // Normal theory still shows; no-slot course (hidden) keeps theory.
  const normal = attendanceCards(courses, slots, ['MTH092'], [], '2026-12-19');
  assert.ok(normal.some((c) => c.key === 'CSC102:THEORY'));
  assert.deepEqual(attendanceCards(ew, [], [], [], '2026-12-19').map((c) => c.key), ['HUM120:THEORY']);
});

test('attendance cards: permanent off and range off from classExceptions', () => {
  const permanent = attendanceCards(courses, slots, [], [
    { courseCode: 'CSC102', type: 'off', startDate: '2026-12-19', endDate: null, permanent: true, day: 'Sat', start: '11:30', end: '13:00' },
  ], '2026-12-19');
  assert.deepEqual(permanent.find((c) => c.code === 'CSC102')?.off, { kind: 'permanent', until: null });

  const range = attendanceCards(courses, slots, [], [
    { courseCode: 'CSC241', type: 'off', startDate: '2026-12-18', endDate: '2026-12-25', permanent: false, day: 'Fri', start: '10:00', end: '13:00' },
  ], '2026-12-19');
  // Lab paused, theory still active.
  assert.deepEqual(range.find((c) => c.key === 'CSC241:LAB')?.off, { kind: 'range', until: '2026-12-25' });
  assert.equal(range.find((c) => c.key === 'CSC241:THEORY')?.off, null);

  // Cancelled single date never pauses/off; expired range does not either.
  const cancelled = attendanceCards(courses, slots, [], [
    { courseCode: 'CSC102', type: 'cancelled', startDate: '2026-12-19', endDate: '2026-12-19', permanent: false, day: 'Sat', start: '11:30', end: '13:00' },
    { courseCode: 'CSC241', type: 'off', startDate: '2026-12-01', endDate: '2026-12-10', permanent: false },
  ], '2026-12-19');
  assert.ok(cancelled.every((c) => c.off === null));
});

test('attendance preference validation', () => {
  assert.deepEqual(validateAttendance({ targetPercent: 85, entries: { 'CSC241:THEORY': { attended: 23, missed: 2 } } }),
    { targetPercent: 85, entries: { 'CSC241:THEORY': { attended: 23, missed: 2 } } });
  assert.equal(validateAttendance({ targetPercent: 101, entries: {} }), null);
  assert.equal(validateAttendance({ targetPercent: 85, entries: { 'CSC241:THEORY': { attended: -1, missed: 0 } } }), null);
  assert.equal(validateAttendance({ targetPercent: 85, entries: { bad: { attended: 1, missed: 0 } } }), null);
  assert.equal(validatePreferences({ attendance: { targetPercent: 85, entries: {} } })?.attendance?.targetPercent, 85);
  assert.equal(validatePreferences({ attendance: { targetPercent: 850, entries: {} } }), null);
});

import { attendanceWithRemaining, countRemainingSessions } from '../src/shared/attendance.ts';

test('attendance future permanent off: remaining sessions counted exactly', () => {
  // DS Sat 11:30 weekly. Today Sat 19 Dec 2026, off from Sat 9 Jan 2027:
  // sessions 19, 26 Dec, 2 Jan = 3; cancelled 26 Dec excluded -> 2;
  // makeup Lecture 30 Dec added -> 3.
  const cards = attendanceCards(courses, slots, [], [
    { courseCode: 'CSC102', type: 'off', startDate: '2027-01-09', endDate: null, permanent: true, day: 'Sat', start: '11:30', end: '13:00' },
    { courseCode: 'CSC102', type: 'cancelled', startDate: '2026-12-26', endDate: '2026-12-26', permanent: false, day: 'Sat', start: '11:30', end: '13:00' },
  ], '2026-12-19', [{ courseCode: 'CSC102', type: 'Lecture', date: '2026-12-30' }]);
  assert.deepEqual(cards.find((c) => c.code === 'CSC102')?.off,
    { kind: 'future-permanent', until: null, startDate: '2027-01-09', remainingSessions: 3 });
  assert.equal(countRemainingSessions('CSC102', 'theory',
    slots.filter((s) => s.course_code === 'CSC102'), [], [], '2026-12-19', '2027-01-09'), 3);
});

test('attendance within remaining: secured, impossible, exact can-miss', () => {
  // 23/25, 2 left, miss both -> 23/27 = 85.2% still >= 85 secured.
  assert.equal(attendanceWithRemaining(23, 2, 85, 2).status, 'secured');
  // 7/9, 2 left, attend both -> 9/11 = 81.8% below 85 impossible.
  assert.equal(attendanceWithRemaining(7, 2, 85, 2).status, 'impossible');
  // 17/20 exact, 5 left: final total 25 needs 21.25 attended, so
  // attend all 5, can miss 0.
  assert.deepEqual(
    (({ status, canMiss, mustAttend }) => ({ status, canMiss, mustAttend }))(attendanceWithRemaining(17, 3, 85, 5)),
    { status: 'exact', canMiss: 0, mustAttend: 5 });
  // 23/25, 10 left: final total 35 needs 29.75 attended, so attend
  // 7 of the 10 and can miss 3 (exact end state, round-2 audit).
  assert.equal(attendanceWithRemaining(23, 2, 85, 10).canMiss, 3);
  assert.equal(attendanceWithRemaining(23, 2, 85, 10).mustAttend, 7);
  // Below target but reachable: 7/9, 10 left, final total 19 needs
  // 16.15 attended, so all 10 must be attended.
  assert.equal(attendanceWithRemaining(7, 2, 85, 10).mustAttend, 10);
  assert.equal(attendanceWithRemaining(7, 2, 85, 10).canMiss, 0);
});

test('attendance round2: zero held with remaining sessions is exact', () => {
  // 0/0, target 85, 10 left: attend 9, can miss 1 (9/10 = 90%).
  assert.deepEqual(attendanceWithRemaining(0, 0, 85, 10),
    { status: 'must-attend', canMiss: 1, mustAttend: 9, maxPercent: 100, minPercent: 0 });
});

test('attendance round2: default today is PKT today', async () => {
  const { pktToday } = await import('../src/shared/studyPlan.ts');
  const exceptions = [
    { courseCode: 'CSC102', type: 'off' as const, startDate: pktToday(), endDate: null, permanent: true, day: 'Sat', start: '11:30', end: '13:00' },
  ];
  // Default must behave exactly like explicit pktToday(), never UTC.
  assert.deepEqual(
    attendanceCards(courses, slots, [], exceptions),
    attendanceCards(courses, slots, [], exceptions, pktToday()),
  );
  assert.equal(attendanceCards(courses, slots, [], exceptions).find((c) => c.code === 'CSC102')?.off?.kind, 'permanent');
});
