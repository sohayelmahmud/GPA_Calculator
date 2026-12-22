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
