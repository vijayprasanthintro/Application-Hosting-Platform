const os = require('os');
const fs = require('fs');
const config = require('./config');
const ApiClient = require('./apiClient');
const Runner = require('./runner');
const simulator = require('./adapters/simulator');
const docker = require('./adapters/docker');

function selectExecutor() {
  if (config.executor === 'docker') return docker;
  return simulator;
}

async function logWorkspaceDiagnostics() {
  const buildRoot = config.buildRoot;
  console.log(`[worker] Build root (VISABEL_BUILD_DIR): ${buildRoot}`);
  if (config.buildRootWarning) console.warn(`[worker] WARNING: ${config.buildRootWarning}`);
  try {
    await fs.promises.mkdir(buildRoot, { recursive: true });
    await fs.promises.access(buildRoot, fs.constants.W_OK);
    console.log('[worker] Build root is writable.');
  } catch (err) {
    console.error(`[worker] Build root is NOT writable: ${err.message}`);
    return;
  }
  try {
    const stat = await fs.promises.statfs(buildRoot);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const freeGb = freeBytes / (1024 ** 3);
    console.log(`[worker] Free disk space at build root: ${freeGb.toFixed(2)} GB`);
    if (freeGb < 1) console.warn('[worker] WARNING: less than 1 GB free at the build root. Git clone/build will likely fail with ENOSPC.');
  } catch {
    console.log('[worker] Free disk space: unavailable (statfs not supported on this platform).');
  }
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
  console.log(`[worker] Executor: ${executor.name}${executor.name === 'simulator' ? ' — deployments are SIMULATED and labelled as such' : ''}`);
  await logWorkspaceDiagnostics();
  if (executor.name === 'docker' && typeof executor.pruneWorkspaces === 'function') {
    const pruned = await executor.pruneWorkspaces();
    if (pruned.removed.length) console.log(`[worker] Pruned ${pruned.removed.length} stale workspace(s); kept ${pruned.kept}.`);
  }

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

  const runner = new Runner({
    client,
    executor,
    pollIntervalMs: config.pollIntervalMs,
    version: config.version,
    getStorage: typeof executor.getStorageInfo === 'function' ? () => executor.getStorageInfo() : null,
  });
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
