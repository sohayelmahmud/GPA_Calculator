// Offline task-mutation queue (pure logic, unit-tested).
//
// Every mutation is queued FIRST (even online) with a stable temp ID
// and, for creates, a clientOpId idempotency key, then replayed.
// Actions on a temp task fold into its queued create; if they arrive
// while that create is replaying, settling rewrites them to the real
// ID. Replay re-reads storage after each op and merges its progress
// with whatever was queued meanwhile — it never overwrites the queue
// with a stale snapshot, so no mutation is lost, duplicated or
// resurrected. Done carries the DESIRED state (the server endpoint
// accepts { done }), so replaying it is idempotent; create replay is
// idempotent through clientOpId (the server must dedupe on it and
// return the originally created task).

export type TaskQueueOp =
  | { kind: 'create'; tempId: number; clientOpId?: string; body: Record<string, unknown>; done: boolean }
  | { kind: 'update'; id: number; body: Record<string, unknown> }
  | { kind: 'delete'; id: number }
  | { kind: 'done'; id: number; done: boolean };

export type CreateTaskOp = Extract<TaskQueueOp, { kind: 'create' }>;

/** Unique negative temp ID. Same-millisecond creates (and tags) used
 *  to collide on -Date.now(); the millisecond is scaled and any ID
 *  already taken is skipped. */
export function nextTempId(taken: Iterable<number>, now: number = Date.now()): number {
  const used = new Set(taken);
  let candidate = -(now * 1000);
  while (used.has(candidate)) candidate -= 1;
  return candidate;
}

export function enqueueTaskOp(queue: TaskQueueOp[], op: TaskQueueOp): TaskQueueOp[] {
  const next = [...queue];
  if (op.kind === 'create') {
    return [...next.filter((item) => !(item.kind === 'create' && item.tempId === op.tempId)), op];
  }
  // Ops against a task whose create is still queued fold into it.
  const createIndex = next.findIndex((item) => item.kind === 'create' && item.tempId === op.id);
  if (createIndex >= 0) {
    const create = next[createIndex] as CreateTaskOp;
    if (op.kind === 'delete') return next.filter((_, index) => index !== createIndex);
    if (op.kind === 'update') next[createIndex] = { ...create, body: { ...create.body, ...op.body } };
    if (op.kind === 'done') next[createIndex] = { ...create, done: op.done };
    return next;
  }
  if (op.kind === 'delete') {
    // A delete supersedes any queued edit/done for the same task.
    return [
      ...next.filter((item) => !((item.kind === 'update' || item.kind === 'done' || item.kind === 'delete') && item.id === op.id)),
      op,
    ];
  }
  if (next.some((item) => item.kind === 'delete' && item.id === op.id)) return next;
  // Latest update / desired done-state wins.
  return [...next.filter((item) => !(item.kind === op.kind && item.id === op.id)), op];
}

/** Rewrite every queued reference to a temp task to its real ID. */
export function rewriteTempTaskOps(queue: TaskQueueOp[], tempId: number, realId: number): TaskQueueOp[] {
  return queue.map((op) => {
    if (op.kind === 'create') return op;
    return op.id === tempId ? { ...op, id: realId } : op;
  });
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merge one settled replay op into the CURRENT queue (which may have
 * gained mutations while the op was in flight).
 *
 * - applied create: drop the create, rewrite temp references to the
 *   real ID. Edits folded into the create during replay become an
 *   update (and a done op) against the real ID. If the create is
 *   gone from the queue, the student deleted the temp task during
 *   replay — the server task now exists, so queue its delete.
 * - dropped create (genuine rejection): drop it and any temp
 *   references; the task never existed server-side.
 * - applied/dropped update/done/delete: remove only an identical
 *   queued op. A newer op for the same task queued during replay
 *   stays. An applied delete also clears queued update/done for the
 *   task so it cannot resurrect.
 */
export function settleReplayedOp(
  current: TaskQueueOp[],
  settled: TaskQueueOp,
  outcome: { status: 'applied' | 'dropped'; realId?: number },
): TaskQueueOp[] {
  if (settled.kind === 'create') {
    const queued = current.find(
      (op): op is CreateTaskOp => op.kind === 'create' && op.tempId === settled.tempId,
    );
    let next = current.filter(
      (op) => !(op.kind === 'create' && op.tempId === settled.tempId),
    );
    if (outcome.status === 'dropped' || outcome.realId === undefined) {
      return next.filter((op) => op.kind === 'create' || op.id !== settled.tempId);
    }
    const realId = outcome.realId;
    next = rewriteTempTaskOps(next, settled.tempId, realId);
    if (!queued) {
      // Deleted while the create was in flight.
      if (!next.some((op) => op.kind === 'delete' && op.id === realId)) {
        next = enqueueTaskOp(next, { kind: 'delete', id: realId });
      }
      return next;
    }
    if (!sameJson(queued.body, settled.body)) {
      next = enqueueTaskOp(next, { kind: 'update', id: realId, body: queued.body });
    }
    if (queued.done !== settled.done) {
      next = enqueueTaskOp(next, { kind: 'done', id: realId, done: queued.done });
    }
    return next;
  }

  let next = current.filter((op) => {
    if (op.kind === 'create' || op.id !== settled.id) return true;
    if (settled.kind === 'delete' && outcome.status === 'applied') {
      // The task is gone; queued edits/toggles must not resurrect it.
      return false;
    }
    if (op.kind !== settled.kind) return true;
    // Identical op: settled. Different body/done: queued during
    // replay, still owed to the server.
    return !sameJson(op, settled);
  });
  // A delete queued during an update/done replay survives via the
  // filter above (different kind); nothing else to merge.
  if (settled.kind === 'delete' && outcome.status === 'applied') {
    next = next.filter((op) => op.kind === 'create' || op.id !== settled.id);
  }
  return next;
}

export interface QueuedTaskLike {
  id: number;
  title: string;
  dueAt: string;
  done: boolean;
  [key: string]: unknown;
}

// Render server/cached tasks with pending ops applied, so an offline
// reload shows exactly what the student did before closing the app.
export function applyQueuedOps<T extends QueuedTaskLike>(
  tasks: T[],
  queue: TaskQueueOp[],
  makeTask: (op: CreateTaskOp) => T,
): T[] {
  let result = [...tasks];
  for (const op of queue) {
    if (op.kind === 'create') {
      if (!result.some((task) => task.id === op.tempId)) result.push(makeTask(op));
    } else if (op.kind === 'delete') {
      result = result.filter((task) => task.id !== op.id);
    } else if (op.kind === 'done') {
      result = result.map((task) => (task.id === op.id ? { ...task, done: op.done } : task));
    } else if (op.kind === 'update') {
      result = result.map((task) => {
        if (task.id !== op.id) return task;
        const body = op.body;
        return {
          ...task,
          ...(typeof body.title === 'string' ? { title: body.title } : {}),
          ...(typeof body.kind === 'string' ? { kind: body.kind } : {}),
          ...(typeof body.scope === 'string' ? { scope: body.scope } : {}),
          ...(typeof body.dueAt === 'string' ? { dueAt: body.dueAt } : {}),
          ...(typeof body.place === 'string' || body.place === null ? { place: body.place } : {}),
          ...(typeof body.courseCode === 'string' || body.courseCode === null ? { courseCode: body.courseCode } : {}),
          ...(Array.isArray(body.tags) ? { tags: body.tags } : {}),
        };
      });
    }
  }
  return result.sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
}

export function isValidTaskQueue(value: unknown): value is TaskQueueOp[] {
  if (!Array.isArray(value)) return false;
  return value.every((item) => {
    if (!item || typeof item !== 'object') return false;
    const op = item as Record<string, unknown>;
    if (op.kind === 'create') {
      return Number.isInteger(op.tempId) && (op.tempId as number) < 0
        && typeof op.body === 'object' && op.body !== null
        && (op.clientOpId === undefined || typeof op.clientOpId === 'string')
        && (op.done === undefined || typeof op.done === 'boolean');
    }
    if (op.kind === 'update') return Number.isInteger(op.id) && typeof op.body === 'object' && op.body !== null;
    if (op.kind === 'delete') return Number.isInteger(op.id);
    if (op.kind === 'done') return Number.isInteger(op.id) && typeof op.done === 'boolean';
    return false;
  });
}

// Replay failure classification, mirroring the GPA queue
// (src/web/hooks/useData.ts): 401 (session expired), 408 and 429 are
// retryable — the op stays queued and replay stops, so a student's
// offline edits survive until they sign in again / the limit clears.
// 5xx and status-less (network) failures are retryable too. Other
// 4xx are genuine rejections (400 validation, 403 permission gone,
// 404 task deleted, 409 conflict, 422 unprocessable): retrying can
// never succeed, so those ops drop instead of blocking the queue.
// 413 stays queued too (Round 3): route limits can rise, and the
// queued op is the only copy until the server accepts it.
export function isRetryableReplayStatus(status: number | undefined): boolean {
  return !status || status >= 500 || status === 401 || status === 408
    || status === 413 || status === 429;
}

export interface ReplayResult {
  applied: number;
  remaining: TaskQueueOp[];
  dropped: TaskQueueOp[];
  /** tempId -> real server ID for creates applied in this replay. */
  idMap: Record<number, number>;
}

export interface ReplayTaskOpsOptions {
  load: () => TaskQueueOp[];
  save: (queue: TaskQueueOp[]) => void;
  /** Apply one op. For a create, return the real server ID; the
   *  engine then applies the desired done-state itself so a done
   *  failure after a successful create queues a done op instead of
   *  re-creating a duplicate. */
  apply: (op: TaskQueueOp) => Promise<{ realId?: number } | void>;
  isRetryable: (error: unknown) => boolean;
  /** Owner check, re-read before every op. Returning false stops
   *  replay with the queue intact (account switched). */
  shouldContinue?: () => boolean;
}

/**
 * Storage-driven replay: each round loads the current queue, applies
 * its first op, then merges the outcome into a fresh load. Mutations
 * queued during replay are therefore preserved and replayed in
 * order. Stops at the first retryable failure; genuine rejections
 * drop and replay continues.
 */
export async function replayTaskOps(options: ReplayTaskOpsOptions): Promise<ReplayResult> {
  const { load, save, apply, isRetryable, shouldContinue } = options;
  let applied = 0;
  const dropped: TaskQueueOp[] = [];
  const idMap: Record<number, number> = {};

  for (;;) {
    if (shouldContinue && !shouldContinue()) break;
    const queue = load();
    if (!queue.length) break;
    const op = queue[0];
    let realId: number | undefined;
    try {
      const result = await apply(op);
      realId = result?.realId;
      if (op.kind === 'create' && realId !== undefined) {
        idMap[op.tempId] = realId;
        if (op.done) {
          // Desired done-state as its own op: if this fails
          // retryably the create is already settled below and a
          // done op for the real ID is queued — never a duplicate
          // create.
          try {
            await apply({ kind: 'done', id: realId, done: true });
          } catch (doneError) {
            save(enqueueTaskOp(
              settleReplayedOp(load(), op, { status: 'applied', realId }),
              { kind: 'done', id: realId, done: true },
            ));
            if (isRetryable(doneError)) {
              applied += 1;
              break;
            }
            dropped.push({ kind: 'done', id: realId, done: true });
            applied += 1;
            continue;
          }
        }
      }
      applied += 1;
      save(settleReplayedOp(load(), op, { status: 'applied', realId }));
    } catch (error) {
      if (isRetryable(error)) break;
      dropped.push(op);
      save(settleReplayedOp(load(), op, { status: 'dropped' }));
    }
  }
  return { applied, remaining: load(), dropped, idMap };
}
