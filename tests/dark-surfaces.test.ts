import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/web/index.css', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/web/components/settings/SettingsMenu.tsx', import.meta.url), 'utf8');
const gradeView = readFileSync(new URL('../src/web/components/settings/GradeScaleView.tsx', import.meta.url), 'utf8');

test('pale-bg substring selectors exclude hover: variants (no solid dark boxes on hover-only buttons)', () => {
  // Every [class*="bg-X"] selector must carry :not([class*="hover:bg-X"]),
  // otherwise hover:bg-red-50 / hover:bg-indigo-50 buttons (GPA +Add / ×)
  // match the pale-surface dark rules and paint solid at rest.
  const bare = [...css.matchAll(/\[class\*="(bg-[^"]+)"\](?!:not\(\[class\*="hover:)/g)];
  assert.deepEqual(bare.map((m) => m[1]), []);
});

test('attendance pill input stays transparent in dark', () => {
  assert.match(css, /\.attendance-pill input \{ background-color: transparent !important;/);
  assert.match(css, /input\.bg-transparent/);
});

test('settings row renamed Grading & Attendance with one-line detail', () => {
  assert.match(settings, /title="Grading & Attendance"/);
  assert.match(settings, /detail="Grade scale · attendance required"/);
  assert.match(gradeView, /Grading &amp; Attendance/);
});

test('exam card surface values unchanged (Jim, 22 Dec: colour changed?)', () => {
  // Audit vs studenthub/main: this branch changed no exam CSS —
  // index.css diff was only the grid-menu gold-star rule. Cause
  // was older: the 20 Dec dark-box fix added
  // :not([class*="hover:bg-white"]) guards to the Glass frost
  // rules, raising their specificity above the exam rules, so
  // the frost painted over the amber. Selectors strengthened
  // (body + double class), values byte-identical to studenthub.
  // Pin both so neither drifts again on Jim's phone.
  assert.match(css, /html body \.exam-surface\.exam-surface \{ background-color: #fdf8ee !important; border-color: #ecd9b8 !important; \}/);
  assert.match(css, /html\[data-theme="glass"\] body \.exam-surface\.exam-surface \{ background-color: rgba\(253,246,224,\.74\) !important; border-color: rgba\(220,190,130,\.45\) !important;/);
  assert.match(css, /html\[data-mode="dark"\] body \.exam-surface\.exam-surface \{ background-color: #2a2114 !important; border-color: rgba\(227,185,111,\.35\) !important; \}/);
  assert.match(css, /html\[data-theme="glass"\]\[data-mode="dark"\] body \.exam-surface\.exam-surface \{ background-color: rgba\(42,31,15,\.86\) !important; border-color: rgba\(227,185,111,\.38\) !important;/);
  assert.match(css, /\.exam-divider \{ border-color: #f0e3c8 !important; \}/);
});
