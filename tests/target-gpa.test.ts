import test from 'node:test';
import assert from 'node:assert/strict';
import { courseTarget, projectedTarget, requiredSgpaForTarget, tradeoffTable, type PartTarget } from '../src/shared/targetGpa.ts';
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
  // Earned 50 before the final, but assignment/quiz averages can
  // still be pulled down by future items: on-track, not secured
  // (round-2 audit; secured cases are covered below).
  const secured = courseTarget(course(), [mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 50, 50), mark('final', null, 50)], scale, 'D');
  assert.equal(secured?.status, 'on-track');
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

const part = (over: Partial<PartTarget>): PartTarget => ({
  part: 'theory', earned: 40, guaranteedEarned: 40, remainingWeight: 50, requiredAvgPercent: 90, status: 'on-track',
  remainingKinds: ['final'], finalMax: 50, requiredFinalMarks: 45, scenarioFinalPercent: null,
  requiredMarks: [{ kind: 'final', need: 45, max: 50 }], ...over,
});
const tradeoff = (theory: PartTarget, lab: PartTarget) => tradeoffTable({
  targetPercent: 85, theoryCredits: 3, labCredits: 1, theory, lab, theoryFinalWeight: 50, labFinalWeight: 50,
});

test('target GPA tradeoff table: theory x, lab y, 6 values', () => {
  const table = tradeoff(part({}), part({ part: 'lab', earned: 46.5, requiredAvgPercent: 77, requiredMarks: [{ kind: 'final', need: 38.5, max: 50 }] }));
  // Window shifted so the balanced column is 4th (index 3): 46..41 has
  // one impossible column (41/50.5); 45..40 would put it 3rd but with
  // two impossible columns, so fewer impossible wins.
  assert.deepEqual(table?.columns.map((c) => c.theoryFinal), [46, 45, 44, 43, 42, 41]);
  assert.deepEqual(table?.columns.map((c) => c.labNeed), [35.5, 38.5, 41.5, 44.5, 47.5, 50.5]);
  // Default highlight = minimum |theory - lab| column: 43 / 44.5, diff 1.5.
  assert.equal(table?.defaultIndex, 3);
  // Mid still remaining in a part: no table, fixed lines stay.
  assert.equal(tradeoff(part({ remainingKinds: ['mid', 'final'] }), part({ part: 'lab' })), null);
});

test('target GPA tradeoff table: edge window, impossible and secured lab', () => {
  // Balanced point 49/49 near the max edge: window clamps to 50..45 and
  // the highlight stays 2nd — closer to the middle is impossible there.
  const nearTop = tradeoff(
    part({ earned: 35, requiredAvgPercent: 100, requiredMarks: [{ kind: 'final', need: 50, max: 50 }] }),
    part({ part: 'lab', earned: 39, requiredAvgPercent: 98, requiredMarks: [{ kind: 'final', need: 49, max: 50 }] }),
  );
  assert.deepEqual(nearTop?.columns.map((c) => c.theoryFinal), [50, 49, 48, 47, 46, 45]);
  assert.equal(nearTop?.defaultIndex, 1);
  // Balanced point 1/1 near zero: window clamps to 5..0, highlight 5th,
  // and the high-theory columns are secured (lab need 0).
  const nearZero = tradeoff(
    part({ earned: 84, requiredAvgPercent: 2 }),
    part({ part: 'lab', earned: 84, requiredAvgPercent: 2, requiredMarks: [{ kind: 'final', need: 1, max: 50 }] }),
  );
  assert.deepEqual(nearZero?.columns.map((c) => c.theoryFinal), [5, 4, 3, 2, 1, 0]);
  assert.equal(nearZero?.defaultIndex, 4);
  assert.ok(nearZero?.columns.some((c) => c.labStatus === 'secured' && c.labNeed === 0));
  const hardLab = part({ part: 'lab', earned: 30, requiredAvgPercent: 110, status: 'impossible', requiredMarks: [{ kind: 'final', need: 55, max: 50 }] });
  const impossible = tradeoff(part({}), hardLab);
  assert.ok(impossible?.columns.some((c) => c.labStatus === 'impossible' && c.labNeed > 50));
  // Balanced tie 48/46 vs 47/49 still lands 3rd even with impossible
  // columns present.
  assert.equal(impossible?.defaultIndex, 2);
});

test('target GPA tradeoff default: min difference, tie first-left, impossible excluded', () => {
  // Tie: 44/42 and 43/45 both diff 2 — first from the left wins.
  const tie = tradeoff(part({}), part({ part: 'lab', earned: 46, requiredAvgPercent: 78, requiredMarks: [{ kind: 'final', need: 39, max: 50 }] }));
  assert.deepEqual(tie?.columns.map((c) => c.theoryFinal), [47, 46, 45, 44, 43, 42]);
  assert.deepEqual(tie?.columns.map((c) => c.labNeed), [33, 36, 39, 42, 45, 48]);
  assert.equal(tie?.defaultIndex, 3);
  // Impossible 49/50.5 has smaller diff (1.5) than feasible 50/47.5 (2.5),
  // but impossible columns are excluded while a feasible column exists.
  const excluded = tradeoff(
    part({ earned: 35, requiredAvgPercent: 100, requiredMarks: [{ kind: 'final', need: 50, max: 50 }] }),
    part({ part: 'lab', earned: 37.5, requiredAvgPercent: 95, requiredMarks: [{ kind: 'final', need: 47.5, max: 50 }] }),
  );
  assert.deepEqual(excluded?.columns.map((c) => c.theoryFinal), [50, 49, 48, 47, 46, 45]);
  assert.equal(excluded?.columns[1].labStatus, 'impossible');
  assert.equal(excluded?.defaultIndex, 0);
});

test('target GPA preference validation', () => {
  assert.equal(validateTargetGpa({ cgpa: 4.5, semesterId: null, courseTargets: {} }), null);
  assert.deepEqual(validatePreferences({ targetGpa: { cgpa: 3.9, semesterId: 's1', courseTargets: { c1: 'A-' } } }),
    { targetGpa: { cgpa: 3.9, semesterId: 's1', courseTargets: { c1: 'A-' } } });
});

// Round 2 audit: status / max reachable / tradeoff must agree on one
// credit-weighted course-percent model with separate pass floors.
const labCourse2 = () => course({ credits: 4, has_lab: true, theory_credits: 3, lab_credits: 1, scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 }, lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } } });
// Theory earned 50, final (50) remaining; lab earned 0, final remaining.
const theory50Lab0 = [
  mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 25, 25), mark('final', null, 50),
  mark('assignment', 0, 25, 'lab'), mark('mid', 0, 25, 'lab'), mark('final', null, 50, 'lab'),
];

test('target GPA round2: A- status agrees with max reachable and tradeoff', () => {
  const t = courseTarget(labCourse2(), theory50Lab0, scale, 'A-');
  // Weighted max: (100*3 + 50*1)/4 = 87.5 >= 80, both parts can pass.
  assert.equal(t?.maxReachablePercent, 87.5);
  assert.equal(t?.status, 'on-track');
  assert.ok(t?.tradeoff);
  for (const c of t!.tradeoff!.columns) {
    if (c.labStatus === 'impossible') continue;
    const theoryPercent = 50 + c.theoryFinal;
    const labPercent = c.labNeed;
    assert.ok(theoryPercent >= 50 && labPercent >= 50, `pass floor ${theoryPercent}/${labPercent}`);
    assert.ok((theoryPercent * 3 + labPercent) / 4 >= 80, `course percent ${theoryPercent}/${labPercent}`);
  }
  assert.notEqual(t!.tradeoff!.columns[t!.tradeoff!.defaultIndex].labStatus, 'impossible');
});

test('target GPA round2: D tradeoff never claims a below-pass lab column', () => {
  const t = courseTarget(labCourse2(), theory50Lab0, scale, 'D');
  assert.equal(t?.status, 'on-track');
  assert.ok(t?.tradeoff);
  // Lab earned 0, so lab final need must reach the 50% pass floor:
  // the old 13 theory + 11 lab column was an F, not a D.
  for (const c of t!.tradeoff!.columns) {
    if (c.labStatus === 'impossible') continue;
    assert.ok(c.labNeed >= 50, `lab need ${c.labNeed} below pass floor`);
    assert.ok(50 + c.theoryFinal >= 50);
  }
  assert.notEqual(t!.tradeoff!.columns[t!.tradeoff!.defaultIndex].labStatus, 'impossible');
});

test('target GPA round2: theory pass floor makes low theory columns infeasible', () => {
  // Theory earned 0 (final only left), lab earned 50 (final left), target D.
  const marks = [
    mark('assignment', 0, 10), mark('quiz', 0, 15), mark('mid', 0, 25), mark('final', null, 50),
    mark('assignment', 25, 25, 'lab'), mark('mid', 25, 25, 'lab'), mark('final', null, 50, 'lab'),
  ];
  const t = courseTarget(labCourse2(), marks, scale, 'D');
  assert.equal(t?.status, 'on-track'); // theory 50 + lab 50 reaches D and passes both
  assert.ok(t?.tradeoff?.columns.some((c) => c.theoryFinal === 50 && c.labStatus !== 'impossible'));
  for (const c of t!.tradeoff!.columns) {
    if (c.labStatus === 'impossible') continue;
    assert.ok(c.theoryFinal >= 50, `theory final ${c.theoryFinal} below pass floor claimed feasible`);
  }
  assert.notEqual(t!.tradeoff!.columns[t!.tradeoff!.defaultIndex].labStatus, 'impossible');
});

test('target GPA round2: impossible only when weighted max or a pass floor is unreachable', () => {
  // Lab earned 0 with only final left can reach exactly the 50 floor,
  // but target A (85) weighted max is 87.5 with theory maxed... use
  // theory earned 40: max (90*3+50)/4 = 80 < 85 impossible, letter A-.
  const marks = [
    mark('assignment', 5, 10), mark('quiz', 10, 15), mark('mid', 25, 25), mark('final', null, 50),
    mark('assignment', 0, 25, 'lab'), mark('mid', 0, 25, 'lab'), mark('final', null, 50, 'lab'),
  ];
  const t = courseTarget(labCourse2(), marks, scale, 'A');
  assert.equal(t?.maxReachablePercent, 80);
  assert.equal(t?.status, 'impossible');
  assert.equal(t?.maxReachableLetter, 'A-');
  // Lab cannot reach the pass floor at all: best reachable letter is F
  // even though the weighted percent looks passing.
  const labDead = [
    mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 25, 25), mark('final', 50, 50),
    mark('assignment', 0, 25, 'lab'), mark('mid', 0, 25, 'lab'), mark('final', 20, 50, 'lab'),
  ];
  const dead = courseTarget(labCourse2(), labDead, scale, 'D');
  assert.equal(dead?.status, 'impossible');
  assert.equal(dead?.maxReachableLetter, 'F');
});

test('target GPA round2: secured is a guarantee, future quiz/assignment can pull it down', () => {
  // Earned exactly 50 (assignment+quiz+mid perfect), final remaining,
  // target D: a future zero quiz/assignment pulls the average below
  // 50, so this is on-track, not secured.
  const atRisk = courseTarget(course(), [mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 25, 25), mark('final', null, 50)], scale, 'D');
  assert.equal(atRisk?.status, 'on-track');
  assert.equal(atRisk?.parts[0].status, 'on-track');
  // Once the final is graded nothing can pull it down: secured.
  const done = courseTarget(course(), [mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 25, 25), mark('final', 0, 50)], scale, 'D');
  assert.equal(done?.status, 'secured');
});

test('secured waits for a known future quiz even after the final is graded', () => {
  const marks = [
    mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 25, 25),
    mark('final', 0, 50), // earned 50 = D floor, all from a/q+mid
    { ...mark('quiz', null, 15), id: 'future-quiz' },
  ];
  // A future 0 quiz halves the quiz component: 50 -> 42.5 < 50.
  assert.notEqual(courseTarget(course(), marks, scale, 'D')?.status, 'secured');
  const done = marks.slice(0, 4);
  assert.equal(courseTarget(course(), done, scale, 'D')?.status, 'secured');
});

test('missing lab scheme is never secured', () => {
  const labNoScheme = course({ credits: 4, has_lab: true, theory_credits: 3, lab_credits: 1, scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } } });
  const marks = [mark('assignment', 10, 10), mark('quiz', 15, 15), mark('mid', 25, 25), mark('final', 50, 50)];
  assert.notEqual(courseTarget(labNoScheme, marks, scale, 'D')?.status, 'secured');
});
