const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withBuildDevDeps } = require('../src/adapters/docker');

test('npm install/ci during a build includes devDependencies', () => {
  assert.equal(withBuildDevDeps('npm install'), 'npm install --include=dev');
  assert.equal(withBuildDevDeps('npm ci'), 'npm ci --include=dev');
  assert.equal(withBuildDevDeps('npm ci || npm install'), 'npm ci --include=dev || npm install --include=dev');
});

test('an explicit production/omission flag is respected', () => {
  assert.equal(withBuildDevDeps('npm install --omit=dev'), 'npm install --omit=dev');
  assert.equal(withBuildDevDeps('npm ci --production'), 'npm ci --production');
  assert.equal(withBuildDevDeps('npm install --include=dev'), 'npm install --include=dev');
});

test('non-npm commands are left untouched', () => {
  assert.equal(withBuildDevDeps('pnpm install'), 'pnpm install');
  assert.equal(withBuildDevDeps('yarn install'), 'yarn install');
  assert.equal(withBuildDevDeps('npm run build'), 'npm run build');
});
