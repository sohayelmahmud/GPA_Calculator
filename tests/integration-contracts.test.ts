// Integration contracts (22 Dec audit-fix merge): the client queue
// replay, preferences version and study-plan remap wiring must match
// the backend contracts they were built against in parallel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { preferencePatchBody } from '../src/shared/preferences.ts';
import { serverCodeOf } from '../src/shared/apiErrors.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('queue replay sends X-StudentHub-Owner-Id on every replay path', () => {
  // Task queue, plan queue and GPA mutation queue: each replay names
  // its owner so the server 409 owner_mismatch guard can hold work
  // queued under another account instead of cross-applying it.
  assert.match(read('src/web/lib/studentHubApi.ts'),
    /'X-StudentHub-Owner-Id': ownerId/);
  assert.match(read('src/web/lib/studentHubApi.ts'),
    /createStudentHubTask\(body, userId\)/);
  assert.match(read('src/web/lib/studyPlans.ts'),
    /'X-StudentHub-Owner-Id': ownerId/);
  assert.match(read('src/web/hooks/useData.ts'),
    /'X-StudentHub-Owner-Id': uid/);
  // owner_mismatch is retryable/held everywhere, never dropped or
  // mistaken for a plan-id conflict remap.
  assert.match(read('src/web/lib/activeAccount.ts'), /code === 'owner_mismatch'/);
  assert.match(read('src/web/lib/studyPlans.ts'),
    /code === 'owner_mismatch'\) throw error/);
  assert.match(read('src/web/hooks/useData.ts'),
    /code === 'owner_mismatch'\) \{\s*\/\/ Belongs to another account/);
  assert.equal(serverCodeOf({ code: 'owner_mismatch' }), 'owner_mismatch');
  assert.equal(serverCodeOf({}), '');
});

test('preferences client body matches backend version contract', () => {
  // Backend: PUT { preferences, version } -> 409
  // { code: preferences_conflict, preferences, version } on stale.
  assert.deepEqual(preferencePatchBody({ mode: 'dark' }, 3),
    { preferences: { mode: 'dark' }, version: 3 });
  const api = read('src/web/lib/studentHubApi.ts');
  assert.match(api, /preferencePatchBody\(patch, version\)/);
  assert.match(api, /response\.status === 409/);
  assert.match(api, /preferenceVersionOf\(body\)/);
  const backend = read('src/worker/routes/academic.ts');
  assert.match(backend, /code: 'preferences_conflict'/);
  assert.match(backend, /body\?\.version \?\? body\?\.baseVersion/);
});

test('plan client uses backend remapId + remappedFromId, one plan', () => {
  const plans = read('src/web/lib/studyPlans.ts');
  assert.match(plans, /error\.remapId = parsed\.remapId/);
  assert.match(plans, /stableRemap\(userId, op\.plan\.id, \(error as \{ remapId\?: string \}\)\?\.remapId\)/);
  assert.match(plans, /remappedFromId: op\.plan\.id/);
  const backend = read('src/worker/routes/studyPlans.ts');
  assert.match(backend, /remapId: await remapIdFor\(user\.id, plan\.id\)/);
  assert.match(backend, /study_plan_remaps/);
});

test('CR exam edit form can move an exam to another section', () => {
  const page = read('src/web/components/you/CrEditPages.tsx');
  assert.match(page, /Section \(change to move this exam\)/);
  assert.match(page, /originalProgram: draft\.originalProgram/);
  assert.match(page, /originalSemester: draft\.originalSemester/);
  assert.match(page, /originalSection: draft\.originalSection/);
  assert.match(page, /program: editing \? draft\.moveProgram : target\.program/);
  const api = read('src/web/lib/studentHubApi.ts');
  assert.match(api, /originalProgram\?: string; originalSemester\?: number; originalSection\?: string/);
});

import { planStats } from '../src/shared/studyPlan.ts';
import { isValidDateString } from '../src/shared/classExceptions.ts';

test('leftover: plan past target with unscheduled topic is behind', () => {
  const plan: any = {
    id: 'p1', name: 'Finals', targetDate: '2026-12-20', courseCode: null,
    topicsPerDay: 2, restDays: [], revisionBufferDays: 0, tags: [],
    archived: false, createdAt: '2026-12-01', updatedAt: '2026-12-01',
    items: [{ id: 'i1', title: 'Trees', sortOrder: 0, scheduledDate: null, done: false, doneAt: null }],
  };
  assert.equal(planStats(plan, '2026-12-22').status, 'behind');
  assert.equal(planStats(plan, '2026-12-19').status, 'on-track');
});

test('leftover: impossible dates rejected, real leap day accepted', () => {
  assert.equal(isValidDateString('2026-02-31'), false);
  assert.equal(isValidDateString('2027-02-29'), false);
  assert.equal(isValidDateString('2028-02-29'), true);
  assert.equal(isValidDateString('2026-12-22'), true);
  const cr = read('src/worker/routes/cr.ts');
  assert.equal((cr.match(/isValidDateString\(date\)/g) ?? []).length, 2);
});

test('leftover: get_profile returns only promised fields', () => {
  const mcp = read('src/worker/routes/mcp.ts');
  assert.match(mcp, /Only the fields profile:read promises/);
  assert.doesNotMatch(mcp, /const \{ hasPassword, \.\.\.profile \}/);
});

test('leftover: Saved papers include off-course bookmarks', () => {
  assert.match(read('src/worker/routes/papers.ts'), /JOIN papers p ON p\.id = s\.paper_id/);
  assert.match(read('src/web/components/papers/PapersPage.tsx'),
    /\[\.\.\.papers, \.\.\.recent, \.\.\.savedRows\]/);
});

test('leftover: CR pages guard stale section loads', () => {
  const page = read('src/web/components/you/CrEditPages.tsx');
  assert.equal((page.match(/const seq = \+\+loadSeq\.current/g) ?? []).length, 4);
  assert.equal((page.match(/seq !== loadSeq\.current/g) ?? []).length, 4);
});
