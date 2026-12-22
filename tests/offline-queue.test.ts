import assert from 'node:assert/strict';
import test from 'node:test';
import { applyQueuedOps, enqueueTaskOp, isRetryableReplayStatus, isValidTaskQueue, nextTempId, reconcileCreateResponse, replayTaskOps, rewriteTempTaskOps, settleReplayedOp, type TaskQueueOp } from '../src/shared/offlineQueue.ts';
import { fieldBlocksSwReload, isEditedFieldDirty } from '../src/shared/dirtyForm.ts';
import { partitionByOwner, shouldClearPapersCache } from '../src/shared/accountScope.ts';
import { preferencePatchBody } from '../src/shared/preferences.ts';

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

// Storage-driven replay harness: `store.queue` is the persisted
// queue; apply() may mutate it mid-replay like a real user action.
function harness(initial: TaskQueueOp[]) {
  const store = { queue: [...initial] };
  return {
    store,
    options: (apply: (op: TaskQueueOp) => Promise<{ realId?: number } | void>) => ({
      load: () => [...store.queue],
      save: (queue: TaskQueueOp[]) => { store.queue = [...queue]; },
      apply,
      isRetryable: classify,
    }),
  };
}

test('401 during replay keeps every op queued, in order', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'update', id: 1, body },
    { kind: 'done', id: 2, done: true },
    { kind: 'delete', id: 3 },
  ];
  const { store, options } = harness(queue);
  const attempted: string[] = [];
  const result = await replayTaskOps(options(async (op) => {
    attempted.push(op.kind);
    throw httpError(401); // session expired while offline
  }));
  assert.equal(result.applied, 0);
  assert.deepEqual(result.dropped, []);
  assert.deepEqual(store.queue, queue);
  assert.deepEqual(attempted, ['update']);
});

test('ops kept after a 401 replay in order once signed in again', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'create', tempId: -1, clientOpId: 'op-1', body, done: false },
    { kind: 'update', id: 2, body },
    { kind: 'done', id: 3, done: true },
  ];
  const first = harness(queue);
  await replayTaskOps(first.options(async () => { throw httpError(401); }));
  assert.deepEqual(first.store.queue, queue);

  const appliedOrder: string[] = [];
  const second = await replayTaskOps(first.options(async (op) => {
    appliedOrder.push(op.kind);
    return op.kind === 'create' ? { realId: 42 } : undefined;
  }));
  assert.equal(second.applied, 3);
  assert.deepEqual(first.store.queue, []);
  assert.deepEqual(second.dropped, []);
  assert.deepEqual(appliedOrder, ['create', 'update', 'done']);
  assert.deepEqual(second.idMap, { '-1': 42 });
});

test('408, 429, 5xx and network failures also keep ops queued', async () => {
  for (const status of [408, 429, 500, 503]) {
    const queue: TaskQueueOp[] = [{ kind: 'done', id: 1, done: true }];
    const { store, options } = harness(queue);
    const result = await replayTaskOps(options(async () => { throw httpError(status); }));
    assert.deepEqual(store.queue, queue, `status ${status}`);
    assert.deepEqual(result.dropped, [], `status ${status}`);
  }
  const queue: TaskQueueOp[] = [{ kind: 'done', id: 1, done: true }];
  const { store, options } = harness(queue);
  await replayTaskOps(options(async () => { throw new TypeError('fetch failed'); }));
  assert.deepEqual(store.queue, queue);
});

test('genuine 4xx rejections drop only that op and replay continues', async () => {
  for (const status of [400, 403, 404, 409, 422]) {
    const queue: TaskQueueOp[] = [
      { kind: 'update', id: 1, body },
      { kind: 'done', id: 2, done: true },
    ];
    const { store, options } = harness(queue);
    const appliedOrder: string[] = [];
    const result = await replayTaskOps(options(async (op) => {
      if (op.kind === 'update') throw httpError(status);
      appliedOrder.push(op.kind);
      return undefined;
    }));
    assert.equal(result.applied, 1, `status ${status}`);
    assert.deepEqual(result.dropped, [queue[0]], `status ${status}`);
    assert.deepEqual(store.queue, [], `status ${status}`);
    assert.deepEqual(appliedOrder, ['done'], `status ${status}`);
  }
});

test('temp IDs never collide in the same millisecond', () => {
  const now = 1_700_000_000_000;
  const first = nextTempId([], now);
  const second = nextTempId([first], now);
  const third = nextTempId([first, second], now);
  assert.ok(first < 0 && second < first && third < second);
  assert.equal(new Set([first, second, third]).size, 3);
});

test('mutation queued during replay is merged, never overwritten', async () => {
  const queue: TaskQueueOp[] = [{ kind: 'update', id: 1, body }];
  const { store, options } = harness(queue);
  const applied: string[] = [];
  const result = await replayTaskOps(options(async (op) => {
    applied.push(op.kind);
    if (op.kind === 'update') {
      // Student toggles another task while replay is in flight.
      store.queue = enqueueTaskOp(store.queue, { kind: 'done', id: 9, done: true });
    }
    return undefined;
  }));
  assert.equal(result.applied, 2);
  assert.deepEqual(applied, ['update', 'done']);
  assert.deepEqual(store.queue, []);
});

test('newer edit queued during replay of the older edit still applies', async () => {
  const queue: TaskQueueOp[] = [{ kind: 'update', id: 1, body }];
  const { store, options } = harness(queue);
  const titles: string[] = [];
  await replayTaskOps(options(async (op) => {
    if (op.kind === 'update') {
      titles.push(String(op.body.title));
      if (titles.length === 1) {
        store.queue = enqueueTaskOp(store.queue, {
          kind: 'update', id: 1, body: { ...body, title: 'Edited during replay' },
        });
      }
    }
    return undefined;
  }));
  assert.deepEqual(titles, ['Revise DS', 'Edited during replay']);
  assert.deepEqual(store.queue, []);
});

test('toggle/edit of a temp task during create replay rewrite to the real ID', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'create', tempId: -5, clientOpId: 'op-5', body, done: false },
  ];
  const { store, options } = harness(queue);
  const applied: TaskQueueOp[] = [];
  const result = await replayTaskOps(options(async (op) => {
    applied.push(op);
    if (op.kind === 'create') {
      // Folded into the queued create while it replays.
      store.queue = enqueueTaskOp(store.queue, { kind: 'done', id: -5, done: true });
      store.queue = enqueueTaskOp(store.queue, {
        kind: 'update', id: -5, body: { ...body, title: 'Renamed temp' },
      });
      return { realId: 77 };
    }
    return undefined;
  }));
  assert.deepEqual(result.idMap, { '-5': 77 });
  assert.deepEqual(store.queue, []);
  // The folded edit + toggle reached the server against ID 77.
  assert.ok(applied.some((op) => op.kind === 'update' && op.id === 77
    && op.body.title === 'Renamed temp'));
  assert.ok(applied.some((op) => op.kind === 'done' && op.id === 77 && op.done));
});

test('deleting a temp task during create replay deletes the real task', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'create', tempId: -6, clientOpId: 'op-6', body, done: false },
  ];
  const { store, options } = harness(queue);
  const applied: string[] = [];
  await replayTaskOps(options(async (op) => {
    applied.push(op.kind);
    if (op.kind === 'create') {
      store.queue = enqueueTaskOp(store.queue, { kind: 'delete', id: -6 });
      return { realId: 88 };
    }
    assert.deepEqual(op, { kind: 'delete', id: 88 });
    return undefined;
  }));
  assert.deepEqual(applied, ['create', 'delete']);
  assert.deepEqual(store.queue, []);
});

test('create + done: done failure queues done for real ID, never re-creates', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'create', tempId: -7, clientOpId: 'op-7', body, done: true },
  ];
  const { store, options } = harness(queue);
  let creates = 0;
  const first = await replayTaskOps(options(async (op) => {
    if (op.kind === 'create') { creates += 1; return { realId: 99 }; }
    throw httpError(503);
  }));
  assert.equal(creates, 1);
  assert.deepEqual(store.queue, [{ kind: 'done', id: 99, done: true }]);
  assert.deepEqual(first.idMap, { '-7': 99 });

  const second = await replayTaskOps(options(async (op) => {
    assert.equal(op.kind, 'done');
    return undefined;
  }));
  assert.equal(second.applied, 1);
  assert.deepEqual(store.queue, []);
});

test('replay stops when the owner changes; queue stays quarantined', async () => {
  const queue: TaskQueueOp[] = [
    { kind: 'update', id: 1, body },
    { kind: 'done', id: 2, done: true },
  ];
  const { store, options } = harness(queue);
  let ownerActive = true;
  const applied: string[] = [];
  const result = await replayTaskOps({
    ...options(async (op) => {
      applied.push(op.kind);
      ownerActive = false; // account A signs out, B signs in
      return undefined;
    }),
    shouldContinue: () => ownerActive,
  });
  assert.equal(result.applied, 1);
  assert.deepEqual(applied, ['update']);
  assert.deepEqual(store.queue, [{ kind: 'done', id: 2, done: true }]);
});

test('settle/rewrite helpers: applied delete clears queued edits', () => {
  const current: TaskQueueOp[] = [
    { kind: 'update', id: 3, body },
    { kind: 'done', id: 3, done: true },
    { kind: 'done', id: 4, done: true },
  ];
  assert.deepEqual(
    settleReplayedOp(current, { kind: 'delete', id: 3 }, { status: 'applied' }),
    [{ kind: 'done', id: 4, done: true }],
  );
  assert.deepEqual(
    rewriteTempTaskOps([{ kind: 'done', id: -1, done: true }], -1, 10),
    [{ kind: 'done', id: 10, done: true }],
  );
});

test('create reconcile: edit/done folded in after a lost response are still owed', () => {
  const op = {
    kind: 'create' as const, tempId: -1, clientOpId: 'op-12345678', ownerId: 'user-a',
    body: { ...body, title: 'Revise OOP' }, done: true,
  };
  // Idempotent replay returned the original task (old title, not done).
  const owed = reconcileCreateResponse(op, 42, { id: 42, title: 'Revise DS', dueAt: body.dueAt, done: false });
  assert.deepEqual(owed.map((item) => item.kind), ['update', 'done']);
  assert.equal((owed[0] as { body: { title: string } }).body.title, 'Revise OOP');
  assert.deepEqual(owed[1], { kind: 'done', id: 42, done: true, ownerId: 'user-a' });
  // Server already matches: nothing owed. Desired undone also reconciles.
  assert.deepEqual(reconcileCreateResponse(op, 42, { title: 'Revise OOP', dueAt: body.dueAt, done: true }), []);
  assert.deepEqual(
    reconcileCreateResponse({ ...op, done: false }, 42, { title: 'Revise OOP', dueAt: body.dueAt, done: true }),
    [{ kind: 'done', id: 42, done: false, ownerId: 'user-a' }],
  );
});

test('create replay applies reconcile follow-ups against the real ID', async () => {
  const store = {
    queue: [{
      kind: 'create', tempId: -1, clientOpId: 'op-12345678',
      body: { ...body, title: 'Revise OOP' }, done: true,
    }] as TaskQueueOp[],
  };
  const applied: TaskQueueOp[] = [];
  const result = await replayTaskOps({
    load: () => [...store.queue],
    save: (queue) => { store.queue = [...queue]; },
    isRetryable: () => true,
    apply: async (op) => {
      applied.push(op);
      return op.kind === 'create'
        ? { realId: 42, serverTask: { id: 42, title: 'Revise DS', dueAt: body.dueAt, done: false } }
        : undefined;
    },
  });
  assert.deepEqual(applied.map((op) => op.kind), ['create', 'update', 'done']);
  assert.deepEqual(store.queue, []);
  assert.equal(result.idMap[-1], 42);
});

test('SW dirty form: search/select/checkbox never block, cleared field does', () => {
  assert.equal(fieldBlocksSwReload('INPUT', 'search'), false);
  assert.equal(fieldBlocksSwReload('SELECT'), false);
  assert.equal(fieldBlocksSwReload('INPUT', 'checkbox'), false);
  assert.equal(fieldBlocksSwReload('INPUT', 'radio'), false);
  assert.equal(fieldBlocksSwReload('INPUT', 'text'), true);
  assert.equal(fieldBlocksSwReload('TEXTAREA'), true);
  assert.equal(isEditedFieldDirty('old title', ''), true); // cleared = edited
  assert.equal(isEditedFieldDirty('old title', 'old title'), false);
  assert.equal(isEditedFieldDirty(undefined, ''), true);
});

test('queue entries bound to owner: foreign entries held, legacy entries stay', () => {
  const { mine, foreign } = partitionByOwner([
    { ownerId: 'user-a', n: 1 }, { ownerId: 'user-b', n: 2 }, { n: 3 },
  ], 'user-a');
  assert.deepEqual(mine.map((item) => item.n), [1, 3]);
  assert.deepEqual(foreign.map((item) => item.n), [2]);
});

test('papers cache: kept guest -> login, cleared on logout and A -> B', () => {
  assert.equal(shouldClearPapersCache(null, 'user-a'), false);
  assert.equal(shouldClearPapersCache('user-a', null), true);
  assert.equal(shouldClearPapersCache('user-a', 'user-b'), true);
  assert.equal(shouldClearPapersCache('user-a', 'user-a'), false);
});

test('preference save sends patch + base version, never a stale full copy', () => {
  assert.deepEqual(
    preferencePatchBody({ theme: 'primary' }, 7),
    { preferences: { theme: 'primary' }, version: 7 },
  );
  assert.deepEqual(
    preferencePatchBody({ mode: 'dark' }, undefined),
    { preferences: { mode: 'dark' } },
  );
});
