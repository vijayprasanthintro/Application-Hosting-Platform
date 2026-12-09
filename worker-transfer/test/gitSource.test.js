const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { githubAuthEnv, authHeaderValue, classifyCloneError, cloneRepository, CLONE_ERROR_KINDS } = require('../src/services/gitSource');

test('githubAuthEnv always disables interactive prompts, even without a token', () => {
  for (const env of [githubAuthEnv(null), githubAuthEnv(''), githubAuthEnv('tok')]) {
    assert.equal(env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(env.GIT_ASKPASS, 'echo');
    assert.equal(env.GCM_INTERACTIVE, 'Never');
    assert.equal(env.GIT_CONFIG_KEY_0, 'credential.helper');
    assert.equal(env.GIT_CONFIG_VALUE_0, '');
  }
});

test('githubAuthEnv only sends the Authorization header when a token exists', () => {
  const anon = githubAuthEnv(null);
  assert.equal(anon.GIT_CONFIG_COUNT, '1');
  assert.equal(anon.GIT_CONFIG_VALUE_1, undefined);
  const authed = githubAuthEnv('secret-token-123');
  assert.equal(authed.GIT_CONFIG_COUNT, '2');
  assert.equal(authed.GIT_CONFIG_KEY_1, 'http.https://github.com/.extraheader');
  assert.match(authed.GIT_CONFIG_VALUE_1, /AUTHORIZATION: Bearer secret-token-123/);
});

test('githubAuthEnv supports the Basic x-access-token scheme for classic PATs', () => {
  const env = githubAuthEnv('ghp_secretpat123', 'basic');
  const expected = `AUTHORIZATION: Basic ${Buffer.from('x-access-token:ghp_secretpat123').toString('base64')}`;
  assert.equal(env.GIT_CONFIG_VALUE_1, expected);
  assert.ok(!env.GIT_CONFIG_VALUE_1.includes('ghp_secretpat123'), 'raw token must not appear in the header value');
});

test('authHeaderValue never embeds the raw token in Basic mode', () => {
  const basic = authHeaderValue('tok_abc', 'basic');
  assert.match(basic, /^AUTHORIZATION: Basic [A-Za-z0-9+/=]+$/);
  assert.ok(!basic.includes('tok_abc'));
  const bearer = authHeaderValue('tok_abc', 'bearer');
  assert.equal(bearer, 'AUTHORIZATION: Bearer tok_abc');
});

test('classifyCloneError detects invalid credentials', () => {
  assert.equal(classifyCloneError('remote: Invalid username or password.\nfatal: Authentication failed'), CLONE_ERROR_KINDS.AUTH);
  assert.equal(classifyCloneError('fatal: could not read Username'), CLONE_ERROR_KINDS.AUTH);
});

test('classifyCloneError detects repository not found', () => {
  assert.equal(classifyCloneError('remote: Repository not found.'), CLONE_ERROR_KINDS.NOT_FOUND);
});

test('classifyCloneError detects permission denied', () => {
  assert.equal(classifyCloneError('remote: Permission to acme/api.git denied to octocat.'), CLONE_ERROR_KINDS.PERMISSION);
});

test('classifyCloneError detects network failures', () => {
  assert.equal(classifyCloneError('fatal: unable to access: Could not resolve host: github.com'), CLONE_ERROR_KINDS.NETWORK);
});

test('classifyCloneError detects clone timeouts', () => {
  assert.equal(classifyCloneError('Git clone failed (unknown): git timed out after 300s'), CLONE_ERROR_KINDS.TIMEOUT);
  assert.equal(classifyCloneError('fatal: operation timed out'), CLONE_ERROR_KINDS.TIMEOUT);
});

test('classifyCloneError returns unknown for unrecognised output', () => {
  assert.equal(classifyCloneError('something odd happened'), 'unknown');
});

function fakeRun(calls, { failCloneWith } = {}) {
  return async (cmd, args, opts) => {
    calls.push({ args, env: opts && opts.env });
    if (args[0] === 'clone' && failCloneWith) {
      const err = new Error(failCloneWith);
      throw err;
    }
    if (args.includes('rev-parse')) return { stdout: 'abc123\n', stderr: '' };
    if (args.includes('log')) return { stdout: 'msg\n', stderr: '' };
    return { stdout: '', stderr: '' };
  };
}

function tempDest() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'visabel-clone-')), 'repo');
}

test('regression: public repo with an invalid stored token clones anonymously', async () => {
  const calls = [];
  const logs = [];
  const result = await cloneRepository({
    repoUrl: 'https://github.com/vijayprasanthintro/Portfolio.git',
    branch: 'main',
    token: 'ghp_definitely_invalid_token',
    destDir: tempDest(),
    onLog: (s, l) => logs.push(l),
    _probe: async () => 'public',
    _run: fakeRun(calls),
  });
  const cloneCall = calls.find((c) => c.args[0] === 'clone');
  assert.ok(cloneCall, 'clone must run');
  assert.equal(cloneCall.env.GIT_CONFIG_COUNT, '1', 'no Authorization header may be sent for a public repo');
  assert.equal(cloneCall.env.GIT_CONFIG_VALUE_1, undefined);
  assert.ok(!Object.values(cloneCall.env).some((v) => String(v).includes('ghp_definitely_invalid')), 'token must not reach git env');
  assert.ok(logs.some((l) => /publicly accessible/i.test(l)), 'worker log should record the anonymous decision');
  assert.equal(result.commit.sha, 'abc123');
});

test('private repo keeps token auth with Bearer then Basic fallback', async () => {
  const calls = [];
  let cloneAttempts = 0;
  const run = async (cmd, args, opts) => {
    calls.push({ args, env: opts && opts.env });
    if (args[0] === 'clone') {
      cloneAttempts += 1;
      if (cloneAttempts === 1) throw new Error('remote: Invalid credentials\nfatal: Authentication failed');
      return { stdout: '', stderr: '' };
    }
    if (args.includes('rev-parse')) return { stdout: 'abc123\n', stderr: '' };
    return { stdout: 'msg\n', stderr: '' };
  };
  await cloneRepository({
    repoUrl: 'https://github.com/acme/private-repo.git',
    branch: 'main',
    token: 'ghp_valid_but_bearer_rejected',
    destDir: tempDest(),
    onLog: () => {},
    _probe: async () => 'private_or_missing',
    _run: run,
  });
  const cloneCalls = calls.filter((c) => c.args[0] === 'clone');
  assert.equal(cloneCalls.length, 2, 'Bearer failure must retry with Basic');
  assert.match(cloneCalls[0].env.GIT_CONFIG_VALUE_1, /Bearer ghp_valid_but_bearer_rejected/);
  assert.match(cloneCalls[1].env.GIT_CONFIG_VALUE_1, /^AUTHORIZATION: Basic /);
  assert.ok(!cloneCalls[1].env.GIT_CONFIG_VALUE_1.includes('ghp_valid_but_bearer_rejected'), 'Basic header must not contain the raw token');
});

test('inconclusive probe keeps the token (clone decides)', async () => {
  const calls = [];
  await cloneRepository({
    repoUrl: 'https://github.com/acme/maybe-private.git',
    branch: 'main',
    token: 'ghp_token',
    destDir: tempDest(),
    onLog: () => {},
    _probe: async () => 'inconclusive',
    _run: fakeRun(calls),
  });
  const cloneCall = calls.find((c) => c.args[0] === 'clone');
  assert.equal(cloneCall.env.GIT_CONFIG_COUNT, '2');
  assert.match(cloneCall.env.GIT_CONFIG_VALUE_1, /Bearer ghp_token/);
});

test('public repo with no token clones anonymously without probing', async () => {
  const calls = [];
  let probeCalled = false;
  await cloneRepository({
    repoUrl: 'https://github.com/vijayprasanthintro/Portfolio.git',
    branch: 'main',
    token: null,
    destDir: tempDest(),
    onLog: () => {},
    _probe: async () => { probeCalled = true; return 'public'; },
    _run: fakeRun(calls),
  });
  assert.equal(probeCalled, false, 'no probe needed when there is no token');
  const cloneCall = calls.find((c) => c.args[0] === 'clone');
  assert.equal(cloneCall.env.GIT_CONFIG_COUNT, '1');
  assert.equal(cloneCall.env.GIT_CONFIG_VALUE_1, undefined);
});
