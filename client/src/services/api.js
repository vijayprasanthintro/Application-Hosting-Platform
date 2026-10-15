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
  updateEnv: (projectId, envId, body) => api.patch(`/projects/${projectId}/env/${envId}`, body),
  deleteEnv: (projectId, envId) => api.delete(`/projects/${projectId}/env/${envId}`),

  deployments: (query = '') => api.get(`/deployments${query}`),
  deployment: (id) => api.get(`/deployments/${id}`),
  deploymentLogs: (id, since = 0) => api.get(`/deployments/${id}/logs?since=${since}`),
  createDeployment: (projectId) => api.post('/deployments', { projectId }),
  redeploy: (projectId) => api.post('/deployments/redeploy', { projectId }),
  cancelDeployment: (id) => api.post(`/deployments/${id}/cancel`),
  stopDeployment: (id) => api.post(`/deployments/${id}/stop`),
  restartDeployment: (id) => api.post(`/deployments/${id}/restart`),
  workerStatus: () => api.get('/deployments/worker-status'),

  githubStatus: () => api.get('/github/status'),
  githubRepos: (page = 1) => api.get(`/github/repos?page=${page}`),
  githubDisconnect: () => api.delete('/github/disconnect'),
  githubValidate: (repoUrl) => api.post('/github/validate', { repoUrl }),
};
