// Animation perf guards (22 Dec 2026): drawer/sheet slide must not
// re-blur or repaint shadow per frame, animated surfaces move via
// transform/opacity only, heavy tabs/routes lazy-load, and the
// navbar's settled glass/blur/colour values stay exactly as main.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('drawer/sheet: backdrop is a sibling layer, blur off while sliding', () => {
  for (const file of [
    'src/web/components/shared/RightDrawer.tsx',
    'src/web/components/shared/BottomSheet.tsx',
  ]) {
    const src = read(file);
    // Backdrop layer carries the fade + animating flag, not the parent.
    assert.match(src, /data-animating=\{!settled\}/);
    assert.match(src, /app-popup-backdrop absolute inset-0/);
    // Panel: transform-only slide, no shadow until settled.
    assert.match(src, /transition: 'transform \d+ms/);
    assert.match(src, /boxShadow: settled \? undefined : 'none'/);
    assert.match(src, /willChange: settled \? 'auto' : 'transform'/);
    // Settle on the panel's own transition end (not a child's).
    assert.match(src, /event\.target === event\.currentTarget/);
  }
  const css = read('src/web/index.css');
  assert.match(css, /\.app-popup-backdrop\[data-animating="true"\] \{[^}]*backdrop-filter: none/);
  // Settled backdrop blur unchanged.
  assert.match(css, /\.app-popup-backdrop \{ background: rgba\(23,34,53,\.45\) !important; backdrop-filter: blur\(18px\) saturate\(120%\)/);
});

test('no transition-all / layout-property transitions outside TaskForm', () => {
  const files = [
    'src/web/components/tasks/TasksPage.tsx',
    'src/web/components/study/StudyPlansPage.tsx',
    'src/web/components/settings/SettingsMenu.tsx',
    'src/web/components/papers/PapersPage.tsx',
    'src/web/components/gpa/TargetGpaPage.tsx',
    'src/web/components/papers/PaperViewer.tsx',
    'src/web/components/tasks/SwipeRow.tsx',
    'src/web/components/schedule/TimetableTab.tsx',
  ];
  for (const file of files) {
    const src = read(file);
    assert.doesNotMatch(src, /transition-all/, file);
    assert.doesNotMatch(src, /transition-\[width\]|box-shadow \d+ms/, file);
    assert.doesNotMatch(src, /'left-\[22px\]'/, file);
  }
  const css = read('src/web/index.css');
  // Global interactive transition is transform/opacity only.
  assert.match(css, /transition-property: transform, opacity;/);
  // The whole-page colour transition stays commented out.
  assert.doesNotMatch(css, /^body, section, button, header, nav \{ transition:/m);
});

test('heavy tabs and route pages lazy-load with idle prefetch', () => {
  const hub = read('src/web/pages/StudentHub.tsx');
  for (const name of ['TimetableTab', 'PapersPage', 'TasksPage', 'StudyPlansPage', 'PaperViewer', 'YouTab']) {
    assert.match(hub, new RegExp(`const ${name} = lazy\\(`), name);
    assert.doesNotMatch(hub, new RegExp(`^import ${name} from`, 'm'), name);
  }
  assert.match(hub, /prefetchOnIdle\(\[/);
  assert.match(hub, /<Suspense fallback=\{<Skeleton/);
  // Recent papers come from the small store, not the lazy page.
  assert.match(hub, /from '@\/components\/papers\/paperStore'/);
  const app = read('src/web/App.tsx');
  for (const name of ['Dashboard', 'TargetGpaPage', 'AttendancePage']) {
    assert.match(app, new RegExp(`const ${name} = lazy\\(`), name);
  }
  assert.match(app, /prefetchOnIdle\(\[/);
  // Prefetch is one shared sequential idle queue, not a burst of
  // import()s in a single idle callback (that burst was the hitch):
  // next chunk only after the previous evaluated + a new idle slice,
  // deferred while a finite animation is running, timeout fallback
  // for browsers without requestIdleCallback.
  const prefetch = read('src/web/lib/idlePrefetch.ts');
  assert.match(prefetch, /requestIdleCallback\(run, \{ timeout: 2000 \}\)/);
  assert.match(prefetch, /setTimeout\(run, 250\)/);
  assert.match(prefetch, /queue\.shift\(\)/);
  assert.match(prefetch, /\.finally\(schedule\)/);
  assert.match(prefetch, /getAnimations\(\)/);
  assert.doesNotMatch(hub + app, /void load\w+\(\); void load/);
});

test('navbar settled glass/blur/colour and slider motion unchanged', () => {
  const css = read('src/web/index.css');
  assert.match(css, /html\[data-theme="glass"\] \.app-bottom-nav \{\n  background: rgba\(255, 255, 255, 0\.42\) !important;\n  backdrop-filter: blur\(24px\) saturate\(160%\);/);
  assert.match(css, /box-shadow: 0 8px 32px rgba\(31, 41, 55, 0\.12\) !important;/);
  // Slider transition incl. background-color (approved pre-change timing).
  assert.match(css, /\.app-bottom-nav \.nav-slider \{\n  background: #e8edf7;\n  transition: transform 320ms cubic-bezier\(0\.4, 0, 0\.2, 1\), opacity 200ms ease, background-color 350ms ease;\n\}/);
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  assert.match(nav, /shadow-\[0_8px_30px_rgba\(31,41,55,0\.16\)\] backdrop-blur-md/);
});
