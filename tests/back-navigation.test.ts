import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backAction, tabHistoryMode } from '../src/shared/backNavigation.ts';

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
