const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, stopTestServer, resetDatabase, apiFetch, createUserClient } = require('./helpers');
const User = require('../src/models/User');
const githubService = require('../src/services/githubService');

let client;
let receivedOptions = null;
const originalListRepositories = githubService.listRepositories;

before(async () => {
  await startTestServer();
  await resetDatabase();
  client = await createUserClient({ email: 'github-pagination@visabel.test' });
  await User.findByIdAndUpdate(client.user.id, {
    $set: { 'github.connected': true, 'github.tokenCipher': githubService.encryptToken('test-token'), 'github.method': 'pat' },
  });
  githubService.listRepositories = async (_token, options) => {
    receivedOptions = options;
    return Array.from({ length: options.perPage }, (_, i) => ({ id: i + 1, fullName: `owner/repo-${i}` }));
  };
});
after(async () => { githubService.listRepositories = originalListRepositories; await stopTestServer(); });

test('GitHub repository pagination honors perPage and accurately reports more pages', async () => {
  const res = await apiFetch('/api/github/repos?page=2&perPage=50', { cookies: client.cookies });
  assert.equal(res.status, 200);
  assert.deepEqual(receivedOptions, { page: 2, perPage: 50 });
  assert.equal(res.body.repositories.length, 50);
  assert.equal(res.body.page, 2);
  assert.equal(res.body.hasMore, true);
});
