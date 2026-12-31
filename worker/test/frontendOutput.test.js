const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectFrontendOutput } = require('../src/services/gitSource');
const { withFrontendApiEnv, withBackendRuntimeEnv, withBuildDevDeps } = require('../src/adapters/docker');

test('frontend output detection serves pure static roots but never substitutes repository root for a missing build', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'visabel-output-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    assert.equal(detectFrontendOutput(dir, 'dist'), 'dist', 'caller must report a missing requested output, not serve repo root');
    assert.equal(detectFrontendOutput(dir, '.'), '.');
    assert.notEqual(detectFrontendOutput(dir), '.', 'a package repository alone is not a built frontend');
    fs.mkdirSync(path.join(dir, 'dist'));
    assert.equal(detectFrontendOutput(dir, 'dist'), 'dist');
    assert.equal(detectFrontendOutput(dir, 'dist'), 'dist');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'visabel-static-'));
  try {
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<h1>Hello</h1>');
    assert.equal(detectFrontendOutput(staticDir), '.');
  } finally { fs.rmSync(staticDir, { recursive: true, force: true }); }
});

test('full-stack frontend API and backend runtime environment helpers remain available', () => {
  const frontend = withFrontendApiEnv({});
  assert.equal(frontend.VITE_API_URL, '/api');
  assert.equal(frontend.REACT_APP_API_URL, '/api');
  const backend = withBackendRuntimeEnv({}, 3000);
  assert.equal(backend.PORT, '3000');
  assert.equal(backend.HOST, '0.0.0.0');
  assert.equal(withBuildDevDeps('npm ci || npm install'), 'npm ci --include=dev || npm install --include=dev');
});
