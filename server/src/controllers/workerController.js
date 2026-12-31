const Job = require('../models/Job');
const Deployment = require('../models/Deployment');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const heartbeat = asyncHandler(async (req, res) => {
  const deploymentService = require('../services/deploymentService');
  res.json(await deploymentService.heartbeat({
    workerId: req.workerId,
    executor: req.body && req.body.executor,
    version: req.body && req.body.version,
    host: req.body && req.body.host,
    capabilities: req.body && req.body.capabilities,
    activeJobs: req.body && req.body.activeJobs,
    storage: req.body && req.body.storage,
  }));
});

const claimJob = asyncHandler(async (req, res) => {
  const deploymentService = require('../services/deploymentService');
  const result = await deploymentService.claimNextJob(req.workerId);
  if (!result) return res.json({ job: null });
  res.json(result);
});

const jobState = asyncHandler(async (req, res) => {
  const job = await require('../services/jobService').isJobOwnedBy(req.params.jobId,req.workerId,req.leaseId);
  if (!job || job.claimedBy !== req.workerId) throw ApiError.forbidden('Job is not claimed by this worker.');
  const subjectId = job.type === 'deploy' ? job.deploymentId : job.targetDeploymentId;
  const deployment = subjectId ? await Deployment.findById(subjectId).lean() : null;
  res.json({
    jobId: String(job._id),
    status: deployment ? deployment.status : null,
    cancelRequested: deployment ? Boolean(deployment.cancelRequested) : false,
    jobStatus: job.status,
  });
});

const reportStatus = asyncHandler(async (req, res) => {
  const deploymentService = require('../services/deploymentService');
  const body = req.body || {};
  const deployment = await deploymentService.reportJobStatus({
    jobId: req.params.jobId, leaseId: req.leaseId,
    workerId: req.workerId,
    update: {
      logsIncomplete:body.logsIncomplete===true,
      status: body.status,
      commit: body.commit,
      simulated: body.simulated,
      executor: body.executor,
      workerId: req.workerId,
      containerRef: body.containerRef,
      components: body.components,
      url: body.url,
      healthCheck: body.healthCheck,
      error: body.error,
    },
  });
  res.json({ ok: true, status: deployment.status });
});

const appendLogs = asyncHandler(async (req, res) => {
  const deploymentService = require('../services/deploymentService');
  const body = req.body || {};
  res.json(await deploymentService.appendJobLogs({
    jobId: req.params.jobId, leaseId: req.leaseId,
    workerId: req.workerId,
    batchId: body.batchId,
    lines: body.lines || [],
  }));
});

const completeJob = asyncHandler(async (req, res) => {
  const deploymentService = require('../services/deploymentService');
  const body = req.body || {};
  const result = await deploymentService.completeJob({
    jobId: req.params.jobId, leaseId: req.leaseId,
    workerId: req.workerId,
    status: body.status || 'done',
    error: body.error || null,
  });
  res.json({ ok: true, ...result });
});

const renewLease = asyncHandler(async (req, res) => {
  const deploymentService = require('../services/deploymentService');
  const result = await deploymentService.renewJobLease({
    jobId: req.params.jobId, leaseId: req.leaseId,
    workerId: req.workerId,
  });
  res.json(result);
});

module.exports = { heartbeat, claimJob, jobState, reportStatus, appendLogs, completeJob, renewLease };
