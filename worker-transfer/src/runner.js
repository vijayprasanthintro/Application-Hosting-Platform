const { processJob } = require('./jobs');

class Runner {
  constructor({ client, executor, pollIntervalMs = 2500, logger = console }) {
    this.client = client;
    this.executor = executor;
    this.pollIntervalMs = pollIntervalMs;
    this.logger = logger;
    this.running = false;
    this.busy = false;
    this.timer = null;
  }

  async heartbeat() {
    try {
      await this.client.heartbeat({
        executor: this.executor.name,
        version: this.version || '0.0.0',
        host: require('os').hostname(),
        capabilities: ['deploy', 'stop', 'restart'],
        activeJobs: this.busy ? 1 : 0,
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
      this.consecutiveErrors = 0;
      if (claim && claim.job && claim.payload) {
        this.logger.info(`[worker] claimed ${claim.payload.type} job ${claim.payload.jobId}`);
        await processJob({ client: this.client, executor: this.executor, job: claim.job, payload: claim.payload });
        this.logger.info(`[worker] finished job ${claim.payload.jobId}`);
      }
    } catch (err) {
      // Network changes, API restarts and captive portals all surface here.
      // Back off exponentially (capped) instead of hammering a dead endpoint;
      // the loop below keeps retrying forever so the worker self-heals.
      this.consecutiveErrors = (this.consecutiveErrors || 0) + 1;
      this.logger.warn(`[worker] tick failed (attempt backoff ${this.consecutiveErrors}): ${err.message}`);
    } finally {
      this.busy = false;
    }
  }

  nextDelayMs() {
    const errors = this.consecutiveErrors || 0;
    if (errors === 0) return this.pollIntervalMs;
    const backoff = Math.min(this.pollIntervalMs * Math.pow(2, Math.min(errors, 5)), 60000);
    return backoff + Math.floor(Math.random() * 500);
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
      if (this.running) setTimeout(loop, this.nextDelayMs());
    };
    loop();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
  }
}

module.exports = Runner;
