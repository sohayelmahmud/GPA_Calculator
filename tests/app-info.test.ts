import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_VERSION, GITHUB_REPO_URL, WHATS_NEW } from '../src/shared/appInfo.ts';

test('about info: version, repo, whats new', () => {
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(GITHUB_REPO_URL, 'https://github.com/sohayelmahmud/GPA_Calculator');
  assert.ok(WHATS_NEW.length >= 3);
  assert.ok(WHATS_NEW.every((i) => i.title && i.detail));
});
