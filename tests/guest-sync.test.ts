import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateGuestSyncPayload } from '../src/shared/guestSyncValidation.ts';
import { mergeGuestPlans, remapPlanOp, type StudyPlan } from '../src/shared/studyPlan.ts';
import { validateGradeScale } from '../src/shared/gradeScaleValidation.ts';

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

const guestPlan = (id: string, name: string, updatedAt: string): StudyPlan => ({
  id, name, tags: [], targetDate: null, courseCode: null, topicsPerDay: 1,
  restDays: [], revisionBufferDays: 0, archived: false,
  createdAt: '2026-12-19T00:00:00.000Z', updatedAt, items: [],
});

test('guest merge same-ID plan: newest updatedAt wins both ways', () => {
  const mine = [guestPlan('p1', 'Account newer', '2026-12-22T00:00:00.000Z'),
    guestPlan('p2', 'Account older', '2026-12-20T00:00:00.000Z')];
  const guest = [guestPlan('p1', 'Guest older', '2026-12-21T00:00:00.000Z'),
    guestPlan('p2', 'Guest newer', '2026-12-22T00:00:00.000Z'),
    guestPlan('p3', 'Guest only', '2026-12-22T00:00:00.000Z')];
  const { merged, toSync } = mergeGuestPlans(mine, guest);
  assert.deepEqual(merged.map((plan) => plan.name),
    ['Account newer', 'Guest newer', 'Guest only']);
  assert.deepEqual(toSync.map((plan) => plan.id), ['p2', 'p3']);
});

test('guest grade scale validated before merge', () => {
  assert.equal(validateGradeScale([
    { min_percent: 90, grade_point: 4, letter: 'A' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ]), null);
  assert.match(validateGradeScale([
    { min_percent: 90, grade_point: 4, letter: 'A' },
  ]) ?? '', /0% entry/);
  assert.match(validateGradeScale([
    { min_percent: 90, grade_point: 4, letter: 'A' },
    { min_percent: 90, grade_point: 3, letter: 'B' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ]) ?? '', /Duplicate/);
});

test('plan 409 remap rewrites op to the stable ID', () => {
  const op = { kind: 'upsert' as const, plan: guestPlan('old', 'DS', '2026-12-22T00:00:00.000Z'), ownerId: 'user-a' };
  const remapped = remapPlanOp(op, 'new-id');
  assert.equal(remapped.kind, 'upsert');
  assert.equal(remapped.kind === 'upsert' ? remapped.plan.id : '', 'new-id');
  assert.equal(remapped.ownerId, 'user-a');
  assert.deepEqual(remapPlanOp({ kind: 'delete', planId: 'old' }, 'new-id'),
    { kind: 'delete', planId: 'new-id' });
});
