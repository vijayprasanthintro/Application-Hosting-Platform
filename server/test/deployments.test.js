const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient, workerFetch, baseUrl } = require('./helpers');
const Deployment = require('../src/models/Deployment');

let user;
let other;
const workerId = `worker-test-${Date.now()}`;

before(async () => {
  await startTestServer();
  await resetDatabase();
  user = await createUserClient({ email: 'deployer@visabel.test' });
  other = await createUserClient({ email: 'stranger@visabel.test' });
});
after(async () => { await stopTestServer(); });

async function createProject(client = user, body = {}) {
  const res = await apiFetch('/api/projects', {
    method: 'POST', cookies: client.cookies,
    body: { name: body.name || `App ${Math.floor(Math.random() * 1e6)}`, type: body.type || 'react', repoUrl: body.repoUrl || 'https://github.com/visabel/demo-app', ...body },
  });
  assert.equal(res.status, 201);
  return res.body.project;
}

async function createDeployment(client, projectId) {
  return apiFetch('/api/deployments', { method: 'POST', cookies: client.cookies, body: { projectId } });
}

async function runDeployToReady(projectId, { simulated = true } = {}) {
  const created = await createDeployment(user, projectId);
  const deploymentId = created.body.deployment.id;

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body && claim.body.job, 'worker should claim a job');
  const jobId = claim.body.payload.jobId;
  assert.equal(claim.body.payload.type, 'deploy');
  assert.equal(claim.body.payload.source.repoUrl, 'https://github.com/visabel/demo-app.git');

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'building', simulated, executor: simulated ? 'simulator' : 'docker', workerId } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/logs`, { method: 'POST', workerId, body: { lines: [
    { stream: 'stdout', line: '[SIMULATED] cloning repository' },
    { stream: 'stdout', line: '[SIMULATED] npm install' },
    { stream: 'stdout', line: '[SIMULATED] build complete' },
  ] } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'deploying', simulated, executor: simulated ? 'simulator' : 'docker', workerId } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: {
      status: 'ready', simulated, executor: simulated ? 'simulator' : 'docker', workerId,
      url: simulated ? 'http://sim-demo.visabel.test' : 'http://127.0.0.1:41234',
      containerRef: `sim-${deploymentId}`,
      healthCheck: { status: 'healthy', code: 200 },
      commit: { sha: 'abc1234', message: 'Initial commit', author: 'Vishal' },
    },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'done' } });
  return { deploymentId, jobId };
}

test('worker endpoints require the shared secret', async () => {
  const res = await fetch(`${baseUrl()}/api/worker/v1/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ executor: 'simulator' }),
  });
  assert.equal(res.status, 401);
});

test('deployment cannot start without a repository', async () => {
  const project = await createProject(user, { name: 'No Repo', repoUrl: '' });
  const res = await createDeployment(user, project.id);
  assert.equal(res.status, 400);
});

test('dashboard reports deployment mode as unavailable without a worker', async () => {
  const res = await apiFetch('/api/deployments/worker-status', { cookies: user.cookies });
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'unavailable');
  assert.ok(res.body.note.includes('not configured'));
});

test('full deploy lifecycle: queued -> building -> deploying -> ready, with logs', async () => {
  const project = await createProject(user, { name: 'Lifecycle App' });
  const created = await createDeployment(user, project.id);
  assert.equal(created.status, 201);
  assert.equal(created.body.deployment.status, 'queued');
  assert.ok(created.body.deployment.executionNote, 'unavailable worker note should be attached');
  const deploymentId = created.body.deployment.id;

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body.job);
  const jobId = claim.body.payload.jobId;

  const building = await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId, body: { status: 'building', simulated: true, executor: 'simulator', workerId },
  });
  assert.equal(building.status, 200);

  const invalidTransition = await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId, body: { status: 'stopped' },
  });
  assert.equal(invalidTransition.status, 400);

  await workerFetch(`/api/worker/v1/jobs/${jobId}/logs`, {
    method: 'POST', workerId,
    body: { lines: [{ stream: 'stdout', line: 'Step 1/5: install' }, { stream: 'stdout', line: 'Step 2/5: build' }] },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'deploying', simulated: true, executor: 'simulator', workerId } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: { status: 'ready', simulated: true, executor: 'simulator', workerId, url: 'http://sim-lifecycle.visabel.test', healthCheck: { status: 'healthy', code: 200 }, commit: { sha: 'def5678', message: 'ship it' } },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'done' } });

  const fetched = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: user.cookies });
  assert.equal(fetched.body.deployment.status, 'ready');
  assert.equal(fetched.body.deployment.simulated, true);
  assert.equal(fetched.body.deployment.url, 'http://sim-lifecycle.visabel.test');
  assert.equal(fetched.body.deployment.source.commitSha, 'def5678');
  assert.ok(fetched.body.deployment.logsAvailable);

  const logs = await apiFetch(`/api/deployments/${deploymentId}/logs`, { cookies: user.cookies });
  assert.equal(logs.body.available, true);
  assert.ok(logs.body.lines.some((l) => l.line.includes('Step 1/5')));

  const incremental = await apiFetch(`/api/deployments/${deploymentId}/logs?since=${logs.body.lines[0].seq}`, { cookies: user.cookies });
  assert.equal(incremental.body.lines.length, logs.body.lines.length - 1);
});

test('deployments and logs are private to their owner', async () => {
  const project = await createProject(user, { name: 'Private Deploy' });
  const { deploymentId } = await runDeployToReady(project.id);

  const otherView = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: other.cookies });
  assert.equal(otherView.status, 404);
  const otherLogs = await apiFetch(`/api/deployments/${deploymentId}/logs`, { cookies: other.cookies });
  assert.equal(otherLogs.status, 404);
  const otherList = await apiFetch(`/api/deployments?projectId=${project.id}`, { cookies: other.cookies });
  assert.equal(otherList.body.deployments.length, 0);
});

test('secret environment values are redacted from logs', async () => {
  const project = await createProject(user, { name: 'Secret Logs' });
  await apiFetch(`/api/projects/${project.id}/env`, {
    method: 'POST', cookies: user.cookies, body: { name: 'API_SECRET', value: 'super-secret-value-123', scope: 'backend' },
  });
  const createdDeployment = await createDeployment(user, project.id);
  const deploymentId = createdDeployment.body.deployment.id;

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  const jobId = claim.body.payload.jobId;
  assert.equal(claim.body.payload.deploymentId, deploymentId);
  assert.ok(claim.body.payload.env.some((e) => e.name === 'API_SECRET' && e.value === 'super-secret-value-123'), 'worker receives decrypted env over the authenticated channel');

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'building', simulated: true, executor: 'simulator', workerId } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/logs`, {
    method: 'POST', workerId,
    body: { lines: [
      { stream: 'stdout', line: 'connecting with API_SECRET=super-secret-value-123' },
      { stream: 'stdout', line: 'Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz123456' },
    ] },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'failed', simulated: true, executor: 'simulator', workerId, error: { phase: 'build', message: 'boom' } } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'failed', error: 'boom' } });

  const logs = await apiFetch(`/api/deployments/${deploymentId}/logs`, { cookies: user.cookies });
  const text = logs.body.lines.map((l) => l.line).join('\n');
  assert.ok(!text.includes('super-secret-value-123'), 'env secret must be redacted from logs');
  assert.ok(!text.includes('ghp_abcdefghijklmnopqrstuvwxyz123456'), 'github tokens must be redacted from logs');
});

test('queued deployments can be cancelled', async () => {
  const project = await createProject(user, { name: 'Cancel Me' });
  const created = await createDeployment(user, project.id);
  const deploymentId = created.body.deployment.id;

  const cancelled = await apiFetch(`/api/deployments/${deploymentId}/cancel`, { method: 'POST', cookies: user.cookies });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.deployment.status, 'cancelled');

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.equal(claim.body.job, null, 'cancelled deployment should not produce work');
});

test('stop and restart flow through worker jobs', async () => {
  const project = await createProject(user, { name: 'Stop Start' });
  const { deploymentId } = await runDeployToReady(project.id);

  const stop = await apiFetch(`/api/deployments/${deploymentId}/stop`, { method: 'POST', cookies: user.cookies });
  assert.equal(stop.status, 200);
  assert.equal(stop.body.deployment.pendingAction, 'stopping');

  const stopClaim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.equal(stopClaim.body.payload.type, 'stop');
  await workerFetch(`/api/worker/v1/jobs/${stopClaim.body.payload.jobId}/status`, { method: 'POST', workerId, body: { status: 'stopped', workerId, simulated: true, executor: 'simulator' } });
  await workerFetch(`/api/worker/v1/jobs/${stopClaim.body.payload.jobId}/complete`, { method: 'POST', workerId, body: { status: 'done' } });

  const stopped = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: user.cookies });
  assert.equal(stopped.body.deployment.status, 'stopped');
  assert.equal(stopped.body.deployment.pendingAction, null);

  const restart = await apiFetch(`/api/deployments/${deploymentId}/restart`, { method: 'POST', cookies: user.cookies });
  assert.equal(restart.status, 200);
  const restartClaim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.equal(restartClaim.body.payload.type, 'restart');
  await workerFetch(`/api/worker/v1/jobs/${restartClaim.body.payload.jobId}/status`, {
    method: 'POST', workerId, body: { status: 'ready', workerId, simulated: true, executor: 'simulator', url: 'http://sim-stop-start.visabel.test', healthCheck: { status: 'healthy', code: 200 } },
  });
  await workerFetch(`/api/worker/v1/jobs/${restartClaim.body.payload.jobId}/complete`, { method: 'POST', workerId, body: { status: 'done' } });

  const back = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: user.cookies });
  assert.equal(back.body.deployment.status, 'ready');
});

test('redeploy creates a new deployment record', async () => {
  const project = await createProject(user, { name: 'Redeploy App' });
  await runDeployToReady(project.id);
  const redeploy = await apiFetch('/api/deployments/redeploy', { method: 'POST', cookies: user.cookies, body: { projectId: project.id } });
  assert.equal(redeploy.status, 201);
  assert.equal(redeploy.body.deployment.kind, 'redeploy');
  assert.equal(redeploy.body.deployment.status, 'queued');
  await apiFetch(`/api/deployments/${redeploy.body.deployment.id}/cancel`, { method: 'POST', cookies: user.cookies });
});

test('deployment actions are ownership-checked', async () => {
  const project = await createProject(user, { name: 'Ownership Deploy' });
  const created = await createDeployment(user, project.id);
  const deploymentId = created.body.deployment.id;
  for (const action of ['cancel', 'stop', 'restart']) {
    const res = await apiFetch(`/api/deployments/${deploymentId}/${action}`, { method: 'POST', cookies: other.cookies });
    assert.equal(res.status, 404, `${action} should be forbidden for non-owners`);
  }
  // Clean up so later tests claim their own jobs.
  await apiFetch(`/api/deployments/${deploymentId}/cancel`, { method: 'POST', cookies: user.cookies });
});

test('job state endpoint reports cancellation requests', async () => {
  const project = await createProject(user, { name: 'State Check' });
  const created = await createDeployment(user, project.id);
  const deploymentId = created.body.deployment.id;
  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  const jobId = claim.body.payload.jobId;
  const claimedDeploymentId = claim.body.payload.deploymentId;

  const beforeCancel = await workerFetch(`/api/worker/v1/jobs/${jobId}/state`, { method: 'GET', workerId });
  assert.equal(beforeCancel.body.cancelRequested, false);

  // Mark cancel without cancelling the job record (simulates a claimed job).
  await Deployment.findByIdAndUpdate(claimedDeploymentId, { $set: { cancelRequested: true } });

  const afterCancel = await workerFetch(`/api/worker/v1/jobs/${jobId}/state`, { method: 'GET', workerId });
  assert.equal(afterCancel.body.cancelRequested, true);

  // Clean up the claimed job so later tests can claim others.
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'cancelled', error: 'test cleanup' } });
});

test('dashboard overview aggregates real data', async () => {
  const res = await apiFetch('/api/dashboard/overview', { cookies: user.cookies });
  assert.equal(res.status, 200);
  assert.ok(res.body.stats.projects > 0);
  assert.ok(res.body.stats.deployments.total > 0);
  assert.ok(Array.isArray(res.body.recentDeployments));
  assert.ok(res.body.github);
  assert.ok(res.body.deploymentMode);
});
