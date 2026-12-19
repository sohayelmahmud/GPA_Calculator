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
