const config = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const githubService = require('../services/githubService');
const activityService = require('../services/activityService');
const { isRepoUrl } = require('../utils/validators');

const STATE_COOKIE = 'visabel_gh_state';

function statusPayload(user) {
  const gh = (user && user.github) || {};
  return {
    configured: githubService.isConfigured(),
    connected: Boolean(gh.connected),
    login: gh.login || null,
    avatarUrl: gh.avatarUrl || null,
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
      login: ghUser.login,
      accountId: String(ghUser.id),
      avatarUrl: ghUser.avatar_url || null,
      tokenCipher: githubService.encryptToken(token),
      scopes: String(scope || '').split(/[,\s]+/).filter(Boolean),
      connectedAt: new Date(),
    };
    await user.save();
    await activityService.record(user._id, 'github.connected', `Connected GitHub account @${ghUser.login}.`);
    return res.redirect(`${config.clientOrigin}/settings?github=connected`);
  } catch (err) {
    return fail(err.message || 'Failed to complete GitHub connection.');
  }
});

const disconnect = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  const login = user.github && user.github.login;
  user.github = { connected: false, login: null, accountId: null, avatarUrl: null, tokenCipher: null, scopes: [], connectedAt: null };
  await user.save();
  await activityService.record(user._id, 'github.disconnected', `Disconnected GitHub account${login ? ` @${login}` : ''}.`);
  res.json(statusPayload(user));
});

const repos = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).select('+github.tokenCipher');
  if (!githubService.isConfigured()) {
    throw ApiError.badRequest('GitHub integration is not configured on this server.', { instructions: githubService.setupInstructions() });
  }
  if (!user.github || !user.github.connected || !user.github.tokenCipher) {
    throw ApiError.badRequest('Connect your GitHub account before listing repositories.', { code: 'GITHUB_NOT_CONNECTED' });
  }
  const token = githubService.decryptToken(user.github.tokenCipher);
  if (!token) throw ApiError.badRequest('Stored GitHub credentials could not be decrypted. Reconnect GitHub.');
  const page = Math.min(Math.max(Number(req.query.page) || 1, 1), 10);
  const list = await githubService.listRepositories(token, { page, perPage: 30 });
  res.json({ repositories: list, page });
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

module.exports = { status, connect, callback, disconnect, repos, validateRepo };
