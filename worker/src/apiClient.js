class ApiClient {
  constructor({ serverUrl, workerSecret, workerId, timeoutMs = 20000 }) {
    this.serverUrl = serverUrl;
    this.workerSecret = workerSecret;
    this.workerId = workerId;
    this.timeoutMs = timeoutMs;
    this.leases = new Map();
  }

  async request(method, path, body) {
    const controller = new AbortController();
    const lease = this.leases.get(path.split('/')[5]);
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(`${this.serverUrl}${path}`, {
        method, redirect:'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.workerSecret}`,
          'X-Visabel-Worker-Id': this.workerId,
          ...(lease ? { 'X-Visabel-Lease': lease } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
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
      if (data?.raw || (path.endsWith('/heartbeat') && data?.ok!==true)) throw Error('Invalid API response');
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  heartbeat(info) { return this.request('POST', '/api/worker/v1/heartbeat', info); }
  async claimJob() {
    const claim = await this.request('GET', '/api/worker/v1/jobs/pending');
    if(claim?.job && (!claim.job.leaseId || claim.payload?.jobId!==claim.job._id || claim.job.type!==claim.payload.type))throw Error('Invalid job lease.');
    if (claim?.job?.leaseId) {
      this.leases.clear();
      this.leases.set(claim.payload.jobId, claim.job.leaseId);
    }
    return claim;
  }
  reportStatus(jobId, update) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/status`, update); }
  appendLogs(jobId, lines, batchId) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/logs`, { lines, batchId }); }
  completeJob(jobId, status, error) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/complete`, { status, error }); }
  renewLease(jobId) { return this.request('POST', `/api/worker/v1/jobs/${jobId}/lease`); }
  jobState(jobId) { return this.request('GET', `/api/worker/v1/jobs/${jobId}/state`); }
}

module.exports = ApiClient;
