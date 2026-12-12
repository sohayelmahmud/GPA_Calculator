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
