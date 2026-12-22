import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('nav slider derives in render, not a frame behind via useEffect', () => {
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  assert.match(nav, /const sliderIndex = lastSliderIndex\.current;/);
  assert.doesNotMatch(nav, /setSliderIndex/);
});

test('swipe row captures pointer only after a real swipe, so mouse click edits', () => {
  const row = read('src/web/components/tasks/SwipeRow.tsx');
  const down = row.slice(row.indexOf('onPointerDown={(e) => {\n          suppress.current = false;'));
  assert.ok(down.indexOf('state.current =') < down.indexOf('setPointerCapture'));
  assert.match(row, /Math\.abs\(st\.dx\) > 8 && !suppress\.current/);
});

test('tasks empty state waits until tasks loaded once', () => {
  assert.match(read('src/web/pages/StudentHub.tsx'), /loading=\{!tasksLoaded\}/);
  assert.match(read('src/web/components/tasks/TasksPage.tsx'), /loading && visible\.length === 0 \? null/);
});

test('rendered tasks persist to cache, so a deleted task stays deleted on reload', () => {
  const page = read('src/web/pages/StudentHub.tsx');
  // Cache write follows tasks state (optimistic delete included),
  // guarded to the owner+profile the tasks were loaded for.
  assert.match(page, /saveCachedTasks\(currentProgram, currentSemester, currentSection \?\? null, user\.id, \{/);
  assert.match(page, /tasksOwnerKeyRef\.current !== `\$\{user\.id\}:\$\{currentProgram\}:\$\{currentSemester\}:\$\{currentSection \?\? ''\}`/);
  assert.match(page, /tasksOwnerKeyRef\.current = `\$\{user\.id\}:\$\{currentProgram\}:\$\{currentSemester\}:\$\{currentSection \?\? ''\}`/);
  // The cache write itself stays owner-bound.
  const api = read('src/web/lib/studentHubApi.ts');
  const save = api.slice(api.indexOf('export function saveCachedTasks'));
  assert.match(save.slice(0, save.indexOf('\n}\n')), /isActiveAccountOwner\(cacheId\)/);
});

test('campus today is PKT in attendance/calendar/deadlines/exams web UI', () => {
  const attendance = read('src/web/components/attendance/AttendancePage.tsx');
  assert.match(attendance, /attendanceCards\([^)]*pktToday\(\)/);
  assert.doesNotMatch(attendance, /classExceptions \?\? \[\], undefined/);

  const exams = read('src/web/components/exams/ExamCard.tsx');
  assert.match(exams, /const todayIso = pktToday\(\);/);
  assert.match(exams, /diffDays\(pktToday\(\), iso\)/);
  assert.doesNotMatch(exams, /toLocaleDateString\('en-CA'\)/);

  const calendar = read('src/web/components/schedule/TimetableTab.tsx');
  assert.match(calendar, /const todayKey = pktToday\(\);/);
  assert.doesNotMatch(calendar, /localDateString/);

  const hub = read('src/web/pages/StudentHub.tsx');
  assert.match(hub, /const todayDate = pktToday\(clock\);/);
  assert.match(hub, /diffDays\(pktToday\(\), exam\.date\)/);
  assert.doesNotMatch(hub, /localDateString/);

  const cr = read('src/web/components/you/CrEditPages.tsx');
  assert.doesNotMatch(cr, /localDateString\(new Date\(\)\)/);
  assert.doesNotMatch(cr, /toLocaleDateString\('en-CA'\)/);
});

test('CR deadline slot warning renders only when the backend flag is set', () => {
  const cr = read('src/web/components/you/CrEditPages.tsx');
  assert.match(cr, /\(deadline\.slotWarning \|\| deadline\.slot_warning\) && \(/);
  assert.match(cr, /No matching class slot — check timetable/);
  assert.match(read('src/web/lib/studentHubApi.ts'), /slotWarning\?: boolean \| string; slot_warning\?: boolean \| string;/);
});

test('tradeoff table survives zero feasible columns', () => {
  const target = read('src/web/components/gpa/TargetGpaPage.tsx');
  assert.match(target, /if \(!column\) return <p className="text-xs text-\[#667085\]">No feasible theory\/lab split/);
});

test('right drawer slides via inline transform, no popup pop clipping it', () => {
  assert.match(read('src/web/components/shared/RightDrawer.tsx'), /task-popup right-drawer/);
  assert.match(read('src/web/index.css'), /\.bottom-sheet,\.right-drawer\{animation:none\}/);
});

test('GPA/Target are top-level pages, Attendance keeps back header', () => {
  const app = read('src/web/App.tsx');
  assert.match(app, /<GpaPage topLevel>/);
  assert.match(app, /<GpaPage title="Target GPA" topLevel>/);
  assert.match(app, /<GpaPage title="Attendance" backTab="Today">/);
});
