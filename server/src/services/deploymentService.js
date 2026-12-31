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
  const online = workers.filter(w=>w.executor===config.deployMode).map((w) => ({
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


const config = require('../config/env');
const policy = require('./retryPolicy');
const { Types } = require('mongoose');

async function createDeployment({ projectId, userId, kind = 'deploy', recovery = null }) {
  const project = await Project.findOne({ _id:projectId,userId });
  if (!project) throw ApiError.notFound('Project not found.');
  if (!project.repoUrl) throw ApiError.badRequest('Connect a repository before deploying.');
  const snapshot = resolveDeploymentConfig(project);
  if (![snapshot.frontend,snapshot.backend].some(c => c?.enabled)) throw ApiError.badRequest('Enable a component.');
  const availability = await getWorkerStatus();
  const jobId = new Types.ObjectId();
  const deployment = await Deployment.create({
    jobId, projectId:project._id,userId,kind,status:'queued',
    source:{repoUrl:project.repoUrl,branch:project.branch || 'main'},configSnapshot:snapshot,
    executor:config.deployMode,simulated:config.deployMode === 'simulator',
    executionNote:availability.mode === 'available'? null : availability.note,
    ...(recovery ? {recoveryOf:recovery._id,recoveryDepth:(recovery.recoveryDepth || 0)+1,
      recoveryKey:String(recovery._id)} : {}),
  });
  try {
    await jobService.createJob({ _id:jobId,type:'deploy',deploymentId:deployment._id,
      projectId:project._id,userId,executor:config.deployMode });
  } catch (error) {
    // A timed-out insert may already be durable. Preserve the record for reconciliation.
    if (!await Job.exists({_id:jobId})) {
      await Deployment.updateOne({_id:deployment._id,status:'queued'},
        {$set:{status:'failed',finishedAt:new Date(),error:{phase:'queue',message:'Could not schedule deployment.'}}});
      throw error;
    }
  }
  await Project.updateOne({_id:project._id,userId},{$set:{lastDeploymentId:deployment._id}});
  await activityService.record(userId,'deployment.created','Queued deployment for ' + project.name,
    {deploymentId:String(deployment._id),projectId:String(project._id)});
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
  const updated=await Deployment.findOneAndUpdate({_id:deployment._id,userId,jobId:deployment.jobId,
    status:{$in:['queued','building','deploying']}},{$set:{cancelRequested:true}},{new:true});
  if(!updated)throw ApiError.conflict('Deployment already finished.');
  const job=await Job.findOneAndUpdate({_id:deployment.jobId,deploymentId:deployment._id,status:'pending'},
    {$set:{status:'cancelled',doneAt:new Date(),lastError:'Cancelled by user before claim.'}},{new:true});
  if(job){
    await Deployment.updateOne({_id:deployment._id,jobId:job._id,status:'queued',cancelRequested:true},
      {$set:{status:'cancelled',finishedAt:new Date(),activeLease:null}});
    await deploymentLogSystem(deployment._id,'Deployment cancelled before any worker picked it up.');
  }
  await activityService.record(userId, 'deployment.cancelled', 'Cancelled a deployment.', { deploymentId: String(deployment._id) });
  return getOwnedDeployment(deploymentId,userId);
}


async function lifecycle({deploymentId,userId},type) {
  const required = type === 'stop' ? 'ready' : 'stopped';
  const deployment = await getOwnedDeployment(deploymentId,userId);
  if (deployment.status !== required || deployment.pendingAction || !deployment.workerId) {
    throw ApiError.badRequest('Deployment is unavailable for this action.');
  }
  const jobId = new Types.ObjectId();
  const updated = await Deployment.findOneAndUpdate({_id:deploymentId,userId,status:required,pendingAction:null},
    {$set:{jobId,pendingAction:type === 'stop'?'stopping':'restarting',activeLease:null}},{new:true});
  if (!updated) throw ApiError.conflict('An action is already queued.');
  try {
    await jobService.createJob({_id:jobId,type,targetDeploymentId:deploymentId,projectId:updated.projectId,userId,
      executor:deployment.executor,targetWorker:deployment.workerId});
  } catch (err) {
    if (!await Job.exists({_id:jobId})) {
      await Deployment.updateOne({_id:deploymentId,jobId},{$set:{jobId:deployment.jobId,pendingAction:null}});
      throw err;
    }
  }
  return updated;
}
const stopDeployment = input => lifecycle(input,'stop');
const restartDeployment = input => lifecycle(input,'restart');

async function redeployProject({ projectId, userId }) {
  return createDeployment({ projectId, userId, kind: 'redeploy' });
}

async function getDeploymentUrl({ deploymentId, userId }) {
  const deployment = await getOwnedDeployment(deploymentId, userId);
  if (deployment.status !== 'ready') return null;
  return deployment.toClient().url;
}

async function deploymentLogSystem(deploymentId, message) {
  try {
    const deployment = await Deployment.findById(deploymentId);
    if (!deployment) return;
    const updated = await Deployment.findByIdAndUpdate(deploymentId, { $inc: { logSeq: 1 },$set:{logsAvailable:true} }, { new: true });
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
      rootCause: result.rootCause, file:result.file, line:result.line, assessment:result.assessment,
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
  const envEntries = [];
  for (const entry of project.env || []) {
    const value = envCipher.tryDecrypt(entry.valueCipher);
    if (value === null) continue;
    if (job.executor === 'simulator') continue;
    const frontend = snapshot.frontend?.enabled && envScopeAppliesTo(entry.scope,'frontend') && !entry.isSecret;
    const backend = snapshot.backend?.enabled && envScopeAppliesTo(entry.scope,'backend');
    if (!frontend && !backend) continue;
    envEntries.push({ name:entry.name,value,scope:frontend && backend ? 'both' : frontend ? 'frontend':'backend',
      isSecret:!!entry.isSecret });
  }

  let githubToken = null;
  let credentialWarning = null;
  let authDiagnostic = {
    credentialFound: false,
    tokenValidation: 'not_checked',
    repositoryAccess: 'not_applicable',
    cloneAuthMethod: 'none',
  };

  const user = job.executor === 'simulator' ? null : await User.findById(project.userId).select('+github.tokenCipher');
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
        const repoAccess = await githubService.inspectRepoAccess(decrypted, deployment.source.repoUrl);
        if (!repoAccess.ok) {
          authDiagnostic.repositoryAccess='failed';
          credentialWarning='No access confirmed for this token. Only anonymous checkout is allowed.';
        } else {
          githubToken = repoAccess.repo?.private && repoAccess.repo?.permissions?.pull!==false ? decrypted : null;
          authDiagnostic.repositoryAccess = 'success';
          authDiagnostic.cloneAuthMethod = githubToken?'basic_header':'none';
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
      repoUrl: deployment.source.repoUrl,
      branch: deployment.source.branch || 'main',
      githubToken,
      authenticated: Boolean(githubToken),
      credentialWarning,
      authDiagnostic,
    },
    config: snapshot,
    env: envEntries,
  };
}


async function claimNextJob(workerId) {
  await requeueExpiredJobsOnce();
  const worker = await Worker.findOne({workerId,executor:config.deployMode,lastSeenAt:{$gt:new Date(Date.now()-WORKER_ONLINE_MS)}});
  if (!worker) throw ApiError.forbidden('Register an active heartbeat before claiming jobs.');
  const job = await jobService.claimNextJob(workerId,worker.executor);
  if (!job) return null;
  const subject = job.deploymentId || job.targetDeploymentId;
  const deployment = await Deployment.findOneAndUpdate({_id:subject,userId:job.userId,projectId:job.projectId,jobId:job._id},
    {$set:{activeLease:job.leaseId,receipt:null}},{new:true});
  const project = await Project.findOne({_id:job.projectId,userId:job.userId});
  if (!deployment || !project || deployment.cancelRequested) {
    const cancelled = !!deployment?.cancelRequested;
    if (deployment) await Deployment.updateOne({_id:subject,activeLease:job.leaseId},
      {$set:{status:cancelled?'cancelled':'failed',finishedAt:new Date(),activeLease:null,pendingAction:null}});
    await jobService.finish(job,cancelled?'cancelled':'failed','Unavailable or cancelled deployment.');
    return null;
  }
  const payload = job.type === 'deploy' ? await buildDeployPayload(job,deployment,project) : {
    jobId:String(job._id),type:job.type,deploymentId:String(subject),projectId:String(job.projectId),
    target:{deploymentId:String(subject),containerRef:deployment.containerRef,url:deployment.url,
      config:deployment.configSnapshot,components:deployment.components}
  };
  const active = await jobService.renewLease(job._id,workerId,job.leaseId);
  if (!active) throw ApiError.forbidden('Claim expired.');
  return {job:{_id:job._id,type:job.type,leaseId:job.leaseId,leaseExpiresAt:active.leaseExpiresAt,attempts:job.attempts},payload};
}

function publicLink(update, deployment) {
  const components = update.components || deployment.components || {};
  const main = components.frontend || components.backend;
  if (deployment.simulated || !main?.publicVerified || !update.url || main.publicUrl !== update.url) return null;
  try {
    const url = new URL(update.url);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href.replace(/\/$/, '') : null;
  } catch { return null; }
}

async function reportJobStatus({jobId,workerId,leaseId,update}) {
  const job = await jobService.isJobOwnedBy(jobId,workerId,leaseId);
  if(!job){
    const receipt=await Deployment.findOne({jobId,'receipt.leaseId':leaseId,'receipt.workerId':workerId,'receipt.to':update.status});
    if(receipt)return receipt;
    throw ApiError.forbidden('Inactive job lease.');
  }
  const subjectId = job.deploymentId || job.targetDeploymentId;
  const filter = {_id:subjectId,jobId,activeLease:leaseId,userId:job.userId};
  const deployment = await Deployment.findOne(filter);
  if (!deployment) throw ApiError.conflict('Deployment changed.');
  const to = update.status;
  const allowed = {deploy:['building','deploying','ready','failed','cancelled'],stop:['stopped','failed'],restart:['ready','failed']};
  if (!allowed[job.type].includes(to) || !canTransition(deployment.status,to)) {
    throw ApiError.badRequest('Invalid deployment transition.');
  }
  if (deployment.cancelRequested && !['cancelled','failed'].includes(to)) throw ApiError.conflict('Deployment cancelled.');
  const before = deployment.status;
  const simulated = job.executor === 'simulator' || Boolean(update.simulated);
  if(to==='ready' && !simulated) {
    const snapshot=deployment.configSnapshot,health=update.components?.frontend?.healthCheck;
    for(const kind of ['frontend','backend']){
      const enabled=snapshot[kind]?.enabled, c=update.components?.[kind];
      if(enabled && (c?.status!=='ready' || c.healthCheck?.status!=='healthy' ||
         !Number.isInteger(c.healthCheck?.code) || c.healthCheck.code<200 || c.healthCheck.code>=300 ||
         !/^[a-f0-9]{64}$/.test(c.containerRef) || !/^[a-f0-9]{64}$/.test(c.network) || !/^[a-f0-9]{16}$/.test(c.generation)))
        throw ApiError.badRequest('Missing verified component or resource ownership evidence.');
      if(!enabled && c)throw ApiError.badRequest('Unexpected component.');
    }
    if(snapshot.frontend?.enabled && (health?.assetsVerified!==true ||
       (snapshot.frontend.spaFallback!==false && health.spaVerified!==true) ||
       (snapshot.backend?.enabled && (health.proxyVerified!==true || health.authVerified!==true ||
          update.components.frontend.network!==update.components.backend.network ||
          update.components.frontend.generation!==update.components.backend.generation))))
      throw ApiError.badRequest('Required routing checks incomplete.');
    update.healthCheck=health || update.components.backend.healthCheck;
  }
  const patch = {status:to,workerId,executor:job.executor,simulated};
  if (to === 'building' || to === 'deploying') {
    patch.startedAt = deployment.startedAt || new Date();
    patch.logsAvailable = true;
    patch.executionNote = null;
    patch.finishedAt = null;
    if (to === 'building') Object.assign(patch,{error:null,rootCauseAnalysis:null});
  }
  if (update.commit?.sha && /^[a-f0-9]{7,64}$/i.test(update.commit.sha)) {
    patch['source.commitSha'] = update.commit.sha;
    patch['source.commitMessage'] = redaction.redactLine(update.commit.message || '').slice(0,300);
    patch['source.commitAuthor'] = redaction.redactLine(update.commit.author || '').slice(0,120);
  }
  if (update.containerRef) patch.containerRef=String(update.containerRef);
  if (update.components) patch.components=update.components;
  if(simulated || to==='stopped')patch.healthCheck=null;
  else if (update.healthCheck) patch.healthCheck={status:update.healthCheck.status,code:update.healthCheck.code,checkedAt:new Date()};
  if (to === 'ready') patch.url = simulated ? null : publicLink(update,deployment);
  const terminal=TERMINAL_STATUSES.includes(to);
  if (terminal) {
    patch.finishedAt=new Date();
    patch.pendingAction=null;
    if (to !== 'ready') patch.url=null;
    if (to === 'failed') {
      const secrets=await collectProjectSecrets(await Project.findById(job.projectId).select('env'));
      const message=redaction.redactLine(String(update.error?.message || 'Worker failed without details.'),secrets).slice(0,2000);
      const phase=String(update.error?.phase || 'worker').slice(0,60);
      const c=failureClassifier.classify({phase,message});
      patch.error={message,phase,component:update.error?.component || null,kind:update.error?.kind || null,
        category:c.category,explanation:c.explanation};
      deployment.error=patch.error;
      await analyzeDeploymentFailure(deployment,{workerId});
      patch.rootCauseAnalysis=deployment.rootCauseAnalysis.toObject();
      if (job.type !== 'deploy') patch.status=before;
    }
    const status=to==='failed'?'failed':to==='cancelled'?'cancelled':'done';
    const storage = job.type==='deploy' && status==='failed' && !deployment.cancelRequested &&
      ['DISK_SPACE_EXHAUSTED','DOCKER_STORAGE_EXHAUSTED','BUILD_WORKSPACE_FULL','INODE_EXHAUSTED'].includes(patch.error?.kind);
    const retryMs = storage && job.storageRetries < 2 ? 60000*(job.storageRetries+1) : 0;
    if(update.logsIncomplete)patch.executionNote='Log delivery incomplete. Some output was unavailable.';
    patch.receipt={to,leaseId,workerId,status,retryMs,storage,at:new Date()};
    patch.activeLease=null;
    if (status==='failed') {
      patch.attemptsHistory=[...deployment.attemptsHistory,{attempt:job.attempts,type:job.type,
        finishedAt:patch.finishedAt,error:patch.error,analysis:patch.rootCauseAnalysis,
        eligible:policy.isRetryableFailure(patch.error),retryMs}].slice(-20);
    }
    if (retryMs) {
      patch.status='queued';
      patch.executionNote='Paused: insufficient disk space. Retrying after backoff.';
    }
  }
  const held=await Job.findOneAndUpdate(jobService.owned(jobId,workerId,leaseId),{$set:{started:true}});
  if (!held) throw ApiError.forbidden('Lease lost.');
  const updated=await Deployment.findOneAndUpdate({...filter,status:before,
    ...(!['failed','cancelled'].includes(to)?{cancelRequested:false}:{})},{$set:patch},{new:true});
  if (!updated) throw ApiError.conflict('Concurrent deployment update.');
  if (terminal) {
    const receipt=patch.receipt;
    await jobService.finish(job,receipt.status,patch.error?.message,receipt.retryMs,receipt.storage && !!receipt.retryMs);
    await activityService.record(deployment.userId,'deployment.'+to,(simulated?'Simulation ':'Deployment ')+to,{deploymentId:String(subjectId),simulated});
  }
  return updated;
}

async function appendJobLogs({ jobId, workerId, leaseId, lines,batchId }) {
  const job = await jobService.isJobOwnedBy(jobId, workerId, leaseId);
  if (!job) throw ApiError.forbidden('Job is not claimed by this worker.');
  const deploymentId = job.type === 'deploy' ? job.deploymentId : job.targetDeploymentId;
  if (!deploymentId) return { stored: 0 };
  if (!Array.isArray(lines) || lines.length === 0) return { stored: 0 };

  if(batchId!==undefined && (typeof batchId!=='string'||!/^[a-f0-9-]{36}$/.test(batchId)))throw ApiError.badRequest('Invalid batch id.');
  if(lines.length>500)throw ApiError.badRequest('Log batch too large.');
  const prefix=batchId ? jobId+'-'+job.attempts+'-'+batchId+'-' : null;
  if(prefix && await DeploymentLog.countDocuments({deploymentId,eventKey:{$in:lines.map((_,i)=>prefix+i)}})===lines.length)
    return {stored:lines.length};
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

  const updated = await Deployment.findOneAndUpdate({_id:deploymentId,jobId,activeLease:leaseId}, { $inc: { logSeq: safeLines.length }, $set: { logsAvailable: true } }, { new: true });
  if(!updated)throw ApiError.conflict('Log lease changed.');
  const firstSeq = updated.logSeq - safeLines.length;
  const docs = safeLines.map((entry, index) => ({
    deploymentId,
    seq: firstSeq + index + 1,
    stream: entry.stream,
    line: entry.line,
    at: new Date(),
  }));
  if(prefix)await DeploymentLog.bulkWrite(docs.map((doc,i)=>({updateOne:{
    filter:{deploymentId,eventKey:prefix+i},update:{$setOnInsert:{...doc,eventKey:prefix+i}},upsert:true
  }})));
  else await DeploymentLog.insertMany(docs,{ordered:false});
  return { stored: docs.length };
}


async function completeJob({jobId,workerId,leaseId,status,error}) {
  if (!['done','failed','cancelled'].includes(status)) throw ApiError.badRequest('Invalid completion.');
  if(!leaseId) throw ApiError.forbidden('Missing lease.');
  const prior=await Job.findOne({_id:jobId,lastLease:leaseId,lastWorker:workerId,lastOutcome:status});
  if (prior) return {requeued:prior.status==='pending',duplicate:true};
  const job=await jobService.isJobOwnedBy(jobId,workerId,leaseId);
  if (!job) throw ApiError.forbidden('Inactive job lease.');
  if(status==='done') throw ApiError.conflict('Final status must be acknowledged first.');
  const result=await reportJobStatus({jobId,workerId,leaseId,update:{status,error:{message:error,phase:'worker'}}});
  return {requeued:result.status==='queued'};
}

let running=false;
async function requeueExpiredJobsOnce() {
  if (running) return;
  running=true;
  try {
    // Reconcile receipts persisted before an interrupted completion acknowledgement.
    for (const job of await Job.find({status:'claimed',leaseExpiresAt:{$lte:new Date()}}).limit(100)) {
      const d=await Deployment.findOne({jobId:job._id,'receipt.leaseId':job.leaseId});
      if (!d) continue;
      const r=d.receipt;
      await Job.updateOne({_id:job._id,status:'claimed',leaseId:job.leaseId,leaseExpiresAt:{$lte:new Date()}},
        {$set:{status:r.retryMs?'pending':r.status,started:!r.retryMs,lastLease:job.leaseId,lastOutcome:r.status,lastWorker:job.claimedBy,
          claimedBy:null,leaseId:null,doneAt:r.retryMs?null:new Date(),leaseExpiresAt:null,nextRunAt:new Date(Date.now()+r.retryMs)},
          ...(r.retryMs?{$inc:{storageRetries:1}}:{})});
    }
    for(const {job,requeued} of await jobService.requeueExpiredJobs()) {
      const filter={jobId:job._id,activeLease:job.leaseId};
      const deployment=await Deployment.findOne(filter);
      if (!deployment) continue;
      const patch={activeLease:null,pendingAction:null};
      if (requeued) patch.status='queued';
      else {
        if(job.type==='deploy') patch.status=deployment.cancelRequested?'cancelled':'failed';
        patch.finishedAt=new Date();
        deployment.error={phase:'timeout',category:'worker_lease_expiry',message:'Worker lease expired.'};
        await analyzeDeploymentFailure(deployment,{workerId:job.claimedBy});
        patch.error=deployment.error.toObject();
        patch.rootCauseAnalysis=deployment.rootCauseAnalysis.toObject();
      }
      await Deployment.updateOne(filter,{$set:patch});
    }
    // Reconcile interrupted inserts on standalone MongoDB as well as replica sets.
    const cutoff = new Date(Date.now()-120000);
    const stale=await Deployment.find({updatedAt:{$lt:cutoff},jobId:{$ne:null},
      $or:[{status:{$in:['queued','building','deploying']}},{pendingAction:{$ne:null}}]}).limit(100);
    for (const d of stale) {
      const job=await Job.findById(d.jobId);
      if (job && ['claimed','pending'].includes(job.status)) continue;
      const patch = {activeLease:null,pendingAction:null,executionNote:'Queue interrupted. Review before retrying.'};
      if(!d.pendingAction) Object.assign(patch,{status:'failed',finishedAt:new Date(),error:{phase:'queue',message:'Job unavailable.'}});
      await Deployment.updateOne({_id:d._id,jobId:d.jobId,updatedAt:d.updatedAt},{$set:patch});
    }
  } finally { running=false; }
}
async function renewJobLease({jobId,workerId,leaseId}) {
  const job=await jobService.renewLease(jobId,workerId,leaseId);
  if (!job) throw ApiError.forbidden('Lease expired or superseded.');
  return {ok:true,leaseExpiresAt:job.leaseExpiresAt};
}
module.exports = {
  getWorkerStatus, heartbeat, createDeployment, getDeploymentStatus, getDeploymentLogs,
  cancelDeployment, stopDeployment, restartDeployment, redeployProject, getDeploymentUrl,
  claimNextJob, reportJobStatus, appendJobLogs, completeJob, renewJobLease, requeueExpiredJobsOnce,
  deploymentLogSystem,
};