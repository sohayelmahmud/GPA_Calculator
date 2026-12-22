// Shared-phone account isolation (pure logic, unit-tested).
//
// Owner-scoped caches/quarantined queues may stay on the device for
// their owner to resume, but anything stored under a GLOBAL key can
// be read or uploaded by whichever account signs in next. Those
// global keys are cleared on logout / account change, and new code
// writes owner-scoped keys instead (see ownerScopedKey).

/** Exact global keys that held account-derived data before Round 1. */
export const GLOBAL_ACCOUNT_CACHE_KEYS = [
  'studenthub_cr_status_v1',
  'studenthub_task_groups_v1',
  'studenthub_task_list_order_v1',
  'studenthub_task_order_v1',
  'studenthub_task_settings_v1',
  'studenthub_plan_settings_v1',
  'studenthub_recent_papers_v1',
  'studenthub_paper_pages_v1',
  'studenthub_onboarding_seen_v1',
  'studenthub_onboarding_owner_v1',
] as const;

/** Global prefixes whose entries are derived from one account's
 *  profile/courses (availability, exams, paper lists, guest schedule). */
export const GLOBAL_ACCOUNT_CACHE_PREFIXES = [
  'studenthub_availability_v1:',
  'studenthub_exams_',
  'studenthub_papers_',
  'studenthub_schedule_v1:guest:',
  'studenthub_tasks_v2:guest:',
] as const;

export function isGlobalAccountCacheKey(key: string): boolean {
  if ((GLOBAL_ACCOUNT_CACHE_KEYS as readonly string[]).includes(key)) return true;
  return GLOBAL_ACCOUNT_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** Keys that must survive an account change: guest work awaiting an
 *  explicit merge choice, and owner-scoped quarantined data. This is
 *  the guard that keeps the global clear from eating guest work. */
export function isGuestWorkKey(key: string): boolean {
  return key === 'gpa_calc_guest_v1'
    || key === 'studenthub_academic_profile_v1'
    || key === 'studenthub_study_plans_v1:guest'
    || key === 'studenthub_bookmarked_papers_v1'
    || key === 'studenthub_bookmark_pending_v1'
    || key === 'studenthub_bookmark_synced_v1';
}

export function ownerScopedKey(base: string, ownerId: string | null | undefined): string {
  return `${base}:${encodeURIComponent(ownerId ?? 'guest')}`;
}

/** Stable fingerprint of the guest work awaiting a merge choice, so
 *  "keep on this device" is remembered for exactly that snapshot and
 *  new guest work asks again. */
export function guestWorkFingerprint(parts: {
  planIds: string[];
  bookmarkIds: number[];
  gpaIds: string[];
}): string {
  const raw = [
    [...parts.planIds].sort().join(','),
    [...parts.bookmarkIds].sort((a, b) => a - b).join(','),
    [...parts.gpaIds].sort().join(','),
  ].join('|');
  // Small deterministic hash; this only needs change detection.
  let hash = 5381;
  for (let i = 0; i < raw.length; i += 1) hash = ((hash << 5) + hash + raw.charCodeAt(i)) >>> 0;
  return `${raw.length}:${hash.toString(36)}`;
}

export function guestMergeDecisionKey(userId: string): string {
  return `studenthub_guest_merge_decision_v1:${encodeURIComponent(userId)}`;
}

/** Keys belonging to ONE account, for account deletion. Unlike
 *  logout (owner-scoped data stays quarantined for re-login), a
 *  deleted account will never sign in again, so its scoped caches,
 *  queues and pending-sync flags must go too — otherwise the next
 *  guest/account on this phone inherits leftovers. Guest work keys
 *  and other accounts' keys never match: the owner id must be a
 *  whole `:` segment or a whole `_`-suffix, not a substring. */
export function isDeletedAccountKey(key: string, userId: string): boolean {
  if (!userId || isGuestWorkKey(key)) return false;
  const encoded = encodeURIComponent(userId);
  if (key.split(':').some((segment) => segment === encoded || segment === userId)) return true;
  return key.endsWith(`_${userId}`) || key.endsWith(`_${encoded}`);
}

/** Queue entries carry their owner. Entries stamped for another
 *  account are never sent under this one: replay moves them back to
 *  their owner's quarantined queue (hold, not drop). Legacy entries
 *  without a stamp belong to the queue they were found in. */
export function partitionByOwner<T extends { ownerId?: string }>(
  items: T[], ownerId: string,
): { mine: T[]; foreign: T[] } {
  const mine: T[] = [];
  const foreign: T[] = [];
  for (const item of items) {
    if (item.ownerId && item.ownerId !== ownerId) foreign.push(item);
    else mine.push(item);
  }
  return { mine, foreign };
}

/** Opened-paper files are public catalogue PDFs (the file route is
 *  not account-bound), so guest -> login keeps the offline cache:
 *  same person continuing, nothing account-derived to leak. Logout
 *  or account A -> B still clears it, so which papers one account
 *  opened never lingers for the next person on a shared phone. */
export function shouldClearPapersCache(
  previousOwner: string | null, nextOwner: string | null,
): boolean {
  return previousOwner !== null && previousOwner !== nextOwner;
}
