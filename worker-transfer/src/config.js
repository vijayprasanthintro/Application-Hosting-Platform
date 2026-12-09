const os = require('os');
const path = require('path');

const rootDir = path.resolve(__dirname, '..', '..');

function loadRootEnv() {
  // Node 20.6+ / 22+: --env-file-if-exists is handled by the npm scripts.
  // This fallback parses a root .env file when present so `node src/index.js` works too.
  try {
    const fs = require('fs');
    const envPath = path.join(rootDir, '.env');
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
  } catch { /* ignore */ }
}

loadRootEnv();

const executor = (process.env.WORKER_EXECUTOR || 'simulator').toLowerCase();

module.exports = {
  serverUrl: (process.env.WORKER_SERVER_URL || 'http://localhost:5000').replace(/\/+$/, ''),
  workerSecret: process.env.WORKER_SHARED_SECRET || 'visabel-dev-worker-secret-do-not-use-in-production',
  workerId: process.env.WORKER_ID || `worker-${os.hostname()}-${process.pid}`,
  executor: executor === 'docker' ? 'docker' : 'simulator',
  pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 2500),
  heartbeatIntervalMs: Number(process.env.WORKER_HEARTBEAT_INTERVAL_MS || 15000),
  buildRoot: process.env.WORKER_BUILD_ROOT || path.join(os.tmpdir(), 'visabel-builds'),
  publicHost: process.env.WORKER_PUBLIC_HOST || '',
  tunnel: (process.env.WORKER_TUNNEL || 'none').toLowerCase(),
  version: require('../package.json').version,
};
