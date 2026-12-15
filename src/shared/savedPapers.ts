export type PendingSaved = Record<number, boolean>;

/**
 * Merge server saved papers with local bookmarks.
 * - Pending desired-state ops always win (an unbook made offline / racing
 *   the fetch must never be resurrected by a stale server list).
 * - Before first successful sync, local-only bookmarks merge up (guest
 *   bookmarks from before sign-in).
 * - After first sync the server is authoritative: a local-only id means
 *   it was unbooked (here or another device), not a new bookmark.
 */
export function mergeSavedPapers(
  saved: number[],
  local: number[],
  pending: PendingSaved,
  hasSynced: boolean,
): { merged: number[]; toSaveUp: number[] } {
  const merged = new Set(saved);
  for (const [id, on] of Object.entries(pending)) {
    if (on) merged.add(Number(id));
    else merged.delete(Number(id));
  }
  const toSaveUp: number[] = [];
  if (!hasSynced) {
    for (const id of local) {
      if (!merged.has(id) && pending[id] !== false) {
        merged.add(id);
        toSaveUp.push(id);
      }
    }
  }
  return { merged: [...merged], toSaveUp };
}
