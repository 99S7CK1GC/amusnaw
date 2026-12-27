import assert from 'node:assert/strict';
import test from 'node:test';
import { formatBytes, isNewerVersion, parseSemver } from '../src/lib/updaterHelpers.ts';

test('parseSemver parses release tags and strips v prefix/prerelease', () => {
  assert.deepEqual(parseSemver('v0.1.2'), [0, 1, 2]);
  assert.deepEqual(parseSemver('1.10.3-rc.1'), [1, 10, 3]);
  assert.deepEqual(parseSemver('2.0'), [2, 0, 0]);
  assert.equal(parseSemver('invalid'), null);
});

test('isNewerVersion compares semver tuples accurately', () => {
  assert.equal(isNewerVersion('0.1.2', 'v0.1.3'), true);
  assert.equal(isNewerVersion('0.1.9', 'v0.2.0'), true);
  assert.equal(isNewerVersion('0.1.2', 'v0.1.2'), false);
  assert.equal(isNewerVersion('0.2.0', 'v0.1.9'), false);
});

test('formatBytes formats KB and MB cleanly', () => {
  assert.equal(formatBytes(null), '');
  assert.equal(formatBytes(0), '');
  assert.equal(formatBytes(512 * 1024), '512 KB');
  assert.equal(formatBytes(18.5 * 1024 * 1024), '18.5 MB');
});
