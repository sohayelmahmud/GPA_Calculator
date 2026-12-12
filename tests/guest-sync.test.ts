import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGuestSyncPayload } from '../src/shared/guestSyncValidation.ts';

const valid = {
  semesters: [{ id: 's1' }],
  courses: [{ id: 'c1', semester_id: 's1' }],
  marks: [{ course_id: 'c1', obtained: 8, max: 10 }],
};

test('valid payload passes', () => {
  assert.equal(validateGuestSyncPayload(valid), null);
});

test('obtained over max rejected', () => {
  const payload = { ...valid, marks: [{ course_id: 'c1', obtained: 15, max: 10 }] };
  assert.match(validateGuestSyncPayload(payload) ?? '', /exceed maximum/);
});

test('course with unknown semester rejected', () => {
  const payload = { ...valid, courses: [{ id: 'c1', semester_id: 'nope' }] };
  assert.match(validateGuestSyncPayload(payload) ?? '', /semester/);
});

test('mark with unknown course rejected', () => {
  const payload = { ...valid, marks: [{ course_id: 'nope', obtained: 8, max: 10 }] };
  assert.match(validateGuestSyncPayload(payload) ?? '', /course/);
});
