import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  customNamesForTabs,
  displayTaskListTabs,
  manageReorderTabOrder,
  swapTaskListTab,
  type TaskListTab,
} from '../src/shared/taskLists.ts';
import { validatePreferences, parseStoredPreferences } from '../src/shared/preferences.ts';

const tabs: TaskListTab[] = [
  { slug: 'personal', name: 'Personal' },
  { slug: 'test', name: 'Test' },
  { slug: 'test-2', name: 'Test 2' },
  { slug: 'test-3', name: 'Test 3' },
];

test('reordering Personal never deletes the custom default list', () => {
  // Jim, 21 Dec 2026: Test is default (pinned first), Personal is
  // movable. Dragging Personal right past Test 2 used to persist
  // only the movable custom names, dropping Test from storage.
  const display = displayTaskListTabs(tabs, 'test', []);
  assert.deepEqual(display.map((t) => t.slug), ['test', 'personal', 'test-2', 'test-3']);
  const next = swapTaskListTab(display, 'personal', 1);
  assert.ok(next);
  assert.deepEqual(next.map((t) => t.slug), ['test', 'test-2', 'personal', 'test-3']);
  // Every custom list survives, default included.
  assert.deepEqual(customNamesForTabs(next), ['Test', 'Test 2', 'Test 3']);
});

test('tab order persists Personal position, default stays pinned first', () => {
  const order = ['test', 'test-2', 'personal', 'test-3'];
  const display = displayTaskListTabs(tabs, 'test', order);
  assert.deepEqual(display.map((t) => t.slug), order);
  // Even a stale order naming another list first cannot unpin the default.
  const stale = displayTaskListTabs(tabs, 'test', ['personal', 'test-3', 'test', 'test-2']);
  assert.deepEqual(stale.map((t) => t.slug), ['test', 'personal', 'test-3', 'test-2']);
});

test('every movable swap preserves all lists (both directions)', () => {
  for (const pinned of ['personal', 'test', 'test-3']) {
    const display = displayTaskListTabs(tabs, pinned, []);
    for (const tab of display.slice(1)) {
      for (const step of [-1, 1] as const) {
        const next = swapTaskListTab(display, tab.slug, step);
        if (!next) continue;
        assert.equal(next[0].slug, pinned);
        assert.deepEqual([...next.map((t) => t.slug)].sort(), [...tabs.map((t) => t.slug)].sort());
        assert.deepEqual([...customNamesForTabs(next)].sort(), ['Test', 'Test 2', 'Test 3']);
      }
    }
    // The pinned default itself never moves.
    assert.equal(swapTaskListTab(display, pinned, 1), null);
  }
});

test('manage-lists reorder keeps Personal slot and the default', () => {
  const display = displayTaskListTabs(tabs, 'test', ['test', 'test-2', 'personal', 'test-3']);
  // Manage lists shows custom names only; user drags Test 3 above Test 2.
  const order = manageReorderTabOrder(display, 'test', ['Test', 'Test 3', 'Test 2']);
  assert.deepEqual(order, ['test', 'test-3', 'personal', 'test-2']);
  // Personal as default: custom order follows manage order exactly.
  const personalDisplay = displayTaskListTabs(tabs, 'personal', []);
  assert.deepEqual(
    manageReorderTabOrder(personalDisplay, 'personal', ['Test 3', 'Test', 'Test 2']),
    ['personal', 'test-3', 'test', 'test-2'],
  );
});

test('taskListOrder preference validates and round-trips', () => {
  assert.deepEqual(
    validatePreferences({ taskListOrder: ['test', 'personal', 'test-2', 'test'] })?.taskListOrder,
    ['test', 'personal', 'test-2'],
  );
  assert.equal(validatePreferences({ taskListOrder: ['deadline'] }), null);
  assert.equal(validatePreferences({ taskListOrder: 'test' }), null);
  assert.deepEqual(
    parseStoredPreferences(JSON.stringify({ taskListOrder: ['test', 'personal'] })).taskListOrder,
    ['test', 'personal'],
  );
});

test('TasksPage reorder paths persist through the shared helpers', () => {
  const page = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  // Tab drag uses the swap helper and persists custom names derived
  // from the FULL display order (default included), never movable-only.
  assert.match(page, /swapTaskListTab\(displayTabs, group\.slug, swapStep\)/);
  assert.match(page, /persistGroups\(customNamesForTabs\(nextDisplay\), nextDisplay\.map\(\(t\) => t\.slug\)\)/);
  assert.doesNotMatch(page, /nextMovable\.filter/);
  // Manage-lists reorder goes through the order-preserving helper.
  assert.match(page, /onReorder=\{reorderManagedLists\}/);
  // A default list missing from storage (already lost to this bug)
  // is recovered as a tab instead of silently reverting to Personal.
  assert.match(page, /recovered default/i);
});
