import {
  enqueueStudyPlanOp, isValidStudyPlanQueue, remapPlanOp, replayStudyPlanOps, validateStudyPlan,
  type StudyPlan, type StudyPlanQueueOp,
} from '@shared/studyPlan';
import { partitionByOwner } from '@shared/accountScope';
import { isNetworkError } from './studentHubApi';
import { apiErrorMessage, isFailureBody, isRetryableSyncStatus, serverCodeOf, serverErrorOf } from '@shared/apiErrors';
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

function remapKey(userId: string): string {
  return `studenthub_study_plan_remap_v1:${encodeURIComponent(userId)}`;
}

/** Stable 409 remap (old plan ID -> remapped ID), persisted per
 *  owner. Minting a fresh ID per attempt duplicated the plan when
 *  the remapped PUT's response was lost or the plan was edited
 *  again before replay finished. */
function stableRemap(userId: string, planId: string, serverRemapId?: string): string {
  const map = readJson<Record<string, string>>(remapKey(userId)) ?? {};
  // The server's remapId is authoritative (deterministic per
  // account + original id, recorded server-side): cache and use
  // exactly it, so cache, queue and server converge on one plan.
  // A locally minted id is only the fallback for a 409 that carried
  // no remapId, and the retry still sends remappedFromId so the
  // server resolves it to its one stable replacement.
  if (serverRemapId && map[planId] !== serverRemapId) {
    map[planId] = serverRemapId;
    writeJson(remapKey(userId), map);
  } else if (!map[planId]) {
    map[planId] = crypto.randomUUID();
    writeJson(remapKey(userId), map);
  }
  return map[planId];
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

async function planRequest(
  path: string, init: RequestInit, ownerId?: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    credentials: 'include',
    // Queue replay names its owner (409 owner_mismatch if the
    // session switched accounts mid-replay; nothing cross-applied).
    headers: {
      'Content-Type': 'application/json',
      ...(ownerId ? { 'X-StudentHub-Owner-Id': ownerId } : {}),
    },
    ...init,
  });
  const parsed = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || isFailureBody(parsed)) {
    const error = new Error(apiErrorMessage(
      response.status, serverErrorOf(parsed), 'Unable to save plan',
    )) as Error & { status?: number; code?: string; remapId?: string };
    error.status = response.status;
    error.code = serverCodeOf(parsed);
    if (typeof parsed?.remapId === 'string' && parsed.remapId) error.remapId = parsed.remapId;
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
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(op.planId)}`, { method: 'DELETE' }, userId);
    return;
  }
  try {
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(op.plan.id)}`, {
      method: 'PUT', body: JSON.stringify(op.plan),
    }, userId);
  } catch (error) {
    // Id owned by another account: mint a fresh id, point the
    // local copy at it, and retry once — dropping the op would
    // leave the plan on this device only, never synced.
    // Only a plan-id conflict remaps. An owner_mismatch 409 means
    // the session switched accounts: hold the op for its owner.
    if ((error as { status?: number })?.status !== 409
      || (error as { code?: string })?.code === 'owner_mismatch') throw error;
    const remapped = remapPlanOp(
      op, stableRemap(userId, op.plan.id, (error as { remapId?: string })?.remapId),
    );
    if (remapped.kind !== 'upsert') throw error;
    const plan = remapped.plan;
    // Point cache + queue at the remapped ID before retrying, so a
    // lost response or a repeated edit coalesces onto this same
    // plan instead of minting another copy. Cached content (which
    // may hold a newer edit) is kept, only its ID changes.
    saveCachedPlans(userId, loadCachedPlans(userId)
      .map((cached) => (cached.id === op.plan.id ? { ...cached, id: plan.id } : cached)));
    writeJson(queueKey(userId), loadQueue(userId).map((queued) => {
      const queuedId = queued.kind === 'upsert' ? queued.plan.id : queued.planId;
      return queuedId === op.plan.id ? remapPlanOp(queued, plan.id) : queued;
    }));
    const saved = await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(plan.id)}`, {
      method: 'PUT',
      // Name the original conflicting id: the server resolves
      // remappedFromId to its one recorded replacement, so repeat
      // edits converge instead of duplicating.
      body: JSON.stringify({ ...plan, remappedFromId: op.plan.id }),
    }, userId);
    // Adopt the server's final id if it resolved differently.
    const savedId = (saved.plan as { id?: unknown } | undefined)?.id;
    if (typeof savedId === 'string' && savedId && savedId !== plan.id) {
      stableRemap(userId, op.plan.id, savedId);
      saveCachedPlans(userId, loadCachedPlans(userId)
        .map((cached) => (cached.id === plan.id ? { ...cached, id: savedId } : cached)));
      writeJson(queueKey(userId), loadQueue(userId).map((queued) => {
        const queuedId = queued.kind === 'upsert' ? queued.plan.id : queued.planId;
        return queuedId === plan.id ? remapPlanOp(queued, savedId) : queued;
      }));
    }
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
    // Entries stamped for another account go back to that owner's
    // quarantined queue — held, never sent under this account.
    const { mine, foreign } = partitionByOwner(loadQueue(userId), userId);
    if (foreign.length) {
      writeJson(queueKey(userId), mine);
      for (const op of foreign) {
        writeJson(queueKey(op.ownerId!), enqueueStudyPlanOp(loadQueue(op.ownerId!), op));
      }
    }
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
  writeJson(queueKey(userId), enqueueStudyPlanOp(loadQueue(userId), { ...changed, ownerId: userId }));
  return replayPlanQueue(userId).catch(() => 0);
}
