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
    'Create a GitHub OAuth App: GitHub â†’ Settings â†’ Developer settings â†’ OAuth Apps â†’ New OAuth App.',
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
    ...options, signal:AbortSignal.timeout(7000), redirect:'error',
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
    method:'POST', signal:AbortSignal.timeout(7000), redirect:'error',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'visabel-platform' },
    body: JSON.stringify({
      client_id: config.github.clientId,
      client_secret: config.github.clientSecret,
      code,
    }),
  });
  if (!response.ok) throw ApiError.badRequest('GitHub OAuth token exchange failed.');
  const data = await response.json();
  if(data.error || !data.access_token)throw ApiError.badRequest('GitHub OAuth exchange was rejected.');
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

async function inspectToken(token) {
  const response = await githubFetch('/user', token);
  if (response.status === 401) return { ok: false, status: 401, reason: 'unauthorized' };
  if (response.status === 403) return { ok: false, status: 403, reason: 'forbidden' };
  if (!response.ok) return { ok: false, status: response.status, reason: 'error' };
  const data = await response.json();
  const scopes = String(response.headers.get('x-oauth-scopes') || '').split(/[,\s]+/).filter(Boolean);
  return {
    ok: true,
    status: response.status,
    login: data.login || null,
    accountId: data.id != null ? String(data.id) : null,
    avatarUrl: data.avatar_url || null,
    scopes,
  };
}


async function getRepo(token, owner, repo) {
  const response = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, token);
  if (response.status === 404) throw ApiError.notFound('Repository not found or not accessible.');
  if (response.status === 401 || response.status === 403) throw ApiError.forbidden('GitHub denied access to this repository.');
  if (!response.ok) throw ApiError.badRequest('Failed to fetch repository metadata from GitHub.');
  const data = await response.json();
  return {
    id: data.id,
    fullName: data.full_name,
    name: data.name,
    owner: data.owner && data.owner.login,
    private: Boolean(data.private),
    htmlUrl: data.html_url,
    cloneUrl: data.clone_url,
    defaultBranch: data.default_branch,
    description: data.description,
    language: data.language,
    updatedAt: data.updated_at,
    pushedAt: data.pushed_at,
  };
}

async function getRepoTree(token, owner, repo, branch) {
  const ref = branch || 'main';
  let sha = null;
  const refRes = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(ref)}`, token);
  if (refRes.ok) {
    const refData = await refRes.json();
    sha = refData && refData.object && refData.object.sha;
  } else {
    const c = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`, token);
    if (c.ok) { const cd = await c.json(); sha = cd && cd.commit && cd.commit.tree && cd.commit.tree.sha; }
  }
  if (!sha) throw ApiError.badRequest('Could not resolve repository branch. Check the branch name and repository access.');
  const treeRes = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(sha)}?recursive=1`, token);
  if (treeRes.status === 404) throw ApiError.notFound('Repository tree not found.');
  if (treeRes.status === 401 || treeRes.status === 403) throw ApiError.forbidden('GitHub denied access to this repository tree.');
  if (!treeRes.ok) throw ApiError.badRequest('Failed to fetch repository tree from GitHub.');
  const treeData = await treeRes.json();
  const items = Array.isArray(treeData.tree) ? treeData.tree : [];
  const paths = [];
  for (const item of items) {
    if (!item || !item.path) continue;
    if (item.type === 'blob' || item.type === 'tree') {
      paths.push({ path: item.path, type: item.type === 'tree' ? 'dir' : 'file' });
    }
    if (paths.length >= 4000) break;
  }
  return { paths, truncated: Boolean(treeData.truncated), ref };
}

async function getRepoFileText(token, owner, repo, filePath, ref) {
  const safePath = String(filePath || '').split('/').map(encodeURIComponent).join('/');
  const res = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${safePath}?ref=${encodeURIComponent(ref || 'main')}`, token);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data || data.type !== 'file' || typeof data.content !== 'string') return null;
  if (data.encoding === 'base64') {
    try { return Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8'); } catch { return null; }
  }
  return String(data.content);
}
async function inspectRepoAccess(token, repoUrl) {
  if (!isRepoUrl(repoUrl)) return { ok: false, status: null, reason: 'invalid_repo_url' };
  const clean = repoUrl.replace(/\.git$/, '');
  const path = clean.replace('https://github.com/', '');
  const response = await githubFetch(`/repos/${path}`, token);
  if (response.status === 404) return { ok: false, status: 404, reason: 'not_found' };
  if (response.status === 401) return { ok: false, status: 401, reason: 'unauthorized' };
  if (response.status === 403) {
    const remaining = response.headers.get('x-ratelimit-remaining');
    return { ok: false, status: 403, reason: remaining === '0' ? 'rate_limited' : 'forbidden' };
  }
  if (!response.ok) return { ok: false, status: response.status, reason: 'error' };
  const repo = await response.json();
  return { ok: true, status: response.status, repo: { fullName: repo.full_name, defaultBranch: repo.default_branch, private: Boolean(repo.private), permissions: repo.permissions || null } };
}

function tokenSuffix(token) {
  const value = String(token || '');
  return value.length >= 4 ? value.slice(-4) : null;
}

function redactTokenLike(value, token) {
  let out = String(value || '');
  if (token) out = out.split(String(token)).join('[REDACTED]');
  return out;
}

function encryptToken(token) { return envCipher.encrypt(token); }
function decryptToken(cipher) { return envCipher.tryDecrypt(cipher); }

module.exports = {
  isConfigured, setupInstructions, createAppState, getAuthorizationUrl,
  exchangeCodeForToken, fetchAuthenticatedUser, listRepositories, validateRepoAccess,
  fetchLatestCommit, getRepo, getRepoTree, getRepoFileText, inspectToken, inspectRepoAccess, tokenSuffix, redactTokenLike, encryptToken, decryptToken,
};

