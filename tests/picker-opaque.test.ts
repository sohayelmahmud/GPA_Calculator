import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

test('no picker/popup container carries a frosted bg class (content bleed)', () => {
  // Glass [class*="bg-white"] / [class*="bg-[#f7f8f5]"] rules are translucent;
  // an overlay container carrying either showed the content underneath
  // (MCP permission picker, 20 Dec 2026). Containers use .picker-overlay /
  // .app-popup / .task-popup solid backgrounds instead.
  const root = new URL('../src/web', import.meta.url).pathname;
  const offenders: string[] = [];
  for (const file of tsxFiles(root)) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const classes = match[1] ?? match[2] ?? '';
      if (/(picker-overlay|app-popup|task-popup)/.test(classes) && /(bg-white|bg-\[#f7f8f5\])/.test(classes)) {
        offenders.push(`${file.split('/src/web/')[1]}: ${classes.slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('every anchored absolute dropdown uses picker-overlay', () => {
  const root = new URL('../src/web', import.meta.url).pathname;
  const offenders: string[] = [];
  for (const file of tsxFiles(root)) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const classes = match[1] ?? match[2] ?? '';
      // Anchored overlay: absolute + top-full/bottom-full + shadow panel.
      if (/\babsolute\b/.test(classes) && /(top-full|bottom-full)/.test(classes) && /shadow/.test(classes)
        && !classes.includes('picker-overlay')) {
        offenders.push(`${file.split('/src/web/')[1]}: ${classes.slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('picker/popup CSS is double-class solid in every theme/mode', () => {
  for (const selector of [
    'html body .picker-overlay.picker-overlay',
    'html[data-theme="glass"] body .picker-overlay.picker-overlay',
    'html[data-mode="dark"] body .picker-overlay.picker-overlay',
    'html[data-theme="glass"][data-mode="dark"] body .picker-overlay.picker-overlay',
    'html body .app-popup.app-popup',
    'html body .task-popup.task-popup',
  ]) {
    assert.ok(css.includes(selector), selector);
  }
  // No translucent picker background anywhere.
  assert.doesNotMatch(css, /\.picker-overlay[^{]*\{[^}]*background-color:\s*rgba/);
});

test('every fixed menu/popup panel uses picker-overlay/app-popup/task-popup', () => {
  // Recurring cause (tab long-press menu, 21 Dec 2026): a hand-rolled
  // fixed panel with bg-white — Glass frosts bg-white translucent, so
  // content showed through. The anchored-dropdown guard above only
  // covered absolute panels; fixed panels slipped past it.
  const root = new URL('../src/web', import.meta.url).pathname;
  const offenders: string[] = [];
  for (const file of tsxFiles(root)) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      const classes = match[1] ?? match[2] ?? '';
      if (/\bfixed\b/.test(classes) && /rounded-2xl/.test(classes) && /shadow-xl/.test(classes)
        && !/(picker-overlay|app-popup|task-popup)/.test(classes)) {
        offenders.push(`${file.split('/src/web/')[1]}: ${classes.slice(0, 80)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('tab long-press menu ignores the opening press release', () => {
  // Menu opens at 350ms with the finger still down; the release click
  // lands on its own backdrop. A time-based guard closed the menu on
  // any hold longer than the guard — the release itself must be eaten.
  const source = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('tabMenuReleasePending'), 'release-pending guard present');
  assert.ok(source.includes("addEventListener('pointerup'"), 'waits for press release');
  assert.doesNotMatch(source, /tabMenuOpenedAt|Date\.now\(\) - .*OpenedAt < \d+/);
});

test('picker danger row keeps whole-row red, menu sizes unchanged', () => {
  // Tab menu Delete (Jim 0e1e393): text-red-600 row, trash icon inherits.
  // The picker option-row colour is !important, so without this exception
  // the whole row went default colour once the panel became picker-overlay.
  assert.ok(css.includes('html body .picker-overlay > button.text-red-600 { color: #dc2626 !important; }'));
  const source = readFileSync(new URL('../src/web/components/tasks/TasksPage.tsx', import.meta.url), 'utf8');
  // Jim's exact row: text-sm, h-4 w-4 icons — no size change in the fix.
  assert.ok(source.includes('text-sm font-semibold text-red-600 active:bg-red-50'));
  assert.ok(source.includes('<Icon name="trash" className="h-4 w-4" />'));
});

test('tag colour picker anchors to its button, never outside the drawer', () => {
  // Jim screenshot 22 Dec 2026: colour circles clipped at the left
  // edge of the Task settings drawer, huge overlap over the input.
  // Cause: the popover used right-full, but the relative parent was
  // the whole input row, so the grid landed left of the row —
  // outside the drawer. It must anchor to a relative wrapper around
  // the colour button and open on the left side of the circle (Jim's placement).
  const source = readFileSync(new URL('../src/web/components/tasks/ManageTagsPanel.tsx', import.meta.url), 'utf8');
  assert.match(source, /<div className="relative shrink-0">\s*<button type="button" aria-label="Tag colour"/);
  assert.match(source, /picker-overlay absolute right-full top-1\/2 z-20 mr-2 grid w-\[124px\] -translate-y-1\/2 grid-cols-3/);
});
