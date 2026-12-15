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
