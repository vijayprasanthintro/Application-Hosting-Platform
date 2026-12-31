const config = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const githubService = require('../services/githubService');
const activityService = require('../services/activityService');
const repoAnalysis = require('../services/repoAnalysis');
const { isRepoUrl } = require('../utils/validators');

const STATE_COOKIE = 'visabel_gh_state';

function statusPayload(user) {
  const gh = (user && user.github) || {};
  return {
    configured: githubService.isConfigured(),
    connected: Boolean(gh.connected),
    method: gh.method || null,
    login: gh.login || null,
    avatarUrl: gh.avatarUrl || null,
    tokenSuffix: gh.tokenSuffix || null,
    connectedAt: gh.connectedAt || null,
    setupInstructions: githubService.isConfigured() ? null : githubService.setupInstructions(),
  };
}

const status = asyncHandler(async (req, res) => {
  res.json(statusPayload(req.user));
});

const connect = asyncHandler(async (req, res) => {
  if (!githubService.isConfigured()) {
    throw ApiError.badRequest('GitHub integration is not configured on this server.', { instructions: githubService.setupInstructions() });
  }
  const state = githubService.createAppState();
  res.cookie(STATE_COOKIE, state, {
    httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/', maxAge: 10 * 60 * 1000,
  });
  res.redirect(githubService.getAuthorizationUrl(state));
});

const callback = asyncHandler(async (req, res) => {
  const { code, state, error, error_description: errorDescription } = req.query;
  const fail = (message) => res.redirect(`${config.clientOrigin}/settings?github=error&message=${encodeURIComponent(message)}`);

  if (error) return fail(`GitHub returned an error: ${errorDescription || error}.`);
  if (!code || !state) return fail('GitHub callback is missing the authorization code or state.');
  const expectedState = req.cookies && req.cookies[STATE_COOKIE];
  if (!expectedState || expectedState !== state) return fail('GitHub OAuth state mismatch. Please try connecting again.');
  res.clearCookie(STATE_COOKIE, { path: '/' });

  try {
    const { token, scope } = await githubService.exchangeCodeForToken(String(code));
    const ghUser = await githubService.fetchAuthenticatedUser(token);
    const user = await User.findById(req.user._id).select('+github.tokenCipher');
    user.github = {
      connected: true,
      method: 'oauth',
      login: ghUser.login,
      accountId: String(ghUser.id),
      avatarUrl: ghUser.avatar_url || null,
      tokenCipher: githubService.encryptToken(token),
      tokenSuffix: githubService.tokenSuffix(token),
      scopes: String(scope || '').split(/[,\s]+/).filter(Boolean),
      connectedAt: new Date(),
    };
    await user.save();
    await activityService.record(user._id, 'github.connected', `Connected GitHub account @${ghUser.login}.`);
    return res.redirect(`${config.clientOrigin}/projects/new?github=connected&import=1`);
  } catch (err) {
    return fail(err.message || 'Failed to complete GitHub connection.');
  }
});

const disconnect = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  const login = user.github && user.github.login;
  user.github = { connected: false, method: null, login: null, accountId: null, avatarUrl: null, tokenCipher: null, tokenSuffix: null, scopes: [], connectedAt: null };
  await user.save();
  await activityService.record(user._id, 'github.disconnected', `Disconnected GitHub account${login ? ` @${login}` : ''}.`);
  res.json(statusPayload(user));
});

const repos = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  if (!user.github || !user.github.connected || !user.github.tokenCipher) {
    throw new ApiError(400, 'Connect your GitHub account before listing repositories.', 'GITHUB_NOT_CONNECTED');
  }
  const token = githubService.decryptToken(user.github.tokenCipher);
  if (!token) throw ApiError.badRequest('Stored GitHub credentials could not be decrypted. Reconnect GitHub.');
  const page = Math.min(Math.max(Number(req.query.page) || 1, 1), 10);
  const perPage = Math.min(Math.max(Number(req.query.perPage) || 30, 1), 100);
  const list = await githubService.listRepositories(token, { page, perPage });
  res.json({ repositories: list, page, hasMore: list.length === perPage });
});

const validateRepo = asyncHandler(async (req, res) => {
  const repoUrl = req.body && req.body.repoUrl;
  if (!isRepoUrl(repoUrl)) {
    throw ApiError.badRequest('Repository URL must look like https://github.com/owner/repo.', [{ field: 'repoUrl', message: 'Invalid GitHub repository URL.' }]);
  }
  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  if (!user.github || !user.github.connected || !user.github.tokenCipher) {
    return res.json({ ok: false, checked: false, message: 'Connect a GitHub account to verify private repository access. Public repositories can still be deployed.' });
  }
  const token = githubService.decryptToken(user.github.tokenCipher);
  const result = await githubService.validateRepoAccess(token, repoUrl);
  return res.json({ ok: result.ok, checked: true, message: result.message || null, repo: result.repo || null });
});

const connectToken = asyncHandler(async (req, res) => {
  const token = String((req.body && req.body.token) || '').trim();
  if (!token) throw ApiError.badRequest('A GitHub personal access token is required.', [{ field: 'token', message: 'Token is required.' }]);

  const inspection = await githubService.inspectToken(token);
  if (!inspection.ok) {
    throw ApiError.badRequest('The GitHub token was rejected. Check that it is valid and has the required repository access.');
  }

  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  user.github = {
    connected: true,
    method: 'pat',
    login: inspection.login,
    accountId: inspection.accountId,
    avatarUrl: inspection.avatarUrl || null,
    tokenCipher: githubService.encryptToken(token),
    tokenSuffix: githubService.tokenSuffix(token),
    scopes: Array.isArray(inspection.scopes) ? inspection.scopes : [],
    connectedAt: new Date(),
  };
  await user.save();
  await activityService.record(user._id, 'github.connected', `Connected GitHub account @${inspection.login || 'unknown'} using a personal access token.`);
  res.json({ ok: true, github: statusPayload(user) });
});

const testToken = asyncHandler(async (req, res) => {
  const supplied = String((req.body && req.body.token) || '').trim();
  let token = supplied;
  let stored = false;
  if (!token) {
    const user = await User.findById(req.user._id).select('+github.tokenCipher');
    token = user && user.github && user.github.tokenCipher ? githubService.decryptToken(user.github.tokenCipher) : '';
    stored = Boolean(token);
  }
  if (!token) {
    throw ApiError.badRequest('No GitHub token was provided and no stored token is connected.');
  }
  const inspection = await githubService.inspectToken(token);
  if (!inspection.ok) {
    return res.json({ ok: false, stored, login: null, message: 'The GitHub token was rejected by GitHub.' });
  }
  return res.json({ ok: true, stored, login: inspection.login || null });
});

async function requireStoredGithubToken(req) {
  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  if (!user || !user.github || !user.github.connected || !user.github.tokenCipher) {
    throw new ApiError(400, 'Connect your GitHub account before importing repositories.', 'GITHUB_NOT_CONNECTED');
  }
  const token = githubService.decryptToken(user.github.tokenCipher);
  if (!token) {
    throw new ApiError(400, 'Stored GitHub credentials could not be decrypted. Reconnect GitHub.', 'GITHUB_CREDENTIAL_INVALID');
  }
  return token;
}

function parseRepoCoords(req) {
  const owner = String(req.query.owner || req.body?.owner || '').trim();
  const repo = String(req.query.repo || req.body?.repo || '').trim();
  if (!owner || !repo || !/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) {
    throw ApiError.badRequest('A valid GitHub repository owner and name are required.');
  }
  const ref = String(req.query.ref || req.query.branch || req.body?.ref || req.body?.branch || '').trim();
  return { owner, repo, ref };
}

const tree = asyncHandler(async (req, res) => {
  const token = await requireStoredGithubToken(req);
  const { owner, repo, ref } = parseRepoCoords(req);
  const meta = await githubService.getRepo(token, owner, repo);
  const branch = ref || meta.defaultBranch || 'main';
  const treeResult = await githubService.getRepoTree(token, owner, repo, branch);
  const nested = repoAnalysis.buildTree(treeResult.paths || []);
  res.json({
    repository: meta,
    ref: branch,
    truncated: Boolean(treeResult.truncated),
    tree: nested,
    paths: (treeResult.paths || []).slice(0, 4000),
  });
});

const analyze = asyncHandler(async (req, res) => {
  const token = await requireStoredGithubToken(req);
  const { owner, repo, ref } = parseRepoCoords(req);
  const meta = await githubService.getRepo(token, owner, repo);
  const branch = ref || meta.defaultBranch || 'main';
  const treeResult = await githubService.getRepoTree(token, owner, repo, branch);
  const paths = treeResult.paths || [];

  // Fetch package.json files for candidate analysis (bounded).
  const pkgPaths = paths
    .filter((p) => p && p.type === 'file' && /(^|\/)package\.json$/.test(p.path))
    .map((p) => p.path)
    .filter((p) => p.split('/').length <= 4) // avoid deep vendored packages
    .slice(0, 20);

  const packageJsons = {};
  for (const pkgPath of pkgPaths) {
    const text = await githubService.getRepoFileText(token, owner, repo, pkgPath, branch);
    if (text) {
      const dir = pkgPath === 'package.json' ? '' : pkgPath.replace(/\/package\.json$/, '');
      packageJsons[dir] = text;
    }
  }

  // Also fetch root lockfile names presence (from tree) and common config files for detection hints.
  const analysis = repoAnalysis.analyzeRepository({ paths, packageJsons });
  const nested = repoAnalysis.buildTree(paths);

  res.json({
    repository: meta,
    ref: branch,
    truncated: Boolean(treeResult.truncated),
    tree: nested,
    analysis,
  });
});

module.exports = { status, connect, callback, disconnect, repos, validateRepo, connectToken, testToken, tree, analyze };
