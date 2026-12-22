import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('nav slider index updates via useEffect (approved pre-change timing)', () => {
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  assert.match(nav, /const \[sliderIndex, setSliderIndex\] = useState\(selectedIndex < 0 \? 0 : selectedIndex\);/);
  assert.match(nav, /if \(selectedIndex >= 0\) setSliderIndex\(selectedIndex\);/);
  assert.doesNotMatch(nav, /lastSliderIndex|sliderReady/);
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

test('GPA/Target are top-level tabs, Attendance keeps back header', () => {
  const hub = read('src/web/pages/StudentHub.tsx');
  assert.match(hub, /<GpaPageLayout topLevel>/);
  assert.match(hub, /<GpaPageLayout title="Target GPA" topLevel>/);
  assert.match(hub, /<GpaPageLayout title="Attendance" onBack=\{\(\) => selectTab\('Today'\)\}>/);
});

test('custom error pages cover 404 403 500 offline maintenance', () => {
  const app = read('src/web/App.tsx');
  const page = read('src/web/pages/ErrorPage.tsx');
  const worker = read('src/worker/index.ts');
  for (const kind of ['404', '403', '500', 'offline', 'maintenance']) assert.match(page, new RegExp(kind));
  assert.match(app, /path="\*" element=\{<ErrorPage kind="404"/);
  assert.match(worker, /app\.all\('\/api\/\*'.*Not found.*404/);
  assert.match(worker, /MAINTENANCE_MODE/);
});

test('signup consent small text under Create Account, no checkbox', () => {
  const auth = read('src/web/pages/Auth.tsx');
  const button = auth.indexOf("'Create Account'");
  const consent = auth.indexOf('By continuing, you agree to our');
  assert.ok(button >= 0 && consent > button, 'consent text sits under the Create Account button');
  assert.doesNotMatch(auth, /type="checkbox"/);
  assert.match(auth, /consent: true,/);
  assert.match(auth, /<Link to="\/terms"[^>]*>Terms of Service<\/Link>/);
  assert.match(auth, /<Link to="\/privacy"[^>]*>Privacy Policy<\/Link>, and use of essential cookies\./);
  assert.doesNotMatch(auth, />essential cookies<\/Link>/, 'essential cookies is plain text, not a link');
});

test('paper thumbnails are concurrency/cache capped and never SW-cache full PDFs', () => {
  const page = read('src/web/components/papers/PapersPage.tsx');
  assert.match(page, /const THUMB_CACHE_MAX = 60;/);
  assert.match(page, /const THUMB_CONCURRENCY = 2;/);
  assert.match(page, /while \(thumbCache\.size > THUMB_CACHE_MAX\)/);
  assert.match(page, /cache: 'no-store'/);
  assert.match(page, /if \(!response\.ok\) return null;/);
  assert.match(page, /loadingTask\.destroy\(\)/);
  assert.match(page, /ACCOUNT_CHANGE_EVENT, \(\) => thumbCache\.clear\(\)/);
});

test('paper viewer renders pages lazily and destroys its document', () => {
  const viewer = read('src/web/components/papers/PaperViewer.tsx');
  assert.match(viewer, /new IntersectionObserver/);
  assert.match(viewer, /rootMargin: '800px 0px'/);
  assert.match(viewer, /if \(rendering >= 2\)/);
  assert.match(viewer, /slot\.style\.aspectRatio/);
  assert.match(viewer, /if \(!response\.ok\) throw/);
  assert.match(viewer, /loadingTask\.destroy\(\)/);
  assert.match(viewer, /abort\.abort\(\)/);
});

test('papers SW cache is bounded, best-effort and cleared on logout', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /const PAPERS_CACHE_MAX = 20;/);
  assert.match(sw, /trimPapersCache/);
  assert.match(sw, /request\.cache !== 'no-store'/);
  // Quota failure is caught, never rejects the paper fetch.
  assert.match(sw, /catch \{ \/\* offline copy is a bonus/);
  const active = read('src/web/lib/activeAccount.ts');
  assert.match(active, /caches\.delete\('studenthub-papers-v1'\)/);
  assert.match(read('src/web/App.tsx'), /setActiveAccountOwner\(null\)/);
});

test('SW shell install is independent and only recognizable shells are cached', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /Promise\.allSettled\(APP_SHELL\.map/);
  assert.doesNotMatch(sw, /cache\.addAll\(/);
  assert.match(sw, /html\.includes\('id="root"'\) && html\.includes\('\/assets\/'\)/);
  assert.doesNotMatch(sw, /cache\.put\(request, response\.clone\(\)\)\.catch/);
});

test('SW update reload waits for dirty forms', () => {
  const main = read('src/web/main.tsx');
  assert.match(main, /editedFields/);
  assert.match(main, /hasDirtyForm/);
  assert.match(main, /if \(!hasDirtyForm\(\)\) \{\s*window\.location\.reload\(\);/);
  assert.match(main, /setTimeout\(reloadWhenClean, 3000\)/);
});

test('top margin reduced on all pages, status bar follows theme top colour', () => {
  const hub = read('src/web/pages/StudentHub.tsx');
  assert.match(hub, /'pb-6 pt-3' : activeTab === 'Today' \? 'pb-32 pt-2' : activeTab === 'Attendance' \? 'pb-32 pt-0' : 'pb-32 pt-3'/);
  const theme = read('src/web/lib/theme.ts');
  assert.match(theme, /glass: \{ light: '#c7dbfb', dark: '#16233d' \}/);
  assert.match(theme, /primary: \{ light: '#f3f4f1', dark: '#10141c' \}/);
  assert.match(theme, /meta\[name="theme-color"\]/);
});
