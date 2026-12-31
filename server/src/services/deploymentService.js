const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const DeploymentLog = require('../models/DeploymentLog');
const Job = require('../models/Job');
const Worker = require('../models/Worker');
const User = require('../models/User');
const envCipher = require('./envCipher');
const redaction = require('./redaction');
const jobService = require('./jobService');
const activityService = require('./activityService');
const { resolveDeploymentConfig, envScopeAppliesTo } = require('./projectConfig');
const { canTransition, DEPLOYMENT_STATUSES } = require('../config/constants');
const failureClassifier = require('./failureClassifier');
const rootCauseAnalyzer = require('./rootCauseAnalyzer');
const githubService = require('./githubService');

const WORKER_ONLINE_MS = 60 * 1000;
const TERMINAL_STATUSES = ['ready', 'failed', 'stopped', 'cancelled'];

async function getWorkerStatus() {
  const workers = await Worker.find({ lastSeenAt: { $gte: new Date(Date.now() - WORKER_ONLINE_MS) } }).lean();
  const online = workers.map((w) => ({
    workerId: w.workerId,
    executor: w.executor,
    version: w.version,
    lastSeenAt: w.lastSeenAt,
    activeJobs: w.activeJobs,
    simulated: w.executor === 'simulator',
    storage: w.storage || null,
  }));
  return {
    mode: online.length ? 'available' : 'unavailable',
    workers: online,
    note: online.length
      ? null
      : 'Deployment execution is not configured: no worker is connected. Start the worker with "npm run dev:worker" or see docs/deployment-worker.md.',
  };
}

async function heartbeat({ workerId, executor, version, capabilities, host, activeJobs, storage }) {
  await Worker.findOneAndUpdate(
    { workerId },
    {
      $set: {
        executor: executor === 'docker' ? 'docker' : 'simulator',
        version: version || '',
        host: host || '',
        capabilities: Array.isArray(capabilities) ? capabilities.slice(0, 20) : [],
        lastSeenAt: new Date(),
        activeJobs: Number(activeJobs || 0),
        ...(storage && typeof storage === 'object' ? { storage } : {}),
      },
      $setOnInsert: { workerId },
    },
    { upsert: true }
  );
  return { ok: true };
}

async function getOwnedDeployment(deploymentId, userId) {
  const deployment = await Deployment.findOne({ _id: deploymentId, userId });
  if (!deployment) throw ApiError.notFound('Deployment not found.');
  return deployment;
}

async function createDeployment({ projectId, userId, kind = 'deploy' }) {
  const project = await Project.findOne({ _id: projectId, userId });
  if (!project) throw ApiError.notFound('Project not found.');
  if (!project.repoUrl) {
    throw ApiError.badRequest('This project has no repository connected. Add a GitHub repository URL in project settings before deploying.');
  }
  const snapshot = resolveDeploymentConfig(project);
  const workerStatus = await getWorkerStatus();
  const deployment = await Deployment.create({
    projectId: project._id,
    userId,
    kind,
    status: 'queued',
    source: { repoUrl: project.repoUrl, branch: project.branch || 'main' },
    configSnapshot: snapshot,
    executionNote: workerStatus.mode === 'available' ? null : workerStatus.note,
  });
  await jobService.createJob({ type: 'deploy', deploymentId: deployment._id, projectId: project._id, userId });
  project.lastDeploymentId = deployment._id;
  await project.save();
  await activityService.record(userId, 'deployment.created',
    `${kind === 'redeploy' ? 'Redeployed' : 'Deployed'} project "${project.name}".`,
    { deploymentId: String(deployment._id), projectId: String(project._id) });
  return deployment;
}

async function getDeploymentStatus({ deploymentId, userId }) {
  return getOwnedDeployment(deploymentId, userId);
}

async function getDeploymentLogs({ deploymentId, userId, since = 0, limit = 2000 }) {
  const deployment = await getOwnedDeployment(deploymentId, userId);
  if (!deployment.logsAvailable) {
    return { available: false, deployment: deployment.toClient(), lines: [], note: 'Logs are unavailable because no worker has processed this deployment yet.' };
  }
  const safeSince = Math.max(0, Number(since) || 0);
  const cappedLimit = Math.min(Math.max(1, Number(limit) || 500), 2000);
  const docs = await DeploymentLog.find({ deploymentId: deployment._id, seq: { $gt: safeSince } })
    .sort({ seq: 1 }).limit(cappedLimit).lean();
  return {
    available: true,
    deployment: deployment.toClient(),
    lines: docs.map((d) => ({ seq: d.seq, stream: d.stream, line: d.line, at: d.at })),
  };
}

async function cancelDeployment({ deploymentId, userId }) {
  const deployment = await getOwnedDeployment(deploymentId, userId);
  if (['ready', 'stopped', 'failed', 'cancelled'].includes(deployment.status)) {
    throw ApiError.badRequest(`A deployment that is ${deployment.status} can no longer be cancelled.`);
  }
  deployment.cancelRequested = true;
  const job = await Job.findOneAndUpdate(
    { deploymentId: deployment._id, status: 'pending' },
    { $set: { status: 'cancelled', doneAt: new Date(), lastError: 'Cancelled by user before a worker claimed it.' } },
    { new: true }
  );
  if (job) {
    deployment.status = 'cancelled';
    deployment.finishedAt = new Date();
    await deploymentLogSystem(deployment._id, 'Deployment cancelled before any worker picked it up.');
  }
  await deployment.save();
  await activityService.record(userId, 'deployment.cancelled', 'Cancelled a deployment.', { deploymentId: String(deployment._id) });
  return deployment;
}

async function stopDeployment({ deploymentId, userId }) {
  const deployment = await getOwnedDeployment(deploymentId, userId);
  if (deployment.status !== 'ready') {
    throw ApiError.badRequest('Only a deployment that is Ready can be stopped.');
  }
  if (deployment.pendingAction) throw ApiError.badRequest(`This deployment is already being ${deployment.pendingAction.replace('ing', 'ed')}.`);
  await jobService.createJob({ type: 'stop', targetDeploymentId: deployment._id, projectId: deployment.projectId, userId });
  deployment.pendingAction = 'stopping';
  await deployment.save();
  return deployment;
}

async function restartDeployment({ deploymentId, userId }) {
  const deployment = await getOwnedDeployment(deploymentId, userId);
  if (deployment.status !== 'stopped') {
    throw ApiError.badRequest('Only a stopped deployment can be restarted.');
  }
  if (deployment.pendingAction) throw ApiError.badRequest(`This deployment is already being ${deployment.pendingAction.replace('ing', 'ed')}.`);
  await jobService.createJob({ type: 'restart', targetDeploymentId: deployment._id, projectId: deployment.projectId, userId });
  deployment.pendingAction = 'restarting';
  await deployment.save();
  return deployment;
}

async function redeployProject({ projectId, userId }) {
  return createDeployment({ projectId, userId, kind: 'redeploy' });
}

async function getDeploymentUrl({ deploymentId, userId }) {
  const deployment = await getOwnedDeployment(deploymentId, userId);
  if (deployment.status !== 'ready') return null;
  return deployment.url;
}

async function deploymentLogSystem(deploymentId, message) {
  try {
    const deployment = await Deployment.findById(deploymentId);
    if (!deployment) return;
    const updated = await Deployment.findByIdAndUpdate(deploymentId, { $inc: { logSeq: 1 } }, { new: true });
    await DeploymentLog.create({
      deploymentId,
      seq: updated.logSeq,
      stream: 'system',
      line: message,
      at: new Date(),
    });
  } catch (err) {
    logger.warn('Failed to write system log line', err.message);
  }
}

async function collectProjectSecrets(project) {
  const secrets = [];
  for (const entry of (project && project.env) || []) {
    const value = envCipher.tryDecrypt(entry.valueCipher);
    if (value) secrets.push(value);
  }
  return secrets;
}

async function analyzeDeploymentFailure(deployment, { workerId } = {}) {
  try {
    const project = await Project.findById(deployment.projectId).select('env name');
    const secrets = await collectProjectSecrets(project);
    const docs = await DeploymentLog.find({ deploymentId: deployment._id })
      .sort({ seq: -1 })
      .limit(rootCauseAnalyzer.MAX_LOG_LINES || 300)
      .lean();
    const logs = docs.reverse().map((d) => ({ stream: d.stream, line: d.line }));

    let worker = null;
    const wid = workerId || deployment.workerId;
    if (wid) worker = await Worker.findOne({ workerId: wid }).lean();

    const err = deployment.error || {};
    const result = rootCauseAnalyzer.analyze({
      error: err,
      phase: err.phase || null,
      component: err.component || null,
      message: err.message || '',
      category: err.category || null,
      config: deployment.configSnapshot || null,
      project: project ? { env: (project.env || []).map((e) => ({ name: e.name, scope: e.scope })) } : null,
      secrets,
      logs,
      worker: worker ? { workerId: worker.workerId, version: worker.version, executor: worker.executor } : null,
    });

    deployment.rootCauseAnalysis = {
      analysisStatus: result.analysisStatus,
      rootCause: result.rootCause,
      confidence: Number(result.confidence) || 0,
      evidence: Array.isArray(result.evidence) ? result.evidence.slice(0, 10) : [],
      suggestedFix: result.suggestedFix,
      category: err.category || null,
      phase: err.phase || null,
      analyzedAt: new Date(),
    };
  } catch (analysisErr) {
    logger.warn('Root cause analysis failed', analysisErr && analysisErr.message ? analysisErr.message : String(analysisErr));
    const err = deployment.error || {};
    deployment.rootCauseAnalysis = {
      analysisStatus: 'insufficient_evidence',
      rootCause: 'Root cause analysis could not be completed because an internal analysis error occurred.',
      confidence: 0,
      evidence: [],
      suggestedFix: 'Review the full deployment logs and the reported error. If the issue persists, retry the deployment.',
      category: err.category || null,
      phase: err.phase || null,
      analyzedAt: new Date(),
    };
  }
}

async function buildDeployPayload(job, deployment, project) {
  const snapshot = deployment.configSnapshot || resolveDeploymentConfig(project);
  const secrets = [];
  const envEntries = [];
  for (const entry of project.env || []) {
    const value = envCipher.tryDecrypt(entry.valueCipher);
    if (value === null) continue;
    const scopeApplies = snapshot.frontend && snapshot.backend
      ? envScopeAppliesTo(entry.scope, 'frontend') || envScopeAppliesTo(entry.scope, 'backend')
      : true;
    if (!scopeApplies) continue;
    envEntries.push({ name: entry.name, value, scope: entry.scope });
    secrets.push(value);
  }

  let githubToken = null;
  let credentialWarning = null;
  let authDiagnostic = {
    credentialFound: false,
    tokenValidation: 'not_checked',
    repositoryAccess: 'not_applicable',
    cloneAuthMethod: 'none',
  };

  const user = await User.findById(project.userId).select('+github.tokenCipher');
  if (user && user.github && user.github.connected && user.github.tokenCipher) {
    const decrypted = envCipher.tryDecrypt(user.github.tokenCipher);
    if (decrypted) {
      authDiagnostic.credentialFound = true;
      const inspection = await githubService.inspectToken(decrypted);
      if (!inspection.ok) {
        githubToken = null;
        authDiagnostic.tokenValidation = 'failed';
        authDiagnostic.repositoryAccess = 'not_applicable';
        authDiagnostic.cloneAuthMethod = 'none';
        credentialWarning = 'The stored GitHub credential was rejected by GitHub. Reconnect GitHub or update the token before deploying private repositories.';
      } else {
        authDiagnostic.tokenValidation = 'success';
        const repoAccess = await githubService.inspectRepoAccess(decrypted, project.repoUrl);
        if (!repoAccess.ok) {
          githubToken = decrypted;
          authDiagnostic.repositoryAccess = 'failed';
          authDiagnostic.cloneAuthMethod = 'bearer_with_basic_fallback';
          const reason = repoAccess.reason;
          credentialWarning = reason === 'rate_limited'
            ? 'GitHub rate limit reached, so repository access could not be verified. The clone will still be attempted.'
            : reason === 'not_found'
              ? 'GitHub reports the repository as not found or no access for this token. If it is private, grant the token access to it. The clone will still be attempted.'
              : reason === 'forbidden'
                ? 'GitHub denied repository access for this token (insufficient permissions or organization approval required). The clone may fail.'
                : 'Repository access could not be verified with this token (no access confirmed). The clone will still be attempted.';
        } else {
          githubToken = decrypted;
          authDiagnostic.repositoryAccess = 'success';
          authDiagnostic.cloneAuthMethod = 'bearer_with_basic_fallback';
        }
      }
    } else {
      credentialWarning = 'Stored GitHub credentials could not be decrypted. Reconnect GitHub.';
    }
  }

  return {
    jobId: String(job._id),
    type: job.type,
    deploymentId: String(deployment._id),
    projectId: String(project._id),
    projectName: project.name,
    source: {
      repoUrl: project.repoUrl,
      branch: project.branch || 'main',
      githubToken,
      authenticated: Boolean(githubToken),
      credentialWarning,
      authDiagnostic,
    },
    config: snapshot,
    env: envEntries,
    secrets,
  };
}

async function claimNextJob(workerId) {
  await requeueExpiredJobsOnce();
  const job = await jobService.claimNextJob(workerId);
  if (!job) return null;

  if (job.type === 'deploy') {
    const deployment = await Deployment.findById(job.deploymentId);
    const project = await Project.findById(job.projectId);
    if (!deployment || !project) {
      await jobService.completeJob(job._id, 'failed', 'Deployment or project no longer exists.');
      return null;
    }
    if (deployment.cancelRequested) {
      deployment.status = 'cancelled';
      deployment.finishedAt = new Date();
      await deployment.save();
      await jobService.completeJob(job._id, 'cancelled', 'Cancelled before processing.');
      return null;
    }
    const payload = await buildDeployPayload(job, deployment, project);
    return { job: { ...job.toObject(), leaseExpiresAt: job.leaseExpiresAt }, payload };
  }

  const target = await Deployment.findById(job.targetDeploymentId);
  if (!target) {
    await jobService.completeJob(job._id, 'failed', 'Target deployment no longer exists.');
    return null;
  }
  return {
    job: { ...job.toObject(), leaseExpiresAt: job.leaseExpiresAt },
    payload: {
      jobId: String(job._id),
      type: job.type,
      deploymentId: String(target._id),
      projectId: String(target.projectId),
      projectName: null,
      target: {
        deploymentId: String(target._id),
        containerRef: target.containerRef,
        url: target.url,
        config: target.configSnapshot || null,
        components: target.components || null,
      },
    },
  };
}

async function reportJobStatus({ jobId, workerId, update }) {
  const job = await jobService.isJobOwnedBy(jobId, workerId);
  if (!job) throw ApiError.forbidden('Job is not claimed by this worker.');
  const subjectId = job.type === 'deploy' ? job.deploymentId : job.targetDeploymentId;
  const deployment = await Deployment.findById(subjectId);
  if (!deployment) throw ApiError.notFound('Deployment not found for this job.');

  const to = update.status;
  if (!DEPLOYMENT_STATUSES.includes(to)) throw ApiError.badRequest(`Unknown status "${to}".`);
  if (!canTransition(deployment.status, to)) {
    throw ApiError.badRequest(`Invalid status transition ${deployment.status} -> ${to}.`);
  }

  deployment.status = to;
  if (to === 'building' || to === 'deploying') {
    deployment.startedAt = deployment.startedAt || new Date();
    deployment.logsAvailable = true;
    deployment.executionNote = null;
  }
  if (update.commit && typeof update.commit === 'object') {
    deployment.source.commitSha = update.commit.sha || deployment.source.commitSha;
    deployment.source.commitMessage = update.commit.message || deployment.source.commitMessage;
    deployment.source.commitAuthor = update.commit.author || deployment.source.commitAuthor;
  }
  if (update.simulated !== undefined) deployment.simulated = Boolean(update.simulated);
  if (update.executor) deployment.executor = String(update.executor);
  if (update.workerId) deployment.workerId = String(update.workerId);
  if (update.containerRef) deployment.containerRef = String(update.containerRef);
  if (update.components !== undefined) deployment.components = update.components || null;
  if (update.url !== undefined) deployment.url = update.url || null;
  if (update.healthCheck) {
    deployment.healthCheck = {
      status: update.healthCheck.status || null,
      code: update.healthCheck.code ?? null,
      checkedAt: new Date(),
    };
  }
  if (update.error) {
    const errMsg = String(update.error.message || '').slice(0, 2000);
    deployment.error = {
      phase: update.error.phase || to,
      message: errMsg,
      component: update.error.component ? String(update.error.component).slice(0, 100) : null,
      kind: update.error.kind ? String(update.error.kind).slice(0, 100) : null,
    };
    try {
      const classification = failureClassifier.classify({ phase: deployment.error.phase, message: errMsg, errorMessage: errMsg });
      if (classification && classification.category) {
        deployment.error.category = classification.category;
        deployment.error.explanation = classification.explanation;
      }
    } catch {}
  }
  if (TERMINAL_STATUSES.includes(to)) {
    deployment.finishedAt = new Date();
    deployment.pendingAction = null;
    if (to === 'failed') {
      if (!(deployment.error && deployment.error.message)) {
        deployment.error = { phase: 'worker', message: 'Worker reported a failure without details.' };
      }
      if (!(deployment.error && deployment.error.category)) {
        try {
          const classification = failureClassifier.classify({ phase: deployment.error.phase, message: deployment.error.message });
          if (classification && classification.category) {
            deployment.error.category = classification.category;
            deployment.error.explanation = classification.explanation;
          }
        } catch {}
      }
      await analyzeDeploymentFailure(deployment, { workerId: update.workerId || workerId || deployment.workerId });
    }
    await jobService.completeJob(job._id, to === 'failed' ? 'failed' : 'done', update.error ? String(update.error.message) : (deployment.error && deployment.error.message) || null);
    const project = await Project.findById(deployment.projectId).select('name');
    const label = project ? project.name : 'project';
    if (to === 'ready') {
      await activityService.record(deployment.userId, 'deployment.ready',
        `${deployment.simulated ? 'Simulated deployment' : 'Deployment'} of "${label}" is ready.`,
        { deploymentId: String(deployment._id), simulated: deployment.simulated, url: deployment.url });
    } else if (to === 'failed') {
      await activityService.record(deployment.userId, 'deployment.failed',
        `Deployment of "${label}" failed.`,
        { deploymentId: String(deployment._id) });
    } else if (to === 'stopped') {
      await activityService.record(deployment.userId, 'deployment.stopped',
        `Stopped deployment of "${label}".`, { deploymentId: String(deployment._id) });
    }
  }
  await deployment.save();
  return deployment;
}

async function appendJobLogs({ jobId, workerId, lines }) {
  const job = await jobService.isJobOwnedBy(jobId, workerId);
  if (!job) throw ApiError.forbidden('Job is not claimed by this worker.');
  const deploymentId = job.type === 'deploy' ? job.deploymentId : job.targetDeploymentId;
  if (!deploymentId) return { stored: 0 };
  if (!Array.isArray(lines) || lines.length === 0) return { stored: 0 };

  const deployment = await Deployment.findById(deploymentId);
  const project = await Project.findById(job.projectId);
  const secrets = [];
  if (project) {
    for (const entry of project.env || []) {
      const value = envCipher.tryDecrypt(entry.valueCipher);
      if (value) secrets.push(value);
    }
  }

  const safeLines = lines.slice(-500).map((entry) => ({
    stream: ['stdout', 'stderr', 'system'].includes(entry.stream) ? entry.stream : 'stdout',
    line: redaction.redactLine(entry.line, secrets).slice(0, 4000),
  }));

  const updated = await Deployment.findByIdAndUpdate(deploymentId, { $inc: { logSeq: safeLines.length }, $set: { logsAvailable: true } }, { new: true });
  const firstSeq = updated.logSeq - safeLines.length;
  const docs = safeLines.map((entry, index) => ({
    deploymentId,
    seq: firstSeq + index + 1,
    stream: entry.stream,
    line: entry.line,
    at: new Date(),
  }));
  await DeploymentLog.insertMany(docs, { ordered: false });
  return { stored: docs.length };
}

async function completeJob({ jobId, workerId, status, error }) {
  const job = await jobService.isJobOwnedBy(jobId, workerId);
  if (!job) throw ApiError.forbidden('Job is not claimed by this worker.');
  const now = new Date();

  // Storage exhaustion is often transient (cleanup frees space): pause and
  // retry a bounded number of times instead of failing the deployment forever.
  if (status === 'failed') {
    const subjectId = job.type === 'deploy' ? job.deploymentId : job.targetDeploymentId;
    const subject = subjectId ? await Deployment.findById(subjectId) : null;
    const storageKinds = ['DISK_SPACE_EXHAUSTED', 'DOCKER_STORAGE_EXHAUSTED', 'BUILD_WORKSPACE_FULL', 'INODE_EXHAUSTED'];
    const kind = String((subject && subject.error && subject.error.kind) || '').toUpperCase();
    const storageFailure = storageKinds.includes(kind)
      || /no space left on device|ENOSPC|not enough (?:free )?disk space|INODE_EXHAUSTED|DISK_SPACE_EXHAUSTED/i.test(String(error || ''));
    const storageRetries = Number(job.storageRetries || 0);
    if (storageFailure && storageRetries < 2) {
      const delayMs = 60000 * (storageRetries + 1);
      await Job.findByIdAndUpdate(job._id, {
        $set: {
          status: 'pending',
          claimedBy: null,
          leaseExpiresAt: null,
          nextRunAt: new Date(now.getTime() + delayMs),
          lastError: 'Paused: insufficient disk space. Retrying after storage recovery.',
        },
        $inc: { storageRetries: 1 },
      });
      if (subject) {
        subject.status = 'queued';
        subject.pendingAction = null;
        subject.executionNote = `Paused: insufficient disk space on the worker. Retrying in ${Math.round(delayMs / 1000)}s after cleanup (attempt ${storageRetries + 1}/2).`;
        await subject.save();
      }
      return { requeued: true, paused: true, retryInMs: delayMs };
    }
  }

  if (status === 'failed' && job.attempts < job.maxAttempts) {
    await Job.findByIdAndUpdate(job._id, {
      $set: { status: 'pending', claimedBy: null, leaseExpiresAt: null, nextRunAt: new Date(now.getTime() + 10000), lastError: error || 'Retrying after failure.' },
    });
    return { requeued: true };
  }

  await jobService.completeJob(job._id, status === 'failed' ? 'failed' : 'done', error || null);

  const subjectId = job.type === 'deploy' ? job.deploymentId : job.targetDeploymentId;
  const deployment = subjectId ? await Deployment.findById(subjectId) : null;
  if (deployment && !TERMINAL_STATUSES.includes(deployment.status)) {
    if (status === 'failed') {
      deployment.status = 'failed';
      deployment.finishedAt = now;
      deployment.pendingAction = null;
      if (!(deployment.error && deployment.error.message)) {
        const errMsg = error || 'Worker reported a failure without details.';
        deployment.error = { phase: 'worker', message: String(errMsg).slice(0, 2000) };
      }
      try {
        const classification = failureClassifier.classify({ phase: deployment.error && deployment.error.phase, message: deployment.error && deployment.error.message });
        if (classification && classification.category && deployment.error) {
          deployment.error.category = classification.category;
          deployment.error.explanation = classification.explanation;
        }
      } catch {}
      if (!(deployment.rootCauseAnalysis && deployment.rootCauseAnalysis.analysisStatus)) {
        await analyzeDeploymentFailure(deployment, { workerId });
      }
      await deployment.save();
    } else if (status === 'cancelled') {
      deployment.status = 'cancelled';
      deployment.finishedAt = now;
      deployment.pendingAction = null;
      await deployment.save();
    } else if (status === 'done') {
      deployment.status = 'stopped';
      deployment.finishedAt = now;
      deployment.pendingAction = null;
      await deployment.save();
    }
  }
  return { requeued: false };
}

let expiredRequeueInFlight = false;
async function requeueExpiredJobsOnce() {
  if (expiredRequeueInFlight) return;
  expiredRequeueInFlight = true;
  try {
    const results = await jobService.requeueExpiredJobs();
    for (const result of results) {
      if (result.requeued) continue;
      const subjectId = result.job.type === 'deploy' ? result.job.deploymentId : result.job.targetDeploymentId;
      const deployment = subjectId ? await Deployment.findById(subjectId) : null;
      if (deployment && !TERMINAL_STATUSES.includes(deployment.status)) {
        deployment.status = 'failed';
        deployment.finishedAt = new Date();
        deployment.pendingAction = null;
        const timeoutMsg = 'The worker stopped responding and the job lease expired.';
        deployment.error = { phase: 'timeout', message: timeoutMsg };
        try {
          const classification = failureClassifier.classify({ phase: 'timeout', message: timeoutMsg });
          if (classification && classification.category) {
            deployment.error.category = classification.category;
            deployment.error.explanation = classification.explanation;
          }
        } catch {}
        await analyzeDeploymentFailure(deployment, { workerId: result.job && result.job.claimedBy ? result.job.claimedBy : null });
        await deployment.save();
      }
    }
  } finally {
    expiredRequeueInFlight = false;
  }
}

async function renewJobLease({ jobId, workerId }) {
  const job = await jobService.renewLease(jobId, workerId);
  if (!job) throw ApiError.forbidden('Job is not claimed by this worker.');
  return { ok: true, leaseExpiresAt: job.leaseExpiresAt };
}

async function getDeploymentForWorker(jobId, workerId) {
  const job = await Job.findById(jobId);
  if (!job) return null;
  return job;
}

module.exports = {
  getWorkerStatus, heartbeat, createDeployment, getDeploymentStatus, getDeploymentLogs,
  cancelDeployment, stopDeployment, restartDeployment, redeployProject, getDeploymentUrl,
  claimNextJob, reportJobStatus, appendJobLogs, completeJob, renewJobLease, requeueExpiredJobsOnce,
  getDeploymentForWorker, deploymentLogSystem,
};