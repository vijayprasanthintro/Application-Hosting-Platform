const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient, workerFetch } = require('./helpers');
const User = require('../src/models/User');
const envCipher = require('../src/services/envCipher');

const PAT = 'ghp_pat_test_token_0123456789abcdef';
const PAT_SUFFIX = PAT.slice(-4);
const workerId = `worker-pat-${Date.now()}`;

const realFetch = global.fetch;
let githubMock = null;

function mockGithubApi(handler) {
  githubMock = handler;
  global.fetch = async (url, options) => {
    const target = String(url);
    if (target.startsWith('https://api.github.com/')) {
      return githubMock(target, options);
    }
    return realFetch(url, options);
  };
}

function githubJson(status, body, headers = {}) {
  return new Promise((resolve) => {
    const res = new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
    resolve(res);
  });
}

before(async () => {
  await startTestServer();
  await resetDatabase();
});
after(async () => {
  global.fetch = realFetch;
  await stopTestServer();
});
beforeEach(() => { githubMock = null; });

test('connect PAT: validates, stores encrypted, never returns the token', async () => {
  const client = await createUserClient({ email: 'pat@visabel.test' });
  mockGithubApi(() => githubJson(200, { login: 'pat-user', id: 42, avatar_url: 'https://avatar' }, { 'x-oauth-scopes': 'repo,read:user' }));

  const res = await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.github.connected, true);
  assert.equal(res.body.github.method, 'pat');
  assert.equal(res.body.github.login, 'pat-user');
  assert.equal(res.body.github.tokenSuffix, PAT_SUFFIX);
  assert.ok(!JSON.stringify(res.body).includes(PAT), 'token must never appear in the response');

  const stored = await User.findOne({ email: 'pat@visabel.test' }).select('+github.tokenCipher');
  assert.ok(stored.github.tokenCipher, 'tokenCipher must be stored');
  assert.notEqual(stored.github.tokenCipher, PAT, 'token must not be stored in plaintext');
  assert.equal(envCipher.decrypt(stored.github.tokenCipher), PAT);
  assert.equal(stored.github.method, 'pat');
});

test('connect PAT: invalid token is rejected and nothing is stored', async () => {
  const client = await createUserClient({ email: 'badpat@visabel.test' });
  mockGithubApi(() => githubJson(401, { message: 'Bad credentials' }));

  const res = await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: 'ghp_invalid_token_value_123' } });
  assert.equal(res.status, 400);
  assert.ok(!JSON.stringify(res.body).includes('ghp_invalid'));

  const stored = await User.findOne({ email: 'badpat@visabel.test' }).select('+github.tokenCipher');
  assert.ok(!stored.github.connected);
  assert.ok(!stored.github.tokenCipher);
});

test('connect PAT: works without the OAuth app configured', async () => {
  const client = await createUserClient({ email: 'nooauth@visabel.test' });
  mockGithubApi((url) => {
    if (url.endsWith('/user')) return githubJson(200, { login: 'solo-pat', id: 7 }, { 'x-oauth-scopes': 'repo' });
    if (url.includes('/user/repos')) return githubJson(200, []);
    return githubJson(404, {});
  });

  // PAT endpoints never consult the OAuth app config — connect works either way.
  const status = await apiFetch('/api/github/status', { cookies: client.cookies });
  assert.equal(typeof status.body.configured, 'boolean');

  const res = await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });
  assert.equal(res.status, 200);

  // PAT credential also unlocks repository listing without OAuth config.
  const repos = await apiFetch('/api/github/repos', { cookies: client.cookies });
  assert.equal(repos.status, 200);
  assert.deepEqual(repos.body.repositories, []);
});

test('PAT credentials are isolated per user', async () => {
  const owner = await createUserClient({ email: 'owner@visabel.test' });
  const stranger = await createUserClient({ email: 'stranger@visabel.test' });
  mockGithubApi(() => githubJson(200, { login: 'owner-gh', id: 9 }, { 'x-oauth-scopes': 'repo' }));

  await apiFetch('/api/github/token', { method: 'POST', cookies: owner.cookies, body: { token: PAT } });

  const ownerStatus = await apiFetch('/api/github/status', { cookies: owner.cookies });
  assert.equal(ownerStatus.body.connected, true);
  const strangerStatus = await apiFetch('/api/github/status', { cookies: stranger.cookies });
  assert.equal(strangerStatus.body.connected, false, 'other users must not see the credential');

  const strangerRepos = await apiFetch('/api/github/repos', { cookies: stranger.cookies });
  assert.equal(strangerRepos.status, 400);
  assert.equal(strangerRepos.body.error.code, 'GITHUB_NOT_CONNECTED');
});

test('test endpoint validates supplied and stored tokens without exposing them', async () => {
  const client = await createUserClient({ email: 'testtok@visabel.test' });
  mockGithubApi(() => githubJson(200, { login: 'tester', id: 3 }, { 'x-oauth-scopes': 'repo' }));

  const supplied = await apiFetch('/api/github/token/test', { method: 'POST', cookies: client.cookies, body: { token: PAT } });
  assert.equal(supplied.status, 200);
  assert.equal(supplied.body.ok, true);
  assert.equal(supplied.body.login, 'tester');
  assert.equal(supplied.body.stored, false);
  assert.ok(!JSON.stringify(supplied.body).includes(PAT));

  await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });
  const stored = await apiFetch('/api/github/token/test', { method: 'POST', cookies: client.cookies, body: {} });
  assert.equal(stored.body.ok, true);
  assert.equal(stored.body.stored, true);
});

test('disconnect clears the stored credential completely', async () => {
  const client = await createUserClient({ email: 'disc@visabel.test' });
  mockGithubApi(() => githubJson(200, { login: 'disc-user', id: 5 }, { 'x-oauth-scopes': 'repo' }));
  await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });

  const res = await apiFetch('/api/github/disconnect', { method: 'DELETE', cookies: client.cookies });
  assert.equal(res.status, 200);
  assert.equal(res.body.connected, false);
  assert.equal(res.body.method, null);
  assert.equal(res.body.tokenSuffix, null);

  const stored = await User.findOne({ email: 'disc@visabel.test' }).select('+github.tokenCipher');
  assert.ok(!stored.github.tokenCipher);
});

test('a definitively rejected stored token is dropped from the deploy payload with a warning', async () => {
  const client = await createUserClient({ email: 'stale@visabel.test' });
  mockGithubApi(() => githubJson(200, { login: 'stale-user', id: 21 }, { 'x-oauth-scopes': 'repo' }));
  await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });

  // The token is later revoked/expired — GitHub now rejects it.
  mockGithubApi(() => githubJson(401, { message: 'Bad credentials' }));

  const projectRes = await apiFetch('/api/projects', {
    method: 'POST', cookies: client.cookies,
    body: { name: 'Stale Token Deploy', type: 'react', repoUrl: 'https://github.com/acme/public-repo' },
  });
  assert.equal(projectRes.status, 201);
  await apiFetch('/api/deployments', { method: 'POST', cookies: client.cookies, body: { projectId: projectRes.body.project.id } });

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body && claim.body.job);
  assert.equal(claim.body.payload.source.githubToken, null, 'rejected token must not reach the worker');
  assert.equal(claim.body.payload.source.authenticated, false);
  assert.ok(claim.body.payload.source.credentialWarning, 'worker should be told why auth is missing');
  assert.match(claim.body.payload.source.credentialWarning, /rejected by GitHub/i);
  assert.deepEqual(claim.body.payload.source.authDiagnostic, {
    credentialFound: true,
    tokenValidation: 'failed',
    repositoryAccess: 'not_applicable',
    cloneAuthMethod: 'none',
  });
  assert.ok(!JSON.stringify(claim.body.payload.source.authDiagnostic).includes(PAT), 'diagnostic must never contain token material');

  await workerFetch(`/api/worker/v1/jobs/${claim.body.payload.jobId}/complete`, { method: 'POST', workerId, body: { status: 'cancelled', error: 'test cleanup' } });
});

test('a valid token without repository access keeps the token but flags the diagnostic', async () => {
  const client = await createUserClient({ email: 'norepo@visabel.test' });
  mockGithubApi((url) => {
    if (url.endsWith('/user')) return githubJson(200, { login: 'norepo-user', id: 31 }, { 'x-oauth-scopes': 'repo' });
    if (url.includes('/repos/')) return githubJson(404, { message: 'Not Found' });
    return githubJson(404, {});
  });
  await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });

  const projectRes = await apiFetch('/api/projects', {
    method: 'POST', cookies: client.cookies,
    body: { name: 'No Repo Access', type: 'react', repoUrl: 'https://github.com/acme/secret-repo' },
  });
  assert.equal(projectRes.status, 201);
  await apiFetch('/api/deployments', { method: 'POST', cookies: client.cookies, body: { projectId: projectRes.body.project.id } });

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body && claim.body.job);
  assert.equal(claim.body.payload.source.githubToken, PAT, 'token is still passed — clone decides');
  assert.equal(claim.body.payload.source.authDiagnostic.tokenValidation, 'success');
  assert.equal(claim.body.payload.source.authDiagnostic.repositoryAccess, 'failed');
  assert.match(claim.body.payload.source.credentialWarning, /no access/i);

  await workerFetch(`/api/worker/v1/jobs/${claim.body.payload.jobId}/complete`, { method: 'POST', workerId, body: { status: 'cancelled', error: 'test cleanup' } });
});

test('PAT flows to the worker payload and is redacted from deployment logs', async () => {
  const client = await createUserClient({ email: 'deploypat@visabel.test' });
  mockGithubApi((url) => {
    if (url.endsWith('/user')) return githubJson(200, { login: 'deploy-pat', id: 11 }, { 'x-oauth-scopes': 'repo' });
    if (url.includes('/repos/')) return githubJson(200, { full_name: 'acme/private-repo', private: true, permissions: { pull: true } });
    return githubJson(404, {});
  });
  await apiFetch('/api/github/token', { method: 'POST', cookies: client.cookies, body: { token: PAT } });

  const projectRes = await apiFetch('/api/projects', {
    method: 'POST', cookies: client.cookies,
    body: { name: 'PAT Deploy', type: 'react', repoUrl: 'https://github.com/acme/private-repo' },
  });
  assert.equal(projectRes.status, 201);

  const created = await apiFetch('/api/deployments', { method: 'POST', cookies: client.cookies, body: { projectId: projectRes.body.project.id } });
  assert.equal(created.status, 201);
  const deploymentId = created.body.deployment.id;

  const claim = await workerFetch('/api/worker/v1/jobs/pending', { method: 'GET', workerId });
  assert.ok(claim.body && claim.body.job);
  const jobId = claim.body.payload.jobId;
  assert.equal(claim.body.payload.source.githubToken, PAT, 'worker must receive the decrypted PAT for cloning');
  assert.deepEqual(claim.body.payload.source.authDiagnostic, {
    credentialFound: true,
    tokenValidation: 'success',
    repositoryAccess: 'success',
    cloneAuthMethod: 'bearer_with_basic_fallback',
  });

  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'building', simulated: true, executor: 'simulator', workerId } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/logs`, {
    method: 'POST', workerId,
    body: { lines: [
      { stream: 'stderr', line: `fatal: could not read Password for 'https://x-access-token:${PAT}@github.com': ` },
      { stream: 'stdout', line: 'clone attempt finished' },
    ] },
  });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/status`, { method: 'POST', workerId, body: { status: 'failed', simulated: true, executor: 'simulator', workerId, error: { phase: 'clone', message: 'auth failed' } } });
  await workerFetch(`/api/worker/v1/jobs/${jobId}/complete`, { method: 'POST', workerId, body: { status: 'failed', error: 'auth failed' } });

  const logs = await apiFetch(`/api/deployments/${deploymentId}/logs`, { cookies: client.cookies });
  const text = logs.body.lines.map((l) => l.line).join('\n');
  assert.ok(!text.includes(PAT), 'PAT must be redacted from stored deployment logs');
});
