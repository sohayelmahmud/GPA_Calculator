import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Jim, 22 Dec 2026: the Back to today button must stay its original
// 28px size. At 40px it grew the month line's height, so changing
// date pushed the calendar down. Navy colour stays; size does not.
test('Back to today button stays 28px inside the month line height', () => {
  const tab = read('src/web/components/schedule/TimetableTab.tsx');
  const button = tab.slice(tab.indexOf('aria-label="Back to today"'));
  assert.match(button, /h-7 w-7 shrink-0/);
  assert.match(button, /text-\[#16336d\]/);
  assert.match(button, /style=\{\{ minHeight: 0, minWidth: 0 \}\}/);
  assert.doesNotMatch(button.slice(0, 400), /h-10 w-10|minHeight: 40|minWidth: 40/);
});
