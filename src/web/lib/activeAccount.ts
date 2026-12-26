import { isDeletedAccountKey, isGlobalAccountCacheKey, isGuestWorkKey, shouldClearPapersCache } from '../../shared/accountScope.ts';

// Who the session on this device belongs to right now. Every queued
// sync/replay captures its owner when the work is created and checks
// this registry immediately before sending, so work queued by account
// A can never execute under account B's cookie on a shared phone.
// It waits in A's quarantined queue instead and resumes when A
// signs in again.

const CACHED_USER_KEY = 'gpa_calc_auth_user_v1';
export const ACCOUNT_CHANGE_EVENT = 'studenthub:account-change';
export const GUEST_MERGED_EVENT = 'studenthub:guest-merged';

function initialOwner(): string | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    const cached = raw ? JSON.parse(raw) as { id?: unknown } : null;
    return typeof cached?.id === 'string' ? cached.id : null;
  } catch {
    return null;
  }
}

let activeOwnerId: string | null = initialOwner();

export function getActiveAccountOwner(): string | null {
  return activeOwnerId;
}

export function isActiveAccountOwner(ownerId: string | null | undefined): boolean {
  return (ownerId ?? null) === activeOwnerId;
}

export class OwnerMismatchError extends Error {
  readonly ownerMismatch = true;
  constructor(ownerId: string) {
    super(`Queued work for a previous account was not sent under the current account (${ownerId}).`);
    this.name = 'OwnerMismatchError';
  }
}

export function isOwnerMismatch(error: unknown): boolean {
  return Boolean(error && typeof error === 'object'
    && ((error as { ownerMismatch?: unknown }).ownerMismatch === true
      // Server owner guard (X-StudentHub-Owner-Id): queued work for
      // another account is held for its owner, never dropped.
      || (error as { code?: unknown }).code === 'owner_mismatch'));
}

/** Fail closed before a request leaves the device. */
export function assertActiveAccountOwner(ownerId: string): void {
  if (activeOwnerId !== ownerId) throw new OwnerMismatchError(ownerId);
}

/** Remove every global (unscoped) account-derived cache. Guest work
 *  awaiting an explicit merge choice and owner-scoped quarantined
 *  queues/caches survive; the next account can neither see nor
 *  upload them. Opened-paper files go too, except guest -> login
 *  (public PDFs, same person continuing). */
export function clearGlobalAccountCaches(clearPapers = true): void {
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && isGlobalAccountCacheKey(key) && !isGuestWorkKey(key)) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch { /* storage unavailable */ }
  try { sessionStorage.removeItem('studenthub_last_tab_v1'); } catch { /* ignore */ }
  // Papers are public catalogue PDFs: guest -> login keeps the
  // offline cache (see shouldClearPapersCache); logout / A -> B
  // passes clearPapers so opened papers do not linger.
  if (clearPapers) {
    try {
      if (typeof caches !== 'undefined') void caches.delete('studenthub-papers-v1').catch(() => false);
      void caches.delete('studenthub-materials-v1').catch(() => false);
    } catch { /* ignore */ }
  }
}

/** Account deletion (not logout): the account will never sign in
 *  again, so purge its owner-scoped caches/queues/pending flags as
 *  well as the global ones. Genuine guest work and other accounts'
 *  quarantined data stay; the guest state left behind is clean of
 *  the deleted account. Call before the logout flow switches the
 *  active owner to guest. */
export function clearDeletedAccountCaches(userId: string): void {
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && isDeletedAccountKey(key, userId)) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
    // Owner pointers whose VALUE is the deleted account.
    for (const key of ['studenthub_theme_owner_v1', 'studenthub_onboarding_owner_v1']) {
      if (localStorage.getItem(key) === userId) localStorage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
  clearGlobalAccountCaches();
}

/** Record the session owner. Call BEFORE setUser so child effects
 *  that fire on the new user already see the right owner. A change
 *  (login, logout, A→B) clears global caches first. */
export function setActiveAccountOwner(ownerId: string | null): void {
  if (activeOwnerId === ownerId) return;
  const previousOwner = activeOwnerId;
  activeOwnerId = ownerId;
  clearGlobalAccountCaches(shouldClearPapersCache(previousOwner, ownerId));
  try {
    window.dispatchEvent(new CustomEvent(ACCOUNT_CHANGE_EVENT, { detail: { ownerId } }));
  } catch { /* ignore */ }
}

// --- Cross-tab replay lease -------------------------------------------
// Two tabs replaying the same owner's queue could double-create or
// settle each other's ops. A short localStorage lease (renewed while
// replaying) makes one tab the replayer; the other tab's queued ops
// are picked up because the replayer re-reads the queue each round.

export interface ReplayLease {
  renew: () => boolean;
  release: () => void;
}

const LEASE_MS = 15_000;

export function acquireReplayLease(kind: string, ownerId: string): ReplayLease | null {
  const key = `studenthub_replay_lease_v1:${kind}:${encodeURIComponent(ownerId)}`;
  const token = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const write = (): boolean => {
    try {
      const raw = localStorage.getItem(key);
      const current = raw ? JSON.parse(raw) as { token?: string; expires?: number } : null;
      if (current && current.token !== token && typeof current.expires === 'number'
        && current.expires > Date.now()) return false;
      localStorage.setItem(key, JSON.stringify({ token, expires: Date.now() + LEASE_MS }));
      return true;
    } catch {
      return true; // storage unavailable: same-tab guard still applies
    }
  };
  if (!write()) return null;
  const timer = window.setInterval(() => { write(); }, LEASE_MS / 3);
  return {
    renew: write,
    release: () => {
      window.clearInterval(timer);
      try {
        const raw = localStorage.getItem(key);
        const current = raw ? JSON.parse(raw) as { token?: string } : null;
        if (current?.token === token) localStorage.removeItem(key);
      } catch { /* ignore */ }
    },
  };
}

// Cross-tab account change: another tab signing in/out rewrites the
// cached user. Adopt that owner here immediately, so this tab's
// queued work for the previous account is held in its quarantined
// queue instead of sending under the new account's cookie. App.tsx
// listens too and swaps the rendered user.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== CACHED_USER_KEY && event.key !== null) return;
    setActiveAccountOwner(initialOwner());
  });
}
