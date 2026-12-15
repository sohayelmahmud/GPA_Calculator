import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSavedPapers } from '../src/shared/savedPapers.ts';

test('unbook pending removal beats stale server list (no resurrection)', () => {
  const { merged, toSaveUp } = mergeSavedPapers([7, 8], [8], { 7: false }, true);
  assert.deepEqual(merged.sort(), [8]);
  assert.deepEqual(toSaveUp, []);
});

test('after first sync local-only id is unbooked, not merged up', () => {
  const { merged, toSaveUp } = mergeSavedPapers([8], [7, 8], {}, true);
  assert.deepEqual(merged, [8]);
  assert.deepEqual(toSaveUp, []);
});

test('before first sync guest local bookmarks merge up', () => {
  const { merged, toSaveUp } = mergeSavedPapers([8], [7, 8], {}, false);
  assert.deepEqual(merged.sort(), [7, 8]);
  assert.deepEqual(toSaveUp, [7]);
});

test('pending addition wins and guest-style local toggle state preserved', () => {
  const { merged } = mergeSavedPapers([], [7], { 7: true }, true);
  assert.deepEqual(merged, [7]);
  // guest unbook: local list empty, no pending, no sync -> stays removed
  assert.deepEqual(mergeSavedPapers([], [], {}, false).merged, []);
});

test('per-account bookmark keys: unbook under B never touches A', async () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  const ps = await import('../src/web/components/papers/paperStore.ts');
  ps.setLocalBookmarks([7], 'userA');
  // Same phone, account B sees nothing of A's bookmarks.
  assert.deepEqual(ps.loadBookmarks('userB'), []);
  assert.deepEqual(ps.loadBookmarks('userA'), [7]);
  // UI shows bookmarked but local diverged empty: tap must unbook, not re-book.
  assert.equal(ps.toggleBookmark(7, 'userB', true), false);
  assert.deepEqual(ps.loadBookmarks('userB'), []);
  assert.deepEqual(ps.loadBookmarks('userA'), [7]);
  // Pending/synced are per account too.
  ps.setPendingSaved(7, false, 'userB');
  assert.deepEqual(ps.loadPendingSaved('userA'), {});
  ps.markBookmarksSynced('userA');
  assert.equal(ps.hasSyncedBookmarks('userB'), false);
});

test('settle from refetched server list does not resurrect confirmed unbook', () => {
  // Unbook confirmed during sync awaits, pending already cleared:
  // stale merged=[7] would resurrect; fresh server=[] settles empty.
  assert.deepEqual(mergeSavedPapers([], [], {}, true).merged, []);
});
