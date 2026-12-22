// Truthful API failures (Round 3): a save must never look saved
// when the server said no. Pure helpers, unit-tested.
//
// - A 2xx body with `ok: false` is a failure, not a success (some
//   mirror/upload paths used to report partial failure that way).
// - 413 gets a clear, retryable message instead of a raw server
//   string, and counts as retryable for offline queues so a large
//   plan/task op is kept on the device instead of dropped.

export function isFailureBody(parsed: unknown): boolean {
  return typeof parsed === 'object' && parsed !== null
    && (parsed as { ok?: unknown }).ok === false;
}

export function serverErrorOf(parsed: unknown): string {
  return typeof parsed === 'object' && parsed !== null
    && typeof (parsed as { error?: unknown }).error === 'string'
    ? (parsed as { error: string }).error
    : '';
}

/** Machine-readable error code from a failure body (e.g.
 *  owner_mismatch, plan_conflict), '' when the backend sent none. */
export function serverCodeOf(parsed: unknown): string {
  return typeof parsed === 'object' && parsed !== null
    && typeof (parsed as { code?: unknown }).code === 'string'
    ? (parsed as { code: string }).code
    : '';
}

/** User-facing message for a failed request. Always says whether
 *  retrying can help; never implies the save went through. */
export function apiErrorMessage(status: number, serverError: string, fallback: string): string {
  if (status === 413) {
    return `${fallback}: too large to send. Nothing was saved on the server — it is still on this device. Please try again with less (fewer or smaller items), or retry later.`;
  }
  if (serverError) return serverError;
  return `${fallback} (HTTP ${status}). Please try again.`;
}

/** Queue replay: keep the op for a later retry instead of dropping
 *  it. 413 included — route limits can rise, and the local copy is
 *  the student's only copy until the server accepts it. */
export function isRetryableSyncStatus(status: number | undefined): boolean {
  return !status || status >= 500 || status === 401 || status === 408
    || status === 413 || status === 429;
}

/** Preference version from a GET/PUT/409 body, whatever the backend
 *  calls it. Undefined when the backend sends no version (current
 *  behaviour) — callers then simply omit it. */
export function preferenceVersionOf(body: unknown): string | number | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const record = body as Record<string, unknown>;
  for (const key of ['version', 'preferencesVersion', 'updatedAt']) {
    const value = record[key];
    if (typeof value === 'number' || (typeof value === 'string' && value)) return value;
  }
  return undefined;
}
