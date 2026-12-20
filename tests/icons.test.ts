import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Central Icon refactor (Jim, 21 Dec 2026): every icon is an
// <Icon name="..."/> from src/web/components/shared.tsx — no inline
// <svg> anywhere else in src.
function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

test('no inline <svg> outside the central Icon component', () => {
  const offenders = tsxFiles('src')
    .filter((file) => !file.endsWith('src/web/components/shared.tsx'))
    .filter((file) => readFileSync(file, 'utf8').includes('<svg'));
  assert.deepEqual(offenders, []);
});

test('IconName union and switch cases stay in sync, star included', () => {
  const shared = readFileSync('src/web/components/shared.tsx', 'utf8');
  const union = [...shared.matchAll(/^\s*\| '([a-z-]+)'/gm)].map((m) => m[1]);
  const cases = [...shared.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1]);
  assert.deepEqual([...union].sort(), [...cases].sort());
  assert.ok(union.includes('star'), 'star icon for "Make it default"');
  assert.equal(new Set(union).size, union.length, 'no duplicate icon names');
});

test("Jim's exact plan and target paths unchanged", () => {
  const shared = readFileSync('src/web/components/shared.tsx', 'utf8');
  assert.ok(shared.includes('M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5'));
  assert.ok(shared.includes('m18.5 13.5 2.5 2.5-5.5 5.5H13v-2.5l5.5-5.5z'));
  assert.ok(shared.includes('M13.293 0c.39 0 .707.317.707.707V2h1.293'));
});
