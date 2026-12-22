import type { PendingSaved } from '../../../shared/savedPapers';
import { isActiveAccountOwner } from '../../lib/activeAccount.ts';
import { ownerScopedKey } from '../../../shared/accountScope.ts';
import type { StudentHubPaper } from '../../lib/studentHubApi.ts';
const BOOKMARK_KEY = 'studenthub_bookmarked_papers_v1';
const PAGES_KEY = 'studenthub_paper_pages_v1';
/** Bookmarks are per account: scope = user id, null = guest (legacy keys).
 * Global keys leaked one account's bookmarks into another on the same
 * phone — unbooking under account B never deleted account A's row, so
 * signing back into A resurrected it. */
export type BookmarkScope = string | null;
function scoped(base: string, scope: BookmarkScope): string {
  return scope ? `${base}:${scope}` : base;
}
function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
}
export function loadBookmarks(scope: BookmarkScope = null): number[] { const v = read<number[]>(scoped(BOOKMARK_KEY, scope), []); return Array.isArray(v) ? v : []; }
export function toggleBookmark(id: number, scope: BookmarkScope = null, currentlyOn?: boolean): boolean {
  const cur = loadBookmarks(scope);
  // Desired state from what the UI shows, not local storage: if the two
  // diverged, blind toggling local inverts the tap (unbook re-books).
  const on = currentlyOn === undefined ? !cur.includes(id) : !currentlyOn;
  const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
  try { localStorage.setItem(scoped(BOOKMARK_KEY, scope), JSON.stringify(next)); } catch {}
  return on;
}
// Page counts are owner-scoped like bookmarks: which papers an
// account opened must not leak to the next account on this phone.
export function loadPageCounts(scope: BookmarkScope = null): Record<number, number> { const v = read<Record<number, number>>(scoped(PAGES_KEY, scope), {}); return v && typeof v === 'object' ? v : {}; }
export function rememberPageCount(id: number, pages: number, scope: BookmarkScope = null) {
  try { localStorage.setItem(scoped(PAGES_KEY, scope), JSON.stringify({ ...loadPageCounts(scope), [id]: pages })); } catch {}
}

export async function fetchSavedPapers(scope?: BookmarkScope): Promise<number[] | null> {
  // Owner-bound: never deliver account A's saved list into B's UI.
  if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
  try {
    const res = await fetch('/api/studenthub/papers/saved', { credentials: 'include' });
    if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
    if (!res.ok) return null;
    const data = await res.json() as { saved?: number[] };
    return Array.isArray(data.saved) ? data.saved : [];
  } catch { return null; }
}
export interface SavedPaperRow {
  id: number; courseCode: string; term: string; type: string;
  title: string; sizeBytes: number;
}
/** Saved paper rows (any course), owner-bound like fetchSavedPapers. */
export async function fetchSavedPaperRows(scope?: BookmarkScope): Promise<SavedPaperRow[] | null> {
  if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
  try {
    const res = await fetch('/api/studenthub/papers/saved', { credentials: 'include' });
    if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
    if (!res.ok) return null;
    const data = await res.json() as { papers?: SavedPaperRow[] };
    return Array.isArray(data.papers) ? data.papers : [];
  } catch { return null; }
}
export async function toggleSavedPaper(id: number): Promise<boolean | null> {
  try {
    const res = await fetch(`/api/studenthub/papers/${id}/save`, { method: 'POST', credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json() as { saved?: boolean };
    return Boolean(data.saved);
  } catch { return null; }
}
export function setLocalBookmarks(ids: number[], scope: BookmarkScope = null) {
  try { localStorage.setItem(scoped(BOOKMARK_KEY, scope), JSON.stringify(ids)); } catch {}
}
/** Guest/legacy bookmarks waiting to merge up on first sign-in sync. */
export function loadGuestBookmarks(): number[] { return loadBookmarks(null); }
export function clearGuestBookmarks() {
  try {
    localStorage.removeItem(BOOKMARK_KEY);
    localStorage.removeItem(PENDING_KEY);
    localStorage.removeItem(SYNCED_KEY);
  } catch {}
}

const PENDING_KEY = 'studenthub_bookmark_pending_v1';
const SYNCED_KEY = 'studenthub_bookmark_synced_v1';
export function loadPendingSaved(scope: BookmarkScope = null): PendingSaved {
  const v = read<PendingSaved>(scoped(PENDING_KEY, scope), {});
  return v && typeof v === 'object' ? v : {};
}
export function setPendingSaved(id: number, on: boolean | null, scope: BookmarkScope = null) {
  const cur = loadPendingSaved(scope);
  if (on === null) delete cur[id]; else cur[id] = on;
  try { localStorage.setItem(scoped(PENDING_KEY, scope), JSON.stringify(cur)); } catch {}
}
export function hasSyncedBookmarks(scope: BookmarkScope = null): boolean {
  try { return localStorage.getItem(scoped(SYNCED_KEY, scope)) === '1'; } catch { return false; }
}
export function markBookmarksSynced(scope: BookmarkScope = null) {
  try { localStorage.setItem(scoped(SYNCED_KEY, scope), '1'); } catch {}
}
/** Desired-state save (idempotent). Returns server state or null on failure. */
export async function setSavedPaper(id: number, on: boolean, scope?: BookmarkScope): Promise<boolean | null> {
  // Owner-bound: a bookmark toggle queued by account A must not write
  // under account B; it stays in A's pending map instead.
  if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
  try {
    const res = await fetch(`/api/studenthub/papers/${id}/save`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved: on }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { saved?: boolean };
    return Boolean(data.saved);
  } catch { return null; }
}
/** Toggle locally, record pending desired state, sync it. Guest: local only. */
export function applyBookmarkToggle(id: number, scope: BookmarkScope, currentlyOn?: boolean): boolean {
  const on = toggleBookmark(id, scope, currentlyOn);
  if (scope) {
    setPendingSaved(id, on, scope);
    void setSavedPaper(id, on, scope).then((result) => {
      if (result === on && loadPendingSaved(scope)[id] === on) setPendingSaved(id, null, scope);
    });
  }
  return on;
}

const RECENT_KEY = 'studenthub_recent_papers_v1';

// Recent papers are owner-scoped: what account A opened must not
// show under account B or a guest on a shared phone. Lives here
// (not PapersPage) so the Papers tab can lazy-load.
export function loadRecentPapers(ownerId: string | null = null): StudentHubPaper[] {
  try {
    const raw = localStorage.getItem(ownerScopedKey(RECENT_KEY, ownerId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function rememberRecentPaper(paper: StudentHubPaper, ownerId: string | null = null): StudentHubPaper[] {
  const next = [paper, ...loadRecentPapers(ownerId).filter((p) => p.id !== paper.id)].slice(0, 10);
  try {
    localStorage.setItem(ownerScopedKey(RECENT_KEY, ownerId), JSON.stringify(next));
  } catch {
    // storage full/blocked: recent list just won't persist
  }
  return next;
}
