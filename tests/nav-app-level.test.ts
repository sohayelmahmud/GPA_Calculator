import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Jim, 22 Dec 2026: GPA/Target/Attendance were separate routes
// (/gpa, /target-gpa, /attendance) and each mounted its own
// BottomNavBar, so the slider jumped instead of sliding like
// the tabs. First one navbar moved to App level; then Jim said
// cut the routes entirely — they are tabs in StudentHub now
// (?tab=gpa|target|attendance), one page like the others. No
// redirects for the old paths (Jim: only user, none saved).
test('GPA/Target/Attendance are tabs, old routes gone, one navbar in App', () => {
  const app = read('src/web/App.tsx');
  const hub = read('src/web/pages/StudentHub.tsx');
  const layout = read('src/web/components/gpa/GpaPageLayout.tsx');
  assert.equal(app.match(/<BottomNavBar/g)?.length, 1);
  assert.match(app, /onNavRegister=\{registerHubNav\}/);
  assert.doesNotMatch(app, /path="\/gpa"|path="\/target-gpa"|path="\/attendance"/);
  assert.doesNotMatch(hub, /<BottomNavBar|StudentHubNavigation/);
  assert.match(hub, /onNavRegister\?\.\(activeTab, !isYouSubpage && !invalidRoute, selectTab\)/);
  assert.match(hub, /activeTab === 'Gpa'/);
  assert.match(hub, /activeTab === 'Target'/);
  assert.match(hub, /activeTab === 'Attendance'/);
  assert.doesNotMatch(layout, /<BottomNavBar|StudentHubNavigation/);
  // No internal link still points at the cut routes.
  for (const file of [
    'src/web/App.tsx', 'src/web/pages/StudentHub.tsx',
    'src/web/components/nav/BottomNavBar.tsx',
    'src/web/components/nav/GridMenu.tsx',
    'src/web/components/gpa/TargetGpaPage.tsx',
    'src/shared/secondaryNav.ts',
  ]) {
    assert.doesNotMatch(read(file), /'\/gpa'|'\/target-gpa'|'\/attendance'|to="\/gpa"/, file);
  }
});

test('navbar design/timing untouched by the route cut', () => {
  const nav = read('src/web/components/nav/BottomNavBar.tsx');
  assert.match(nav, /const \[sliderIndex, setSliderIndex\] = useState\(selectedIndex < 0 \? 0 : selectedIndex\);/);
  assert.match(nav, /useEffect\(\(\) => \{\n    if \(selectedIndex >= 0\) setSliderIndex\(selectedIndex\);\n  \}, \[selectedIndex\]\);/);
  const sw = read('public/sw.js');
<<<<<<< HEAD
  assert.match(sw, /studenthub-shell-v82/);
=======
  assert.match(sw, /studenthub-shell-v72/);
>>>>>>> origin/studenthub
});
