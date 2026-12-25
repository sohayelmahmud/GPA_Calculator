import {
  DEFAULT_MATERIAL_SORT, isMaterialSort,
  type Material, type MaterialKind, type MaterialSort,
} from '@shared/materials';
import type { PendingSaved } from '@shared/savedPapers';
import { ownerScopedKey } from '@shared/accountScope';
import { isActiveAccountOwner } from '@/lib/activeAccount';

// Materials list + recents cache, account-scoped like paperStore:
// what one account opened never shows under another on a shared
// phone; guests get their own separate cache. The list itself is
// public (guests can view), the scoping is about recents/privacy
// of what was opened, same rule as recent papers.
const LIST_KEY = 'studenthub_materials_v1';
const RECENT_KEY = 'studenthub_recent_materials_v1';
const SORT_KEY = 'studenthub_material_sort_v1';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch { return fallback; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full/blocked: cache is a bonus */ }
}

export function loadCachedMaterials(ownerId: string | null): Material[] | null {
  const value = read<Material[] | null>(ownerScopedKey(LIST_KEY, ownerId), null);
  return Array.isArray(value) ? value : null;
}

export function saveCachedMaterials(ownerId: string | null, materials: Material[]) {
  write(ownerScopedKey(LIST_KEY, ownerId), materials);
}

export function loadRecentMaterials(ownerId: string | null): Material[] {
  const value = read<Material[]>(ownerScopedKey(RECENT_KEY, ownerId), []);
  return Array.isArray(value) ? value.slice(0, 10) : [];
}

export function saveRecentMaterials(ownerId: string | null, materials: Material[]) {
  write(ownerScopedKey(RECENT_KEY, ownerId), materials.slice(0, 10));
}

export function rememberRecentMaterial(material: Material, ownerId: string | null): Material[] {
  const next = [material, ...loadRecentMaterials(ownerId).filter((m) => m.id !== material.id)].slice(0, 10);
  write(ownerScopedKey(RECENT_KEY, ownerId), next);
  return next;
}

export function forgetRecentMaterial(id: number, ownerId: string | null): Material[] {
  const next = loadRecentMaterials(ownerId).filter((m) => m.id !== id);
  write(ownerScopedKey(RECENT_KEY, ownerId), next);
  return next;
}

/** Course-page sort choice, remembered on this device per account
 *  (guests get their own), like the other account-scoped caches.
 *  No server preference: it is a view choice, not account data. */
export function loadMaterialSort(ownerId: string | null): MaterialSort {
  const value = read<unknown>(ownerScopedKey(SORT_KEY, ownerId), DEFAULT_MATERIAL_SORT);
  return isMaterialSort(value) ? value : DEFAULT_MATERIAL_SORT;
}

export function saveMaterialSort(ownerId: string | null, sort: MaterialSort) {
  write(ownerScopedKey(SORT_KEY, ownerId), sort);
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = await response.json() as { error?: string; message?: string };
    return data.error ?? data.message ?? fallback;
  } catch { return fallback; }
}

/** Fresh list; falls back to the offline cache when the network fails. */
export async function fetchMaterials(ownerId: string | null): Promise<Material[]> {
  try {
    const response = await fetch('/api/materials', { credentials: 'include' });
    if (!response.ok) throw new Error(await errorMessage(response, 'Could not load notes.'));
    const data = await response.json() as { materials?: Material[] };
    const materials = Array.isArray(data.materials) ? data.materials : [];
    // Owner-bound: a fetch started for account A must not file its
    // result under account B after a shared-phone switch.
    if (!ownerId || isActiveAccountOwner(ownerId)) saveCachedMaterials(ownerId, materials);
    return materials;
  } catch (error) {
    const cached = loadCachedMaterials(ownerId);
    if (cached) return cached;
    throw error;
  }
}

/** Server recents (signed-in). Null when unavailable — local mirror stands. */
export async function fetchRecentMaterials(ownerId: string): Promise<Material[] | null> {
  if (!isActiveAccountOwner(ownerId)) return null;
  try {
    const response = await fetch('/api/materials/recents', { credentials: 'include' });
    if (!response.ok || !isActiveAccountOwner(ownerId)) return null;
    const data = await response.json() as { materials?: Material[]; recents?: Material[] };
    const list = data.materials ?? data.recents;
    return Array.isArray(list) ? list.slice(0, 10) : null;
  } catch { return null; }
}

export interface MaterialDraft {
  courseId: string;
  kind: MaterialKind;
  title: string;
  details: string;
  label: string;
  linkUrl: string;
  file: File | null;
}

export async function createMaterial(draft: MaterialDraft): Promise<Material> {
  const form = new FormData();
  form.append('courseId', draft.courseId);
  form.append('kind', draft.kind);
  form.append('title', draft.title.trim());
  if (draft.details.trim()) form.append('details', draft.details.trim());
  if (draft.label.trim()) form.append('label', draft.label.trim());
  if (draft.linkUrl.trim()) form.append('linkUrl', draft.linkUrl.trim());
  if (draft.file) form.append('file', draft.file);
  const response = await fetch('/api/materials', { method: 'POST', credentials: 'include', body: form });
  if (!response.ok) throw new Error(await errorMessage(response, 'Upload failed. Try again.'));
  const data = await response.json() as { material?: Material };
  if (!data.material) throw new Error('Upload failed. Try again.');
  return data.material;
}

export async function updateMaterial(
  id: number,
  patch: { title: string; details: string; label: string; linkUrl: string },
  file?: File | null,
): Promise<Material> {
  // A chosen PDF (resource link -> PDF switch) goes as multipart;
  // plain metadata/link edits stay JSON.
  const response = file
    ? await fetch(`/api/materials/${id}`, {
      method: 'PATCH',
      credentials: 'include',
      body: (() => {
        const form = new FormData();
        form.append('title', patch.title.trim());
        form.append('details', patch.details.trim());
        form.append('label', patch.label.trim());
        form.append('linkUrl', patch.linkUrl.trim());
        form.append('file', file);
        return form;
      })(),
    })
    : await fetch(`/api/materials/${id}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: patch.title.trim(),
        details: patch.details.trim() || null,
        label: patch.label.trim() || null,
        linkUrl: patch.linkUrl.trim() || null,
      }),
    });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not save changes.'));
  const data = await response.json() as { material?: Material };
  if (!data.material) throw new Error('Could not save changes.');
  return data.material;
}

export async function deleteMaterial(id: number): Promise<void> {
  const response = await fetch(`/api/materials/${id}`, { method: 'DELETE', credentials: 'include' });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not delete. Try again.'));
}

export function materialFileUrl(material: Material): string {
  return `/api/materials/${material.id}/file`;
}

// Saved materials mirror saved papers (paperStore) exactly:
// account-scoped local bookmarks, pending desired-state ops that
// win over a stale server list, first-sync merge-up, owner-bound
// fetches so account A's saves never land in account B's UI.
const BOOKMARK_KEY = 'studenthub_bookmarked_materials_v1';
const PENDING_KEY = 'studenthub_material_bookmark_pending_v1';
const SYNCED_KEY = 'studenthub_material_bookmark_synced_v1';

export type MaterialBookmarkScope = string | null;
function scoped(base: string, scope: MaterialBookmarkScope): string {
  return scope ? `${base}:${scope}` : base;
}

export function loadMaterialBookmarks(scope: MaterialBookmarkScope = null): number[] {
  const value = read<number[]>(scoped(BOOKMARK_KEY, scope), []);
  return Array.isArray(value) ? value : [];
}
export function setLocalMaterialBookmarks(ids: number[], scope: MaterialBookmarkScope = null) {
  write(scoped(BOOKMARK_KEY, scope), ids);
}
export function toggleMaterialBookmark(id: number, scope: MaterialBookmarkScope = null, currentlyOn?: boolean): boolean {
  const cur = loadMaterialBookmarks(scope);
  // Desired state from what the UI shows, not local storage: if the
  // two diverged, blind toggling local inverts the tap.
  const on = currentlyOn === undefined ? !cur.includes(id) : !currentlyOn;
  setLocalMaterialBookmarks(on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id), scope);
  return on;
}
/** Deleted material: drop it from local bookmarks + pending ops. */
export function forgetMaterialBookmark(id: number, scope: MaterialBookmarkScope = null): number[] {
  const next = loadMaterialBookmarks(scope).filter((x) => x !== id);
  setLocalMaterialBookmarks(next, scope);
  setPendingMaterialSaved(id, null, scope);
  return next;
}

export function loadPendingMaterialSaved(scope: MaterialBookmarkScope = null): PendingSaved {
  const value = read<PendingSaved>(scoped(PENDING_KEY, scope), {});
  return value && typeof value === 'object' ? value : {};
}
export function setPendingMaterialSaved(id: number, on: boolean | null, scope: MaterialBookmarkScope = null) {
  const cur = loadPendingMaterialSaved(scope);
  if (on === null) delete cur[id]; else cur[id] = on;
  write(scoped(PENDING_KEY, scope), cur);
}
export function hasSyncedMaterialBookmarks(scope: MaterialBookmarkScope = null): boolean {
  try { return localStorage.getItem(scoped(SYNCED_KEY, scope)) === '1'; } catch { return false; }
}
export function markMaterialBookmarksSynced(scope: MaterialBookmarkScope = null) {
  try { localStorage.setItem(scoped(SYNCED_KEY, scope), '1'); } catch { /* bonus */ }
}

/** Server saved ids + rows (signed-in). Null when unavailable/guest. */
export async function fetchSavedMaterials(
  scope?: MaterialBookmarkScope,
): Promise<{ saved: number[]; materials: Material[] } | null> {
  if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
  try {
    const response = await fetch('/api/materials/saved', { credentials: 'include' });
    if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
    if (!response.ok) return null;
    const data = await response.json() as { saved?: number[]; materials?: Material[] };
    return {
      saved: Array.isArray(data.saved) ? data.saved : [],
      materials: Array.isArray(data.materials) ? data.materials : [],
    };
  } catch { return null; }
}

/** Desired-state save (idempotent). Returns server state or null. */
export async function setSavedMaterial(id: number, on: boolean, scope?: MaterialBookmarkScope): Promise<boolean | null> {
  // Owner-bound: a toggle queued by account A must not write under
  // account B; it stays in A's pending map instead.
  if (scope !== undefined && scope !== null && !isActiveAccountOwner(scope)) return null;
  try {
    const response = await fetch(`/api/materials/${id}/save`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saved: on }),
    });
    if (!response.ok) return null;
    const data = await response.json() as { saved?: boolean };
    return Boolean(data.saved);
  } catch { return null; }
}

/** Toggle locally, record pending desired state, sync it. Guest: local only. */
export function applyMaterialBookmarkToggle(id: number, scope: MaterialBookmarkScope, currentlyOn?: boolean): boolean {
  const on = toggleMaterialBookmark(id, scope, currentlyOn);
  if (scope) {
    setPendingMaterialSaved(id, on, scope);
    void setSavedMaterial(id, on, scope).then((result) => {
      if (result === on && loadPendingMaterialSaved(scope)[id] === on) setPendingMaterialSaved(id, null, scope);
    });
  }
  return on;
}

// ─── Slides conversion (owner monitoring + retry) ───────────────
// Server enforces owner-only; the client only calls these from
// the owner-only monitoring section / failed-row Retry.

export interface ConversionProviderStatus {
  id: string;
  label: string;
  note: string;
  cost: number;
  configured: boolean;
  enabled: boolean;
  position: number;
  remaining: number | null;
  total: number | null;
  used: number | null;
  low: boolean;
  creditError: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastFailureError: string | null;
}

export interface ConversionConfig {
  order: string[];
  disabled: string[];
  force: string | null;
}

export interface ConversionMonitor {
  config: ConversionConfig;
  providers: ConversionProviderStatus[];
  converting: number;
  stuck: number;
  failed: number;
  failedMaterials: Material[];
}

export async function fetchConversionMonitor(): Promise<ConversionMonitor> {
  const response = await fetch('/api/materials/conversion-monitor', { credentials: 'include' });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not load conversion status.'));
  return response.json() as Promise<ConversionMonitor>;
}

export async function saveConversionConfig(config: ConversionConfig): Promise<ConversionConfig> {
  const response = await fetch('/api/materials/conversion-config', {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not save provider settings.'));
  const data = await response.json() as { config: ConversionConfig };
  return data.config;
}

export async function retryMaterialConversion(id: number): Promise<Material> {
  const response = await fetch(`/api/materials/${id}/retry-conversion`, {
    method: 'POST', credentials: 'include',
  });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not retry conversion.'));
  const data = await response.json() as { material?: Material };
  if (!data.material) throw new Error('Could not retry conversion.');
  return data.material;
}
