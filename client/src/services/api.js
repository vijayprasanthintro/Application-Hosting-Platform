const API_BASE = '/api';

export class ApiError extends Error {
  constructor(message, status, code, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let unauthorizedHandler = null;
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

function readCsrfCookie() {
  const match = document.cookie.split('; ').find((row) => row.startsWith('visabel_csrf='));
  return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : null;
}

let csrfPrimed = false;
async function primeCsrf() {
  if (csrfPrimed && readCsrfCookie()) return;
  try {
    const res = await fetch(`${API_BASE}/auth/csrf`, { credentials: 'include' });
    if (res.ok) csrfPrimed = true;
  } catch {
    /* the request itself will surface the network error */
  }
}

async function request(path, { method = 'GET', body, signal } = {}) {
  const headers = {};
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (mutating) {
    if (!readCsrfCookie()) await primeCsrf();
    const csrf = readCsrfCookie();
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError('Could not reach the VISABEL API. Is the server running?', 0, 'NETWORK');
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
  }

  if (!response.ok) {
    const error = new ApiError(
      (data && data.error && data.error.message) || `Request failed with status ${response.status}.`,
      response.status,
      (data && data.error && data.error.code) || 'ERROR',
      data && data.error ? data.error.details : undefined
    );
    if (response.status === 401 && unauthorizedHandler) unauthorizedHandler(error);
    throw error;
  }
  return data;
}

export const api = {
  get: (path, options) => request(path, { ...options, method: 'GET' }),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
  delete: (path, options) => request(path, { ...options, method: 'DELETE' }),
};

export const endpoints = {
  me: () => api.get('/auth/me'),
  csrf: () => api.get('/auth/csrf'),
  login: (body) => api.post('/auth/login', body),
  register: (body) => api.post('/auth/register', body),
  logout: () => api.post('/auth/logout'),
  updateProfile: (body) => api.patch('/auth/profile', body),
  changePassword: (body) => api.post('/auth/password', body),

  overview: () => api.get('/dashboard/overview'),

  projects: (query = '') => api.get(`/projects${query}`),
  project: (id) => api.get(`/projects/${id}`),
  createProject: (body) => api.post('/projects', body),
  updateProject: (id, body) => api.patch(`/projects/${id}`, body),
  deleteProject: (id) => api.delete(`/projects/${id}`),

  addEnv: (projectId, body) => api.post(`/projects/${projectId}/env`, body),
  bulkEnv: (projectId, body) => api.post(`/projects/${projectId}/env/bulk`, body),
  updateEnv: (projectId, envId, body) => api.patch(`/projects/${projectId}/env/${envId}`, body),
  deleteEnv: (projectId, envId) => api.delete(`/projects/${projectId}/env/${envId}`),

  deployments: (query = '') => api.get(`/deployments${query}`),
  deployment: (id) => api.get(`/deployments/${id}`),
  deploymentLogs: (id, opts = 0) => {
    if (opts && typeof opts === 'object') {
      const params = new URLSearchParams();
      if (opts.since != null) params.set('since', String(opts.since));
      if (opts.limit != null) params.set('limit', String(opts.limit));
      // server supports forward reads by seq (`since`); "before" is not supported
      if (opts.before != null && opts.since == null) params.set('since', '0');
      const q = params.toString();
      return api.get(`/deployments/${id}/logs${q ? `?${q}` : ''}`).then((data) => {
        const raw = (data && (data.lines || data.logs)) || [];
        const lines = raw.map((l) => ({
          ...l,
          source: l.source || l.stream || 'system',
          message: l.message ?? l.line ?? '',
          ts: l.ts || l.at || null,
          seq: l.seq,
        }));
        const lastSeq = lines.length ? (lines[lines.length - 1].seq ?? opts.since ?? 0) : (opts.since ?? 0);
        return { ...data, logs: lines, lines, nextOffset: lastSeq, hasMore: false };
      });
    }
    const since = Number(opts) || 0;
    return api.get(`/deployments/${id}/logs?since=${since}`).then((data) => {
      const raw = (data && (data.lines || data.logs)) || [];
      const lines = raw.map((l) => ({ ...l, source: l.source || l.stream || 'system', message: l.message ?? l.line ?? '', ts: l.ts || l.at || null }));
      return { ...data, logs: lines, lines };
    });
  },
  createDeployment: (projectId) => api.post('/deployments', { projectId }),
  redeploy: (projectId) => api.post('/deployments/redeploy', { projectId }),
  recoverDeployment: (id) => api.post('/deployments/'+id+'/recover',{confirm:true,action:'retry-current-config'}),
  cancelDeployment: (id) => api.post(`/deployments/${id}/cancel`),
  stopDeployment: (id) => api.post(`/deployments/${id}/stop`),
  restartDeployment: (id) => api.post(`/deployments/${id}/restart`),
  workerStatus: () => api.get('/deployments/worker-status'),

  githubStatus: () => api.get('/github/status'),
  githubRepos: (page = 1, perPage = 30) => api.get(`/github/repos?page=${page}&perPage=${perPage}`),
  githubDisconnect: () => api.delete('/github/disconnect'),
  githubValidate: (repoUrl) => api.post('/github/validate', { repoUrl }),
  githubConnectToken: (token) => api.post('/github/token', { token }),
  githubTestToken: (token) => api.post('/github/token/test', token ? { token } : {}),
  githubAnalyzeRepo: (owner, repo, ref = '') => api.get(`/github/analyze?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&ref=${encodeURIComponent(ref)}`),
  githubTree: (owner, repo, ref = '') => api.get(`/github/tree?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&ref=${encodeURIComponent(ref)}`),
};
