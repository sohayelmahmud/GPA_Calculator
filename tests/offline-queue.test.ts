import assert from 'node:assert/strict';
import test from 'node:test';
import { applyQueuedOps, enqueueTaskOp, isRetryableReplayStatus, isValidTaskQueue, replayTaskOps, type TaskQueueOp } from '../src/shared/offlineQueue.ts';

const body = { scope: 'personal', title: 'Revise DS', dueAt: '2026-12-20T10:00:00.000Z' };

test('done ops keep only the latest desired state', () => {
  let queue: TaskQueueOp[] = [];
  queue = enqueueTaskOp(queue, { kind: 'done', id: 5, done: true });
  queue = enqueueTaskOp(queue, { kind: 'done', id: 5, done: false });
  assert.deepEqual(queue, [{ kind: 'done', id: 5, done: false }]);
});

test('edit and done fold into a queued create; delete cancels it', () => {
  let queue = enqueueTaskOp([], { kind: 'create', tempId: -1, body, done: false });
  queue = enqueueTaskOp(queue, { kind: 'update', id: -1, body: { ...body, title: 'Revise OOP' } });
  queue = enqueueTaskOp(queue, { kind: 'done', id: -1, done: true });
  assert.equal(queue.length, 1);
  const create = queue[0] as Extract<TaskQueueOp, { kind: 'create' }>;
  assert.equal(create.body.title, 'Revise OOP');
  assert.equal(create.done, true);
  queue = enqueueTaskOp(queue, { kind: 'delete', id: -1 });
  assert.deepEqual(queue, []);
});

test('delete supersedes queued update/done and blocks later ops', () => {
  let queue: TaskQueueOp[] = [
    { kind: 'update', id: 7, body },
    { kind: 'done', id: 7, done: true },
  ];
  queue = enqueueTaskOp(queue, { kind: 'delete', id: 7 });
  assert.deepEqual(queue, [{ kind: 'delete', id: 7 }]);
  queue = enqueueTaskOp(queue, { kind: 'done', id: 7, done: false });
  assert.deepEqual(queue, [{ kind: 'delete', id: 7 }]);
});

test('applyQueuedOps renders cached tasks with pending changes', () => {
  const cached = [
    { id: 1, title: 'Bio lab', dueAt: '2026-12-16T07:30:00.000Z', done: false },
    { id: 2, title: 'EW quiz', dueAt: '2026-12-15T18:59:00.000Z', done: false },
  ];
  const queue: TaskQueueOp[] = [
    { kind: 'done', id: 2, done: true },
    { kind: 'delete', id: 1 },
    { kind: 'create', tempId: -9, body, done: false },
  ];
  const result = applyQueuedOps(cached, queue, (op) => ({
    id: op.tempId,
    title: String(op.body.title),
    dueAt: String(op.body.dueAt),
    done: op.done,
  }));
  assert.deepEqual(result.map((task) => [task.id, task.done]), [[2, true], [-9, false]]);
});

test('isValidTaskQueue rejects corrupt storage', () => {
  assert.equal(isValidTaskQueue([{ kind: 'done', id: 1, done: true }]), true);
  assert.equal(isValidTaskQueue([{ kind: 'done', id: 'x' }]), false);
  assert.equal(isValidTaskQueue('nope'), false);
  assert.equal(isValidTaskQueue(null), false);
});

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
const classify = (error: unknown) => isRetryableReplayStatus((error as { status?: number })?.status);

test('401 during replay keeps every op queued, in order', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'update', id: 1, body },
    { kind: 'done', id: 2, done: true },
    { kind: 'delete', id: 3 },
  ];
  const attempted: string[] = [];
  const result = await replayTaskOps(queue, async (op) => {
    attempted.push(op.kind);
    throw httpError(401); // session expired while offline
  }, classify);
  assert.equal(result.applied, 0);
  assert.deepEqual(result.dropped, []);
  assert.deepEqual(result.remaining, queue);
  // Replay stops at the 401 instead of trying (and dropping) the rest.
  assert.deepEqual(attempted, ['update']);
});

test('ops kept after a 401 replay in order once signed in again', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'create', tempId: -1, body, done: false },
    { kind: 'update', id: 2, body },
    { kind: 'done', id: 3, done: true },
  ];
  const first = await replayTaskOps(queue, async () => { throw httpError(401); }, classify);
  assert.deepEqual(first.remaining, queue);

  const appliedOrder: string[] = [];
  const persisted: TaskQueueOp[][] = [];
  const second = await replayTaskOps(first.remaining, async (op) => {
    appliedOrder.push(op.kind);
  }, classify, (remaining) => persisted.push(remaining));
  assert.equal(second.applied, 3);
  assert.deepEqual(second.remaining, []);
  assert.deepEqual(second.dropped, []);
  assert.deepEqual(appliedOrder, ['create', 'update', 'done']);
  // Queue persisted after each op, ending empty.
  assert.deepEqual(persisted.map((q) => q.length), [2, 1, 0]);
});

test('408, 429, 5xx and network failures also keep ops queued', async () => {
  for (const status of [408, 429, 500, 503]) {
    const queue: TaskQueueOp[] = [{ kind: 'done', id: 1, done: true }];
    const result = await replayTaskOps(queue, async () => { throw httpError(status); }, classify);
    assert.deepEqual(result.remaining, queue, `status ${status}`);
    assert.deepEqual(result.dropped, [], `status ${status}`);
  }
  const queue: TaskQueueOp[] = [{ kind: 'done', id: 1, done: true }];
  const network = await replayTaskOps(queue, async () => { throw new TypeError('fetch failed'); }, classify);
  assert.deepEqual(network.remaining, queue);
});

test('genuine 4xx rejections drop only that op and replay continues', async () => {
  for (const status of [400, 403, 404, 409, 422]) {
    const queue: TaskQueueOp[] = [
      { kind: 'update', id: 1, body },
      { kind: 'done', id: 2, done: true },
    ];
    const appliedOrder: string[] = [];
    const result = await replayTaskOps(queue, async (op) => {
      if (op.kind === 'update') throw httpError(status);
      appliedOrder.push(op.kind);
    }, classify);
    assert.equal(result.applied, 1, `status ${status}`);
    assert.deepEqual(result.dropped, [queue[0]], `status ${status}`);
    assert.deepEqual(result.remaining, [], `status ${status}`);
    assert.deepEqual(appliedOrder, ['done'], `status ${status}`);
  }
});
