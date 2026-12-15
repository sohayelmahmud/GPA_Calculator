import test from 'node:test';
import assert from 'node:assert/strict';
import {
  contactFieldErrors,
  counterTone,
  emailError,
  firstErrorField,
  otpError,
  passwordError,
} from '../src/shared/fieldValidation.ts';

test('emailError: empty, invalid, valid', () => {
  assert.match(emailError(''), /enter your email/);
  assert.match(emailError('jim@gmail'), /valid email/);
  assert.match(emailError('a b@c.com'), /valid email/);
  assert.equal(emailError('jim@example.com'), '');
});

test('passwordError: required, min 8, max 128', () => {
  assert.match(passwordError(''), /enter your password/);
  assert.match(passwordError('short'), /at least 8/);
  assert.equal(passwordError('long-enough'), '');
  assert.match(passwordError('x'.repeat(129)), /at most 128/);
});

test('otpError: exactly 6 digits', () => {
  assert.equal(otpError('123456'), '');
  assert.match(otpError('12345'), /6-digit/);
  assert.match(otpError('12345a'), /6-digit/);
  assert.match(otpError(''), /6-digit/);
});

test('contactFieldErrors names each wrong field, empty when valid', () => {
  const bad = contactFieldErrors({ name: ' ', email: 'nope', message: 'bug' });
  assert.deepEqual(Object.keys(bad).sort(), ['email', 'message', 'name']);
  assert.deepEqual(contactFieldErrors({ name: 'Jim', email: 'jim@example.com', message: 'hello there' }), {});
});

test('firstErrorField follows visual order', () => {
  assert.equal(firstErrorField({ email: 'x', name: 'y' }, ['name', 'email']), 'name');
  assert.equal(firstErrorField({}, ['name']), null);
});

test('counterTone thresholds: contact 1800/1950/2000, makeup, CR apply', () => {
  assert.equal(counterTone(1799, 1800, 1950, 2000), null);
  assert.equal(counterTone(1800, 1800, 1950, 2000), 'grey');
  assert.equal(counterTone(1950, 1800, 1950, 2000), 'amber');
  assert.equal(counterTone(2000, 1800, 1950, 2000), 'red');
  assert.equal(counterTone(249, 250, 285, 300), null);
  assert.equal(counterTone(285, 250, 285, 300), 'amber');
  assert.equal(counterTone(450, 450, 480, 500), 'grey');
  assert.equal(counterTone(500, 450, 480, 500), 'red');
});
