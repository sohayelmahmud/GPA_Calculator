import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  apiErrorMessage, isFailureBody, isRetryableSyncStatus, preferenceVersionOf,
} from '../src/shared/apiErrors.ts';
import { isDeletedAccountKey } from '../src/shared/accountScope.ts';
import { isRetryableReplayStatus } from '../src/shared/offlineQueue.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('ok:false body is a failure, never a false success', () => {
  assert.equal(isFailureBody({ ok: false, error: 'mirror failed' }), true);
  assert.equal(isFailureBody({ ok: true }), false);
  assert.equal(isFailureBody({ preferences: {} }), false);
  assert.equal(isFailureBody(null), false);
  // Every CR save path goes through parseJsonResponse, which now
  // throws on ok:false; callers keep the form open with the error.
  const api = read('../src/web/lib/studentHubApi.ts');
  assert.match(api, /!response\.ok \|\| isFailureBody\(parsed\)/);
  const cr = read('../src/web/components/you/CrEditPages.tsx');
  for (const call of [
    'await updateCrExam', 'await deleteCrBulkClassException',
    'await createCrSlot', 'await updateStudentHubTask',
  ]) assert.ok(cr.includes(call), call);
  const you = read('../src/web/components/you/YouTab.tsx');
  assert.match(you, /await onApplyCr\(crMessage/);
  assert.match(you, /setCrApplyError\(applyError/);
});

test('413 is clear, retryable, and keeps queued work', () => {
  const message = apiErrorMessage(413, 'Request body too large', 'Unable to save plan');
  assert.match(message, /too large to send/);
  assert.match(message, /still on this device/);
  assert.match(message, /try again/);
  assert.equal(isRetryableSyncStatus(413), true);
  assert.equal(isRetryableReplayStatus(413), true);
  assert.equal(isRetryableSyncStatus(400), false);
  assert.equal(apiErrorMessage(500, 'Mirror failed', 'Unable to save exam'), 'Mirror failed');
  assert.match(apiErrorMessage(502, '', 'Unable to save exam'), /Please try again/);
  // Guest GPA merge keeps the guest copy and says why on 413.
  const guest = read('../src/web/components/shared/GuestMergePrompt.tsx');
  assert.match(guest, /status === 413/);
  assert.match(guest, /isFailureBody\(body\)/);
  // Plan sync failure surfaces with a Retry button.
  const plans = read('../src/web/components/study/StudyPlansPage.tsx');
  assert.match(plans, /lastPlanSyncError/);
  assert.match(plans, />\s*Retry\s*</);
});

test('preference version is read defensively, absent is fine', () => {
  assert.equal(preferenceVersionOf({ version: 3 }), 3);
  assert.equal(preferenceVersionOf({ preferencesVersion: 'v2' }), 'v2');
  assert.equal(preferenceVersionOf({ updatedAt: 123 }), 123);
  assert.equal(preferenceVersionOf({ preferences: {} }), undefined);
  assert.equal(preferenceVersionOf(null), undefined);
  const api = read('../src/web/lib/studentHubApi.ts');
  assert.match(api, /response\.status === 409/);
  assert.match(api, /preferenceWriteChain/);
});

test('deleted account keys purge, guest and other accounts survive', () => {
  for (const key of [
    'studenthub_study_plans_v1:user-a',
    'studenthub_study_plan_queue_v1:user-a',
    'studenthub_task_queue_v1:user-a',
    'studenthub_tasks_v2:user-a:BCS:2:B',
    'studenthub_schedule_v1:user-a:BCS:2:B',
    'studenthub_cr_status_v1:user-a',
    'studenthub_preferences_pending_sync_v1:user-a:attendance',
    'studenthub_guest_merge_decision_v1:user-a',
    'studenthub_dropped_courses_v1:user-a:user:all:pending-sync',
    'studenthub_target_gpa_v1_user-a',
    'gpa_calc_user_user-a',
    'gpa_calc_queue_user-a',
    'gpa_calc_active_semester_v1_user-a',
  ]) assert.equal(isDeletedAccountKey(key, 'user-a'), true, key);

  for (const key of [
    'gpa_calc_guest_v1',
    'studenthub_study_plans_v1:guest',
    'studenthub_bookmarked_papers_v1',
    'studenthub_study_plans_v1:user-b',
    'studenthub_target_gpa_v1_user-b',
    'studenthub_theme_v1',
    // Substring of another id must not match.
    'studenthub_study_plans_v1:user-a2',
  ]) assert.equal(isDeletedAccountKey(key, 'user-a'), false, key);

  for (const path of [
    '../src/web/components/settings/AccountSecurityView.tsx',
    '../src/web/components/gpa/Profile.tsx',
  ]) assert.match(read(path), /clearDeletedAccountCaches\(/, path);
});
