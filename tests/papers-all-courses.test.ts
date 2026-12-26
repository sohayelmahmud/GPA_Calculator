// Papers All-courses toggle + search, same pattern as Notes
// (Jim, 25 Dec 2026): switch, search includes my courses marked
// Your course, deduped by code, counts known before tap, tap
// expands the card. Source wiring + shared search pool.
//   node --test tests/papers-all-courses.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { searchNotesCourses } from '../src/shared/materials.ts';

const page = readFileSync(
  new URL('../src/web/components/papers/PapersPage.tsx', import.meta.url), 'utf8');

test('papers has the Notes All-courses switch and search', () => {
  assert.match(page, /role="switch"[\s\S]*?aria-label="All courses"/);
  assert.match(page, /notes-all-toggle relative h-7 w-12/);
  assert.match(page, /notes-all-toggle-knob/);
  assert.match(page, /placeholder="Search code, name or alias \(oop, tnw…\)"/);
  assert.doesNotMatch(page, /Show all/);
  // Toggling clears the query, like Notes.
  assert.match(page, /setShowAll\(\(prev\) => !prev\);\s*setCourseQuery\(''\);/);
});

test('search pool dedupes and marks my course', () => {
  const results = searchNotesCourses(
    [{ code: 'CSC241', name: 'Object Oriented Programming' }],
    [{ code: 'CSC241', name: 'OOP (catalogue)', aliases: ['oop'] },
     { code: 'CSC102', name: 'Discrete Structures', aliases: ['ds'] }],
    [{ code: 'CSC241', name: 'Object Oriented Programming' }],
    'oop',
  );
  assert.equal(results.length, 1, 'own course appears once');
  assert.equal(results[0].code, 'CSC241');
  assert.equal(results[0].mine, true);
  assert.equal(results[0].name, 'Object Oriented Programming', 'my name wins');
});

test('cards carry counts and Your course in the meta line, tap expands', () => {
  assert.match(page, /knownCountFor/);
  assert.match(page, /allCourses\.find\(\(c\) => c\.courseCode === code\)\?\.count \?\? 0/);
  assert.match(page, /\{mine \? 'Your course · ' : ''\}/);
  assert.match(page, /courseResults\.map\(\(course\) => courseCard\(course\.code, course\.name, course\.mine\)\)/);
  // Tap opens (expands + fetches other-course papers once).
  assert.match(page, /onToggle=\{\(\) => toggle\(code\)\}/);
  assert.match(page, /fetchStudentHubPapers\(\[code\]\)/);
  // No-query All list is the other courses under mine, no dupes.
  assert.match(page, /otherCourses\.map\(\(course\) => courseCard\(/);
});
