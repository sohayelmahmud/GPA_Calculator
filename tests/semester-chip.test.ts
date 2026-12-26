import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dash = readFileSync(new URL('../src/web/components/gpa/Dashboard.tsx', import.meta.url), 'utf8');
const academic = readFileSync(new URL('../src/worker/routes/academic.ts', import.meta.url), 'utf8');

test('semester chip has no plain delete X beside it', () => {
  assert.doesNotMatch(dash, /aria-label=\{`Delete \$\{sem\.name\} semester`\}/);
});

test('hold and right-click open menu with Rename Reorder Default Delete', () => {
  assert.match(dash, /onContextMenu/);
  assert.match(dash, /\}, 350\);/);
  for (const label of ['Rename', 'Reorder', 'Default', 'Delete']) {
    assert.match(dash, new RegExp(`>\\s*${label}`));
  }
  assert.match(dash, /picker-overlay fixed z-\[55\] w-48/);
});

test('reorder persists sort_order and default selects semester', () => {
  assert.match(dash, /reorderSemesters\(ids\)/);
  assert.match(dash, /selectSemester\(semMenu\.id\)/);
  assert.match(academic, /sort_order: z\.number\(\)\.int\(\)/);
});
