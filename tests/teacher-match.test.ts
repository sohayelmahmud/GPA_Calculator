import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchTeachers, normalizeTeacherName } from '../src/shared/teacherMatch.ts';

const teachers = [
  { id: 1, name: 'Dr. Yasir Munir' },
  { id: 2, name: 'Ms. Sajida Kalsoom' },
  { id: 3, name: 'Muhammad Fasih Uddin Butt' },
  { id: 4, name: 'Ahmed Raza' },
  { id: 5, name: 'Ahmad Raza' },
];

test('prefix/suffix differences match the same teacher', () => {
  assert.equal(normalizeTeacherName('Prof. Dr. Yasir Munir, PhD'), 'yasir munir');
  assert.deepEqual(matchTeachers('Yasir Munir', teachers).map((t) => t.id), [1]);
  assert.deepEqual(matchTeachers('Sajida Kalsoom', teachers).map((t) => t.id), [2]);
});

test('small spelling slip matches uniquely, close names stay ambiguous', () => {
  assert.deepEqual(matchTeachers('Yasir Munirr', teachers).map((t) => t.id), [1]);
  assert.equal(matchTeachers('Ahmid Raza', teachers).length, 2);
  assert.equal(matchTeachers('Nobody Here', teachers).length, 0);
});
