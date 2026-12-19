import {
  enqueueStudyPlanOp, isValidStudyPlanQueue, validateStudyPlan,
  type StudyPlan, type StudyPlanQueueOp,
} from '@shared/studyPlan';
import { isNetworkError } from './studentHubApi';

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
  if (!response.ok) {
    const error = new Error(
      typeof parsed?.error === 'string' ? parsed.error : 'Unable to save plan',
    ) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return parsed ?? {};
}

export async function fetchPlans(): Promise<StudyPlan[]> {
  const result = await planRequest('/api/studenthub/study-plans', {});
  const plans = Array.isArray(result.plans) ? result.plans : [];
  return plans.map((plan) => validateStudyPlan(plan)).filter((plan): plan is StudyPlan => plan !== null);
}

async function applyOp(op: StudyPlanQueueOp): Promise<void> {
  if (op.kind === 'delete') {
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(op.planId)}`, { method: 'DELETE' });
  } else {
    await planRequest(`/api/studenthub/study-plans/${encodeURIComponent(op.plan.id)}`, {
      method: 'PUT', body: JSON.stringify(op.plan),
    });
  }
}

let replayInFlight: Promise<number> | null = null;

/** Replay queued ops in order. Retryable failures (offline, 5xx,
 *  401/408/429) stop replay with the queue intact; genuine 4xx
 *  rejections drop so they cannot block the queue forever. */
export function replayPlanQueue(userId: string): Promise<number> {
  if (replayInFlight) return replayInFlight;
  replayInFlight = (async () => {
    let applied = 0;
    let queue = loadQueue(userId);
    while (queue.length) {
      const [op, ...rest] = queue;
      try {
        await applyOp(op);
        applied += 1;
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (isNetworkError(error) || !status || status >= 500 || status === 401 || status === 408 || status === 429) break;
        // Genuine rejection: drop this op, keep replaying.
      }
      queue = rest;
      writeJson(queueKey(userId), queue);
    }
    return applied;
  })().finally(() => { replayInFlight = null; });
  return replayInFlight;
}

/** Save locally at once; signed-in also queues + tries to sync now. */
export function persistPlan(userId: string | null, plans: StudyPlan[], changed: StudyPlanQueueOp): void {
  saveCachedPlans(userId, plans);
  if (!userId) return;
  writeJson(queueKey(userId), enqueueStudyPlanOp(loadQueue(userId), changed));
  void replayPlanQueue(userId).catch(() => undefined);
}
