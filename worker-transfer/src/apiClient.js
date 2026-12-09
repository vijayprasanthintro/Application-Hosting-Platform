class ApiClient {
  constructor({ serverUrl, workerSecret, workerId, timeoutMs = 20000 }) {
    this.serverUrl = serverUrl;
    this.workerSecret = workerSecret;
    this.workerId = workerId;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response;
      try {
        response = await fetch(`${this.serverUrl}${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.workerSecret}`,
            'X-Visabel-Worker-Id': this.workerId,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (fetchErr) {
        // Undici reports every transport failure as "fetch failed"; the real
        // reason (ECONNREFUSED, ENOTFOUND, certificate, timeout) lives on .cause.
        const cause = fetchErr.cause;
        const detail = cause ? (cause.code || cause.message || String(cause)) : fetchErr.message;
        const err = new Error(`Cannot reach VISABEL API at ${this.serverUrl}: ${detail}`);
        err.cause = cause;
        err.isNetworkError = true;
        throw err;
      }
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
      if (!response.ok) {
        const message = (data && data.error && data.error.message) || `HTTP ${response.status}`;
        const err = new Error(message);
        err.status = response.status;
        err.data = data;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  heartbeat(info) { return this.request('POST', '/api/worker/v1/heartbeat', info); }
  claimJob() { return this.request('GET', '/api/worker/v1/jobs/pending'); }
  reportStatus(jobId, update) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/status`, update); }
  appendLogs(jobId, lines) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/logs`, { lines }); }
  completeJob(jobId, status, error) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/complete`, { status, error }); }
  renewLease(jobId) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/lease`); }
  jobState(jobId) { return this.request('GET', `/api/worker/v1/jobs/${jobId}/state`); }
}

module.exports = ApiClient;
