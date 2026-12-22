import {
  enqueueStudyPlanOp, isValidStudyPlanQueue, replayStudyPlanOps, validateStudyPlan,
  type StudyPlan, type StudyPlanQueueOp,
} from '@shared/studyPlan';
import { isNetworkError } from './studentHubApi';
import { apiErrorMessage, isFailureBody, isRetryableSyncStatus, serverErrorOf } from '@shared/apiErrors';
import {
  acquireReplayLease, assertActiveAccountOwner, isActiveAccountOwner, isOwnerMismatch,
} from './activeAccount';

// Study Plans storage: local cache is the working copy (guest plans
// live here only), signed-in changes queue as whole-plan upserts and
// replay on reconnect — same offline pattern as Tasks.

function plansKey(ownerId: string | null): string {
  return `studenthub_study_plans_v1:${encodeURIComponent(ownerId ?? 'guest')}`;
}
function queueKey(userId: string): string {
  return `studenthub_study_plan_queue_v1:${encodeURIComponent(userId)}`;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch { return null; }
}
function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full/blocked */ }
}

export function loadCachedPlans(ownerId: string | null): StudyPlan[] {
  const cached = readJson<unknown[]>(plansKey(ownerId));
  if (!Array.isArray(cached)) return [];
  return cached.map((plan) => validateStudyPlan(plan)).filter((plan): plan is StudyPlan => plan !== null);
}

export function saveCachedPlans(ownerId: string | null, plans: StudyPlan[]): void {
  writeJson(plansKey(ownerId), plans);
}

export function clearGuestPlans(): void {
  try { localStorage.removeItem(plansKey(null)); } catch { /* ignore */ }
}

function loadQueue(userId: string): StudyPlanQueueOp[] {
  const cached = readJson<unknown>(queueKey(userId));
  return isValidStudyPlanQueue(cached) ? cached : [];
}

export function hasPendingPlanSync(userId: string): boolean {
  return loadQueue(userId).length > 0;
}

async function planRequest(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init,
  });
  const parsed = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || isFailureBody(parsed)) {
    const error = new Error(apiErrorMessage(
      response.status, serverErrorOf(parsed), 'Unable to save plan',
    )) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return parsed ?? {};
}

export async function fetchPlans(ownerId?: string): Promise<StudyPlan[]> {
  if (ownerId) assertActiveAccountOwner(ownerId);
  const result = await planRequest('/api/studenthub/study-plans', {});
  if (ownerId) assertActiveAccountOwner(ownerId);
  const plans = Array.isArray(result.plans) ? result.plans : [];
  return plans.map((plan) => validateStudyPlan(plan)).filter((plan): plan is StudyPlan => plan !== null);
}

async function applyOp(op: StudyPlanQueueOp, userId: string): Promise<void> {
  if (op.kind === 'delete') {
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(op.planId)}`, { method: 'DELETE' });
    return;
  }
  try {
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(op.plan.id)}`, {
      method: 'PUT', body: JSON.stringify(op.plan),
    });
  } catch (error) {
    // Id owned by another account: mint a fresh id, point the
    // local copy at it, and retry once — dropping the op would
    // leave the plan on this device only, never synced.
    if ((error as { status?: number })?.status !== 409) throw error;
    const plan = { ...op.plan, id: crypto.randomUUID() };
    saveCachedPlans(userId, loadCachedPlans(userId)
      .map((cached) => (cached.id === op.plan.id ? plan : cached)));
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(plan.id)}`, {
      method: 'PUT', body: JSON.stringify(plan),
    });
  }
}

const replayInFlightByOwner = new Map<string, Promise<number>>();
const lastSyncErrorByOwner = new Map<string, string>();

/** Why the last plan sync did not finish, for a retryable banner.
 *  Empty when the queue drained. The plan itself is never lost:
 *  the local copy + queue stay on this device. */
export function lastPlanSyncError(userId: string): string {
  return hasPendingPlanSync(userId) ? lastSyncErrorByOwner.get(userId) ?? '' : '';
}

/** Replay queued ops in order for ONE owner, merging progress with
 *  mutations queued during replay (never snapshot-overwriting).
 *  Retryable failures (offline, 5xx, 401/408/429) stop replay with
 *  the queue intact; genuine 4xx rejections drop so they cannot
 *  block the queue forever. An account switch stops replay before
 *  the next op — the rest stays quarantined for its owner. */
export function replayPlanQueue(userId: string): Promise<number> {
  const existing = replayInFlightByOwner.get(userId);
  if (existing) return existing;
  const run = (async (): Promise<number> => {
    if (!isActiveAccountOwner(userId)) return 0;
    const lease = acquireReplayLease('plans', userId);
    if (!lease) return 0; // another tab replays and re-reads the queue
    try {
      const { applied } = await replayStudyPlanOps({
        load: () => loadQueue(userId),
        save: (queue) => writeJson(queueKey(userId), queue),
        shouldContinue: () => isActiveAccountOwner(userId) && lease.renew(),
        isRetryable: (error) => {
          const status = (error as { status?: number })?.status;
          // 413 included: a large plan stays queued on this device
          // for retry instead of being dropped as a genuine 4xx.
          return isOwnerMismatch(error) || isNetworkError(error)
            || isRetryableSyncStatus(status);
        },
        apply: async (op) => {
          assertActiveAccountOwner(userId);
          try {
            await applyOp(op, userId);
          } catch (error) {
            lastSyncErrorByOwner.set(userId,
              error instanceof Error ? error.message : 'Unable to save plan. Please try again.');
            throw error;
          }
        },
      });
      if (!hasPendingPlanSync(userId)) lastSyncErrorByOwner.delete(userId);
      return applied;
    } finally {
      lease.release();
    }
  })().finally(() => { replayInFlightByOwner.delete(userId); });
  replayInFlightByOwner.set(userId, run);
  return run;
}

/** Save locally at once; signed-in also queues + tries to sync now.
 *  Returns the sync attempt so callers can surface a retryable
 *  error (lastPlanSyncError) instead of silent loss. */
export function persistPlan(
  userId: string | null, plans: StudyPlan[], changed: StudyPlanQueueOp,
): Promise<number> | undefined {
  saveCachedPlans(userId, plans);
  if (!userId) return undefined;
  writeJson(queueKey(userId), enqueueStudyPlanOp(loadQueue(userId), changed));
  return replayPlanQueue(userId).catch(() => 0);
}
