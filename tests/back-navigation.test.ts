import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backAction, historyStateWith, homeTapDelta, settingsFromSearch, settingsSearch, tabForHistoryEntry, tabHistoryMode, isBottomSheetTrapEntry } from '../src/shared/backNavigation.ts';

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
  // Tasks <-> Plans pair toggle: one shared entry above Today.
  assert.equal(tabHistoryMode('Tasks', 'Plans'), 'replace');
  assert.equal(tabHistoryMode('Plans', 'Tasks'), 'replace');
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

test('subview history entry keeps router state', () => {
  // Regression: MCP token detail pushed { mcpToken } alone, dropping
  // the router usr/idx/key. Popping back then read as no-tab = Home,
  // so back from a token went to app Home, not the token list.
  const routerState = { usr: { activeTab: 'You', studentHubYouPage: 'settings', seeded: true }, idx: 2, key: 'abc' };
  const detail = historyStateWith(routerState, { settingsPage: 'aiAccess', mcpToken: 'tok1' });
  assert.deepEqual(detail.usr, routerState.usr);
  assert.equal(detail.idx, 2);
  assert.equal(detail.key, 'abc');
  assert.equal(detail.settingsPage, 'aiAccess');
  assert.equal(detail.mcpToken, 'tok1');
  // No prior state (first load) still yields just the marker.
  assert.deepEqual(historyStateWith(null, { settingsPage: 'aiAccess' }), { settingsPage: 'aiAccess' });
  assert.deepEqual(historyStateWith(undefined, { mcpToken: 'tok1' }), { mcpToken: 'tok1' });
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

test('settings subpage survives refresh via URL', () => {
  // Regression: refresh inside Settings/MCP/token dropped history
  // state and landed on Profile. The URL carries the subpage now.
  assert.deepEqual(settingsFromSearch('?settings=aiAccess&token=abc'), { page: 'aiAccess', token: 'abc' });
  assert.deepEqual(settingsFromSearch('?settings=terms'), { page: 'terms', token: null });
  assert.deepEqual(settingsFromSearch('?settings=bogus'), { page: null, token: null });
  assert.deepEqual(settingsFromSearch(''), { page: null, token: null });
  assert.equal(settingsSearch('aiAccess', 'abc'), '?settings=aiAccess&token=abc');
  assert.equal(settingsSearch('contact'), '?settings=contact');
  assert.equal(settingsSearch('menu'), '');
});

test('bottom-sheet trap entry recognised only by its own id', () => {
  // Back layers: keyboard (OS) -> pop trap closes form, stay on
  // CR/Tasks page -> next back leaves the page. The trap must not
  // be confused with the page entry underneath or another sheet.
  const page = { usr: { activeTab: 'You', studentHubCrPage: 'exams' }, idx: 2, key: 'abc' };
  const trap = historyStateWith(page, { bottomSheetTrap: 'sheet-1' });
  assert.equal(isBottomSheetTrapEntry(trap, 'sheet-1'), true);
  assert.equal(isBottomSheetTrapEntry(trap, 'sheet-2'), false);
  assert.equal(isBottomSheetTrapEntry(page, 'sheet-1'), false);
  assert.equal(isBottomSheetTrapEntry(null, 'sheet-1'), false);
  // Router state survives, so popping the trap lands back on the
  // same CR page, not Profile/Home.
  assert.deepEqual(trap.usr, page.usr);
});
