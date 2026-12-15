import type { PendingSaved } from '../../../shared/savedPapers';
const BOOKMARK_KEY = 'studenthub_bookmarked_papers_v1';
const PAGES_KEY = 'studenthub_paper_pages_v1';
function read<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
}
export function loadBookmarks(): number[] { const v = read<number[]>(BOOKMARK_KEY, []); return Array.isArray(v) ? v : []; }
export function toggleBookmark(id: number): boolean {
  const cur = loadBookmarks(); const on = !cur.includes(id);
  try { localStorage.setItem(BOOKMARK_KEY, JSON.stringify(on ? [...cur, id] : cur.filter((x) => x !== id))); } catch {}
  return on;
}
export function loadPageCounts(): Record<number, number> { const v = read<Record<number, number>>(PAGES_KEY, {}); return v && typeof v === 'object' ? v : {}; }
export function rememberPageCount(id: number, pages: number) {
  try { localStorage.setItem(PAGES_KEY, JSON.stringify({ ...loadPageCounts(), [id]: pages })); } catch {}
}

export async function fetchSavedPapers(): Promise<number[] | null> {
  try {
    const res = await fetch('/api/studenthub/papers/saved', { credentials: 'include' });
    if (!res.ok) return null;
    const data = await res.json() as { saved?: number[] };
    return Array.isArray(data.saved) ? data.saved : [];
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
export function setLocalBookmarks(ids: number[]) {
  try { localStorage.setItem(BOOKMARK_KEY, JSON.stringify(ids)); } catch {}
}

const PENDING_KEY = 'studenthub_bookmark_pending_v1';
const SYNCED_KEY = 'studenthub_bookmark_synced_v1';
export function loadPendingSaved(): PendingSaved {
  const v = read<PendingSaved>(PENDING_KEY, {});
  return v && typeof v === 'object' ? v : {};
}
export function setPendingSaved(id: number, on: boolean | null) {
  const cur = loadPendingSaved();
  if (on === null) delete cur[id]; else cur[id] = on;
  try { localStorage.setItem(PENDING_KEY, JSON.stringify(cur)); } catch {}
}
export function hasSyncedBookmarks(): boolean {
  try { return localStorage.getItem(SYNCED_KEY) === '1'; } catch { return false; }
}
export function markBookmarksSynced() {
  try { localStorage.setItem(SYNCED_KEY, '1'); } catch {}
}
/** Desired-state save (idempotent). Returns server state or null on failure. */
export async function setSavedPaper(id: number, on: boolean): Promise<boolean | null> {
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
export function applyBookmarkToggle(id: number, canSync: boolean): boolean {
  const on = toggleBookmark(id);
  if (canSync) {
    setPendingSaved(id, on);
    void setSavedPaper(id, on).then((result) => {
      if (result === on && loadPendingSaved()[id] === on) setPendingSaved(id, null);
    });
  }
  return on;
}
