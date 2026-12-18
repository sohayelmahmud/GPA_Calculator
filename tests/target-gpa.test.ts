import test from 'node:test';
import assert from 'node:assert/strict';
import { courseTarget, projectedTarget, requiredSgpaForTarget } from '../src/shared/targetGpa.ts';
import { validatePreferences, validateTargetGpa } from '../src/shared/preferences.ts';
import { DEFAULT_GRADE_SCALE, type Course, type Mark } from '../src/shared/types.ts';

const scale = DEFAULT_GRADE_SCALE.map((entry, i) => ({ ...entry, id: `g${i}`, user_id: 'u' }));
const course = (over: Partial<Course> = {}): Course => ({ id: 'c1', user_id: 'u', semester_id: 's1', code: 'CSC241', name: 'OOP', credits: 3, has_lab: false, theory_credits: 3, lab_credits: null, scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } }, ...over });
const mark = (kind: Mark['kind'], obtained: number | null, max: number, part: Mark['part'] = 'theory'): Mark => ({ id: `${part}-${kind}`, user_id: 'u', course_id: 'c1', part, kind, label: null, obtained, max, sort_order: 0 });

test('target GPA: required SGPA and impossible max reachable', () => {
  const ok = requiredSgpaForTarget({ targetCgpa: 3.90, currentCgpa: 3.88, doneCredits: 17, semesterCredits: 17 });
  assert.equal(ok.required.toFixed(2), '3.92'); assert.equal(ok.status, 'achievable');
  const no = requiredSgpaForTarget({ targetCgpa: 4, currentCgpa: 3.88, doneCredits: 17, semesterCredits: 17 });
  assert.equal(no.required.toFixed(2), '4.12'); assert.equal(no.status, 'impossible'); assert.equal(no.maxReachableCgpa.toFixed(2), '3.94');
  assert.equal(requiredSgpaForTarget({ targetCgpa: 3.5, currentCgpa: null, doneCredits: 0, semesterCredits: 17 }).required, 3.5);
});

test('target GPA: OOP before mid average, after mid exact final', () => {
  const before = courseTarget(course(), [mark('assignment', 9, 10), mark('quiz', 12, 15), mark('final', null, 50)], scale, 'A-');
  assert.equal(before?.parts[0].requiredAvgPercent?.toFixed(1), '78.7');
  // Before mid: expected Mid /25 and Final /50 numbers, ceil to 0.5.
  assert.deepEqual(before?.parts[0].requiredMarks, [
    { kind: 'mid', need: 20, max: 25 },
    { kind: 'final', need: 39.5, max: 50 },
  ]);
  const after = courseTarget(course(), [mark('assignment', 9, 10), mark('quiz', 12, 15), mark('mid', 40, 50), mark('final', null, 50)], scale, 'A-');
  assert.equal(after?.parts[0].requiredFinalMarks, 39);
  assert.deepEqual(after?.parts[0].requiredMarks, [{ kind: 'final', need: 39, max: 50 }]);
  // No final mark item entered: Final defaults to /50, Mid to /25.
  const noItems = courseTarget(course(), [mark('assignment', 9, 10), mark('quiz', 12, 15), mark('mid', 20, 25)], scale, 'A-');
  assert.deepEqual(noItems?.parts[0].requiredMarks, [{ kind: 'final', need: 39, max: 50 }]);
});

test('target GPA: secured, lab split, custom scale, projection', () => {
  const secured = courseTarget(course(), [mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 50, 50), mark('final', null, 50)], scale, 'D');
  assert.equal(secured?.status, 'secured');
  const labCourse = course({ credits: 4, has_lab: true, theory_credits: 3, lab_credits: 1, scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 }, lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } } });
  const lab = courseTarget(labCourse, [mark('assignment', 25, 25, 'lab')], scale, 'A-');
  assert.equal(lab?.parts.length, 2); assert.equal(lab?.parts[1].earned, 25);
  assert.deepEqual(lab?.parts[1].requiredMarks, [
    { kind: 'mid', need: 18.5, max: 25 },
    { kind: 'final', need: 37, max: 50 },
  ]);
  const custom = scale.map((g) => g.letter === 'A' ? { ...g, min_percent: 90 } : g);
  assert.equal(courseTarget(course(), [], custom, 'A')?.parts[0].requiredAvgPercent, 90);
  const data = { semesters: [{ id: 's1', user_id: 'u', name: 'Sem 2', sort_order: 0 }], courses: [course()], marks: [], gradeScale: scale, previousSemesters: [] };
  assert.equal(projectedTarget(data, 's1', { c1: 'A-' }, 3.88, 17).projectedSgpa?.toFixed(2), '3.66');
});

test('target GPA preference validation', () => {
  assert.equal(validateTargetGpa({ cgpa: 4.5, semesterId: null, courseTargets: {} }), null);
  assert.deepEqual(validatePreferences({ targetGpa: { cgpa: 3.9, semesterId: 's1', courseTargets: { c1: 'A-' } } }),
    { targetGpa: { cgpa: 3.9, semesterId: 's1', courseTargets: { c1: 'A-' } } });
});
