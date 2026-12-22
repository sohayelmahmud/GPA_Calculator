// GPA/Attendance cold load (22 Dec 2026): header + navbar shell with
// the tabs' skeleton cards while auth/chunk/schedule load, never a
// blank page with only a spinner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('auth check on /gpa and /attendance renders shell + skeleton cards', () => {
  const app = read('src/web/App.tsx');
  assert.match(app, /pathname === '\/gpa'.*<GpaPage topLevel><Skeleton rows=\{4\} card \/>/);
  assert.match(app, /pathname === '\/attendance'.*<GpaPage title="Attendance" backTab="Today"><Skeleton rows=\{4\} card \/>/);
  // Lazy chunk load keeps the same skeleton inside the shell.
  assert.match(app, /<Suspense fallback=\{<Skeleton rows=\{4\} card \/>\}><Dashboard /);
  assert.match(app, /<Suspense fallback=\{<Skeleton rows=\{4\} card \/>\}><AttendancePage /);
});

test('attendance schedule load shows skeleton cards, not plain text', () => {
  const page = read('src/web/components/attendance/AttendancePage.tsx');
  assert.match(page, /!schedule && !loadError && <Skeleton rows=\{4\} card \/>/);
  assert.doesNotMatch(page, /Loading your courses/);
});
