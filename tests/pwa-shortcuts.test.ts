import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));

test('PWA shortcuts open Tasks, Calendar, Papers and GPA tabs with icons', () => {
  assert.deepEqual(
    manifest.shortcuts.map((s: any) => [s.name, s.url]),
    [
      ['Tasks', '/?tab=tasks'],
      ['Calendar', '/?tab=calendar'],
      ['Papers', '/?tab=papers'],
      ['GPA', '/?tab=gpa'],
    ],
  );
  for (const shortcut of manifest.shortcuts) {
    assert.equal(shortcut.icons.length, 2);
    assert.equal(shortcut.icons[0].type, 'image/svg+xml');
    assert.equal(shortcut.icons[1].sizes, '192x192');
    for (const icon of shortcut.icons) assert.ok(existsSync(new URL(`../public${icon.src}`, import.meta.url)), icon.src);
  }
});
