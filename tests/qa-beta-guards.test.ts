// Beta QA guards (22 Dec 2026): one precise guard per beta-list
// item. Several fail on 7281954 by design — they pin the fixed
// behaviour the frontend/papers rounds are landing, in shapes that
// accept any correct implementation, not one exact patch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { settingsFromSearch, settingsSearch } from '../src/shared/backNavigation.ts';
import { parseStoredPreferences } from '../src/shared/preferences.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** Source between two markers (end optional: to EOF). */
const between = (src: string, start: string, end?: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `marker not found: ${start}`);
  const j = end ? src.indexOf(end, i + start.length) : -1;
  return src.slice(i, j >= 0 ? j : undefined);
};

test('papers upload trigger: file input is not display:none behind a programmatic click', () => {
  // A display:none file input clicked via ref is the trigger that
  // silently does nothing in some Android WebViews/PWA shells.
  // Visually-hidden-but-rendered (sr-only/opacity) or a real
  // label[htmlFor] association both count as fixed.
  const page = read('src/web/components/papers/PapersPage.tsx');
  const input = between(page, 'type="file"', '/>');
  const labelLinked = /htmlFor=/.test(page) && /id=/.test(input);
  assert.ok(
    labelLinked || /sr-only|visually-hidden|opacity-0/.test(input),
    'upload input must be label-linked or visually hidden, not className="hidden"',
  );
  assert.doesNotMatch(input, /className="hidden"/);
});

test('paper viewer zoom container: zooming below 100% actually shrinks and stays centred', () => {
  const viewer = read('src/web/components/papers/PaperViewer.tsx');
  const container = between(viewer, 'ref={containerRef}', '/>');
  // minWidth:'100%' made the 75% step a no-op: width 75% was
  // clamped back to the full scrollport while the label said 75%.
  assert.doesNotMatch(container, /minWidth:\s*'100%'/,
    'zoom container must not clamp width back to 100%');
  assert.match(container, /mx-auto|marginInline:\s*'auto'|margin:\s*'0 auto'/,
    'a sub-100% page column stays centred, not stuck to the left edge');
});

test('root routing: a plain "/" never restores the Profile (You) tab from last-tab storage', () => {
  // /profile and Settings live on You; saving/restoring You as the
  // last tab makes the next plain root load leak Profile instead
  // of Home. Excluding You at save, at load, or at root-restore
  // all satisfy this; Gpa is already excluded the same way.
  const api = read('src/web/lib/studentHubApi.ts');
  const hub = read('src/web/pages/StudentHub.tsx');
  const loadSave = between(api, 'export function loadLastStudentHubTab', 'export function saveLastStudentHubTab')
    + between(api, 'export function saveLastStudentHubTab', '\n}\n');
  const excluded = /!==\s*'You'/.test(loadSave)
    || /loadLastStudentHubTab\(\)\s*!==\s*'You'|!==\s*'You'[^\n]*loadLastStudentHubTab/.test(hub);
  assert.ok(excluded, "last-tab restore must exclude 'You' so '/' cannot leak Profile");
});

test('MCP copy URL: a failed clipboard write does not claim "Copied"', () => {
  // The URL button delegates to the shared copyText helper (the
  // label is a separate "Copied \u2713" span, not the button text),
  // so pin the helper: Copied only after the awaited write
  // resolves; a rejection clears the label and shows the error.
  const view = read('src/web/components/settings/AiAccessView.tsx');
  assert.match(view, /copyText\(mcpUrl, setLinkCopied\)/);
  const copyFn = between(view, 'const copyText', 'const mcpUrl');
  assert.match(copyFn, /await navigator\.clipboard\.writeText\(text\);\s*flashCopied\(set\);/);
  const catchBlock = between(copyFn, '} catch {');
  assert.match(catchBlock, /set\(false\)/);
  assert.match(catchBlock, /setError\(/);
  assert.doesNotMatch(catchBlock, /flashCopied|set\(true\)/,
    'swallowing the clipboard error then showing Copied is a false claim');
});

test('MCP copy URL: re-tapping resets the Copied revert timer instead of reverting early', () => {
  const view = read('src/web/components/settings/AiAccessView.tsx');
  // First tap's bare setTimeout reverts the label 2s later even if
  // the user re-tapped at 1.9s. The timer must be stored+cleared
  // in flashCopied, which every copy (URL and token) goes through.
  assert.ok(/useRef[^\n]*[Tt]imer|linkCopiedTimer|copyTimer/.test(view), 'revert timer must be stored in a ref');
  const flash = between(view, 'const flashCopied', 'const copyText');
  assert.match(flash, /clearTimeout\(/);
  assert.match(flash, /setTimeout\(\(\) => set\(false\), 2000\)/);
});

test("what's new back target: direct-open back lands on the settings menu and clears ?settings=whatsNew", () => {
  const menu = read('src/web/components/settings/SettingsMenu.tsx');
  const goBack = between(menu, 'const goBackToMenu', 'useEffect(() => {\n    const handlePopState');
  // Pushed-entry back (from About/menu) already pops correctly.
  // The direct-open fallback only setPage('menu') and left
  // ?settings=whatsNew in the URL, so a refresh reopened What's
  // new instead of staying on the menu the user backed to.
  assert.match(goBack, /replaceState|settingsSearch\('menu'\)|navigate\(/,
    'fallback back must also clear the settings search param');
});

test('task form stale error: closing the form clears its error', () => {
  const page = read('src/web/components/tasks/TasksPage.tsx');
  const close = between(page, 'const closeForm', 'const startEdit');
  assert.match(close, /setError\(''\)/,
    'an error from a closed form must not resurface on the next open');
});

test('task tag errors are shown where they happen, not parked in the hidden form error', () => {
  const page = read('src/web/components/tasks/TasksPage.tsx');
  // ManageTagsPanel lives in the settings drawer; wiring its
  // onError into the form-only `error` state showed nothing there
  // and left a stale message for the form. A separate tag-error
  // state, or rendering the error in the drawer/page, both fix it.
  const separate = /onError=\{set\w*[Tt]ag\w*Error\}/.test(page) || /tagError/.test(page);
  const renderedOutsideForm = /\{error &&/.test(page);
  assert.ok(separate || renderedOutsideForm,
    'tag panel errors need their own visible surface, not the form error state');
});

test('task tag popover: Escape dismisses the open panel like the backdrop does', () => {
  const form = read('src/web/components/tasks/TaskForm.tsx');
  // Backdrop tap closes the tag panel; keyboard/Escape users had
  // no dismissal short of tapping the backdrop.
  assert.match(form, /'Escape'|"Escape"/, 'TaskForm must handle Escape');
  const escapeAt = form.search(/'Escape'|"Escape"/);
  assert.match(form.slice(escapeAt, escapeAt + 400), /setOpenPanel\(null\)|cancelDatePanel|cancelTime/);
});

test('papers counts: an unfetched other-course card shows its known count, not "Tap to view"', () => {
  const page = read('src/web/components/papers/PapersPage.tsx');
  // Header total sums allCourses counts, but other-course cards
  // got papers=null and hid their count until tapped open.
  const other = between(page, 'otherCourses.map', '</section>');
  assert.match(other, /count=\{|knownCount|totalCount|paperCount/,
    'other-course CourseCard must receive the allCourses count');
});

test('papers counts: type segments cover every type present, so segment counts sum to the card total', () => {
  const page = read('src/web/components/papers/PapersPage.tsx');
  const segmented = between(page, 'function SegmentedPapers', 'function CourseCard');
  // Upload accepts types beyond Final/Mid/Quiz (e.g. Assignment);
  // those papers counted in the card total but appeared in no
  // segment. Segments must derive from the types actually present.
  // presentTypes() is the shared derivation (segments + card
  // counts); pin both that it reads the data and that the
  // segmented list actually uses it.
  const helper = between(page, 'function presentTypes', 'function SegmentedPapers');
  assert.match(helper, /new Set\(papers\.map/,
    'segment list must include types present in the data, not only TYPE_ORDER');
  assert.match(segmented, /presentTypes\(papers\)/);
});

test('exams count: "All N exams" counts upcoming exams, not past ones too', () => {
  const card = read('src/web/components/exams/ExamCard.tsx');
  assert.ok(!/All \$\{exams\.length\} exams/.test(card),
    'raw exams.length includes past exams the card is not offering');
  assert.match(card, /filter\(\(exam\) => exam\.date >=|upcoming/,
    'the count must come from the upcoming subset');
});

test('invalid stored settings: one bad key does not wipe the valid settings beside it', () => {
  const prefs = parseStoredPreferences(JSON.stringify({
    theme: 'glass',
    taskSettings: { showDone: false, showOnHome: true, swipeLeft: 'fling' },
    planSettings: { showOnHome: true, showDone: 'yes' },
  }));
  assert.equal(prefs.theme, 'glass');
  assert.equal(prefs.taskSettings?.showDone, false, 'valid task setting survives a bad sibling key');
  assert.equal(prefs.taskSettings?.showOnHome, true);
  assert.equal(prefs.taskSettings?.swipeLeft, undefined, 'the invalid key itself is dropped');
  assert.equal(prefs.planSettings?.showOnHome, true, 'valid plan setting survives a bad sibling key');
  assert.equal(prefs.planSettings?.showDone, undefined);
});

test('invalid settings search: a bogus page or non-MCP page carries no token', () => {
  assert.deepEqual(settingsFromSearch('?settings=bogus&token=abc'), { page: null, token: null });
  assert.deepEqual(settingsFromSearch('?settings=terms&token=abc'), { page: 'terms', token: null });
  assert.deepEqual(settingsFromSearch('?settings=aiAccess&token=abc'), { page: 'aiAccess', token: 'abc' });
  // settingsSearch keeps ?tab=you (the URL is the tab source of
  // truth; pinned in back-navigation.test.ts) — the guard here is
  // only that a non-MCP page carries no token.
  assert.equal(settingsSearch('terms', 'abc'), '?tab=you&settings=terms');
  assert.equal(settingsSearch('aiAccess', 'abc'), '?tab=you&settings=aiAccess&token=abc');
});

test('drawer/sheet animation classes: slide-only override wins the cascade over the popup pop', () => {
  const css = read('src/web/index.css');
  const pop = css.indexOf('.task-popup{animation:task-popup');
  const slideOnly = css.search(/\.bottom-sheet,\.right-drawer\{animation:none\}/);
  assert.ok(pop >= 0 && slideOnly > pop,
    'animation:none for sheet/drawer must come after .task-popup at equal specificity');
  // And both surfaces keep their slide class beside task-popup
  // (task-popup supplies the opaque theme background only).
  assert.match(read('src/web/components/shared/RightDrawer.tsx'), /task-popup right-drawer/);
  assert.match(read('src/web/components/shared/BottomSheet.tsx'), /task-popup bottom-sheet/);
});

test('nav animation classes: slider transitions transform+opacity only, buttons colour only', () => {
  const css = read('src/web/index.css');
  const slider = between(css, '.app-bottom-nav .nav-slider {', '}');
  assert.match(slider, /transition: transform [^;]*, opacity /);
  assert.doesNotMatch(slider, /transition:[^;]*\ball\b/);
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  const sliderEl = between(nav, 'className="nav-slider', '/>');
  assert.doesNotMatch(sliderEl, /transition-all|animate-/,
    'slider motion comes from the CSS rule, not a utility that animates everything');
});
