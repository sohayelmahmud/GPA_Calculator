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
import {
  resolveTaskSettings,
  validatePreferences,
  parseStoredPreferences,
} from '../src/shared/preferences.ts';

const tabs: TaskListTab[] = [
  { slug: 'personal', name: 'Personal' },
  { slug: 'test', name: 'Test' },
  { slug: 'test-2', name: 'Test 2' },
  { slug: 'test-3', name: 'Test 3' },
];

// Jim, 21 Dec 2026 (video): custom default kept bugging — Personal
// would not become default again cleanly. Personal is now constant:
// always first/default, no delete/rename/reorder/make-default.

test('Personal is always first, whatever the saved order says', () => {
  assert.deepEqual(displayTaskListTabs(tabs, []).map((t) => t.slug),
    ['personal', 'test', 'test-2', 'test-3']);
  // Stale order from the custom-default era: Test was default and
  // pinned first, Personal sat movable in the middle. Personal
  // comes back first; custom lists keep their relative order.
  assert.deepEqual(
    displayTaskListTabs(tabs, ['test', 'test-2', 'personal', 'test-3']).map((t) => t.slug),
    ['personal', 'test', 'test-2', 'test-3'],
  );
  assert.deepEqual(
    displayTaskListTabs(tabs, ['test-3', 'personal', 'test']).map((t) => t.slug),
    ['personal', 'test-3', 'test', 'test-2'],
  );
  // Even if Personal is missing from the input tabs it is present.
  assert.equal(displayTaskListTabs(tabs.slice(1), [])[0].slug, 'personal');
});

test('Personal never reorders; custom lists swap among themselves', () => {
  const display = displayTaskListTabs(tabs, []);
  assert.equal(swapTaskListTab(display, 'personal', 1), null);
  assert.equal(swapTaskListTab(display, 'personal', -1), null);
  // First custom list cannot swap into Personal's place.
  assert.equal(swapTaskListTab(display, 'test', -1), null);
  const next = swapTaskListTab(display, 'test', 1);
  assert.ok(next);
  assert.deepEqual(next.map((t) => t.slug), ['personal', 'test-2', 'test', 'test-3']);
  assert.deepEqual(customNamesForTabs(next), ['Test 2', 'Test', 'Test 3']);
  // Every custom swap, both directions, preserves every list.
  for (const tab of display.slice(1)) {
    for (const step of [-1, 1] as const) {
      const swapped = swapTaskListTab(display, tab.slug, step);
      if (!swapped) continue;
      assert.equal(swapped[0].slug, 'personal');
      assert.deepEqual([...swapped.map((t) => t.slug)].sort(),
        [...tabs.map((t) => t.slug)].sort());
      assert.deepEqual([...customNamesForTabs(swapped)].sort(),
        ['Test', 'Test 2', 'Test 3']);
    }
  }
});

test('manage-lists reorder: Personal first, no list dropped', () => {
  const display = displayTaskListTabs(tabs, []);
  assert.deepEqual(manageReorderTabOrder(display, ['Test 3', 'Test', 'Test 2']),
    ['personal', 'test-3', 'test', 'test-2']);
  // Partial managed names can never delete a list.
  assert.deepEqual(manageReorderTabOrder(display, ['Test 2']),
    ['personal', 'test-2', 'test', 'test-3']);
  // A stray Personal in managed names is ignored, not duplicated.
  assert.deepEqual(manageReorderTabOrder(display, ['Personal', 'Test 2', 'Test', 'Test 3']),
    ['personal', 'test-2', 'test', 'test-3']);
});

test('stored custom default resolves back to Personal, data kept', () => {
  // Old stored settings still validate (no settings wipe)...
  const prefs = validatePreferences({
    taskSettings: { defaultList: 'test', showOnHome: true },
    taskGroups: ['Test', 'Test 2'],
    taskListOrder: ['test', 'personal', 'test-2'],
  });
  assert.equal(prefs?.taskSettings?.defaultList, 'test');
  assert.deepEqual(prefs?.taskGroups, ['Test', 'Test 2']);
  // ...but resolving always gives Personal as the default.
  assert.equal(resolveTaskSettings(prefs?.taskSettings).defaultList, 'personal');
  assert.equal(resolveTaskSettings({ defaultList: 'study' }).defaultList, 'personal');
  assert.equal(resolveTaskSettings(null).defaultList, 'personal');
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

test('TasksPage: Personal constant, no custom-default surface left', () => {
  const page = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  // Opens on Personal; no pinned/custom default state or actions.
  assert.match(page, /useState<string>\('personal'\)/);
  assert.doesNotMatch(page, /pinnedDefault|makeTabDefault|Make it default|defaultTouched/);
  assert.doesNotMatch(page, /settings\.defaultList|settingsPanel === 'default'|Default list/);
  // Personal menu shows only Reorder: rename/delete are custom-only.
  assert.match(page, /Personal is constant: its menu shows only Reorder/);
  assert.match(page, /\{tabMenu\.slug !== 'personal' && \(/);
  // Guards: no rename/delete of Personal itself.
  assert.match(page, /oldSlug === 'personal'\) return; \/\/ Personal is constant: no rename/);
  assert.match(page, /slug === 'personal'\) return; \/\/ Personal is constant: no delete/);
  // Reorder paths persist from the full display order.
  assert.match(page, /swapTaskListTab\(displayTabs, group\.slug, swapStep\)/);
  assert.match(page, /persistGroups\(customNamesForTabs\(nextDisplay\), nextDisplay\.map\(\(t\) => t\.slug\)\)/);
  assert.match(page, /onReorder=\{reorderManagedLists\}/);
  // A former default missing from storage is recovered as a
  // custom tab, never lost and never default again.
  assert.match(page, /recoveredList/);
  // Manage lists shows Personal with no Default badge/label
  // (Personal is constant; there is no default list any more).
  assert.doesNotMatch(page, />Default<\/span>/);
});
