const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const Job = require('../models/Job');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const deploymentService = require('../services/deploymentService');
const { DEPLOYMENT_STATUSES } = require('../config/constants');

const listDeployments = asyncHandler(async (req, res) => {
  const filter = { userId: req.user._id };
  if (req.query.projectId) filter.projectId = req.query.projectId;
  if (req.query.status && DEPLOYMENT_STATUSES.includes(req.query.status)) filter.status = req.query.status;
  if (req.query.q) {
    const pattern = { $regex: String(req.query.q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    filter.$or = [{ 'source.repoUrl': pattern }, { 'source.branch': pattern }, { 'source.commitMessage': pattern }];
  }
  const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
  const deployments = await Deployment.find(filter).sort({ createdAt: -1 }).limit(limit).lean();

  const projectIds = [...new Set(deployments.map((d) => String(d.projectId)))];
  const projects = projectIds.length ? await Project.find({ _id: { $in: projectIds } }).select('name type').lean() : [];
  const nameById = new Map(projects.map((p) => [String(p._id), p.name]));

  res.json({
    deployments: deployments.map((d) => ({ ...Deployment.hydrate(d).toClient(), projectName: nameById.get(String(d.projectId)) || 'Unknown project' })),
  });
});

const getDeployment = asyncHandler(async (req, res) => {
  const deployment = await deploymentService.getDeploymentStatus({ deploymentId: req.params.deploymentId, userId: req.user._id });
  const project = await Project.findById(deployment.projectId).select('name type').lean();
  const job = deployment.jobId ? await Job.findById(deployment.jobId).lean() : null;
  const recovery=await Deployment.findOne({recoveryOf:deployment._id,userId:req.user._id}).select('_id status simulated').lean();
  const workerStatus = await deploymentService.getWorkerStatus();
  res.json({
    deployment: { ...deployment.toClient(), projectName: project ? project.name : 'Unknown project', projectType: project ? project.type : null },
    recovery:recovery?{id:String(recovery._id),status:recovery.status,simulated:recovery.simulated}:null,
    job: job ? { id: String(job._id), status: job.status, attempts: job.attempts, maxAttempts: job.maxAttempts, lastError: job.lastError } : null,
    workerStatus,
  });
});

const getLogs = asyncHandler(async (req, res) => {
  const result = await deploymentService.getDeploymentLogs({
    deploymentId: req.params.deploymentId,
    userId: req.user._id,
    since: req.query.since,
    limit: req.query.limit,
  });
  res.json(result);
});

const createDeployment = asyncHandler(async (req, res) => {
  const projectId=req.params.projectId || req.body?.projectId;
  if(typeof projectId!=='string' || !/^[0-9a-f]{24}$/i.test(projectId))throw ApiError.badRequest('A valid projectId is required.');
  const deployment = await deploymentService.createDeployment({ projectId, userId: req.user._id, kind: 'deploy' });
  const workerStatus = await deploymentService.getWorkerStatus();
  res.status(201).json({ deployment: deployment.toClient(), workerStatus });
});

const redeploy = asyncHandler(async (req, res) => {
  const projectId = req.body && req.body.projectId;
  if(typeof projectId!=='string' || !/^[0-9a-f]{24}$/i.test(projectId))throw ApiError.badRequest('A valid projectId is required.');
  const deployment = await deploymentService.redeployProject({ projectId, userId: req.user._id });
  const workerStatus = await deploymentService.getWorkerStatus();
  res.status(201).json({ deployment: deployment.toClient(), workerStatus });
});

const recover = asyncHandler(async (req,res)=>{
  const userId=req.user._id;
  const source=await deploymentService.getDeploymentStatus({deploymentId:req.params.deploymentId,userId});
  if(req.body?.action!=='retry-current-config' || req.body?.confirm!==true)
    throw ApiError.badRequest('Confirm a retry with the current project settings.');
  if(source.status!=='failed' || source.pendingAction || source.activeLease || source.recoveryDepth>=2)
    throw ApiError.conflict('This attempt cannot be recovered.');
  // Fail closed even on installations with automatic index creation disabled.
  const indexes=await Deployment.collection.indexes();
  if(!indexes.some(i=>i.unique && i.key.recoveryKey===1 && Object.keys(i.key).length===1))
    throw ApiError.conflict('Recovery requires the unique recovery index.');
  try {
    const deployment=await deploymentService.createDeployment({projectId:source.projectId,userId,kind:'redeploy',recovery:source});
    res.status(201).json({deployment:deployment.toClient()});
  } catch(err) {
    if(err.code===11000)throw ApiError.conflict('A recovery attempt already exists.');
    throw err;
  }
});

const cancel = asyncHandler(async (req, res) => {
  const deployment = await deploymentService.cancelDeployment({ deploymentId: req.params.deploymentId, userId: req.user._id });
  res.json({ deployment: deployment.toClient() });
});

const stop = asyncHandler(async (req, res) => {
  const deployment = await deploymentService.stopDeployment({ deploymentId: req.params.deploymentId, userId: req.user._id });
  res.json({ deployment: deployment.toClient() });
});

const restart = asyncHandler(async (req, res) => {
  const deployment = await deploymentService.restartDeployment({ deploymentId: req.params.deploymentId, userId: req.user._id });
  res.json({ deployment: deployment.toClient() });
});

const workerStatus = asyncHandler(async (req, res) => {
  res.json(await deploymentService.getWorkerStatus());
});

module.exports = { recover, listDeployments, getDeployment, getLogs, createDeployment, redeploy, cancel, stop, restart, workerStatus };
