import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePreviousSemester } from '../src/shared/previousSemester.ts';

test('blank SGPA is rejected, not added as 0.00', () => {
  assert.deepEqual(validatePreviousSemester('17', ''), { ok: false, error: 'Enter SGPA.' });
});

test('impossible SGPA rejected', () => {
  assert.equal(validatePreviousSemester('17', '99').ok, false);
  assert.equal(validatePreviousSemester('17', '-1').ok, false);
});

test('valid previous semester accepted', () => {
  assert.deepEqual(validatePreviousSemester('17', '3.88'), { ok: true, credits: 17, sgpa: 3.88 });
});

test('blank or invalid credits rejected with message', () => {
  assert.deepEqual(validatePreviousSemester('', '3.88'), { ok: false, error: 'Enter credits.' });
  assert.equal(validatePreviousSemester('2.5', '3.88').ok, false);
  assert.equal(validatePreviousSemester('0', '3.88').ok, false);
});
