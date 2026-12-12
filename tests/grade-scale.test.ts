import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGradeScale } from '../src/shared/gradeScaleValidation.ts';

test('valid scale passes', () => {
  assert.equal(validateGradeScale([
    { min_percent: 85, grade_point: 4, letter: 'A' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ]), null);
});

test('percent over 100 rejected', () => {
  assert.match(validateGradeScale([{ min_percent: 150, grade_point: 4, letter: 'A' }]) ?? '', /0 and 100/);
});

test('duplicate percent rejected', () => {
  assert.match(validateGradeScale([
    { min_percent: 85, grade_point: 4, letter: 'A' },
    { min_percent: 85, grade_point: 3.66, letter: 'A-' },
  ]) ?? '', /Duplicate/);
});

test('empty letter rejected', () => {
  assert.match(validateGradeScale([{ min_percent: 85, grade_point: 4, letter: ' ' }]) ?? '', /Letter/);
});
