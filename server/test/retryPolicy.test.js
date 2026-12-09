const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isRetryableFailure, maxAttemptsFor } = require('../src/services/retryPolicy');

test('retries transient worker lease expiry', () => {
  assert.equal(isRetryableFailure({ category: 'worker_lease_expiry', phase: 'timeout' }), true);
});

test('retries health check failures once', () => {
  assert.equal(isRetryableFailure({ category: 'health_check', phase: 'healthcheck' }), true);
});

test('does not retry GitHub auth clone failures', () => {
  assert.equal(isRetryableFailure({ category: 'repository_clone', kind: 'auth' }), false);
});

test('does not retry repository not-found or permission clone failures', () => {
  assert.equal(isRetryableFailure({ category: 'repository_clone', kind: 'not_found' }), false);
  assert.equal(isRetryableFailure({ category: 'repository_clone', kind: 'permission' }), false);
  assert.equal(isRetryableFailure({ category: 'repository_clone', kind: 'unknown' }), false);
});

test('retries network-level clone failures', () => {
  assert.equal(isRetryableFailure({ category: 'repository_clone', kind: 'network' }), true);
});

test('does not retry permanent build, config or dependency failures', () => {
  for (const category of ['build_failure', 'invalid_project_configuration', 'environment_configuration', 'dependency_install', 'docker_image_build', 'container_startup']) {
    assert.equal(isRetryableFailure({ category }), false, `${category} must not be retried`);
  }
});

test('deploy jobs get one retry, lifecycle jobs get none', () => {
  assert.equal(maxAttemptsFor('deploy'), 2);
  assert.equal(maxAttemptsFor('stop'), 1);
  assert.equal(maxAttemptsFor('restart'), 1);
});
