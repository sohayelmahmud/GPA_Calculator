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
