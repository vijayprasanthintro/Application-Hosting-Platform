const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const ApiClient = require('../src/apiClient');
const Runner = require('../src/runner');
const simulator = require('../src/adapters/simulator');

let server;
let baseUrl;
let received;
let pendingJob;

before(async () => {
  process.env.SIMULATOR_STEP_MS = '5';
  received = { statuses: [], logs: [], completes: [], heartbeats: [], leases: [] };

  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const auth = req.headers.authorization || '';
      const send = (code, payload) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      if (auth !== 'Bearer test-worker-secret') return send(401, { error: { message: 'Invalid worker credentials.' } });
      const parsed = body ? JSON.parse(body) : {};
      const url = new URL(req.url, 'http://localhost');

      if (req.method === 'POST' && url.pathname === '/api/worker/v1/heartbeat') {
        received.heartbeats.push(parsed);
        return send(200, { ok: true });
      }
      if (req.method === 'GET' && url.pathname === '/api/worker/v1/jobs/pending') {
        if (!pendingJob) return send(200, { job: null });
        const job = pendingJob;
        pendingJob = null;
        return send(200, job);
      }
      if (req.method === 'GET' && url.pathname.endsWith('/state')) {
        return send(200, { jobId: 'job-1', status: 'building', cancelRequested: false, jobStatus: 'claimed' });
      }
      if (req.method === 'POST' && url.pathname.endsWith('/status')) {
        received.statuses.push({ path: url.pathname, body: parsed });
        return send(200, { ok: true, status: parsed.status });
      }
      if (req.method === 'POST' && url.pathname.endsWith('/logs')) {
        received.logs.push(...(parsed.lines || []));
        return send(200, { stored: (parsed.lines || []).length });
      }
      if (req.method === 'POST' && url.pathname.endsWith('/complete')) {
        received.completes.push(parsed);
        return send(200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname.endsWith('/lease')) {
        received.leases.push({ path: url.pathname });
        return send(200, { ok: true, leaseExpiresAt: Date.now() + 60000 });
      }
      return send(404, { error: { message: 'not found' } });
    });
  });

  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function reset() {
  received.statuses = [];
  received.logs = [];
  received.completes = [];
  received.heartbeats = [];
  received.leases = [];
}

test('api client rejects invalid credentials', async () => {
  const bad = new ApiClient({ serverUrl: baseUrl, workerSecret: 'wrong', workerId: 'w1' });
  await assert.rejects(() => bad.heartbeat({ executor: 'simulator' }), /Invalid worker credentials/);
});

test('runner executes a simulated deploy job and reports ready', async () => {
  reset();
  const client = new ApiClient({ serverUrl: baseUrl, workerSecret: 'test-worker-secret', workerId: 'worker-runner' });
  const runner = new Runner({ client, executor: simulator, pollIntervalMs: 50 });
  runner.version = '0.1.0-test';

  pendingJob = {
    job: { _id: 'job-1', type: 'deploy' },
    payload: {
      jobId: 'job-1',
      type: 'deploy',
      deploymentId: 'dep-12345678',
      projectId: 'proj-1',
      projectName: 'Runner Test App',
      source: { repoUrl: 'https://github.com/visabel/demo.git', branch: 'main' },
      config: { type: 'react', frontend: { rootDir: '.', buildCommand: 'npm run build', outputDir: 'dist' } },
      env: [],
    },
  };

  await runner.tick();

  const statusNames = received.statuses.map((s) => s.body.status);
  assert.deepEqual(statusNames, ['building', 'deploying', 'ready']);
  assert.ok(received.statuses.every((s) => s.body.simulated === true), 'simulator must label every status as simulated');
  assert.equal(received.statuses.at(-1).body.url, 'http://sim-runner-test-app--12345678.visabel.test');
  assert.ok(received.logs.length > 0);
  assert.ok(received.logs.every((l) => l.line.includes('[SIMULATED]')), 'every simulator log line must be labelled');
  assert.deepEqual(received.completes, [{ status: 'done' }]);
});

test('runner reports failure when the executor throws', async () => {
  reset();
  const failing = {
    name: 'simulator',
    deploy: async () => { throw new Error('simulated explosion'); },
    stop: async () => ({}),
    restart: async () => ({}),
  };
  const client = new ApiClient({ serverUrl: baseUrl, workerSecret: 'test-worker-secret', workerId: 'worker-fail' });
  const runner = new Runner({ client, executor: failing, pollIntervalMs: 50 });

  pendingJob = {
    job: { _id: 'job-2', type: 'deploy' },
    payload: { jobId: 'job-2', type: 'deploy', deploymentId: 'dep-fail', projectId: 'p', projectName: 'Failing', source: {}, config: { type: 'node' }, env: [] },
  };

  await runner.tick();
  const statusNames = received.statuses.map((s) => s.body.status);
  assert.equal(statusNames[0], 'building');
  assert.equal(statusNames.at(-1), 'failed');
  assert.equal(received.completes.at(-1).status, 'failed');
});

test('runner executes stop and restart jobs', async () => {
  reset();
  const client = new ApiClient({ serverUrl: baseUrl, workerSecret: 'test-worker-secret', workerId: 'worker-lifecycle' });
  const runner = new Runner({ client, executor: simulator, pollIntervalMs: 50 });

  pendingJob = {
    job: { _id: 'job-3', type: 'stop' },
    payload: { jobId: 'job-3', type: 'stop', deploymentId: 'dep-1', target: { deploymentId: 'dep-1', containerRef: 'sim-dep-1', url: 'http://sim.visabel.test' } },
  };
  await runner.tick();
  assert.equal(received.statuses.at(-1).body.status, 'stopped');
  assert.equal(received.completes.at(-1).status, 'done');

  pendingJob = {
    job: { _id: 'job-4', type: 'restart' },
    payload: { jobId: 'job-4', type: 'restart', deploymentId: 'dep-1', target: { deploymentId: 'dep-1', containerRef: 'sim-dep-1', url: 'http://sim.visabel.test' } },
  };
  await runner.tick();
  assert.equal(received.statuses.at(-1).body.status, 'ready');
  assert.equal(received.completes.at(-1).status, 'done');
});

test('simulator never fabricates real network access', async () => {
  const logs = [];
  const statuses = [];
  const result = await simulator.deploy({
    payload: {
      deploymentId: 'dep-abc',
      projectName: 'No Net',
      source: { repoUrl: 'https://github.com/visabel/x.git', branch: 'main' },
      config: { type: 'static', frontend: { rootDir: '', buildCommand: '', outputDir: '.' } },
      env: [],
    },
    onLog: (stream, line) => logs.push({ stream, line }),
    onStatus: (s) => statuses.push(s),
    checkCancelled: async () => false,
  });
  assert.equal(result.simulated, true);
  assert.ok(result.url.includes('.visabel.test'), 'simulated URLs use the reserved .test TLD so they cannot resolve');
  assert.ok(logs.every((l) => l.line.includes('[SIMULATED]')));
});

test('runner backs off after consecutive tick failures and recovers', async () => {
  const client = {
    heartbeat: async () => ({}),
    claimJob: async () => { throw new Error('network unreachable'); },
  };
  const runner = new Runner({ client, executor: simulator, pollIntervalMs: 100 });

  assert.equal(runner.nextDelayMs(), 100);
  runner.consecutiveErrors = 1;
  const d1 = runner.nextDelayMs();
  assert.ok(d1 >= 200 && d1 < 700, `expected backoff ~200ms, got ${d1}`);
  runner.consecutiveErrors = 10;
  const dMax = runner.nextDelayMs();
  assert.ok(dMax <= 60500, `backoff must be capped, got ${dMax}`);
  runner.consecutiveErrors = 0;
  assert.equal(runner.nextDelayMs(), 100);
});

test('api client surfaces the underlying network cause', async () => {
  const client = new ApiClient({ serverUrl: 'http://127.0.0.1:1', workerSecret: 'x', workerId: 'w', timeoutMs: 3000 });
  await assert.rejects(
    () => client.heartbeat({}),
    (err) => {
      assert.match(err.message, /Cannot reach VISABEL API/);
      assert.match(err.message, /127\.0\.0\.1:1/);
      assert.ok(err.isNetworkError);
      return true;
    }
  );
});

test('api client can renew a job lease', async () => {
  reset();
  const client = new ApiClient({ serverUrl: baseUrl, workerSecret: 'test-worker-secret', workerId: 'worker-lease' });
  const result = await client.renewLease('job-lease-1');
  assert.equal(result.ok, true);
  assert.ok(result.leaseExpiresAt);
  assert.equal(received.leases.length, 1);
  assert.ok(received.leases[0].path.endsWith('/lease'));
});
