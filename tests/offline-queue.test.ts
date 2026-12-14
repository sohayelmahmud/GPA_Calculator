import assert from 'node:assert/strict';
import test from 'node:test';
import { applyQueuedOps, enqueueTaskOp, isValidTaskQueue, type TaskQueueOp } from '../src/shared/offlineQueue.ts';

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
