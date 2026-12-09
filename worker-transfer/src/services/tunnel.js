const { spawn, execFile } = require('child_process');
const config = require('../config');

const TUNNEL_URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

function tunnelEnabled() {
  return String(config.tunnel || 'none').toLowerCase() !== 'none' && config.tunnel !== false;
}

function cloudflaredBin() {
  return process.env.CLOUDFLARED_PATH || 'cloudflared';
}

function parseTrycloudflareUrl(text) {
  const match = TUNNEL_URL_PATTERN.exec(String(text || ''));
  return match ? match[0] : null;
}

function cloudflaredAvailable() {
  return new Promise((resolve) => {
    execFile(cloudflaredBin(), ['--version'], { timeout: 10000 }, (err) => resolve(!err));
  });
}

/**
 * Start a Cloudflare quick tunnel forwarding to a local port.
 * Returns { url, pid, stop(), logs } or null when unavailable/disabled.
 * The URL is stable for the lifetime of the tunnel process.
 */
async function startTunnel(localPort, { onLog, timeoutMs = 30000 } = {}) {
  if (!tunnelEnabled()) return null;
  const available = await cloudflaredAvailable();
  if (!available) {
    if (onLog) onLog('system', 'Cloudflare tunnel requested but the cloudflared binary was not found. Falling back to the local URL. Install cloudflared or set WORKER_TUNNEL=none.');
    return null;
  }

  const child = spawn(cloudflaredBin(), ['tunnel', '--url', `http://127.0.0.1:${localPort}`, '--no-autoupdate'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let url = null;
  let settled = false;
  const logs = [];

  const finish = (err) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (err) {
      try { child.kill(); } catch { /* noop */ }
      resolveRef.reject(err);
    } else {
      resolveRef.resolve({ url, pid: child.pid, stop: () => stopTunnel(child), logs });
    }
  };

  const resolveRef = {};
  const promise = new Promise((resolve, reject) => { resolveRef.resolve = resolve; resolveRef.reject = reject; });

  const timer = setTimeout(() => finish(url ? null : new Error('Timed out waiting for the Cloudflare tunnel URL.')), timeoutMs);

  const onData = (chunk) => {
    const text = chunk.toString();
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      logs.push(line.slice(0, 500));
      if (logs.length > 200) logs.shift();
      if (onLog) onLog('system', `[tunnel] ${line}`);
      if (!url) {
        url = parseTrycloudflareUrl(line);
        if (url) finish(null);
      }
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('error', (err) => finish(err));
  child.on('exit', (code) => {
    if (!settled) finish(new Error(`cloudflared exited with code ${code} before a tunnel URL was assigned.`));
  });

  return promise;
}

function stopTunnel(childOrPid) {
  const pid = typeof childOrPid === 'number' ? childOrPid : childOrPid && childOrPid.pid;
  if (!pid) return false;
  try {
    process.kill(pid);
    return true;
  } catch {
    return false;
  }
}

module.exports = { startTunnel, stopTunnel, parseTrycloudflareUrl, tunnelEnabled, cloudflaredAvailable };
