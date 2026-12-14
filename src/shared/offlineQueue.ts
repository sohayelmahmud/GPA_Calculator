// Offline task-mutation queue (pure logic, unit-tested).
//
// When a task create/edit/delete/done-toggle cannot reach the server
// (no internet at university), the op is stored in localStorage and
// replayed on reconnect. Ops coalesce so the queue stays small and
// replay is idempotent: done carries the DESIRED state (the server
// endpoint accepts { done }), edits to a not-yet-created task merge
// into its queued create, and deleting a queued create cancels it.

export type TaskQueueOp =
  | { kind: 'create'; tempId: number; body: Record<string, unknown>; done: boolean }
  | { kind: 'update'; id: number; body: Record<string, unknown> }
  | { kind: 'delete'; id: number }
  | { kind: 'done'; id: number; done: boolean };

export function enqueueTaskOp(queue: TaskQueueOp[], op: TaskQueueOp): TaskQueueOp[] {
  const next = [...queue];
  if (op.kind === 'create') {
    return [...next.filter((item) => !(item.kind === 'create' && item.tempId === op.tempId)), op];
  }
  // Ops against a task whose create is still queued fold into it.
  const createIndex = next.findIndex((item) => item.kind === 'create' && item.tempId === op.id);
  if (createIndex >= 0) {
    const create = next[createIndex] as Extract<TaskQueueOp, { kind: 'create' }>;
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
  makeTask: (op: Extract<TaskQueueOp, { kind: 'create' }>) => T,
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
    if (op.kind === 'create') return typeof op.tempId === 'number' && typeof op.body === 'object' && op.body !== null;
    if (op.kind === 'update') return typeof op.id === 'number' && typeof op.body === 'object' && op.body !== null;
    if (op.kind === 'delete') return typeof op.id === 'number';
    if (op.kind === 'done') return typeof op.id === 'number' && typeof op.done === 'boolean';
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
export function isRetryableReplayStatus(status: number | undefined): boolean {
  return !status || status >= 500 || status === 401 || status === 408 || status === 429;
}

export interface ReplayResult {
  applied: number;
  remaining: TaskQueueOp[];
  dropped: TaskQueueOp[];
}

// Replays ops in order through `apply`. Stops at the first retryable
// failure with that op and everything after it still queued, in
// order; drops genuinely-rejected ops and keeps replaying.
// `onProgress` receives the remaining queue after each settled op so
// the caller can persist it (a crash mid-replay loses nothing).
export async function replayTaskOps(
  queue: TaskQueueOp[],
  apply: (op: TaskQueueOp) => Promise<void>,
  isRetryable: (error: unknown) => boolean,
  onProgress?: (remaining: TaskQueueOp[]) => void,
): Promise<ReplayResult> {
  let applied = 0;
  const dropped: TaskQueueOp[] = [];
  let remaining = [...queue];
  while (remaining.length) {
    const [op, ...rest] = remaining;
    try {
      await apply(op);
      applied += 1;
    } catch (error) {
      if (isRetryable(error)) break;
      dropped.push(op);
    }
    remaining = rest;
    onProgress?.(remaining);
  }
  return { applied, remaining, dropped };
}
