import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Jim, 22 Dec 2026: GPA/Target/Attendance are separate routes and
// each used to mount its own BottomNavBar, so the slider
// initialised at the GPA slot and jumped ("dhum kore") instead of
// sliding like the tabs. One navbar mounted in App, outside
// Routes, keeps its slider position across route changes.
test('one BottomNavBar mounted in App across routes, none per page', () => {
  const app = read('src/web/App.tsx');
  const hub = read('src/web/pages/StudentHub.tsx');
  const layout = read('src/web/components/gpa/GpaPageLayout.tsx');
  assert.equal(app.match(/<BottomNavBar/g)?.length, 1);
  assert.match(app, /onNavRegister=\{registerHubNav\}/);
  assert.match(app, /pathname === '\/gpa' \|\| pathname === '\/target-gpa' \|\| pathname === '\/attendance'/);
  assert.doesNotMatch(hub, /<BottomNavBar|StudentHubNavigation/);
  assert.match(hub, /onNavRegister\?\.\(activeTab, !isYouSubpage && !invalidRoute, selectTab\)/);
  assert.doesNotMatch(layout, /<BottomNavBar|StudentHubNavigation/);
});

test('navbar design/timing untouched by the App-level move', () => {
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  assert.match(nav, /const \[sliderIndex, setSliderIndex\] = useState\(selectedIndex < 0 \? 0 : selectedIndex\);/);
  assert.match(nav, /useEffect\(\(\) => \{\n    if \(selectedIndex >= 0\) setSliderIndex\(selectedIndex\);\n  \}, \[selectedIndex\]\);/);
  const sw = read('public/sw.js');
  assert.match(sw, /studenthub-shell-v70/);
});
