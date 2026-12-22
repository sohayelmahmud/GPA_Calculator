// GPA/Target/Attendance cold load (22 Dec 2026): header + navbar shell with
// the tabs' skeleton cards while auth/chunk/schedule load, never a
// blank page with only a spinner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('auth check on ?tab=gpa/target/attendance renders shell + skeleton cards', () => {
  const app = read('src/web/App.tsx');
  assert.match(app, /coldTab === 'Gpa' \|\| coldTab === 'Target' \|\| coldTab === 'Attendance'/);
  assert.match(app, /<main className="gpa-calculator pt-5"><Skeleton rows=\{4\} card \/><\/main>/);
  // Lazy chunk load keeps the same skeleton inside the tab shell.
  const hub = read('src/web/pages/StudentHub.tsx');
  assert.match(hub, /<Suspense fallback=\{<Skeleton rows=\{4\} card \/>\}>\s*<Dashboard /);
  assert.match(hub, /<Suspense fallback=\{<Skeleton rows=\{4\} card \/>\}>\s*<TargetGpaPage /);
  assert.match(hub, /<Suspense fallback=\{<Skeleton rows=\{4\} card \/>\}>\s*<AttendancePage /);
});

test('attendance schedule load shows skeleton cards, not plain text', () => {
  const page = read('src/web/components/attendance/AttendancePage.tsx');
  assert.match(page, /!schedule && !loadError && <Skeleton rows=\{4\} card \/>/);
  assert.doesNotMatch(page, /Loading your courses/);
});
