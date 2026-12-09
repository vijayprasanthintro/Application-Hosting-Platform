const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient, workerFetch } = require('./helpers');

let user;
const workerId = `worker-rca-${Date.now()}`;

before(async () => {
  await startTestServer();
  await resetDatabase();
  user = await createUserClient({ email: 'rca@visabel.test' });
});
after(async () => { await stopTestServer(); });

async function createProject(name) {
  const res = await apiFetch('/api/projects', {
    method: 'POST',
    cookies: user.cookies,
    body: { name, type: 'react', repoUrl: 'https://github.com/visabel/rca-demo' },
  });
  assert.equal(res.status, 201);
  return res.body.project;
}

async function createDeployment(projectId) {
  const res = await apiFetch('/api/deployments', { method: 'POST', cookies: user.cookies, body: { projectId } });
  assert.equal(res.status, 201);
  return res.body.deployment;
}

async function claimDeployJob(expectedDeploymentId) {
  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body && claim.body.job, 'worker should claim a deploy job');
  assert.equal(claim.body.payload.type, 'deploy');
  assert.equal(claim.body.payload.deploymentId, expectedDeploymentId);
  return claim.body.payload.jobId;
}

test('failed deployment gets stored RCA and returns it through the deployment API', async () => {
  const project = await createProject('RCA Failure App');
  const env = await apiFetch(`/api/projects/${project.id}/env`, {
    method: 'POST',
    cookies: user.cookies,
    body: { name: 'API_SECRET', value: 'super-secret-value-123', scope: 'both' },
  });
  assert.equal(env.status, 201);

  const deployment = await createDeployment(project.id);
  const jobId = await claimDeployJob(deployment.id);

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: { status: 'building', simulated: true, executor: 'simulator', workerId },
  });
  const logs = await workerFetch(`/api/worker/v1/jobs/${jobId}/logs`, {
    method: 'POST', workerId,
    body: { lines: [
      { stream: 'stdout', line: 'npm install' },
      { stream: 'stderr', line: 'npm ERR! code ERESOLVE while using API_SECRET=super-secret-value-123' },
      { stream: 'stderr', line: 'npm ERR! While resolving: demo-app@1.0.0' },
      { stream: 'stderr', line: 'Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz123456' },
    ] },
  });
  assert.equal(logs.status, 200);

  const failed = await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: {
      status: 'failed', simulated: true, executor: 'simulator', workerId,
      error: { phase: 'build', message: 'npm ERR! code ERESOLVE' },
    },
  });
  assert.equal(failed.status, 200);
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, {
    method: 'POST', workerId, body: { status: 'failed', error: 'npm ERR! code ERESOLVE' },
  });

  const fetched = await apiFetch(`/api/deployments/${deployment.id}`, { cookies: user.cookies });
  assert.equal(fetched.status, 200);
  const view = fetched.body.deployment;

  // Stage 1 fields are preserved exactly as reported.
  assert.equal(view.status, 'failed');
  assert.equal(view.error.message, 'npm ERR! code ERESOLVE');
  assert.equal(view.error.phase, 'build');
  assert.equal(view.error.category, 'dependency_install');
  assert.ok(view.error.explanation);

  // Stage 2 analysis is stored and exposed without changing the API shape.
  assert.ok(view.rootCauseAnalysis, 'RCA must be present for a failed deployment');
  assert.equal(view.rootCauseAnalysis.analysisStatus, 'completed');
  assert.ok(view.rootCauseAnalysis.confidence > 0);
  assert.match(view.rootCauseAnalysis.rootCause, /peer dependency|dependency/i);
  assert.match(view.rootCauseAnalysis.suggestedFix, /peer dependency|dependency|version/i);
  assert.ok(view.rootCauseAnalysis.evidence.length > 0);
  assert.equal(view.rootCauseAnalysis.category, 'dependency_install');
  assert.equal(view.rootCauseAnalysis.phase, 'build');
  assert.ok(view.rootCauseAnalysis.analyzedAt);

  // No secret from the error, logs or environment may leak through the RCA payload.
  const serialized = JSON.stringify(fetched.body);
  assert.ok(!serialized.includes('super-secret-value-123'));
  assert.ok(!serialized.includes('ghp_abcdefghijklmnopqrstuvwxyz123456'));

  // The original log history is preserved (and still redacted).
  const storedLogs = await apiFetch(`/api/deployments/${deployment.id}/logs`, { cookies: user.cookies });
  const text = storedLogs.body.lines.map((line) => line.line).join('\n');
  assert.match(text, /npm install/);
  assert.match(text, /ERESOLVE/);
  assert.ok(!text.includes('super-secret-value-123'));
});

test('successful deployments do not run root cause analysis', async () => {
  const project = await createProject('RCA Success App');
  const deployment = await createDeployment(project.id);
  const jobId = await claimDeployJob(deployment.id);

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: { status: 'building', simulated: true, executor: 'simulator', workerId },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: { status: 'ready', simulated: true, executor: 'simulator', workerId, url: 'http://sim-rca.visabel.test', healthCheck: { status: 'healthy', code: 200 } },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, {
    method: 'POST', workerId, body: { status: 'done' },
  });

  const fetched = await apiFetch(`/api/deployments/${deployment.id}`, { cookies: user.cookies });
  assert.equal(fetched.body.deployment.status, 'ready');
  assert.equal(fetched.body.deployment.rootCauseAnalysis, null);
});
