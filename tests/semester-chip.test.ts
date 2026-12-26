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
  assert.match(dash, /setDefaultSemester\(semMenu\.id\)/);
  assert.match(academic, /sort_order: z\.number\(\)\.int\(\)/);
});

test('default is separate from viewed semester, Current only on default', () => {
  assert.match(dash, /defaultSemesterId === semMenu\.id/);
  assert.match(dash, /setDefaultSemester\(semMenu\.id\)/);
  // Viewing a chip must not persist it as default.
  const selectBody = dash.match(/const selectSemester = \(id: string \| null\) => \{([^}]*)\}/)?.[1] ?? '';
  assert.doesNotMatch(selectBody, /saveActiveSemesterId|syncActiveSemesterId/);
  const defaultBody = dash.match(/const setDefaultSemester = \(id: string \| null\) => \{([^}]*)\}/)?.[1] ?? '';
  assert.match(defaultBody, /saveActiveSemesterId/);
  assert.match(defaultBody, /syncActiveSemesterId/);
});

test('back exits GPA reorder like Done and closes chip menu', () => {
  assert.match(dash, /tabLayerBackAction\(semLayerRef\.current\)/);
  assert.match(dash, /action === 'exit-reorder'/);
  assert.match(dash, /bottomSheetTrap: trapId/);
});

test('task list tabs open hold menu on right-click', () => {
  const tasks = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  assert.match(tasks, /onContextMenu=\{\(e\) => \{\s*e\.preventDefault\(\);\s*if \(reorderTabsMode\) return;/);
});
