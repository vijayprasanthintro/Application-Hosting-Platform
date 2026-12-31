const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient, workerFetch, baseUrl } = require('./helpers');
const Deployment = require('../src/models/Deployment');
const Job = require('../src/models/Job');
const Worker = require('../src/models/Worker');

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

// Tests share one DB (for the dashboard aggregate test). Drain leftover jobs/workers between
// tests so a queued job or a stale worker heartbeat from an earlier case cannot leak.
beforeEach(async () => {
  await Job.deleteMany({});
  await Worker.deleteMany({});
});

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
  assert.equal(claim.body.payload.deploymentId, deploymentId);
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
  assert.equal(claim.body.payload.deploymentId, deploymentId);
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
  assert.equal(fetched.body.deployment.url, null, 'simulated URLs must never be published');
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
  const project = await createProject(user, { name: 'Secret Logs', type: 'node' });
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

test('storage failure pauses the deployment, requeues the job and RCA reports disk space', async () => {
  const project = await createProject(user, { name: 'Low Disk App' });
  const created = await createDeployment(user, project.id);
  const deploymentId = created.body.deployment.id;

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body && claim.body.job, 'worker should claim the deploy job');
  const jobId = claim.body.payload.jobId;
  assert.equal(claim.body.payload.deploymentId, deploymentId);

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'building', simulated: false, executor: 'docker', workerId } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, {
    method: 'POST', workerId,
    body: {
      status: 'failed', simulated: false, executor: 'docker', workerId,
      error: { phase: 'clone', message: 'No space left on device', kind: 'DISK_SPACE_EXHAUSTED' },
    },
  });
  const complete = await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'failed', error: 'No space left on device' } });
  assert.equal(complete.status, 200);

  const Job = require('../src/models/Job');
  const pausedJob = await Job.findById(jobId);
  assert.equal(pausedJob.status, 'pending', 'storage failure must requeue instead of failing permanently');
  assert.equal(pausedJob.storageRetries, 1);

  const fetched = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: user.cookies });
  assert.equal(fetched.body.deployment.status, 'queued');
  assert.match(fetched.body.deployment.executionNote, /insufficient disk space/i);
  assert.ok(fetched.body.deployment.rootCauseAnalysis, 'RCA should be stored for the failed attempt');
  assert.match(fetched.body.deployment.rootCauseAnalysis.rootCause, /disk space/i);
  assert.doesNotMatch(fetched.body.deployment.rootCauseAnalysis.rootCause, /github|authentication/i);

  // Fast-forward the backoff: the paused job must become claimable again.
  await Job.findByIdAndUpdate(jobId, { $set: { nextRunAt: new Date(Date.now() - 1000) } });
  const reclaim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(reclaim.body && reclaim.body.job, 'paused job should be claimable after the backoff');
  assert.equal(String(reclaim.body.job._id), String(jobId));

  // Clean up so later tests have an empty queue.
  await apiFetch(`/api/deployments/${deploymentId}/cancel`, { method: 'POST', cookies: user.cookies });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'cancelled' } });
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

test('full-stack component status, service health and URLs persist for dashboard rendering', async () => {
  const project = await createProject(user, { name: 'Full Stack Components', type: 'mern' });
  const created = await createDeployment(user, project.id);
  const deploymentId = created.body.deployment.id;
  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body.job);
  const jobId = claim.body.payload.jobId;

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'building', workerId } });
  const components = {
    frontend: { status: 'ready', url: 'https://demo.example.com', publicUrl: 'https://demo.example.com', localUrl: 'http://127.0.0.1:41000', healthCheck: { status: 'healthy', code: 200 }, publicVerified: true },
    backend: { status: 'ready', url: 'https://demo.example.com', publicUrl: 'https://demo.example.com', localUrl: 'http://127.0.0.1:41001', healthCheck: { status: 'healthy', code: 200 }, publicVerified: true },
  };
  for(const [i,c] of Object.values(components).entries())Object.assign(c,{network:'a'.repeat(64),generation:'b'.repeat(16),containerRef:String(i).repeat(64)});
  const ready=()=>workerFetch('/api/worker/v1/jobs/'+jobId+'/status',{method:'POST',workerId,body:{status:'ready',components}});
  assert.equal((await ready()).status,400);
  Object.assign(components.frontend.healthCheck,{assetsVerified:true,spaVerified:true,proxyVerified:true});
  assert.equal((await ready()).status,400);
  components.frontend.healthCheck.authVerified=true;
  await workerFetch('/api/worker/v1/jobs/'+jobId+'/status', {
    method: 'POST', workerId,
    body: { status: 'ready', workerId, url: 'https://demo.example.com', components, healthCheck: { status: 'healthy', code: 200 } },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'done' } });

  const fetched = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: user.cookies });
  assert.equal(fetched.body.deployment.status, 'ready');
  assert.equal(fetched.body.deployment.url, 'https://demo.example.com');
  assert.deepEqual(fetched.body.deployment.components.frontend.healthCheck, components.frontend.healthCheck);
  assert.deepEqual(fetched.body.deployment.components.backend.healthCheck, components.backend.healthCheck);
  assert.equal(fetched.body.deployment.components.frontend.localUrl,undefined);
  assert.equal(fetched.body.deployment.publicVerified,true);
});

test('stop and restart flow through worker jobs', async () => {
  const project = await createProject(user, { name: 'Stop Start' });
  const { deploymentId } = await runDeployToReady(project.id);

  const components = {
    frontend: { status: 'ready', containerRef: `${deploymentId}-fe`, tunnelPid: 41001, url: 'https://demo.example.com' },
    backend: { status: 'ready', containerRef: `${deploymentId}-be`, tunnelPid: 41002, url: 'https://demo.example.com' },
  };
  await Deployment.findByIdAndUpdate(deploymentId, { $set: { components } });

  const stop = await apiFetch(`/api/deployments/${deploymentId}/stop`, { method: 'POST', cookies: user.cookies });
  assert.equal(stop.status, 200);
  assert.equal(stop.body.deployment.pendingAction, 'stopping');

  const stopClaim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(stopClaim.body.job, 'stop job should be claimable');
  assert.equal(stopClaim.body.payload.type, 'stop');
  assert.deepEqual(stopClaim.body.payload.target.components, components,
    'stop job must receive saved frontend/backend component metadata');
  await workerFetch(`/api/worker/v1/jobs/${stopClaim.body.payload.jobId}/status`, { method: 'POST', workerId, body: { status: 'stopped', workerId, simulated: true, executor: 'simulator' } });
  await workerFetch(`/api/worker/v1/jobs/${stopClaim.body.payload.jobId}/complete`, { method: 'POST', workerId, body: { status: 'done' } });

  const stopped = await apiFetch(`/api/deployments/${deploymentId}`, { cookies: user.cookies });
  assert.equal(stopped.body.deployment.status, 'stopped');
  assert.equal(stopped.body.deployment.pendingAction, null);

  const restart = await apiFetch(`/api/deployments/${deploymentId}/restart`, { method: 'POST', cookies: user.cookies });
  assert.equal(restart.status, 200);
  const restartClaim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(restartClaim.body.job, 'restart job should be claimable');
  assert.equal(restartClaim.body.payload.type, 'restart');
  assert.deepEqual(restartClaim.body.payload.target.components, components,
    'restart job must receive saved frontend/backend component metadata');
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

test('recovery requires the owner, positive consent, a failed parent and at most one child',async()=>{
  const p=await createProject();
  const id=(await createDeployment(user,p.id)).body.deployment.id;
  const recover=(client,confirm=true,target=id)=>apiFetch('/api/deployments/'+target+'/recover',{method:'POST',cookies:client.cookies,body:{confirm,action:'retry-current-config'}});
  assert.equal((await recover(user)).status,409);
  assert.equal((await apiFetch('/api/projects/'+p.id,{method:'DELETE',cookies:user.cookies})).status,409);
  const claim=await workerFetch('/api/worker/v1/jobs/pending',{method:'GET',workerId});
  const base='/api/worker/v1/jobs/'+claim.body.payload.jobId;
  const status=body=>workerFetch(base+'/status',{method:'POST',workerId,body});
  await status({status:'building'});
  const failed=await status({status:'failed',error:{phase:'build',message:'querySrv ECONNREFUSED _mongodb._tcp.example.test'}});
  assert.equal(failed.status,200);
  assert.equal((await recover(other)).status,404);
  assert.equal((await recover(user,false)).status,400);
  const results=await Promise.all([recover(user),recover(user)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  const child=results.find(r=>r.status===201).body.deployment;
  assert.equal(child.recoveryOf,id);
  const rerun=await workerFetch('/api/worker/v1/jobs/pending',{method:'GET',workerId});
  const retry=body=>workerFetch('/api/worker/v1/jobs/'+rerun.body.payload.jobId+'/status',{method:'POST',workerId,body});
  await retry({status:'building',simulated:true});
  assert.equal((await retry({status:'ready',simulated:true})).status,200);
  const original=(await apiFetch('/api/deployments/'+id,{cookies:user.cookies})).body;
  assert.equal(original.deployment.status,'failed');
  assert.match(original.deployment.rootCauseAnalysis.rootCause,/DNS SRV/);
  assert.deepEqual(original.recovery,{id:child.id,status:'ready',simulated:true});
  await Deployment.updateOne({_id:child.id},{$set:{status:'failed',recoveryDepth:2}});
  assert.equal((await recover(user,true,child.id)).status,409);
});

test('diagnostics use supported evidence and distinguish workspace from nginx',()=>{
  const {analyze}=require('../src/services/rootCauseAnalyzer');
  const result=analyze({message:'API proxy verification failed at src/main.js:37:1'});
  assert.equal(result.file,'src/main.js');
  assert.equal(result.line,37);
  assert.equal(result.assessment,'probable');
  assert.match(analyze({message:'Workspace available\nnginx: mkdir() "/var/cache/nginx/client_temp" failed (13: Permission denied)'}).rootCause,/nginx/i);
  assert.equal(analyze({message:'Unknown failure'}).file,undefined);
});

test('worker log retry is deduplicated and URI userinfo and structured secrets are redacted',async()=>{
  const p=await createProject();
  const id=(await createDeployment(user,p.id)).body.deployment.id;
  const claim=await workerFetch('/api/worker/v1/jobs/pending',{method:'GET',workerId});
  const base='/api/worker/v1/jobs/'+claim.body.payload.jobId;
  const body={batchId:require('crypto').randomUUID(),lines:[{line:'mongodb://app:fixture@invalid {"api_key":"private-string"}'}]};
  for(let i=0;i<2;i++)assert.equal((await workerFetch(base+'/logs',{method:'POST',workerId,body})).body.stored,1);
  const logs=(await apiFetch('/api/deployments/'+id+'/logs',{cookies:user.cookies})).body.lines;
  assert.equal(logs.length,1);assert.doesNotMatch(logs[0].line,/fixture|private-string/);
});

test('root workspace and protected route persist across the worker contract',async()=>{
  const p=await createProject(user,{type:'mern',workspaceRoot:'.',frontend:{enabled:true,rootDir:'web'},backend:{enabled:true,rootDir:'api',healthCheckPath:'/api/status',authCheckPath:'/api/account'}});
  await createDeployment(user,p.id);
  const {config}=(await workerFetch('/api/worker/v1/jobs/pending',{method:'GET',workerId})).body.payload;
  assert.equal(config.workspaceRoot,'.');assert.equal(config.backend.authCheckPath,'/api/account');
  assert.equal(config.backend.healthCheckPath,'/api/status');assert.equal(config.frontend.rootDir,'web');
});

test('nested deployment creation uses the owned URL project and rejects malformed ids',async()=>{
  const p=await createProject();
  const path='/api/projects/'+p.id+'/deployments';
  const created=await apiFetch(path,{cookies:user.cookies,method:'POST',body:{}});
  assert.equal(created.status,201);assert.equal(created.body.deployment.projectId,p.id);
  assert.equal((await apiFetch(path,{cookies:other.cookies,method:'POST',body:{}})).status,404);
  assert.equal((await createDeployment(user,{bad:true})).status,400);
});
