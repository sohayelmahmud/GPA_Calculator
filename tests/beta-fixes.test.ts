import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('nav slider derives in render, not a frame behind via useEffect', () => {
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  assert.match(nav, /const sliderIndex = lastSliderIndex\.current;/);
  assert.doesNotMatch(nav, /setSliderIndex/);
});

test('swipe row captures pointer only after a real swipe, so mouse click edits', () => {
  const row = read('src/web/components/tasks/SwipeRow.tsx');
  const down = row.slice(row.indexOf('onPointerDown={(e) => {\n          suppress.current = false;'));
  assert.ok(down.indexOf('state.current =') < down.indexOf('setPointerCapture'));
  assert.match(row, /Math\.abs\(st\.dx\) > 8 && !suppress\.current/);
});

test('tasks empty state waits until tasks loaded once', () => {
  assert.match(read('src/web/pages/StudentHub.tsx'), /loading=\{!tasksLoaded\}/);
  assert.match(read('src/web/components/tasks/TasksPage.tsx'), /loading && visible\.length === 0 \? null/);
});

test('rendered tasks persist to cache, so a deleted task stays deleted on reload', () => {
  const page = read('src/web/pages/StudentHub.tsx');
  // Cache write follows tasks state (optimistic delete included),
  // guarded to the owner+profile the tasks were loaded for.
  assert.match(page, /saveCachedTasks\(currentProgram, currentSemester, currentSection \?\? null, user\.id, \{/);
  assert.match(page, /tasksOwnerKeyRef\.current !== `\$\{user\.id\}:\$\{currentProgram\}:\$\{currentSemester\}:\$\{currentSection \?\? ''\}`/);
  assert.match(page, /tasksOwnerKeyRef\.current = `\$\{user\.id\}:\$\{currentProgram\}:\$\{currentSemester\}:\$\{currentSection \?\? ''\}`/);
  // The cache write itself stays owner-bound.
  const api = read('src/web/lib/studentHubApi.ts');
  const save = api.slice(api.indexOf('export function saveCachedTasks'));
  assert.match(save.slice(0, save.indexOf('\n}\n')), /isActiveAccountOwner\(cacheId\)/);
});
