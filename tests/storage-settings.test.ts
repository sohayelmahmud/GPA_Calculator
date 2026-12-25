// Storage/cache settings: defaults, validation, cache-mode
// decisions. Originals always stay in B2; settings govern only
// the KV cache copy.
//   node --test tests/storage-settings.test.ts
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_STORAGE_SETTINGS, cleanStorageSettings, shouldCache,
} from '../src/worker/storageSettings.ts';

test('defaults: cache always, threshold 3, budget 800, ttl 30, cap 10', () => {
  assert.deepEqual(cleanStorageSettings(null), DEFAULT_STORAGE_SETTINGS);
  assert.equal(DEFAULT_STORAGE_SETTINGS.cacheMode, 'always');
});

test('clean clamps and rejects bad modes', () => {
  const cleaned = cleanStorageSettings({
    cacheMode: 'sometimes', popularityThreshold: 0, cacheBudgetMb: 99999,
    cacheTtlDays: -5, maxUploadMb: 'x',
  });
  assert.equal(cleaned.cacheMode, 'always');
  assert.equal(cleaned.popularityThreshold, 1);
  assert.equal(cleaned.cacheBudgetMb, 1024);
  assert.equal(cleaned.cacheTtlDays, 0);
  assert.equal(cleaned.maxUploadMb, 10);
});

test('shouldCache per mode', () => {
  const base = { ...DEFAULT_STORAGE_SETTINGS };
  assert.equal(shouldCache(base, 0, true), true);
  assert.equal(shouldCache({ ...base, cacheMode: 'off' }, 99), false);
  const popular = { ...base, cacheMode: 'popular' as const, popularityThreshold: 3 };
  assert.equal(shouldCache(popular, 0, true), false);
  assert.equal(shouldCache(popular, 2), false);
  assert.equal(shouldCache(popular, 3), true);
});
