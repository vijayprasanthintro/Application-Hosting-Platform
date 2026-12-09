const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withFrontendApiEnv, withBackendRuntimeEnv, FRONTEND_API_ENV_VARS } = require('../src/adapters/docker');

test('full-stack frontend build gets same-origin /api defaults', () => {
  const env = withFrontendApiEnv({ MONGO_URL: 'x' });
  for (const name of FRONTEND_API_ENV_VARS) assert.equal(env[name], '/api', name);
  assert.equal(env.MONGO_URL, 'x');
});

test('user-configured API URL variables are preserved', () => {
  const env = withFrontendApiEnv({ VITE_API_URL: 'https://api.example.com' });
  assert.equal(env.VITE_API_URL, 'https://api.example.com');
  assert.equal(env.REACT_APP_API_URL, '/api');
});

test('backend runtime env injects PORT and HOST defaults', () => {
  const env = withBackendRuntimeEnv({ MONGO_URL: 'mongodb://x' }, 4000);
  assert.equal(env.PORT, '4000');
  assert.equal(env.HOST, '0.0.0.0');
  assert.equal(env.MONGO_URL, 'mongodb://x');
});

test('backend runtime env preserves user PORT and HOST', () => {
  const warnings = [];
  const env = withBackendRuntimeEnv({ PORT: '8080', HOST: '127.0.0.1' }, 3000, (s, l) => warnings.push(l));
  assert.equal(env.PORT, '8080');
  assert.equal(env.HOST, '127.0.0.1');
  assert.ok(warnings.some((l) => /PORT=8080 differs/.test(l)), 'conflicting PORT is logged');
});
