import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeCourse, computeSemester, computeCGPA, round2 } from '../src/shared/grade.ts';
import { DEFAULT_GRADE_SCALE, SCHEME_PRESETS } from '../src/shared/types.ts';
import type { Course, Mark, Semester } from '../src/shared/types.ts';

const scale = DEFAULT_GRADE_SCALE.map((entry, i) => ({ ...entry, id: String(i), user_id: 'u1' }));

let markId = 0;
function mark(part: Mark['part'], kind: Mark['kind'], obtained: number | null, max: number): Mark {
  return {
    id: String(++markId),
    user_id: 'u1',
    course_id: 'c1',
    part,
    kind,
    label: null,
    obtained,
    max,
    sort_order: markId,
  };
}

function labCourse(): Course {
  return {
    id: 'c1',
    user_id: 'u1',
    semester_id: 's1',
    name: 'Test Course',
    credits: 4,
    has_lab: true,
    theory_credits: 3,
    lab_credits: 1,
    scheme: { theory: { ...SCHEME_PRESETS.standardTheory }, lab: { ...SCHEME_PRESETS.standardLab } },
  };
}

function theoryCourse(): Course {
  return { ...labCourse(), credits: 3, has_lab: false, theory_credits: null, lab_credits: null, scheme: { theory: { ...SCHEME_PRESETS.standardTheory } } };
}

const close = (actual: number | null, expected: number) =>
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`);

// IDEA.md test case, against the current default scale (80% = 3.66 / A-).
test('IDEA test case: theory 82, lab 78, course 81%', () => {
  const marks = [
    mark('theory', 'assignment', 8.5, 10),
    mark('theory', 'assignment', 9, 10),
    mark('theory', 'quiz', 7, 10),
    mark('theory', 'quiz', 8, 10),
    mark('theory', 'mid', 22, 25),
    mark('theory', 'final', 40, 50),
    mark('lab', 'assignment', 20, 25),
    mark('lab', 'mid', 18, 25),
    mark('lab', 'final', 40, 50),
  ];
  const result = computeCourse(labCourse(), marks, scale);
  close(result.theoryResult.percent, 82);
  close(result.labResult?.percent ?? null, 78);
  close(result.coursePercent, 81);
  assert.equal(result.gradePoint, 3.66);
  assert.equal(result.letter, 'A-');
  assert.equal(result.provisional, false);
});

test('final not yet entered: provisional, percent from graded parts only', () => {
  const marks = [
    mark('theory', 'assignment', 8.5, 10),
    mark('theory', 'assignment', 9, 10),
    mark('theory', 'quiz', 7, 10),
    mark('theory', 'quiz', 8, 10),
    mark('theory', 'mid', 22, 25),
    // no final
  ];
  const result = computeCourse(theoryCourse(), marks, scale);
  // (8.75 + 11.25 + 22) / 50 * 100 = 84
  close(result.coursePercent, 84);
  assert.equal(result.provisional, true);
});

test('no assignments entered', () => {
  const marks = [
    mark('theory', 'quiz', 8, 10),
    mark('theory', 'mid', 20, 25),
    mark('theory', 'final', 40, 50),
  ];
  const result = computeCourse(theoryCourse(), marks, scale);
  // (12 + 20 + 40) / 90 * 100 = 80
  close(result.coursePercent, 80);
  assert.equal(result.letter, 'A-');
});

test('exams with a max of 100', () => {
  const marks = [
    mark('theory', 'assignment', 90, 100),
    mark('theory', 'quiz', 70, 100),
    mark('theory', 'mid', 80, 100),
    mark('theory', 'final', 90, 100),
  ];
  const result = computeCourse(theoryCourse(), marks, scale);
  // 9 + 10.5 + 20 + 45 = 84.5
  close(result.coursePercent, 84.5);
  assert.equal(result.provisional, false);
});

test('must pass theory and lab separately', () => {
  const marks = [
    mark('theory', 'assignment', 9, 10),
    mark('theory', 'quiz', 9, 10),
    mark('theory', 'mid', 22.5, 25),
    mark('theory', 'final', 45, 50),
    mark('lab', 'assignment', 10, 25),
    mark('lab', 'mid', 10, 25),
    mark('lab', 'final', 20, 50),
  ];
  const result = computeCourse(labCourse(), marks, scale);
  close(result.theoryResult.percent, 90);
  close(result.labResult?.percent ?? null, 40);
  // Overall would pass, but lab is below the pass mark.
  assert.equal(result.gradePoint, 0);
  assert.equal(result.letter, 'F');
});

test('SGPA is credit-weighted', () => {
  const semester: Semester = { id: 's1', user_id: 'u1', name: 'Fall', sort_order: 1 };
  const course = theoryCourse();
  const marks = [
    mark('theory', 'assignment', 10, 10),
    mark('theory', 'quiz', 10, 10),
    mark('theory', 'mid', 25, 25),
    mark('theory', 'final', 50, 50),
  ];
  const result = computeSemester(semester, [course], marks, scale);
  close(result.sgpa, 4);
  assert.equal(result.totalCredits, 3);
});

test('CGPA includes previous semesters', () => {
  const result = computeCGPA([], [], [], scale, [
    { credits: 17, sgpa: 3.88 },
    { credits: 17, sgpa: 3.33 },
  ]);
  close(result.cgpa, (3.88 * 17 + 3.33 * 17) / 34);
  assert.equal(result.totalCredits, 34);
});

test('round2 rounds to 2 decimals', () => {
  assert.equal(round2(3.328823529411765), 3.33);
  assert.equal(round2(81), 81);
});

test('round2: provisional separate-pass F waits until the failing part is complete', () => {
  // Theory complete 90%, lab only first assignment 0/25 so far:
  // mid-semester this must not read F / 0 points.
  const marks = [
    mark('theory', 'assignment', 9, 10),
    mark('theory', 'quiz', 9, 10),
    mark('theory', 'mid', 22.5, 25),
    mark('theory', 'final', 45, 50),
    mark('lab', 'assignment', 0, 25),
  ];
  const result = computeCourse(labCourse(), marks, scale);
  assert.equal(result.provisional, true);
  assert.notEqual(result.letter, 'F');
  assert.ok((result.gradePoint ?? 0) > 0);
});

test('round2: credit-split mismatch cannot exceed 100% (legacy rows normalized)', () => {
  // Stored credits 3 but theory 3 + lab 1, both parts 100%: was 133.3%.
  const course = { ...labCourse(), credits: 3, theory_credits: 3, lab_credits: 1 };
  const marks = [
    mark('theory', 'assignment', 10, 10), mark('theory', 'quiz', 10, 10),
    mark('theory', 'mid', 25, 25), mark('theory', 'final', 50, 50),
    mark('lab', 'assignment', 25, 25), mark('lab', 'mid', 25, 25), mark('lab', 'final', 50, 50),
  ];
  close(computeCourse(course, marks, scale).coursePercent, 100);
});

test('round2: a known future quiz keeps the part incomplete', () => {
  const marks = [
    mark('theory', 'assignment', 10, 10), mark('theory', 'quiz', 10, 10),
    mark('theory', 'quiz', null, 10),
    mark('theory', 'mid', 25, 25), mark('theory', 'final', 50, 50),
  ];
  const result = computeCourse(theoryCourse(), marks, scale);
  assert.equal(result.theoryResult.complete, false);
  assert.equal(result.provisional, true);
});

test('dead lab part is F in SGPA even before lab is complete', () => {
  // Theory complete 90%. Lab scheme 25/0/25/50: assignment 0/25 and
  // mid 0/25 graded, final (50) still to come -> lab max is 50...
  // use mid 5/25: earned 5, remaining 50, max 55 (alive). Instead
  // assignment 0, mid 0, and a future assignment item cannot lift
  // the assignment component past its weight: max lab =
  // 25 (assignment full) + 0 (mid) + 50 (final) = 75, still alive.
  // Truly dead: mid 0/25 + final graded 10/50, assignment future
  // item pending: max = 25 + 0 + 10 = 35 < 50 pass floor.
  const marks = [
    mark('theory', 'assignment', 9, 10),
    mark('theory', 'quiz', 9, 10),
    mark('theory', 'mid', 22.5, 25),
    mark('theory', 'final', 45, 50),
    mark('lab', 'assignment', 20, 25),
    mark('lab', 'assignment', null, 25),
    mark('lab', 'mid', 0, 25),
    mark('lab', 'final', 10, 50),
  ];
  const result = computeCourse(labCourse(), marks, scale);
  assert.equal(result.provisional, true);
  assert.equal(result.letter, 'F');
  assert.equal(result.gradePoint, 0);
  const semester: Semester = { id: 's1', user_id: 'u1', name: 'Fall', sort_order: 1 };
  assert.equal(computeSemester(semester, [labCourse()], marks, scale).sgpa, 0);
});

test('lab that can still reach the pass floor is not F', () => {
  const marks = [
    mark('theory', 'assignment', 9, 10),
    mark('theory', 'quiz', 9, 10),
    mark('theory', 'mid', 22.5, 25),
    mark('theory', 'final', 45, 50),
    mark('lab', 'assignment', 0, 25),
  ];
  const result = computeCourse(labCourse(), marks, scale);
  assert.notEqual(result.letter, 'F');
});
