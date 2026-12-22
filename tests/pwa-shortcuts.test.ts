import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));

test('PWA shortcuts open Tasks, Calendar, Papers and GPA tabs with icons', () => {
  // Home is 5th on purpose: launcher cuts the last shortcut when Site settings appears,
  // so Home gets cut and Tasks/Calendar/Papers/GPA all stay.
  assert.deepEqual(
    manifest.shortcuts.map((s: any) => [s.name, s.url]),
    [
      ['Tasks', '/?tab=tasks'],
      ['Calendar', '/?tab=calendar'],
      ['Papers', '/?tab=papers'],
      ['GPA', '/?tab=gpa'],
      ['Home', '/'],
    ],
  );
  for (const shortcut of manifest.shortcuts) {
    assert.equal(shortcut.icons.length, 2);
    assert.equal(shortcut.icons[0].type, 'image/svg+xml');
    assert.equal(shortcut.icons[1].sizes, '192x192');
    for (const icon of shortcut.icons) assert.ok(existsSync(new URL(`../public${icon.src}`, import.meta.url)), icon.src);
  }
});

test('install toast dismiss does not cover the Install button', () => {
  const toast = readFileSync(new URL('../src/web/components/install/FloatingInstallToast.tsx', import.meta.url), 'utf8');
  // Global button min 44x44 made the absolute dismiss a 44px box over the pill's right edge.
  assert.match(toast, /style=\{\{ minHeight: 0, minWidth: 0 \}\}[^>]*aria-label="Dismiss install prompt"|aria-label="Dismiss install prompt" style=\{\{ minHeight: 0, minWidth: 0 \}\}/);
  assert.match(toast, /className="shrink-0 rounded-full bg-\[#16336d\][^"]*">Install<\/button>/);
});

test('Open Graph + Twitter meta present with absolute image', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<title>StudentHub<\/title>/);
  assert.match(html, /property="og:title" content="StudentHub"/);
  assert.match(html, /property="og:description" content="Your campus, organized\./);
  assert.match(html, /property="og:type" content="website"/);
  assert.match(html, /property="og:image" content="https:\/\/studenthub\.cuisb\.workers\.dev\/icons\/studenthub-512\.png"/);
  assert.match(html, /name="twitter:card" content="summary"/);
  assert.ok(existsSync(new URL('../public/icons/studenthub-512.png', import.meta.url)));
});
