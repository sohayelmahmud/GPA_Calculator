import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePortalMarks } from '../src/shared/portalMarksParser.ts';

test('mobile paste: every row parsed, including the last', () => {
  const result = parsePortalMarks('Quizzes\nQuiz 1\n8\n10\nQuiz 2\n9\n10', false);
  assert.deepEqual(
    result.marks.map((m) => [m.label, m.obtained, m.max]),
    [['Quiz 1', 8, 10], ['Quiz 2', 9, 10]],
  );
  assert.equal(result.errors.length, 0);
});

test('mobile paste with date lines between rows', () => {
  const result = parsePortalMarks(
    'Quizzes\nQuiz 1\n8\n10\n12/12/2026\nQuiz 2\n9\n10\n13/12/2026',
    false,
  );
  assert.deepEqual(result.marks.map((m) => m.label), ['Quiz 1', 'Quiz 2']);
});

test('lab final and lab quizzes file under lab, not previous section', () => {
  const result = parsePortalMarks(
    'Lab Midterm Marks\nLab Mid\t18\t25\nLab Final Marks\nLab Final\t40\t50\nLab Quizzes\nLab Quiz 1\t8\t10',
    true,
  );
  assert.deepEqual(
    result.marks.map((m) => `${m.part}:${m.kind}`),
    ['lab:mid', 'lab:final', 'lab:quiz'],
  );
});

test('desktop rows with decimals', () => {
  const result = parsePortalMarks('Assignments\nAssignment 1\t8.5\t10', false);
  assert.equal(result.marks.length, 1);
  assert.equal(result.marks[0].obtained, 8.5);
});

test('obtained over max is an error, not imported', () => {
  const result = parsePortalMarks('Quizzes\nQuiz 1\t15\t10', false);
  assert.equal(result.marks.length, 0);
  assert.equal(result.errors.length, 1);
});

test('lab marks skipped with warning when course has no lab', () => {
  const result = parsePortalMarks('Lab Assignments\nLab A1\t20\t25', false);
  assert.equal(result.marks.length, 0);
  assert.equal(result.warnings.length, 1);
});

test('colon-suffixed headings are recognised', () => {
  const result = parsePortalMarks(
    'Quizzes:\nQuiz 1\t8\t10\nAssignments:\nAssignment 1\t9\t10\nLab Quizzes:\nLab Quiz 1\t7\t10\nMidterm Marks:\nMid\t20\t25',
    true,
  );
  assert.deepEqual(
    result.marks.map((m) => `${m.part}:${m.kind}:${m.label}`),
    ['theory:quiz:Quiz 1', 'theory:assignment:Assignment 1', 'lab:quiz:Lab Quiz 1', 'theory:mid:Mid'],
  );
  assert.equal(result.warnings.length, 0);
});
