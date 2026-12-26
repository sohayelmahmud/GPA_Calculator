import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_VERSION, GITHUB_REPO_URL, WHATS_NEW } from '../src/shared/appInfo.ts';

test('about info: version, repo, whats new releases', () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(GITHUB_REPO_URL, 'https://github.com/sohayelmahmud/StudentHub_CUISB');
  assert.ok(WHATS_NEW.length >= 3);
  assert.equal(WHATS_NEW[0].version, APP_VERSION);
  assert.equal(APP_VERSION, '1.1.0');
  for (const release of WHATS_NEW) {
    assert.match(release.version, /^\d+\.\d+\.\d+$/);
    assert.ok(release.date);
    assert.ok(release.bullets.length >= 4);
    assert.ok(release.bullets.every((b) => b.length > 0 && b.length <= 80));
  }
});
