import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSchemePart } from '../src/shared/schemeValidation.ts';

test('standard schemes pass', () => {
  assert.equal(validateSchemePart({ assignment: 10, quiz: 15, mid: 25, final: 50 }, 'Theory'), null);
  assert.equal(validateSchemePart({ assignment: 25, quiz: 0, mid: 25, final: 50 }, 'Lab'), null);
});

test('negative weight rejected (the 300% case)', () => {
  assert.match(
    validateSchemePart({ assignment: -10, quiz: 15, mid: 25, final: 50 }, 'Theory') ?? '',
    /between 0 and 100/,
  );
});

test('weights not summing to 100 rejected', () => {
  assert.match(
    validateSchemePart({ assignment: 10, quiz: 10, mid: 25, final: 50 }, 'Theory') ?? '',
    /add up to 100 \(currently 95\)/,
  );
  assert.match(
    validateSchemePart({ assignment: 0, quiz: 0, mid: 0, final: 0 }, 'Lab') ?? '',
    /add up to 100/,
  );
});

test('decimal weights summing to 100 pass', () => {
  assert.equal(validateSchemePart({ assignment: 12.5, quiz: 12.5, mid: 25, final: 50 }, 'Theory'), null);
});

import { validateCourseCredits } from '../src/shared/schemeValidation.ts';

test('round2: theory+lab credits must equal course credits', () => {
  assert.equal(validateCourseCredits({ credits: 4, has_lab: true, theory_credits: 3, lab_credits: 1 }), null);
  assert.equal(validateCourseCredits({ credits: 2, has_lab: true, theory_credits: 0, lab_credits: 2 }), null); // lab-only FYP
  assert.match(validateCourseCredits({ credits: 3, has_lab: true, theory_credits: 3, lab_credits: 1 }) ?? '', /add up/);
  assert.match(validateCourseCredits({ credits: 4, has_lab: true, theory_credits: null, lab_credits: 1 }) ?? '', /required/);
  assert.equal(validateCourseCredits({ credits: 3, has_lab: false, theory_credits: null, lab_credits: null }), null);
  assert.equal(validateCourseCredits({ credits: 3, has_lab: false, theory_credits: 3, lab_credits: 0 }), null);
  assert.match(validateCourseCredits({ credits: 3, has_lab: false, theory_credits: 3, lab_credits: 1 }) ?? '', /add up/);
});

import { Hono } from 'hono';
import { academicRoutes } from '../src/worker/routes/academic.ts';

test('round2: POST /api/courses rejects credit mismatch and bad lab scheme', async () => {
  const inserts: any[] = [];
  const stmt = (sql: string, args: any[] = []): any => ({
    bind: (...a: any[]) => stmt(sql, a),
    first: async () => (sql.includes('FROM semesters') ? { id: 's1' } : null),
    all: async () => ({ results: [] }),
    run: async () => { if (sql.startsWith('INSERT INTO courses')) inserts.push(args); return {}; },
  });
  const db = { prepare: (sql: string) => stmt(sql), batch: async () => [] };
  const app = new Hono<any>();
  app.use('*', async (c, next) => { c.set('user', { id: 'u1', email: 'u1@x.test' }); await next(); });
  app.route('/', academicRoutes);
  const post = (body: unknown) => app.request('/api/courses', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { gpa_db: db });
  const base = {
    semester_id: 's1', name: 'OOP', credits: 3, has_lab: true, theory_credits: 3, lab_credits: 1,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 }, lab: { assignment: 25, quiz: 0, mid: 25, final: 50 } },
  };
  assert.equal((await post(base)).status, 400); // 3+1 != 3, the 133% case
  assert.equal((await post({ ...base, credits: 4, scheme: { ...base.scheme, lab: { assignment: 25, quiz: 0, mid: 25, final: 40 } } })).status, 400); // lab weights 90
  assert.equal(inserts.length, 0);
  assert.equal((await post({ ...base, credits: 4 })).status, 201);
  assert.equal(inserts.length, 1);
});
