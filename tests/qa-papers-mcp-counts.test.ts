import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { repairCatalogueCourse } from '../src/shared/cuiCourses.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('catalogue repair fixes template junk, never real data', () => {
  assert.deepEqual(
    repairCatalogueCourse({ code: 'MTH092', name: 'MTH092', credits: 0 }),
    { code: 'MTH092', name: 'Pre-Calculus II', credits: 3 },
  );
  // Real name/credits and deliberate catalogue 0-credit stay.
  const real = { code: 'MTH092', name: 'Pre-Calculus II (pre-med)', credits: 2 };
  assert.equal(repairCatalogueCourse(real), real);
  const zero = { code: 'HUM101', name: 'Understanding Quran', credits: 0 };
  assert.equal(repairCatalogueCourse(zero), zero);
  const unknown = { code: 'XXX999', name: 'XXX999', credits: 0 };
  assert.equal(repairCatalogueCourse(unknown), unknown);
});

test('papers upload uses a label + non-display-none input with feedback', () => {
  const src = read('src/web/components/papers/PapersPage.tsx');
  assert.match(src, /htmlFor="papers-upload-input"/);
  assert.match(src, /id="papers-upload-input"[^>]*className="peer sr-only"/);
  assert.doesNotMatch(src, /type="file"[^>]*className="hidden"/);
  assert.match(src, /addEventListener\('cancel'/);
  assert.match(src, /No file chosen\./);
  // Skipped files show their reason, non-JSON errors show status.
  assert.match(src, /\$\{b\.file\} \(\$\{b\.message\}\)/);
  assert.match(src, /Upload failed \(HTTP \$\{res\.status\}\)/);
});

test('papers header counts your courses; other cards show count and name', () => {
  const src = read('src/web/components/papers/PapersPage.tsx');
  assert.match(src, /\{papers\.length\}.*for your courses/);
  assert.doesNotMatch(src, /allCourses\.reduce/);
  assert.match(src, /knownCount=\{knownCountFor\(code, mine\)\}/);
  assert.match(src, /allCourses\.find\(\(c\) => c\.courseCode === code\)\?\.count/);
  assert.match(src, /const count = papers\?\.length \?\? knownCount;/);
  assert.match(src, /CUI_BCS_COURSES\.find\(\(c\) => c\.code === course\.courseCode\)\?\.name/);
});

test('paper viewer zoom has no min-width cancelling zoom-out and no scroller padding clip', () => {
  const src = read('src/web/components/papers/PaperViewer.tsx');
  assert.doesNotMatch(src, /minWidth: '100%'/);
  assert.match(src, /marginInline: zoom > 1 \? 0 : 'auto'/);
  assert.match(src, /paddingInline: 8/);
  assert.match(src, /overflow-auto py-2 pb-20/);
  assert.match(src, /const resetZoom = \(\) => \{[\s\S]*?scrollLeft = 0;/);
});

test('MCP copy keeps the URL visible and reverts; load is deduped, CR status not refetched', () => {
  const src = read('src/web/components/settings/AiAccessView.tsx');
  assert.doesNotMatch(src, /linkCopied \? 'Copied' : mcpUrl/);
  assert.match(src, /\{mcpUrl\}\s*<\/button>\s*\{linkCopied &&/);
  assert.match(src, /copyTimerRef\.current = window\.setTimeout\(\(\) => set\(false\), 2000\)/);
  assert.match(src, /if \(!force && loadStartedRef\.current\) return;/);
  assert.match(src, /if \(showCrProp !== undefined\) return;/);
  const tokens = read('src/worker/mcpTokens.ts');
  assert.match(tokens, /await db\.batch\(\[/);
  assert.match(tokens, /idx_mcp_tokens_user/);
});

test('CR exams stay whole-section but dropped ones are labelled', () => {
  const src = read('src/web/components/you/CrEditPages.tsx');
  assert.match(src, /exams for the whole section|exam.*for the whole section/);
  assert.match(src, /Dropped/);
  assert.match(src, /so Home shows \$\{exams\.length - droppedExamCount\}/);
  const you = read('src/web/components/you/YouTab.tsx');
  assert.match(you, /droppedCourseCodes=\{removedCourses\.map/);
});

test('target GPA does not call a later semester the first semester', () => {
  const src = read('src/web/components/gpa/TargetGpaPage.tsx');
  assert.doesNotMatch(src, /First semester —/);
  assert.match(src, /No earlier semester recorded/);
});
