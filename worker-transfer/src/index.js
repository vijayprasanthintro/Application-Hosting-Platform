const os = require('os');
const config = require('./config');
const ApiClient = require('./apiClient');
const Runner = require('./runner');
const simulator = require('./adapters/simulator');
const docker = require('./adapters/docker');

function selectExecutor() {
  if (config.executor === 'docker') return docker;
  return simulator;
}

async function main() {
  const executor = selectExecutor();
  const client = new ApiClient({
    serverUrl: config.serverUrl,
    workerSecret: config.workerSecret,
    workerId: config.workerId,
  });

  console.log(`[worker] VISABEL worker ${config.workerId} (v${config.version}) starting on ${os.hostname()}`);
  console.log(`[worker] API server: ${config.serverUrl}`);
  if (/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/.test(config.serverUrl)) {
    console.warn('[worker] WARNING: WORKER_SERVER_URL points at localhost. If the API server runs on a different machine, set WORKER_SERVER_URL to an address reachable from this host (LAN IP, VPN or public URL).');
  }
  console.log(`[worker] Executor: ${executor.name}${executor.name === 'simulator' ? ' — deployments are SIMULATED and labelled as such' : ''}`);

  // Verify connectivity and credentials before entering the loop.
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    try {
      await client.heartbeat({ executor: executor.name, version: config.version, host: os.hostname(), capabilities: ['deploy', 'stop', 'restart'], activeJobs: 0 });
      console.log('[worker] connected and authenticated with the API server.');
      break;
    } catch (err) {
      console.warn(`[worker] cannot reach API server (attempt ${attempt}/10): ${err.message}`);
      if (attempt === 10) {
        console.error('[worker] giving up. Check WORKER_SERVER_URL and WORKER_SHARED_SECRET, and that the API server is running.');
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  const runner = new Runner({ client, executor, pollIntervalMs: config.pollIntervalMs, version: config.version });
  runner.version = config.version;
  runner.start();

  const shutdown = () => { console.log('[worker] shutting down.'); runner.stop(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[worker] fatal error', err);
  process.exit(1);
});
