const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { healthCheck } = require('../src/services/healthCheck');

async function withServer(status, fn) {
  const server = http.createServer((req, res) => { res.statusCode = status; res.end('response'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try { return await fn(`http://127.0.0.1:${port}`); }
  finally { await new Promise((resolve) => server.close(resolve)); }
}

test('health check accepts only successful responses, not arbitrary HTTP replies', async () => {
  assert.equal(await withServer(200, (url) => healthCheck(url, { attempts: 1 })).then((r) => r.ok), true);
  assert.equal(await withServer(204, (url) => healthCheck(url, { attempts: 1 })).then((r) => r.ok), true);
  assert.equal(await withServer(301, (url) => healthCheck(url, { attempts: 1 })).then((r) => r.ok), false);
  assert.equal(await withServer(404, (url) => healthCheck(url, { attempts: 1 })).then((r) => r.ok), false);
  assert.equal(await withServer(500, (url) => healthCheck(url, { attempts: 1 })).then((r) => r.ok), false);
});

test('health check reports container/server unavailable', async () => {
  const result = await healthCheck('http://127.0.0.1:1', { attempts: 1, timeoutMs: 100 });
  assert.equal(result.ok, false);
  assert.equal(result.status, 'unhealthy');
});
