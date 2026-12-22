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

test('round2: non-monotonic, no 0% entry and duplicate letter rejected', () => {
  assert.match(validateGradeScale([
    { min_percent: 85, grade_point: 3.0, letter: 'A' },
    { min_percent: 80, grade_point: 4.0, letter: 'A-' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ]) ?? '', /monotonic|order/i);
  assert.match(validateGradeScale([
    { min_percent: 85, grade_point: 4, letter: 'A' },
    { min_percent: 50, grade_point: 1, letter: 'D' },
  ]) ?? '', /0%/);
  assert.match(validateGradeScale([
    { min_percent: 85, grade_point: 4, letter: 'A' },
    { min_percent: 80, grade_point: 3.66, letter: 'a' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ]) ?? '', /Duplicate letter/);
  assert.match(validateGradeScale([
    { min_percent: 85, grade_point: 4, letter: 'A' },
    { min_percent: 0, grade_point: 1, letter: 'F' },
  ]) ?? '', /0%/);
});

import { Hono } from 'hono';
import { academicRoutes } from '../src/worker/routes/academic.ts';

test('round2: PUT /api/grade-scale rejects invalid scales, accepts valid', async () => {
  const batches: any[] = [];
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => null,
    all: async () => ({ results: [] }),
    run: async () => ({}),
  });
  const db = { prepare: (sql: string) => stmt(sql), batch: async (s: any[]) => { batches.push(s); return []; } };
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', { id: 'u1', email: 'u1@x.test' }); await next(); });
  app.route('/', academicRoutes);
  const put = (body: unknown) => app.request('/api/grade-scale', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { gpa_db: db });
  assert.equal((await put([{ min_percent: 85, grade_point: 4, letter: 'A' }])).status, 400); // no 0%
  assert.equal((await put([
    { min_percent: 85, grade_point: 3, letter: 'A' },
    { min_percent: 80, grade_point: 4, letter: 'B' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ])).status, 400); // non-monotonic
  assert.equal(batches.length, 0);
  assert.equal((await put([
    { min_percent: 85, grade_point: 4, letter: 'A' },
    { min_percent: 50, grade_point: 1, letter: 'D' },
    { min_percent: 0, grade_point: 0, letter: 'F' },
  ])).status, 200);
  assert.equal(batches.length, 1);
});
