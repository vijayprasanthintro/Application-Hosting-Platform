const { processJob } = require('./jobs');

class Runner {
  constructor({ client, executor, pollIntervalMs = 2500, logger = console, getStorage = null }) {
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
      this.logger.warn(`[worker] heartbeat failed: ${err.message}`);
    }
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const claim = await this.client.claimJob();
      if (claim && claim.job && claim.payload) {
        this.logger.info(`[worker] claimed ${claim.payload.type} job ${claim.payload.jobId}`);
        await processJob({ client: this.client, executor: this.executor, job: claim.job, payload: claim.payload });
        this.logger.info(`[worker] finished job ${claim.payload.jobId}`);
      }
    } catch (err) {
      this.logger.warn(`[worker] tick failed: ${err.message}`);
    } finally {
      this.busy = false;
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.heartbeat();
    const heartbeatTimer = setInterval(() => this.heartbeat(), 15000);
    this.timer = heartbeatTimer;
    const loop = async () => {
      if (!this.running) return;
      await this.tick();
      if (this.running) setTimeout(loop, this.pollIntervalMs);
    };
    loop();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
  }
}

module.exports = Runner;
