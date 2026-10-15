const crypto = require('crypto');

const STEP_MS = Number(process.env.SIMULATOR_STEP_MS || 150);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CancelledError extends Error {
  constructor() { super('Deployment cancelled.'); this.cancelled = true; }
}

function slugify(value) {
  return String(value || 'app').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
}

async function deploy({ payload, onLog, onStatus, checkCancelled }) {
  const startedAt = Date.now();
  const shortId = String(payload.deploymentId).slice(-8);
  const projectSlug = slugify(payload.projectName);
  const lines = [
    `[SIMULATED] This deployment is a SIMULATION. No application was built or started.`,
    `[SIMULATED] Preparing simulated environment for project "${payload.projectName}".`,
    `[SIMULATED] Cloning ${payload.source.repoUrl} (branch ${payload.source.branch}) — skipped in simulation.`,
    `[SIMULATED] Detected project type: ${payload.config.type}${payload.config.framework ? ` (${payload.config.framework})` : ''}`,
  ];
  if (payload.config.frontend) {
    lines.push(`[SIMULATED] Frontend: root=${payload.config.frontend.rootDir || '.'} build="${payload.config.frontend.buildCommand || 'none'}" output=${payload.config.frontend.outputDir}`);
  }
  if (payload.config.backend) {
    lines.push(`[SIMULATED] Backend: root=${payload.config.backend.rootDir || '.'} start="${payload.config.backend.startCommand}" port=${payload.config.backend.port}`);
  }
  lines.push(`[SIMULATED] Installing dependencies (npm install) — simulated.`);
  lines.push(`[SIMULATED] Running build — simulated.`);
  lines.push(`[SIMULATED] Build finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s (simulated).`);

  for (const line of lines) {
    if (await checkCancelled()) throw new CancelledError();
    onLog('stdout', line);
    await sleep(STEP_MS);
  }

  onStatus('deploying');
  onLog('stdout', `[SIMULATED] Starting application container — simulated.`);
  await sleep(STEP_MS);
  onLog('stdout', `[SIMULATED] Waiting for health check — simulated.`);
  await sleep(STEP_MS);

  if (payload.config.backend) {
    onLog('stdout', `[SIMULATED] Backend health check on / → 200 (simulated).`);
  } else {
    onLog('stdout', `[SIMULATED] Serving static output and verifying index.html — simulated.`);
  }

  const url = `http://sim-${projectSlug}--${shortId}.visabel.test`;
  onLog('stdout', `[SIMULATED] Deployment ready at ${url} (simulated URL — it does not resolve in a browser).`);
  return {
    url,
    containerRef: `sim-${payload.deploymentId}`,
    simulated: true,
    healthCheck: { status: 'healthy', code: 200 },
    commit: null,
  };
}

async function stop({ payload, onLog }) {
  onLog('stdout', `[SIMULATED] Stopping simulated container ${payload.target.containerRef || payload.target.deploymentId}.`);
  await sleep(STEP_MS);
  onLog('stdout', `[SIMULATED] Container stopped.`);
  return { containerRef: payload.target.containerRef };
}

async function restart({ payload, onLog }) {
  onLog('stdout', `[SIMULATED] Restarting simulated container ${payload.target.containerRef || payload.target.deploymentId}.`);
  await sleep(STEP_MS);
  onLog('stdout', `[SIMULATED] Health check passed — deployment running again (simulated).`);
  return {
    url: payload.target.url,
    containerRef: payload.target.containerRef || `sim-${payload.target.deploymentId}`,
    healthCheck: { status: 'healthy', code: 200 },
  };
}

module.exports = { name: 'simulator', deploy, stop, restart, CancelledError };
