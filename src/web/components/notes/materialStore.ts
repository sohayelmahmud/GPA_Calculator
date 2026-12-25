import type { Material, MaterialKind } from '@shared/materials';
import { ownerScopedKey } from '@shared/accountScope';
import { isActiveAccountOwner } from '@/lib/activeAccount';

// Materials list + recents cache, account-scoped like paperStore:
// what one account opened never shows under another on a shared
// phone; guests get their own separate cache. The list itself is
// public (guests can view), the scoping is about recents/privacy
// of what was opened, same rule as recent papers.
const LIST_KEY = 'studenthub_materials_v1';
const RECENT_KEY = 'studenthub_recent_materials_v1';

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
  label: string;
  linkUrl: string;
  file: File | null;
}

export async function createMaterial(draft: MaterialDraft): Promise<Material> {
  const form = new FormData();
  form.append('courseId', draft.courseId);
  form.append('kind', draft.kind);
  form.append('title', draft.title.trim());
  if (draft.label.trim()) form.append('label', draft.label.trim());
  if (draft.linkUrl.trim()) form.append('linkUrl', draft.linkUrl.trim());
  if (draft.file) form.append('file', draft.file);
  const response = await fetch('/api/materials', { method: 'POST', credentials: 'include', body: form });
  if (!response.ok) throw new Error(await errorMessage(response, 'Upload failed. Try again.'));
  const data = await response.json() as { material?: Material };
  if (!data.material) throw new Error('Upload failed. Try again.');
  return data.material;
}

export async function updateMaterial(id: number, patch: { title: string; label: string; linkUrl: string }): Promise<Material> {
  const response = await fetch(`/api/materials/${id}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: patch.title.trim(),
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
