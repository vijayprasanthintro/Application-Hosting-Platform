const os = require('os');
const path = require('path');

const rootDir = path.resolve(__dirname, '..', '..');

function loadRootEnv() {
  // Limit local configuration to worker settings. Tests bypass disk configuration.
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
      if (/^(?:WORKER_[A-Z_]+|VISABEL_BUILD_DIR)$/.test(key) && process.env[key] === undefined) process.env[key] = value;
    }
  } catch { /* ignore */ }
}

if(!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV!=='test') loadRootEnv();

const executor = (process.env.WORKER_EXECUTOR || 'simulator').toLowerCase();
const buildRoot = process.env.VISABEL_BUILD_DIR || process.env.WORKER_BUILD_ROOT || path.join(os.homedir(), 'visabel-builds');

// /tmp is often a small tmpfs (RAM-backed). Cloning + building there fills it
// up ("No space left on device"). Warn loudly instead of silently falling back.
function buildRootWarning(value) {
  const resolved = path.resolve(String(value || ''));
  const tmp = path.resolve(os.tmpdir());
  const isTemp = resolved === tmp
    || resolved.startsWith(tmp + path.sep)
    || resolved === path.resolve('/tmp')
    || resolved.startsWith(path.resolve('/tmp') + path.sep);
  if (!isTemp) return null;
  return `Build root "${value}" is inside a temporary directory (${tmp}). /tmp is often a small tmpfs that fills up during Git clone and builds. Set VISABEL_BUILD_DIR to a persistent disk path on the dedicated volume.`;
}

module.exports = {
  // Default matches VISABEL server default/dev setup (port 5050 in this workspace).
  // If your API runs elsewhere, set WORKER_SERVER_URL explicitly.
  serverUrl: (process.env.WORKER_SERVER_URL || 'http://127.0.0.1:5050').replace(/\/+$/, ''),
  workerSecret: process.env.WORKER_SHARED_SECRET || '',
  workerId: process.env.WORKER_ID || `worker-${os.hostname()}`,
  executor,
  pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 2500),
  heartbeatIntervalMs: Number(process.env.WORKER_HEARTBEAT_INTERVAL_MS || 15000),
  buildRoot,
  buildRootWarning: buildRootWarning(buildRoot),
  publicHost: process.env.WORKER_PUBLIC_HOST || '',
  // none | cloudflare  (controls public HTTPS tunnel provisioning)
  tunnel: (process.env.WORKER_TUNNEL || 'none').toLowerCase(),
  version: require('../package.json').version,
};
