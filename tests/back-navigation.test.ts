import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backAction, homeTapDelta, tabForHistoryEntry, tabHistoryMode } from '../src/shared/backNavigation.ts';

test('subpage back goes to parent', () => {
  assert.equal(backAction({ tab: 'You', subpage: 'cr-exams' }), 'parent');
  assert.equal(backAction({ tab: 'You', subpage: 'courses' }), 'parent');
  assert.equal(backAction({ tab: 'Papers', subpage: 'viewer' }), 'parent');
});

test('navbar page back goes home', () => {
  for (const tab of ['Timetable', 'Tasks', 'Papers', 'Explore', 'You']) {
    assert.equal(backAction({ tab }), 'home');
  }
});

test('home back exits', () => {
  assert.equal(backAction({ tab: 'Today' }), 'exit');
});

test('tab history never stacks navbar pages', () => {
  assert.equal(tabHistoryMode('Today', 'You'), 'push');
  assert.equal(tabHistoryMode('You', 'Timetable'), 'replace');
  assert.equal(tabHistoryMode('You', 'Today'), 'back');
  assert.equal(tabHistoryMode('Today', 'Today'), 'none');
});

test('navbar Home tap pops to the bottom entry', () => {
  // From a navbar page above Today.
  assert.equal(homeTapDelta(1, 0), -1);
  // From a subpage above its parent navbar page.
  assert.equal(homeTapDelta(2, 0), -2);
  // Arrived from another route: bottom is not index 0.
  assert.equal(homeTapDelta(3, 2), -1);
  // Already at the bottom: caller replaces instead of popping out.
  assert.equal(homeTapDelta(0, 0), 0);
  // Bottom unknown (first paint): pop one, the old behaviour.
  assert.equal(homeTapDelta(1, null), -1);
});

test('history entry with no tab state is Home', () => {
  // Regression: first load on Today, tap You (push), tap Home (pop).
  // The initial entry carries no state; it must still show Today,
  // otherwise the Home tap does nothing.
  assert.equal(tabForHistoryEntry(undefined), 'Today');
  assert.equal(tabForHistoryEntry(null), 'Today');
  assert.equal(tabForHistoryEntry(''), 'Today');
  assert.equal(tabForHistoryEntry('You'), 'You');
  assert.equal(tabForHistoryEntry('Timetable'), 'Timetable');
});
