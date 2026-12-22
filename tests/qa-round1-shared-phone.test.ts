// QA Round 1 — shared phone: A -> logout -> B (report/06 item 1,
// report/03 "Queued preference sync", "Global caches", "Cached identity").
//
// EXPECTED on current code (studenthub 169f6fd, audit base c00fa04):
//   FAIL: every test named [R1-FAIL]
//   PASS: every test named [R1-PASS]  (regression guards, already owner-bound)
// Not in package.json test list on purpose (QA must not edit it).
// Coordinator run: node --test tests/qa-round1-shared-phone.test.ts
//
// These are source-invariant tests (same technique as tests/mcp.test.ts
// reading AiAccessView) because the leaks live in React/localStorage code
// with no DOM harness in this repo. They assert the *invariant* (owner in
// key / owner rechecked before write / cleared on logout), accepting
// several spellings. If the fix renames a helper, adapt the pattern, do
// not delete the case. Manual acceptance script is in the QA report.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const api = src('src/web/lib/studentHubApi.ts');
const plansLib = src('src/web/lib/studyPlans.ts');
const app = src('src/web/App.tsx');
const useData = src('src/web/hooks/useData.ts');
const tasksPage = src('src/web/components/tasks/TasksPage.tsx');
const taskSettings = src('src/web/components/tasks/taskSettings.ts');
const planSettings = src('src/web/components/study/planSettings.ts');
const papersPage = src('src/web/components/papers/PapersPage.tsx');
const paperStore = src('src/web/components/papers/paperStore.ts');
const studentHub = src('src/web/pages/StudentHub.tsx');
const accountScope = src('src/shared/accountScope.ts');
const activeAccount = src('src/web/lib/activeAccount.ts');

// A storage key is owner-bound if the key expression interpolates an
// owner/user/scope identifier, or a scoped()/ownerScopedKey() helper
// is applied — directly on the literal, or on a const holding it
// (const CACHE_KEY = '...'; ownerScopedKey(CACHE_KEY, ownerId)).
const ownerBound = (text: string, keyName: string) => {
  if (new RegExp(`${keyName}[^\\n;]*(\\$\\{[^}]*(owner|user|scope|cacheId)|scoped\\()`, 'i').test(text)) return true;
  if (new RegExp(`ownerScopedKey\\(\\s*['"]${keyName}[^'"]*['"]\\s*,\\s*(owner|user|scope)`, 'i').test(text)) return true;
  const constName = text.match(new RegExp(`const (\\w+) = ['"]${keyName}[^'"]*['"]`))?.[1];
  return Boolean(constName
    && new RegExp(`(ownerScopedKey|scoped)\\(\\s*${constName}\\s*,\\s*(owner|user|scope)`, 'i').test(text));
};

test('[R1-FAIL] preference sync rechecks owner before writing under a new session', () => {
  // Bug: syncPreferenceKey chains updatePreferences(patch) with no check
  // that the session still belongs to ownerId (studentHubApi ~127-140).
  // A queues target/attendance/grid/onboarding/active-semester, logs out,
  // B logs in, chain fires with B's cookie.
  const fn = api.slice(api.indexOf('export function syncPreferenceKey'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(
    body,
    /(currentOwner|currentUser|sessionOwner|getCurrentUserId|assertActiveAccountOwner\(ownerId\)|ownerId\s*!==|!==\s*ownerId)/,
    'syncPreferenceKey must compare live session owner to ownerId inside the chained callback, before updatePreferences',
  );
  // The check must be inside the chain, not only at enqueue time.
  const chainAt = body.indexOf('.then(');
  const checkAt = body.search(/(currentOwner|currentUser|sessionOwner|getCurrentUserId|assertActiveAccountOwner\(ownerId\)|ownerId\s*!==|!==\s*ownerId)/);
  assert.ok(checkAt > chainAt, 'owner check must run when the queued push executes, not when queued');
});

test('[R1-FAIL] direct preference writers are owner-bound too (task/plan settings, task lists)', () => {
  // updatePreferences callers outside syncPreferenceKey have the same
  // race: a slow PUT from A resolving after B signs in writes to B.
  for (const [name, text] of [['taskSettings', taskSettings], ['planSettings', planSettings], ['TasksPage', tasksPage]] as const) {
    assert.match(
      text,
      /(ownerId|userId|currentUser)/,
      `${name}: updatePreferences must be gated on the owner who made the change`,
    );
  }
});

test('[R1-FAIL] CR status cache is owner-scoped (no A CR/owner/application shown to B offline)', () => {
  assert.ok(
    ownerBound(api, 'studenthub_cr_status') || /crStatusKey\(|cr_status_v\\d+:\\$\\{/.test(api),
    "fetchCrStatus must not use the bare global 'studenthub_cr_status_v1' key",
  );
  assert.match(api, /fetchCrStatus\(\s*(ownerId|userId)/, 'fetchCrStatus needs the owner id to scope the cache');
});

test('[R1-FAIL] task list names / tab order / task order caches are owner-scoped', () => {
  for (const key of ['studenthub_task_groups_v1', 'studenthub_task_list_order_v1', 'studenthub_task_order_v1']) {
    assert.ok(ownerBound(tasksPage, key), `${key} must include the owner id; A list names must not render for B or persist into B preferences`);
  }
});

test('[R1-FAIL] task settings and plan settings caches are owner-scoped', () => {
  assert.ok(ownerBound(taskSettings, 'studenthub_task_settings'), 'task settings cache must be per-owner');
  assert.ok(ownerBound(planSettings, 'studenthub_plan_settings'), 'plan settings cache must be per-owner');
});

test('[R1-FAIL] recent papers (and paper page counts) are owner-scoped or cleared on logout', () => {
  assert.ok(
    ownerBound(papersPage, 'studenthub_recent_papers') || /loadRecentPapers\(\s*(owner|user|scope)/.test(papersPage + studentHub),
    'recent papers must not be one global list shared by A, guest and B',
  );
  assert.ok(ownerBound(paperStore, 'studenthub_paper_pages'), 'paper page-count cache must be per-owner or explicitly treated as public data');
});

test('[R1-FAIL] logout clears/quarantines every account-derived global cache, keeps guest work', () => {
  // Bug: handleLogout clears cached user + GPA cache/queue only.
  const logout = app.slice(app.indexOf('const handleLogout'));
  const body = logout.slice(0, logout.indexOf('\n  };'));
  assert.match(
    body,
    /(clearAccount|clearUser|quarantine|removeItem)/,
    'logout must clear/quarantine account caches beyond GPA',
  );
  // Implemented shape: logout records owner=null, which clears the
  // enumerated global account caches (guest work keys survive).
  assert.match(body, /setActiveAccountOwner\(null\)/,
    'logout must record the owner change that clears global caches');
  assert.match(activeAccount, /clearGlobalAccountCaches[\s\S]{0,600}localStorage\.removeItem\(key\)/,
    'the owner-change clear must actually remove the global keys');
  assert.match(activeAccount, /isGlobalAccountCacheKey\(key\) && !isGuestWorkKey\(key\)/,
    'guest work awaiting a merge choice must survive the clear');
  for (const key of ['cr_status', 'task_groups', 'task_list_order', 'task_settings', 'plan_settings', 'recent_papers']) {
    assert.match(accountScope, new RegExp(`studenthub_${key}_v1`),
      `global-cache clear list must cover ${key}`);
  }
});

test('[R1-FAIL] task/plan replay in-flight guard is per-owner, B is not handed A promise', () => {
  // Bug: single global replayInFlight in both libs; replayTaskQueue(B)
  // returns A's promise and B queue never flushes. Also A replay must
  // stop/park if session switched mid-replay (see offline file).
  for (const [name, text] of [['studentHubApi', api], ['studyPlans', plansLib]] as const) {
    assert.match(text, /replayInFlight\s*=\s*new Map|replayInFlightBy|Map<string,\s*Promise/,
      `${name}: replay guard must be keyed by userId`);
  }
});

test('[R1-FAIL] GPA flush guard is per-owner (B flush not skipped while A flush runs)', () => {
  assert.match(useData, /syncingByOwnerRef = useRef\(new Map/,
    'useData syncing flag must be per-user; a global flag lets B skip flush/server snapshot');
  assert.match(useData, /syncingByOwnerRef\.current\.get\(uid\)/,
    'flush must consult the per-owner guard, not a global one');
});

test('[R1-FAIL] privilege state resets on user-id change, not only on logout-to-guest', () => {
  // A -> B without an intermediate null render (or offline CR cache hit)
  // must not keep A isOwner/crSections/crApplication/isAdmin on screen.
  assert.match(studentHub, /setIsOwner\(false\); setCrSections\(\[\]\); setCrApplication\(null\)/,
    'CR/owner state must reset when there is no user');
  // A -> B: App keys StudentHub by user id, so the whole page (CR,
  // owner, admin state included) remounts fresh for the new account
  // instead of carrying A's privilege state into B's render.
  assert.match(app, /<StudentHub\s*\n\s*key=\{user\?\.id \?\? 'guest'\}/,
    'StudentHub must remount per user id so privilege state cannot carry over');
  assert.match(studentHub, /fetchCrStatus\(user\.id\)/,
    'CR status fetch must be bound to the current user id');
});

// --- Already-correct owner binding: keep it that way ---------------------

test('[R1-PASS] task queue, plan cache/queue, GPA cache/queue, bookmarks are per-owner', () => {
  assert.match(api, /studenthub_task_queue_v1:\$\{encodeURIComponent\(userId\)\}/);
  assert.match(plansLib, /studenthub_study_plans_v1:\$\{encodeURIComponent\(ownerId \?\? 'guest'\)\}/);
  assert.match(plansLib, /studenthub_study_plan_queue_v1:\$\{encodeURIComponent\(userId\)\}/);
  assert.match(useData, /gpa_calc_user_\$\{userId\}/);
  assert.match(useData, /gpa_calc_queue_\$\{userId\}/);
  assert.match(paperStore, /scoped\(BOOKMARK_KEY, scope\)/);
});

test('[R1-PASS] tasks cache, target/attendance/grid/active-semester keys carry owner', () => {
  assert.match(api, /studenthub_tasks_v2:\$\{encodeURIComponent\(cacheId \|\| 'guest'\)\}/);
  assert.match(api, /gpa_calc_active_semester_v1_\$\{userId \?\? 'guest'\}/);
  assert.match(api, /studenthub_target_gpa_v1.*userId \?\? 'guest'/s);
  assert.match(api, /studenthub_attendance_v1.*userId \?\? 'guest'/s);
  assert.match(api, /studenthub_grid_favourites_v1.*userId \?\? 'guest'/s);
});

test('[R1-PASS] GPA queued edits park instead of sending under the next account', () => {
  assert.match(useData, /currentUserRef\.current !== uid/);
});

test('[R1-PASS] dropped/hidden courses, schedule and user academic profile keys carry owner', () => {
  assert.match(api, /encodeURIComponent\(userId \?\? 'guest'\)/);
  assert.match(api, /SCHEDULE_CACHE_KEY\}:\$\{encodeURIComponent\(userId \?\? 'guest'\)\}/);
  assert.match(api, /USER_ACADEMIC_PROFILE_KEY\}:\$\{encodeURIComponent\(userId\)\}/);
  assert.match(api, /getDroppedCoursesStorageKey[\s\S]{0,300}userId \?\? 'guest'/);
  assert.match(api, /getHiddenCoursesStorageKey[\s\S]{0,300}userId \?\? 'guest'/);
});

test('[R1-FAIL] onboarding-seen is read owner-aware (A seen must not suppress B onboarding)', () => {
  // loadOnboardingSeen() takes no owner and reads the bare global flag;
  // the owner key is written but the read path ignores it, so on a shared
  // phone B inherits A onboarding state (and a queued sync can then push
  // that state into B account — see preference-sync case above).
  assert.match(api, /export function loadOnboardingSeen\(\s*(ownerId|userId)/,
    'loadOnboardingSeen must take the owner and ignore another account flag');
});
