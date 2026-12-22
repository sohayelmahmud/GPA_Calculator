// QA Round 1 — offline replay: overwrite, temp actions, duplicates
// (report/06 items 1+3, report/03 "Just-created temp tasks",
// "Replay overwrites newer queued work").
//
// EXPECTED on current code: [R1-FAIL] fail, [R1-PASS] pass.
// Coordinator run: node --test tests/qa-round1-offline-replay.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { enqueueTaskOp, replayTaskOps, type TaskQueueOp } from '../src/shared/offlineQueue.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const api = src('src/web/lib/studentHubApi.ts');
const plansLib = src('src/web/lib/studyPlans.ts');
const studentHub = src('src/web/pages/StudentHub.tsx');
const tasksRoute = src('src/worker/routes/tasks.ts');
const queueLib = src('src/shared/offlineQueue.ts');
const planQueueLib = src('src/shared/studyPlan.ts');
const body = { scope: 'personal', title: 'Revise DS', dueAt: '2026-12-20T10:00:00.000Z' };

// --- Replay must merge progress with the CURRENT queue --------------------
// Reproduction (manual, current code): queue [update#1]; start replay on
// slow network; while in flight enqueue [done#2] (storage = [update,done]);
// replay finishes op1 and writeCache(remaining=[]) — done#2 erased.

test('[R1-FAIL] task replay progress merges with queue as it is now, not the snapshot', () => {
  const replay = api.slice(api.indexOf('export function replayTaskQueue'));
  const block = replay.slice(0, replay.indexOf('\n}\n'));
  assert.doesNotMatch(block, /\(remaining\) => writeCache\(taskQueueKey\(userId\), remaining\)/,
    'bare snapshot overwrite erases ops queued during replay');
  assert.match(block, /loadTaskQueue\(userId\)/,
    'progress callback must re-read current queue and remove only settled ops');
});

test('[R1-FAIL] plan replay progress merges with queue as it is now, not the snapshot', () => {
  const replay = plansLib.slice(plansLib.indexOf('export function replayPlanQueue'));
  const block = replay.slice(0, replay.indexOf('\n}\n'));
  assert.doesNotMatch(block, /queue = rest;\s*writeJson\(queueKey\(userId\), queue\)/,
    'bare snapshot overwrite erases plan ops queued during replay');
  // Implemented shape: storage-driven engine — each round loads the
  // current queue and settles the op into a fresh load.
  assert.match(block, /load: \(\) => loadQueue\(userId\)/,
    'plan replay must re-read the stored queue through the engine load callback');
  assert.match(planQueueLib, /save\(settleStudyPlanOp\(load\(\), op\)\)/,
    'settled plan ops merge into the queue as it is now');
});

test('[R1-FAIL] task/plan replay stops or parks when session owner changes mid-replay', () => {
  // Owner-bound replay (item 1): ops queued by A must never execute
  // with B cookie if A logs out / B logs in during replay.
  for (const [name, text] of [['tasks', api], ['plans', plansLib]] as const) {
    assert.match(text, /(currentOwner|currentUser|sessionOwner|isActiveAccountOwner\(userId\)|assertActiveAccountOwner\(userId\))/,
      `${name} replay must recheck session owner before each op`);
  }
});

// --- Temp tasks: queue first, stable unique temp/idempotency id -----------

test('[R1-FAIL] online task create is queued before POST, so temp actions fold into it', () => {
  // Bug: optimistic temp task + direct POST; toggle/edit/delete during
  // the POST queue against a negative id with no queued create, then
  // drop on replay (delete resurrects). Fix direction item 3: enqueue
  // create immediately, replay sends it.
  const save = studentHub.slice(studentHub.indexOf('onSave={async'));
  const block = save.slice(0, save.indexOf('onDelete={async'));
  const enqueueAt = block.search(/(enqueue|queue)TaskMutation\(\{[^}]*kind: 'create'/);
  const postAt = block.indexOf('createStudentHubTask(body)');
  assert.ok(enqueueAt >= 0, 'create must be enqueued (stable temp id) before/without waiting for POST');
  assert.ok(postAt < 0 || enqueueAt < postAt, 'enqueue must precede the network create');
});

test('[R1-FAIL] temp ids cannot collide in the same millisecond (tasks and tags)', () => {
  assert.doesNotMatch(studentHub, /id: editing\?\.id \?\? -Date\.now\(\)/,
    'temp task id must be unique (uuid/counter+random), not -Date.now()');
  assert.doesNotMatch(studentHub, /\{ id: -Date\.now\(\), scope, title, color \}/,
    'temp tag id must be unique too');
});

test('[R1-FAIL] actions on a temp task are rewritten to the real id when create lands', () => {
  // Even with queue-first creates, an action taken while POST in flight
  // must end up applied to the real server id (or folded into create),
  // for toggle, edit AND delete. Pin a temp->real rewrite / fold path.
  assert.match(studentHub + api, /(tempId.*real|realId|rewrite|idMap|resolveTemp)/i,
    'need temp->real id rewriting for actions queued against a temp task');
});

// --- Idempotent create: no duplicates on retry -----------------------------

test('[R1-FAIL] task create carries a client idempotency id and server dedupes on it', () => {
  // Bug: replay create succeeds, done-toggle fails retryably, whole op
  // retries -> second POST -> duplicate task. Also response-lost retry.
  assert.match(api + studentHub, /(clientId|idempotency|tempId)[\s\S]{0,120}(body|create)/i,
    'create body must carry the stable client/temp id');
  assert.match(tasksRoute, /(client_id|clientId|idempotency)/,
    'server tasks POST must dedupe by (created_by, client id) and return the existing task');
});

test('[R1-FAIL] create+done replay does not re-create when only the done step failed', () => {
  const replay = api.slice(api.indexOf('export function replayTaskQueue'));
  const block = replay.slice(0, replay.indexOf('\n}\n'));
  // Acceptable fixes: server idempotency (above) OR persisting the real
  // id into the queued op after create, before toggle. Bare
  // create-then-toggle in one op with no persistence is the bug.
  assert.match(block + tasksRoute, /(client_id|clientId|idempotency|realId|serverId)/,
    'create+done must be resumable without duplicating the task');
});

// --- Pure queue logic that already works: regression guards ----------------

test('[R1-PASS] edit/done fold into queued create; delete cancels it', () => {
  let q: TaskQueueOp[] = enqueueTaskOp([], { kind: 'create', tempId: -1, body, done: false });
  q = enqueueTaskOp(q, { kind: 'update', id: -1, body: { ...body, title: 'Revise OOP' } });
  q = enqueueTaskOp(q, { kind: 'done', id: -1, done: true });
  assert.equal(q.length, 1);
  assert.deepEqual(enqueueTaskOp(q, { kind: 'delete', id: -1 }), []);
});

test('[R1-PASS] replay stops at retryable failure keeping order; drops genuine 4xx', async () => {
  const q: TaskQueueOp[] = [
    { kind: 'update', id: 1, body },
    { kind: 'done', id: 2, done: true },
  ];
  let stored = [...q];
  const retryable = await replayTaskOps({
    load: () => stored,
    save: (next) => { stored = next; },
    apply: async () => { throw Object.assign(new Error('x'), { status: 503 }); },
    isRetryable: (e) => (e as { status?: number }).status === 503,
  });
  assert.deepEqual(retryable.remaining, q);
  stored = [...q];
  const dropped = await replayTaskOps({
    load: () => stored,
    save: (next) => { stored = next; },
    apply: async (op) => {
      if (op.kind === 'update') throw Object.assign(new Error('x'), { status: 404 });
    },
    isRetryable: () => false,
  });
  assert.equal(dropped.applied, 1);
  assert.deepEqual(dropped.remaining, []);
});

test('[R1-PASS] desired-state done is idempotent (not a blind toggle)', () => {
  let q: TaskQueueOp[] = enqueueTaskOp([], { kind: 'done', id: 5, done: true });
  q = enqueueTaskOp(q, { kind: 'done', id: 5, done: true });
  assert.deepEqual(q, [{ kind: 'done', id: 5, done: true }]);
});

// --- Temp-task actions pre-sync, one at a time -----------------------------
// The combined fold above can pass while a single-action path is broken;
// pin each action a student can take on a just-created (temp) task.

test('[R1-PASS] temp task edit-only folds into queued create, done flag untouched', () => {
  let q: TaskQueueOp[] = enqueueTaskOp([], { kind: 'create', tempId: -7, body, done: true });
  q = enqueueTaskOp(q, { kind: 'update', id: -7, body: { ...body, title: 'Edited pre-sync' } });
  assert.deepEqual(q, [{ kind: 'create', tempId: -7, body: { ...body, title: 'Edited pre-sync' }, done: true }]);
});

test('[R1-PASS] temp task complete then un-complete folds to final desired state', () => {
  let q: TaskQueueOp[] = enqueueTaskOp([], { kind: 'create', tempId: -8, body, done: false });
  q = enqueueTaskOp(q, { kind: 'done', id: -8, done: true });
  assert.deepEqual(q, [{ kind: 'create', tempId: -8, body, done: true }]);
  q = enqueueTaskOp(q, { kind: 'done', id: -8, done: false });
  assert.deepEqual(q, [{ kind: 'create', tempId: -8, body, done: false }]);
});

test('[R1-PASS] temp task delete-only cancels create and leaves other queued ops alone', () => {
  let q: TaskQueueOp[] = enqueueTaskOp([{ kind: 'done', id: 42, done: true }],
    { kind: 'create', tempId: -9, body, done: false });
  q = enqueueTaskOp(q, { kind: 'delete', id: -9 });
  assert.deepEqual(q, [{ kind: 'done', id: 42, done: true }],
    'deleting a temp task must not drop unrelated queued work');
});

test('[R1-FAIL] mutation queued during replay is picked up without waiting for next trigger', () => {
  // Implemented shape: queueTaskMutation kicks replay on every
  // enqueue, and both replay engines loop on a fresh load() each
  // round, so an op queued mid-replay flushes in the same pass.
  assert.match(studentHub, /enqueueTaskMutation\(ownerId, op\);\s*\n\s*void replayTaskQueue\(ownerId\)/,
    'enqueue must kick replay');
  assert.match(queueLib, /for \(;;\) \{[\s\S]{0,200}const queue = load\(\);/,
    'task replay must re-read the stored queue each round');
  assert.match(planQueueLib, /for \(;;\) \{[\s\S]{0,200}const queue = load\(\);/,
    'plan replay must re-read the stored queue each round, not walk a snapshot');
});

test('[R1-PASS] GPA flush already re-reads its queue each iteration (merge contract)', () => {
  const useData = src('src/web/hooks/useData.ts');
  const flush = useData.slice(useData.indexOf('const flushQueue'));
  assert.match(flush, /while \(true\) \{\s*\n\s*const current = loadQueue\(uid\);/,
    'GPA flush is the reference behaviour task/plan replay must match');
});
