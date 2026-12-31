const { createLogPump } = require('./logPump');

class JobCancelledError extends Error {
  constructor() { super('Deployment cancelled by user.'); this.cancelled = true; }
}

async function isCancelled(client, jobId) {
  try {
    const state = await client.jobState(jobId);
    return Boolean(state && state.cancelRequested);
  } catch {
    return false;
  }
}

async function handleDeployJob({ client, executor, job, payload }) {
  const jobId = payload.jobId;
  const pump = createLogPump(client, jobId);
  const onLog = (stream, line) => pump.push(stream, line);
  let renewalTimer = null;
  if (payload.source && payload.source.credentialWarning) {
    onLog('system', `[auth] ${payload.source.credentialWarning}`);
  }
  const diag = payload.source && payload.source.authDiagnostic;
  if (diag) {
    onLog('system',
      `[auth] GitHub credential found: ${diag.credentialFound ? 'yes' : 'no'} | ` +
      `token validation: ${diag.tokenValidation} | ` +
      `repository access: ${diag.repositoryAccess} | ` +
      `clone auth method: ${diag.cloneAuthMethod}`);
  }
  const onStatus = async (status) => {
    await client.reportStatus(jobId, {
      status,
      simulated: executor.name === 'simulator',
      executor: executor.name,
      workerId: client.workerId,
    });
  };

  try {
    renewalTimer = setInterval(() => {
      client.renewLease(jobId).catch(() => {});
    }, 30 * 1000);
    renewalTimer.unref?.();

    await client.reportStatus(jobId, {
      status: 'building',
      simulated: executor.name === 'simulator',
      executor: executor.name,
      workerId: client.workerId,
    });

    const result = await executor.deploy({
      payload,
      onLog,
      onStatus: (status) => { onStatus(status).catch(() => {}); },
      checkCancelled: () => isCancelled(client, jobId),
    });

    clearInterval(renewalTimer);
    renewalTimer = null;
    await pump.close();
    await client.reportStatus(jobId, {
      status: 'ready',
      url: result.url,
      containerRef: result.containerRef,
      components: result.components || null,
      simulated: Boolean(result.simulated),
      executor: executor.name,
      workerId: client.workerId,
      healthCheck: result.healthCheck || null,
      commit: result.commit || null,
    });
    await client.completeJob(jobId, 'done');
    return { ok: true, url: result.url };
  } catch (err) {
    if (renewalTimer) clearInterval(renewalTimer);
    await pump.close().catch(() => {});
    if (err.cancelled) {
      await client.reportStatus(jobId, { status: 'cancelled', simulated: executor.name === 'simulator', executor: executor.name, workerId: client.workerId }).catch(() => {});
      await client.completeJob(jobId, 'cancelled', 'Cancelled by user.').catch(() => {});
      return { ok: false, cancelled: true };
    }
    const message = String(err.message || err).slice(0, 2000);
    onLog('stderr', `ERROR${err.component ? ` [${err.component}]` : ''}: ${message}`);
    await pump.close().catch(() => {});
    await client.reportStatus(jobId, {
      status: 'failed',
      simulated: executor.name === 'simulator',
      executor: executor.name,
      workerId: client.workerId,
      error: { phase: err.phase || 'build', message, component: err.component || null, kind: err.cloneKind || null },
      components: err.components || null,
    }).catch(() => {});
    await client.completeJob(jobId, 'failed', message).catch(() => {});
    return { ok: false, error: message };
  } finally {
    // Free the per-deployment workspace (repo clone + image contexts) once the
    // job is finished, success or failure. Logs/RCA live in the database and
    // running containers use built images, so this is safe. Never touches other
    // deployments' workspaces.
    if (executor.cleanup && payload.deploymentId) {
      await executor.cleanup(payload.deploymentId).catch(() => {});
    }
  }
}

async function handleStopJob({ client, executor, job, payload }) {
  const jobId = payload.jobId;
  const pump = createLogPump(client, jobId);
  try {
    const result = await executor.stop({ payload, onLog: (s, l) => pump.push(s, l) });
    await pump.close();
    await client.reportStatus(jobId, {
      status: 'stopped',
      containerRef: result && result.containerRef,
      executor: executor.name,
      workerId: client.workerId,
      simulated: executor.name === 'simulator',
    });
    await client.completeJob(jobId, 'done');
    return { ok: true };
  } catch (err) {
    await pump.close().catch(() => {});
    const message = String(err.message || err).slice(0, 2000);
    await client.completeJob(jobId, 'failed', message).catch(() => {});
    return { ok: false, error: message };
  }
}

async function handleRestartJob({ client, executor, job, payload }) {
  const jobId = payload.jobId;
  const pump = createLogPump(client, jobId);
  try {
    const result = await executor.restart({ payload, onLog: (s, l) => pump.push(s, l) });
    await pump.close();
    await client.reportStatus(jobId, {
      status: 'ready',
      url: result && result.url,
      containerRef: result && result.containerRef,
      healthCheck: result && result.healthCheck,
      executor: executor.name,
      workerId: client.workerId,
      simulated: executor.name === 'simulator',
    });
    await client.completeJob(jobId, 'done');
    return { ok: true };
  } catch (err) {
    await pump.close().catch(() => {});
    const message = String(err.message || err).slice(0, 2000);
    await client.completeJob(jobId, 'failed', message).catch(() => {});
    return { ok: false, error: message };
  }
}

async function processJob({ client, executor, job, payload }) {
  switch (payload.type || job.type) {
    case 'deploy': return handleDeployJob({ client, executor, job, payload });
    case 'stop': return handleStopJob({ client, executor, job, payload });
    case 'restart': return handleRestartJob({ client, executor, job, payload });
    default: throw new Error(`Unknown job type ${payload.type || job.type}`);
  }
}

module.exports = { processJob, JobCancelledError };
