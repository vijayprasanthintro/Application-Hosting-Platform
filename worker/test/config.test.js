const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

function freshConfig() {
  delete require.cache[require.resolve('../src/config')];
  return require('../src/config');
}

function clearBuildEnv() {
  delete process.env.VISABEL_BUILD_DIR;
  delete process.env.WORKER_BUILD_ROOT;
}

test('build root honours VISABEL_BUILD_DIR', () => {
  clearBuildEnv();
  process.env.VISABEL_BUILD_DIR = '/home/vijay/visabel-builds';
  const config = freshConfig();
  assert.equal(config.buildRoot, '/home/vijay/visabel-builds');
  assert.equal(config.buildRootWarning, null);
  clearBuildEnv();
});

test('build root defaults to the persistent path, not the tmpdir', () => {
  clearBuildEnv();
  const config = freshConfig();
  assert.equal(config.buildRoot, path.join(require('node:os').homedir(), 'visabel-builds'));
  assert.ok(!config.buildRoot.includes('tmp'), 'default build root must not be inside /tmp');
  clearBuildEnv();
});

test('build root warning flags a tmpfs path', () => {
  clearBuildEnv();
  process.env.VISABEL_BUILD_DIR = '/tmp/visabel-builds';
  const config = freshConfig();
  assert.ok(config.buildRootWarning, 'expected a warning for /tmp build root');
  assert.match(config.buildRootWarning, /temporary|tmpfs/i);
  clearBuildEnv();
});

test('WORKER_BUILD_ROOT is still respected when VISABEL_BUILD_DIR is unset', () => {
  clearBuildEnv();
  process.env.WORKER_BUILD_ROOT = '/data/visabel-builds';
  const config = freshConfig();
  assert.equal(config.buildRoot, '/data/visabel-builds');
  clearBuildEnv();
});
