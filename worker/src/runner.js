const { processJob } = require('./jobs');

class Runner {
  constructor({ client, executor, pollIntervalMs = 2500, logger = console, heartbeatIntervalMs=15000, getStorage = null }) {
    this.heartbeatIntervalMs=heartbeatIntervalMs;
    this.controller=new AbortController();
    this.failures=0;
    this.client = client;
    this.executor = executor;
    this.pollIntervalMs = pollIntervalMs;
    this.logger = logger;
    this.getStorage = getStorage;
    this.running = false;
    this.busy = false;
    this.timer = null;
  }

  async heartbeat() {
    try {
      let storage = null;
      if (this.getStorage) {
        try { storage = await this.getStorage(); } catch { storage = null; }
      }
      await this.client.heartbeat({
        executor: this.executor.name,
        version: this.version || '0.0.0',
        host: require('os').hostname(),
        capabilities: ['deploy', 'stop', 'restart'],
        activeJobs: this.busy ? 1 : 0,
        ...(storage ? { storage } : {}),
      });
    } catch (err) {
      this.logger.warn('[worker] Heartbeat failed.',err.status || err.code || '');
    }
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const claim = await this.client.claimJob();
      this.failures=0;
      if (claim && claim.job && claim.payload) {
        this.logger.info(`[worker] claimed ${claim.payload.type} job ${claim.payload.jobId}`);
        const outcome=await processJob({ shutdown:this.controller.signal,client: this.client, executor: this.executor, job: claim.job, payload: claim.payload });
        if(outcome.logsIncomplete)this.logger.warn('[worker] Log delivery incomplete.');
        this.logger.info(`[worker] finished job ${claim.payload.jobId}`);
      }
    } catch (err) {
      this.failures=Math.min(6,this.failures+1);
      this.logger.warn('[worker] Polling or delivery failed.',err.status || err.code || '');
    } finally {
      this.busy = false;
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.heartbeat();
    const heartbeatTimer = setInterval(() => this.heartbeat(), this.heartbeatIntervalMs);
    this.timer = heartbeatTimer;
    const loop = async () => {
      if (!this.running) return;
      await this.tick();
      if (this.running) this.next=setTimeout(loop,this.backoff());
    };
    loop();
  }

  backoff(){return Math.min(60000,this.pollIntervalMs * 2**this.failures);}

  stop() {
    this.controller.abort(Error('Worker shutting down.'));
    clearTimeout(this.next);
    this.running = false;
    if (this.timer) clearInterval(this.timer);
  }
}

module.exports = Runner;
