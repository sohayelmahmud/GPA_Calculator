// QA guardrails (22 Dec full check): regression tests for claims
// that were real and fixed here, plus pins for fixed-but-uncovered
// behaviour. Included automatically by the globbed npm test.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { claimRateLimit } from '../src/worker/rateLimit.ts';
import { courseTarget } from '../src/shared/targetGpa.ts';
import { DEFAULT_GRADE_SCALE, type Course } from '../src/shared/types.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
function readTree(dir: string): string {
  return readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true })
    .filter((f) => String(f).endsWith('.tsx'))
    .map((f) => read(`${dir}/${f}`))
    .join('\n');
}

test('error pages: every text-slate shade used in web UI has a dark-mode override', () => {
  // ErrorPage title/wordmark used slate-950/900, which had no dark
  // rule: near-black text on the dark card. Scan, don't just pin
  // those two, so the next shade can't slip in uncovered.
  const used = new Set(readTree('src/web').match(/text-slate-\d+/g) ?? []);
  assert.ok(used.size > 0);
  const css = read('src/web/index.css');
  for (const cls of used) {
    assert.match(css, new RegExp(`html\\[data-mode="dark"\\] \\[class\\*="${cls}"\\]`),
      `${cls} has no dark-mode colour override`);
  }
});

test('home: schedule subtext does not claim no classes while still loading', () => {
  const today = read('src/web/components/schedule/TodayTab.tsx');
  const sub = today.slice(today.indexOf('text-white/75'));
  assert.ok(sub.indexOf('scheduleLoading') >= 0
    && sub.indexOf('scheduleLoading') < sub.indexOf('No classes scheduled for today'),
    'loading guard must come before the empty-schedule claim');
});

test('rate limiter purge: minute-window flood cannot purge a live day-window counter', () => {
  const t0 = 1_800_000_000_000;
  const day = 24 * 60 * 60_000;
  // Day-window counter at its limit.
  assert.equal(claimRateLimit('guard:day', 1, day, t0).ok, true);
  assert.equal(claimRateLimit('guard:day', 1, day, t0).ok, false);
  // Fill past MAX_BUCKETS (5000) with minute-window keys, then let
  // them expire and trigger the purge with a fresh minute key.
  for (let i = 0; i < 5100; i++) claimRateLimit(`guard:fill:${i}`, 1, 60_000, t0);
  assert.equal(claimRateLimit('guard:fresh', 1, 60_000, t0 + 61_000).ok, true);
  // The day counter survived the purge: still limited, not reset.
  assert.equal(claimRateLimit('guard:day', 1, day, t0 + 61_000).ok, false,
    'day-window bucket was purged by a minute-window call');
});

test('target GPA with no marks entered: on-track, nothing claimed secured/impossible', () => {
  const scale = DEFAULT_GRADE_SCALE.map((e, i) => ({ ...e, id: `g${i}`, user_id: 'u' }));
  const course: Course = {
    id: 'c1', user_id: 'u', semester_id: 's1', code: 'CSC241', name: 'OOP',
    credits: 3, has_lab: false, theory_credits: 3, lab_credits: null,
    scheme: { theory: { assignment: 10, quiz: 15, mid: 25, final: 50 } },
  };
  const t = courseTarget(course, [], scale, 'A-');
  assert.equal(t?.currentPercent, null);
  assert.equal(t?.status, 'on-track');
  assert.equal(t?.maxReachablePercent, 100);
  assert.ok((t?.parts[0].requiredAvgPercent ?? 0) > 0);
});

test('npm test glob covers every test file (no QA file left standalone)', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts.test, /tests\/\*\.test\.ts/,
    'test script must glob tests/ so new QA files cannot be orphaned');
});
