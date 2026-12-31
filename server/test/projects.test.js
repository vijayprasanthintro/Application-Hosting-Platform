const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient } = require('./helpers');

let owner;
let other;

before(async () => {
  await startTestServer();
  await resetDatabase();
  owner = await createUserClient({ email: 'owner@visabel.test' });
  other = await createUserClient({ email: 'other@visabel.test' });
});
after(async () => { await stopTestServer(); });

async function createProject(client, body) {
  return apiFetch('/api/projects', { method: 'POST', cookies: client.cookies, body });
}

test('project creation validates input', async () => {
  const missingName = await createProject(owner, { type: 'static' });
  assert.equal(missingName.status, 400);

  const badRepo = await createProject(owner, { name: 'Bad Repo', type: 'react', repoUrl: 'https://evil.example.com/x/y' });
  assert.equal(badRepo.status, 400);
  assert.ok(badRepo.body.error.details.some((d) => d.field === 'repoUrl'));
});

test('project lifecycle: create, list, get, update, delete', async () => {
  const created = await createProject(owner, {
    name: 'Landing Site',
    description: 'Static marketing site',
    type: 'static',
    repoUrl: 'https://github.com/visabel/demo-site',
    branch: 'main',
  });
  assert.equal(created.status, 201);
  const projectId = created.body.project.id;
  assert.equal(created.body.project.repoUrl, 'https://github.com/visabel/demo-site.git');
  assert.equal(created.body.project.frontend.enabled, true);

  const list = await apiFetch('/api/projects', { cookies: owner.cookies });
  assert.equal(list.status, 200);
  assert.ok(list.body.projects.some((p) => p.id === projectId));

  const search = await apiFetch('/api/projects?q=Landing', { cookies: owner.cookies });
  assert.equal(search.body.projects.length, 1);

  const updated = await apiFetch(`/api/projects/${projectId}`, {
    method: 'PATCH', cookies: owner.cookies,
    body: { description: 'Updated description', branch: 'develop', backend: { enabled: true, startCommand: 'npm start', port: 8080 } },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.project.branch, 'develop');
  assert.equal(updated.body.project.backend.port, 8080);

  const removed = await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE', cookies: owner.cookies });
  assert.equal(removed.status, 200);

  const gone = await apiFetch(`/api/projects/${projectId}`, { cookies: owner.cookies });
  assert.equal(gone.status, 404);
});

test('users cannot access projects they do not own', async () => {
  const created = await createProject(owner, { name: 'Private Project', type: 'node', repoUrl: 'https://github.com/visabel/api-demo' });
  const projectId = created.body.project.id;

  const asOther = await apiFetch(`/api/projects/${projectId}`, { cookies: other.cookies });
  assert.equal(asOther.status, 404);

  const patchAsOther = await apiFetch(`/api/projects/${projectId}`, { method: 'PATCH', cookies: other.cookies, body: { description: 'hacked' } });
  assert.equal(patchAsOther.status, 404);

  const deleteAsOther = await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE', cookies: other.cookies });
  assert.equal(deleteAsOther.status, 404);
});

test('duplicate project names are rejected per user', async () => {
  await createProject(owner, { name: 'Unique Name', type: 'static' });
  const dupe = await createProject(owner, { name: 'Unique Name', type: 'static' });
  assert.equal(dupe.status, 409);
});

test('environment variables are stored encrypted and masked', async () => {
  const created = await createProject(owner, { name: 'Env Project', type: 'node', repoUrl: 'https://github.com/visabel/env-demo' });
  const projectId = created.body.project.id;

  const added = await apiFetch(`/api/projects/${projectId}/env`, {
    method: 'POST', cookies: owner.cookies,
    body: { name: 'API_SECRET', value: 'super-secret-value-123', scope: 'backend' },
  });
  assert.equal(added.status, 201);
  const entry = added.body.env.find((v) => v.name === 'API_SECRET');
  assert.ok(entry);
  assert.equal(entry.value, null);
  assert.equal(entry.valueMasked, '••••••••');
  const raw = JSON.stringify(added.body);
  assert.ok(!raw.includes('super-secret-value-123'), 'plaintext secret must never be returned');
  assert.ok(!raw.includes('valueCipher'), 'cipher text must never be returned');

  const dupe = await apiFetch(`/api/projects/${projectId}/env`, {
    method: 'POST', cookies: owner.cookies, body: { name: 'API_SECRET', value: 'x', scope: 'backend' },
  });
  assert.equal(dupe.status, 409);

  const invalidName = await apiFetch(`/api/projects/${projectId}/env`, {
    method: 'POST', cookies: owner.cookies, body: { name: '1-BAD-NAME', value: 'x' },
  });
  assert.equal(invalidName.status, 400);

  const publicVar = await apiFetch(`/api/projects/${projectId}/env`, {
    method: 'POST', cookies: owner.cookies, body: { name: 'VITE_API_URL', value: 'https://api.example.com', scope: 'frontend', isSecret: false },
  });
  assert.equal(publicVar.status, 201);
  const publicEntry = publicVar.body.env.find((v) => v.name === 'VITE_API_URL');
  assert.equal(publicEntry.value, 'https://api.example.com');
  assert.ok(publicEntry.bundledWarning, 'frontend-bundled variables should carry a warning');

  const updated = await apiFetch(`/api/projects/${projectId}/env/${entry.id}`, {
    method: 'PATCH', cookies: owner.cookies, body: { value: 'rotated-secret-456' },
  });
  assert.equal(updated.status, 200);

  const removed = await apiFetch(`/api/projects/${projectId}/env/${entry.id}`, { method: 'DELETE', cookies: owner.cookies });
  assert.equal(removed.status, 200);
  assert.ok(!removed.body.env.some((v) => v.name === 'API_SECRET'));

  const listRes = await apiFetch(`/api/projects/${projectId}`, { cookies: owner.cookies });
  assert.ok(!JSON.stringify(listRes.body).includes('rotated-secret-456'));
});

test('environment variables of other users are protected', async () => {
  const created = await createProject(owner, { name: 'Locked Env', type: 'static' });
  const projectId = created.body.project.id;
  const added = await apiFetch(`/api/projects/${projectId}/env`, {
    method: 'POST', cookies: owner.cookies, body: { name: 'TOKEN', value: 'hunter2secret' },
  });
  const envId = added.body.env[0].id;

  const steal = await apiFetch(`/api/projects/${projectId}/env/${envId}`, { cookies: other.cookies });
  assert.equal(steal.status, 404);
  const deleteOther = await apiFetch(`/api/projects/${projectId}/env/${envId}`, { method: 'DELETE', cookies: other.cookies });
  assert.equal(deleteOther.status, 404);
});

test('bulk environment variable import adds, updates and rejects entries', async () => {
  const created = await createProject(owner, { name: 'Bulk Env Project', type: 'mern' });
  const projectId = created.body.project.id;

  const first = await apiFetch(`/api/projects/${projectId}/env/bulk`, {
    method: 'POST', cookies: owner.cookies,
    body: {
      variables: [
        { name: 'MONGODB_URI', value: 'mongodb://localhost:27017/app' },
        { name: 'JWT_SECRET', value: 'bulk-secret-value' },
        { name: 'NODE_ENV', value: 'production', isSecret: false },
      ],
      defaultScope: 'backend',
      isSecret: true,
    },
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.added, 3);
  assert.equal(first.body.updated, 0);
  assert.equal(first.body.rejected.length, 0);
  const raw = JSON.stringify(first.body);
  assert.ok(!raw.includes('bulk-secret-value'), 'bulk response must never include plaintext secrets');
  assert.ok(!raw.includes('valueCipher'), 'bulk response must never include cipher text');
  assert.ok(first.body.env.some((v) => v.name === 'MONGODB_URI' && v.scope === 'backend'));

  const second = await apiFetch(`/api/projects/${projectId}/env/bulk`, {
    method: 'POST', cookies: owner.cookies,
    body: {
      variables: [
        { name: 'MONGODB_URI', value: 'mongodb://changed/app' },
        { name: '1-BAD-NAME', value: 'x' },
        { name: 'OK_ONE', value: 'y', scope: 'frontend' },
      ],
      defaultScope: 'backend',
    },
  });
  assert.equal(second.status, 200);
  assert.equal(second.body.updated, 1);
  assert.equal(second.body.added, 1);
  assert.equal(second.body.rejected.length, 1);
  assert.equal(second.body.rejected[0].name, '1-BAD-NAME');

  const empty = await apiFetch(`/api/projects/${projectId}/env/bulk`, {
    method: 'POST', cookies: owner.cookies, body: { variables: [] },
  });
  assert.equal(empty.status, 400);

  const otherUser = await apiFetch(`/api/projects/${projectId}/env/bulk`, {
    method: 'POST', cookies: other.cookies, body: { variables: [{ name: 'HACK', value: 'x' }] },
  });
  assert.equal(otherUser.status, 404);
});
