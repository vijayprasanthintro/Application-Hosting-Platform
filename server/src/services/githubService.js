const crypto = require('crypto');
const config = require('../config/env');
const ApiError = require('../utils/ApiError');
const envCipher = require('./envCipher');
const { isRepoUrl } = require('../utils/validators');

const GITHUB_WEB = 'https://github.com';
const GITHUB_API = 'https://api.github.com';

function isConfigured() {
  return Boolean(config.github.enabled);
}

function setupInstructions() {
  return [
    'Create a GitHub OAuth App: GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.',
    `Set "Authorization callback URL" to ${config.github.callbackUrl}.`,
    'Copy the Client ID into GITHUB_CLIENT_ID and the Client secret into GITHUB_CLIENT_SECRET in your .env file.',
    'Restart the API server.',
  ];
}

function createAppState() {
  return crypto.randomBytes(16).toString('hex');
}

function getAuthorizationUrl(state) {
  if (!isConfigured()) return null;
  const params = new URLSearchParams({
    client_id: config.github.clientId,
    redirect_uri: config.github.callbackUrl,
    scope: 'read:user user:email repo',
    state,
    allow_signup: 'true',
  });
  return `${GITHUB_WEB}/login/oauth/authorize?${params.toString()}`;
}

async function githubFetch(path, token, options = {}) {
  const response = await fetch(`${GITHUB_API}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'visabel-platform',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  return response;
}

async function exchangeCodeForToken(code) {
  if (!isConfigured()) throw ApiError.badRequest('GitHub integration is not configured on this server.');
  const response = await fetch(`${GITHUB_WEB}/login/oauth/access_token`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'visabel-platform' },
    body: JSON.stringify({
      client_id: config.github.clientId,
      client_secret: config.github.clientSecret,
      code,
    }),
  });
  if (!response.ok) throw ApiError.badRequest('GitHub OAuth token exchange failed.');
  const data = await response.json();
  if (data.error || !data.access_token) {
    throw ApiError.badRequest(`GitHub OAuth error: ${data.error_description || data.error || 'no access token returned'}.`);
  }
  return { token: data.access_token, scope: data.scope || '' };
}

async function fetchAuthenticatedUser(token) {
  const response = await githubFetch('/user', token);
  if (!response.ok) throw ApiError.badRequest('GitHub rejected the access token.');
  return response.json();
}

async function listRepositories(token, { perPage = 30, page = 1 } = {}) {
  const response = await githubFetch(
    `/user/repos?per_page=${perPage}&page=${page}&affiliation=owner,collaborator,organization_member&sort=updated&direction=desc`,
    token
  );
  if (response.status === 401) throw ApiError.unauthorized('GitHub access token is no longer valid. Reconnect GitHub.', 'GITHUB_UNAUTHORIZED');
  if (!response.ok) throw ApiError.badRequest('GitHub repository listing failed.');
  const repos = await response.json();
  return repos.map((repo) => ({
    id: repo.id,
    fullName: repo.full_name,
    name: repo.name,
    owner: repo.owner && repo.owner.login,
    private: Boolean(repo.private),
    htmlUrl: repo.html_url,
    cloneUrl: repo.clone_url,
    defaultBranch: repo.default_branch,
    description: repo.description,
    updatedAt: repo.updated_at,
    pushedAt: repo.pushed_at,
    language: repo.language,
  }));
}

async function validateRepoAccess(token, repoUrl) {
  if (!isRepoUrl(repoUrl)) return { ok: false, message: 'Repository URL must look like https://github.com/owner/repo.' };
  const clean = repoUrl.replace(/\.git$/, '');
  const path = clean.replace('https://github.com/', '');
  const response = await githubFetch(`/repos/${path}`, token);
  if (response.status === 404) return { ok: false, message: 'Repository not found or the GitHub account cannot access it.' };
  if (!response.ok) return { ok: false, message: `GitHub responded with ${response.status} while checking the repository.` };
  const repo = await response.json();
  return { ok: true, repo: { fullName: repo.full_name, defaultBranch: repo.default_branch, private: Boolean(repo.private) } };
}

async function fetchLatestCommit(token, repoUrl, branch) {
  try {
    const clean = repoUrl.replace(/\.git$/, '').replace('https://github.com/', '');
    const response = await githubFetch(`/repos/${clean}/commits/${encodeURIComponent(branch)}`, token);
    if (!response.ok) return null;
    const data = await response.json();
    return {
      sha: data.sha,
      message: (data.commit && data.commit.message) ? String(data.commit.message).split('\n')[0].slice(0, 200) : null,
      author: (data.commit && data.commit.author && data.commit.author.name) || null,
    };
  } catch {
    return null;
  }
}

function encryptToken(token) { return envCipher.encrypt(token); }
function decryptToken(cipher) { return envCipher.tryDecrypt(cipher); }

module.exports = {
  isConfigured, setupInstructions, createAppState, getAuthorizationUrl,
  exchangeCodeForToken, fetchAuthenticatedUser, listRepositories, validateRepoAccess,
  fetchLatestCommit, encryptToken, decryptToken,
};
