import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  guestMergeDecisionKey, guestWorkFingerprint, isGlobalAccountCacheKey,
  isGuestWorkKey, ownerScopedKey,
} from '../src/shared/accountScope.ts';
import {
  enqueueStudyPlanOp, replayStudyPlanOps, settleStudyPlanOp,
  type StudyPlan, type StudyPlanQueueOp,
} from '../src/shared/studyPlan.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('global account caches are cleared, guest work and owner queues survive', () => {
  for (const key of [
    'studenthub_cr_status_v1',
    'studenthub_task_groups_v1',
    'studenthub_task_list_order_v1',
    'studenthub_task_order_v1',
    'studenthub_task_settings_v1',
    'studenthub_plan_settings_v1',
    'studenthub_recent_papers_v1',
    'studenthub_paper_pages_v1',
    'studenthub_availability_v1:BCS:2',
    'studenthub_exams_program=BCS',
    'studenthub_papers_CSC241',
    'studenthub_schedule_v1:guest:BCS:2:B',
  ]) assert.equal(isGlobalAccountCacheKey(key), true, key);

  for (const key of [
    'gpa_calc_guest_v1',
    'studenthub_study_plans_v1:guest',
    'studenthub_bookmarked_papers_v1',
    'studenthub_task_queue_v1:user-a',
    'studenthub_study_plan_queue_v1:user-a',
    'gpa_calc_queue_user-a',
    'studenthub_cr_status_v1:user-a',
    'studenthub_task_groups_v1:user-a',
    'studenthub_schedule_v1:user-a:BCS:2:B',
    'studenthub_theme_v1',
  ]) assert.equal(isGlobalAccountCacheKey(key), false, key);

  assert.equal(isGuestWorkKey('gpa_calc_guest_v1'), true);
  assert.equal(isGuestWorkKey('studenthub_study_plans_v1:guest'), true);
  assert.equal(ownerScopedKey('studenthub_cr_status_v1', 'user a'), 'studenthub_cr_status_v1:user%20a');
  assert.equal(ownerScopedKey('x', null), 'x:guest');
});

test('guest merge fingerprint changes with guest work, decision is per account', () => {
  const base = guestWorkFingerprint({ planIds: ['p1'], bookmarkIds: [3], gpaIds: ['s1'] });
  assert.equal(base, guestWorkFingerprint({ planIds: ['p1'], bookmarkIds: [3], gpaIds: ['s1'] }));
  assert.notEqual(base, guestWorkFingerprint({ planIds: ['p1', 'p2'], bookmarkIds: [3], gpaIds: ['s1'] }));
  assert.notEqual(base, guestWorkFingerprint({ planIds: ['p1'], bookmarkIds: [4], gpaIds: ['s1'] }));
  assert.notEqual(guestMergeDecisionKey('a'), guestMergeDecisionKey('b'));
});

test('guest work never merges silently (source guards)', () => {
  const plans = read('../src/web/components/study/StudyPlansPage.tsx');
  assert.doesNotMatch(plans, /clearGuestPlans|loadCachedPlans\(null\)/);
  const papers = read('../src/web/components/papers/PapersPage.tsx');
  assert.doesNotMatch(papers, /loadGuestBookmarks|clearGuestBookmarks/);
  const auth = read('../src/web/pages/Auth.tsx');
  assert.doesNotMatch(auth, /sync-guest|clearGuestData/);
  const prompt = read('../src/web/components/shared/GuestMergePrompt.tsx');
  assert.match(prompt, /Add to this account/);
  assert.match(prompt, /Keep as guest work/);
});

test('preference sync and replay are owner-bound (source guards)', () => {
  const api = read('../src/web/lib/studentHubApi.ts');
  assert.match(api, /assertActiveAccountOwner\(ownerId\);\s*\n\s*await updatePreferences\(patch, ownerId\)/);
  assert.match(api, /shouldContinue: \(\) => isActiveAccountOwner\(userId\)/);
  assert.match(api, /clientOpId/);
  const planApi = read('../src/web/lib/studyPlans.ts');
  assert.match(planApi, /shouldContinue: \(\) => isActiveAccountOwner\(userId\)/);
  const app = read('../src/web/App.tsx');
  assert.match(app, /setActiveAccountOwner\(null\)/);
  assert.match(app, /key=\{user\?\.id \?\? 'guest'\}/);
});

test('MCP revoke only succeeds after DELETE succeeds (source guard)', () => {
  const view = read('../src/web/components/settings/AiAccessView.tsx');
  assert.match(view, /if \(!res\.ok\)/);
  assert.match(view, /token is still active/);
  // No password on MCP create, expiry options untouched (decisions).
  assert.doesNotMatch(view, /currentPassword/);
  assert.match(view, /No expiry/);
});

const plan = (id: string, name: string): StudyPlan => ({
  id, name, tags: [], targetDate: null, courseCode: null, topicsPerDay: 1,
  restDays: [], revisionBufferDays: 0, archived: false,
  createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z',
  items: [],
});

test('plan replay merges mutations queued during replay', async () => {
  const store = { queue: [{ kind: 'upsert', plan: plan('p1', 'One') }] as StudyPlanQueueOp[] };
  const applied: string[] = [];
  const result = await replayStudyPlanOps({
    load: () => [...store.queue],
    save: (queue) => { store.queue = [...queue]; },
    isRetryable: () => false,
    apply: async (op) => {
      applied.push(op.kind === 'upsert' ? op.plan.name : `delete:${op.planId}`);
      if (applied.length === 1) {
        // Toggle/edit queued while the first upsert replays.
        store.queue = enqueueStudyPlanOp(store.queue, { kind: 'upsert', plan: plan('p1', 'One edited') });
        store.queue = enqueueStudyPlanOp(store.queue, { kind: 'delete', planId: 'p2' });
      }
    },
  });
  assert.equal(result.applied, 3);
  assert.deepEqual(applied, ['One', 'One edited', 'delete:p2']);
  assert.deepEqual(store.queue, []);
});

test('plan replay stops on owner change and keeps the queue', async () => {
  const store = {
    queue: [
      { kind: 'upsert', plan: plan('p1', 'One') },
      { kind: 'upsert', plan: plan('p2', 'Two') },
    ] as StudyPlanQueueOp[],
  };
  let active = true;
  const result = await replayStudyPlanOps({
    load: () => [...store.queue],
    save: (queue) => { store.queue = [...queue]; },
    isRetryable: () => true,
    shouldContinue: () => active,
    apply: async () => { active = false; },
  });
  assert.equal(result.applied, 1);
  assert.deepEqual(store.queue, [{ kind: 'upsert', plan: plan('p2', 'Two') }]);
  // Settle only removes an identical op.
  assert.equal(settleStudyPlanOp(store.queue, { kind: 'upsert', plan: plan('p2', 'Other') }).length, 1);
});
