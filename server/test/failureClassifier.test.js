const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('../src/services/failureClassifier');

test('classify repository clone failure', () => {
  const r = classify({ phase: 'build', message: 'fatal: could not read from remote repository' });
  assert.equal(r.category, 'repository_clone');
});

test('classify dependency install failure', () => {
  const r = classify({ phase: 'build', message: 'npm ERR! code ERESOLVE' });
  assert.equal(r.category, 'dependency_install');
});

test('classify build failure', () => {
  const r = classify({ phase: 'build', message: 'npm run build failed with exit code 1' });
  assert.equal(r.category, 'build_failure');
});

test('classify environment configuration failure', () => {
  const r = classify({ phase: 'config', message: 'JWT_SECRET is required when NODE_ENV=production' });
  assert.equal(r.category, 'environment_configuration');
});

test('classify docker image build failure', () => {
  const r = classify({ phase: 'build', message: 'docker build failed: Step 5/10 : RUN npm install' });
  assert.equal(r.category, 'docker_image_build');
});

test('classify container startup/port binding failure', () => {
  const r = classify({ phase: 'deploying', message: 'port already in use: EADDRINUSE 127.0.0.1:3000' });
  assert.equal(r.category, 'container_startup');
});

test('classify health check failure', () => {
  const r = classify({ phase: 'healthcheck', message: 'Health check failed: no response' });
  assert.equal(r.category, 'health_check');
});

test('classify worker lease expiry', () => {
  const r = classify({ phase: 'timeout', message: 'The worker stopped responding and the job lease expired.' });
  assert.equal(r.category, 'worker_lease_expiry');
});

test('classify invalid project configuration', () => {
  const r = classify({ phase: 'config', message: 'Project has no frontend or backend component configured.' });
  assert.equal(r.category, 'invalid_project_configuration');
});

test('classify unknown for ambiguous errors', () => {
  const r = classify({ phase: 'build', message: 'something went wrong' });
  assert.equal(r.category, 'unknown');
  assert.ok(r.explanation);
});

test('redacts secrets in evidence', () => {
  const secret = 'ghp_' + 'a'.repeat(36);
  const r = classify({ phase: 'build', message: `clone failed with token ${secret}` });
  assert.ok(r.evidence);
  assert.ok(!r.evidence.includes(secret));
});

test('does not add automatic retry behavior (classification only)', () => {
  const r = classify({ phase: 'build', message: 'npm ERR! network timeout' });
  assert.ok(r.category);
  assert.equal(typeof r.explanation, 'string');
});
