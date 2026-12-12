import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySemesters, isSemesterCompleted } from '../src/shared/semesterCompletion.ts';
import { DEFAULT_GRADE_SCALE, SCHEME_PRESETS } from '../src/shared/types.ts';
import type { Course, Mark, Semester } from '../src/shared/types.ts';

const scale = DEFAULT_GRADE_SCALE.map((entry, i) => ({ ...entry, id: String(i), user_id: 'u1' }));
const sem = (id: string): Semester => ({ id, user_id: 'u1', name: id, sort_order: 1 });
const course = (id: string, semesterId: string): Course => ({
  id, user_id: 'u1', semester_id: semesterId, name: id, credits: 3,
  has_lab: false, theory_credits: null, lab_credits: null,
  scheme: { theory: { ...SCHEME_PRESETS.standardTheory } },
});
let markId = 0;
const fullMarks = (courseId: string): Mark[] =>
  (['assignment', 'quiz', 'mid', 'final'] as const).map((kind) => ({
    id: String(++markId), user_id: 'u1', course_id: courseId, part: 'theory' as const,
    kind, label: null, obtained: kind === 'final' ? 50 : kind === 'mid' ? 25 : 10,
    max: kind === 'final' ? 50 : kind === 'mid' ? 25 : 10, sort_order: markId,
  }));

test('semester with an ungraded course is not completed', () => {
  const semester = sem('s2');
  const courses = [course('oop', 's2'), course('bio', 's2')];
  const marks = fullMarks('oop'); // bio: no marks yet
  assert.equal(isSemesterCompleted(semester, courses, marks, scale), false);
});

test('fully graded semester is completed', () => {
  const semester = sem('s1');
  const courses = [course('oop', 's1'), course('bio', 's1')];
  const marks = [...fullMarks('oop'), ...fullMarks('bio')];
  assert.equal(isSemesterCompleted(semester, courses, marks, scale), true);
});

test('empty semester is not completed', () => {
  assert.equal(isSemesterCompleted(sem('s3'), [], [], scale), false);
});

test('classification does not depend on selection', () => {
  const s1 = sem('s1');
  const s2 = sem('s2');
  const courses = [course('a', 's1'), course('b', 's2'), course('c', 's2')];
  const marks = [...fullMarks('a'), ...fullMarks('b')]; // c ungraded
  const { completed, incomplete } = classifySemesters([s1, s2], courses, marks, scale);
  assert.deepEqual(completed.map((s) => s.id), ['s1']);
  assert.deepEqual(incomplete.map((s) => s.id), ['s2']);
});

test('lab course with no lab scheme stays provisional, semester not completed', () => {
  const semester = sem('s4');
  const labNoScheme: Course = {
    ...course('oop', 's4'),
    credits: 4, has_lab: true, theory_credits: 3, lab_credits: 1,
    scheme: { theory: { ...SCHEME_PRESETS.standardTheory } },
  };
  const marks = fullMarks('oop'); // theory complete, lab scheme missing
  assert.equal(isSemesterCompleted(semester, [labNoScheme], marks, scale), false);
});
