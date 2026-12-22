import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backAction, hasInvalidSettingsSearch, hasInvalidTabSearch, historyStateWith, homeTapDelta, settingsFromSearch, settingsSearch, tabForHistoryEntry, tabFromSearch, tabHistoryMode, tabSearch, isBottomSheetTrapEntry, tabLayerTrapAction, tabLayerBackAction, type TabLayer } from '../src/shared/backNavigation.ts';

test('subpage back goes to parent', () => {
  assert.equal(backAction({ tab: 'You', subpage: 'cr-exams' }), 'parent');
  assert.equal(backAction({ tab: 'You', subpage: 'courses' }), 'parent');
  assert.equal(backAction({ tab: 'Papers', subpage: 'viewer' }), 'parent');
});

test('navbar page back goes home', () => {
  for (const tab of ['Timetable', 'Tasks', 'Papers', 'Gpa', 'You']) {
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
  assert.equal(settingsSearch('aiAccess', 'abc'), '?tab=you&settings=aiAccess&token=abc');
  assert.equal(settingsSearch('contact'), '?tab=you&settings=contact');
  assert.equal(settingsSearch('menu'), '?tab=you');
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


// Simulate the Tasks tab menu / reorder back layer over a history
// stack [Today, Tasks] with at most one trap entry above Tasks,
// mirroring TasksPage: opening pushes the trap, closing without
// back pops it, phone back pops it and closes only the layer.
function simulateTabLayer() {
  const stack = ['Today', 'Tasks'];
  let layer: TabLayer = null;
  const setLayer = (next: TabLayer) => {
    const action = tabLayerTrapAction(layer, next);
    if (action === 'push') stack.push('trap');
    if (action === 'pop') { assert.equal(stack.pop(), 'trap'); }
    layer = next;
  };
  const back = () => {
    const action = tabLayerBackAction(layer);
    if (action === 'none') return stack.pop(); // normal page back
    assert.equal(stack.pop(), 'trap'); // browser pops the trap
    layer = null; // handler closes menu / exits reorder, stays
    return 'Tasks';
  };
  return { stack, setLayer, back, layer: () => layer };
}

test('tab menu: back closes menu only, next back goes Home', () => {
  const sim = simulateTabLayer();
  sim.setLayer('menu');
  assert.deepEqual(sim.stack, ['Today', 'Tasks', 'trap']);
  assert.equal(sim.back(), 'Tasks');
  assert.equal(sim.layer(), null);
  assert.deepEqual(sim.stack, ['Today', 'Tasks']);
  assert.equal(sim.back(), 'Tasks'); // popped Tasks entry -> Home
  assert.deepEqual(sim.stack, ['Today']);
});

test('reorder: back acts as Done, next back goes Home', () => {
  const sim = simulateTabLayer();
  sim.setLayer('menu');
  sim.setLayer('reorder'); // menu -> reorder keeps the same trap
  assert.deepEqual(sim.stack, ['Today', 'Tasks', 'trap']);
  assert.equal(sim.back(), 'Tasks');
  assert.equal(sim.layer(), null);
  assert.deepEqual(sim.stack, ['Today', 'Tasks']);
  assert.equal(sim.back(), 'Tasks');
  assert.deepEqual(sim.stack, ['Today']);
});

test('tab layer repeated open/close never stacks dead entries', () => {
  const sim = simulateTabLayer();
  for (let i = 0; i < 5; i++) {
    sim.setLayer('menu');
    sim.setLayer(null); // outside tap / menu action
    assert.deepEqual(sim.stack, ['Today', 'Tasks']);
    sim.setLayer('menu');
    sim.setLayer('reorder');
    sim.setLayer(null); // Done button
    assert.deepEqual(sim.stack, ['Today', 'Tasks']);
    sim.setLayer('menu');
    assert.equal(sim.back(), 'Tasks'); // phone back
    assert.deepEqual(sim.stack, ['Today', 'Tasks']);
  }
});

test('tab layer trap actions', () => {
  assert.equal(tabLayerTrapAction(null, 'menu'), 'push');
  assert.equal(tabLayerTrapAction('menu', 'reorder'), 'keep');
  assert.equal(tabLayerTrapAction('menu', null), 'pop');
  assert.equal(tabLayerTrapAction('reorder', null), 'pop');
  assert.equal(tabLayerTrapAction(null, null), 'none');
  assert.equal(tabLayerBackAction('menu'), 'close-menu');
  assert.equal(tabLayerBackAction('reorder'), 'exit-reorder');
  assert.equal(tabLayerBackAction(null), 'none');
});


test('TasksPage wires the tab layer trap and plain-text Done', () => {
  const src = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  // Trap entry + popstate handler present (same pattern as sheets).
  assert.match(src, /bottomSheetTrap: trapId/);
  assert.match(src, /addEventListener\('popstate', onPop\)/);
  assert.match(src, /tabLayerBackAction\(tabLayerRef\.current\)/);
  // Done is plain text: no pill background/outline, no icon.
  const done = src.match(/aria-label="Done reordering lists"[\s\S]*?<\/button>/);
  assert.ok(done, 'Done button found');
  assert.doesNotMatch(done[0], /bg-\[|rounded-full|shadow|<Icon/);
  assert.match(done[0], /text-\[#16336d\]/);
});


test('reorder tabs jiggle, dragging tab stable, reduced motion off', () => {
  const page = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');
  // Jiggle only on movable tabs that are not being dragged.
  assert.match(page, /reorderTabsMode && !isPersonal && !isLifted[\s\S]*?tab-jiggle/);
  assert.match(css, /@keyframes tab-jiggle/);
  assert.match(css, /\.tab-jiggle \{ animation: tab-jiggle/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.tab-jiggle \{ animation: none; \}/);
  // Reorder row gets top padding (margin-compensated) so the jiggling
  // chips' top ring is not clipped by the overflow-x scroll container.
  assert.match(page, /reorderTabsMode \? '-mb-1 -mt-1 pt-1' : ''/);
});

test('main tabs live in the URL; bare / is Home', () => {
  // Regression: every tab shared bare /, so refresh/back/deep-link
  // relied on history state and a remembered last tab reopened
  // Profile on a direct /.
  assert.equal(tabSearch('Today'), '');
  assert.equal(tabSearch('Timetable'), '?tab=calendar');
  assert.equal(tabSearch('Tasks'), '?tab=tasks');
  assert.equal(tabSearch('Plans'), '?tab=plans');
  assert.equal(tabSearch('Papers'), '?tab=papers');
  assert.equal(tabSearch('Gpa'), '?tab=gpa');
  assert.equal(tabSearch('Target'), '?tab=target');
  assert.equal(tabSearch('Attendance'), '?tab=attendance');
  assert.equal(tabSearch('You'), '?tab=you');
  assert.equal(tabFromSearch(''), null);
  assert.equal(tabFromSearch('?tab=calendar'), 'Timetable');
  assert.equal(tabFromSearch('?tab=tasks'), 'Tasks');
  assert.equal(tabFromSearch('?tab=papers'), 'Papers');
  assert.equal(tabFromSearch('?tab=gpa'), 'Gpa');
  assert.equal(tabFromSearch('?tab=target'), 'Target');
  assert.equal(tabFromSearch('?tab=attendance'), 'Attendance');
  assert.equal(tabFromSearch('?tab=you'), 'You');
  assert.equal(tabFromSearch('?tab=bogus'), null);
  assert.equal(hasInvalidTabSearch('?tab=bogus'), true);
  assert.equal(hasInvalidTabSearch('?tab=tasks'), false);
  assert.equal(hasInvalidTabSearch(''), false);
  // StudentHub must not seed bare / from the remembered last tab.
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(hub, /loadLastStudentHubTab/);
  assert.match(hub, /tabFromSearch\(location\.search\)/);
});

test('unknown settings value is a bad link, not Profile', () => {
  assert.equal(hasInvalidSettingsSearch('?settings=qa-invalid'), true);
  assert.equal(hasInvalidSettingsSearch('?tab=you&settings=about'), false);
  assert.equal(hasInvalidSettingsSearch('?tab=you'), false);
  const hub = readFileSync(new URL('../src/web/pages/StudentHub.tsx', import.meta.url), 'utf8');
  assert.match(hub, /if \(invalidRoute\) return <ErrorPage kind="404" \/>;/);
});

test("What's new back label matches where it was opened from", () => {
  const menu = readFileSync(new URL('../src/web/components/settings/SettingsMenu.tsx', import.meta.url), 'utf8');
  assert.match(menu, /whatsNewFrom === 'about' \? 'Back to About' : 'Back to settings'/);
  assert.match(menu, /settingsFrom: pageRef\.current/);
});

test('task form stale error and tags dismissal', () => {
  const page = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /error === 'Title and date required\.' && next\.title\.trim\(\) && next\.date/);
  const form = readFileSync(new URL('../src/web/components/tasks/TaskForm.tsx', import.meta.url), 'utf8');
  // Tag popup: Done/outside/back all Done, focus stays (TagPopup).
  assert.match(form, /<TagPopup onDone=\{\(\) => setOpenPanel\(null\)\}>/);
  const popup = readFileSync(new URL('../src/web/components/shared/TagPopup.tsx', import.meta.url), 'utf8');
  assert.match(popup, /onClick=\{onDone\}/);
  assert.match(popup, />\s*Done\s*<\/button>/);
  // Focus pattern preserved.
  assert.match(form, /keepFocusOnBlankTap/);
  assert.match(form, /titleRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
});

test('drawer/sheet slide is clipped to backdrop and finishes before unmount', () => {
  const drawer = readFileSync(new URL('../src/web/components/shared/RightDrawer.tsx', import.meta.url), 'utf8');
  assert.match(drawer, /justify-end overflow-hidden/);
  assert.match(drawer, /onCloseRef\.current\(\), 300\)/);
  const sheet = readFileSync(new URL('../src/web/components/shared/BottomSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /justify-center overflow-hidden/);
  assert.match(sheet, /onCloseRef\.current\(\), 320\)/);
});
