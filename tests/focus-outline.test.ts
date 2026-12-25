import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('no square focus outline on searchbars/forms (Jim, 26 Dec 2026)', () => {
  // The old global rule drew a 2px square outline offset from rounded boxes.
  assert.doesNotMatch(css, /outline:\s*2px solid #16336d/);
  assert.doesNotMatch(css, /outline-offset/);
  // Fields: no outline, navy border is the indication.
  assert.match(css, /:where\(input, select, textarea\):focus \{\s*outline: none;\s*border-color: #16336d;/);
  // Search pill rings as one rounded piece.
  assert.match(css, /\.notes-search:focus-within \{\s*box-shadow: 0 0 0 2px #16336d;/);
  // Buttons/links keep a visible ring that follows their radius.
  assert.match(css, /:where\(button, a\[href\], \[tabindex\]\):focus-visible \{\s*outline: none;\s*box-shadow: 0 0 0 2px #16336d;/);
  // Dark variants exist.
  assert.match(css, /html\[data-mode="dark"\] \.notes-search:focus-within/);
  // No component re-adds an outline utility.
  for (const f of ['src/web/components/papers/PapersPage.tsx', 'src/web/components/you/YouTab.tsx']) {
    assert.doesNotMatch(read(f), /focus-visible:outline|peer-focus-visible:outline/);
  }
});
