'use strict';
const { randomUUID } = require('node:crypto');
const Job = require('../models/Job');
const { maxAttemptsFor } = require('./retryPolicy');
const ApiError = require('../utils/ApiError');
const LEASE = 60000;

async function createJob({ type, deploymentId = null, targetDeploymentId = null, projectId, userId,
  targetWorker = null, executor = null, _id, status = 'pending', maxAttempts = maxAttemptsFor(type) }) {
  return Job.create({ _id, type, deploymentId, targetDeploymentId, projectId, userId, targetWorker, executor, status, maxAttempts });
}

function owned(jobId, workerId, leaseId) {
  if (!jobId || !workerId || !leaseId) throw ApiError.forbidden('An active job lease is required.');
  return { _id: jobId, claimedBy: workerId, status: 'claimed', leaseId, leaseExpiresAt: { $gt: new Date() } };
}

async function claimNextJob(workerId, executor) {
  if (!workerId || !['docker','simulator'].includes(executor)) return null;
  return Job.findOneAndUpdate({
    status: 'pending', nextRunAt: { $lte: new Date() },
    targetWorker: { $in: [null, workerId] }, executor: { $in: [null, executor] },
  }, {
    $set: { status: 'claimed', claimedBy: workerId, executor, leaseId: randomUUID(),
      leaseExpiresAt: new Date(Date.now() + LEASE) },
    $inc: { attempts: 1 },
  }, { sort: { createdAt: 1 }, new: true });
}
function isJobOwnedBy(jobId, workerId, leaseId) {
  return Job.findOne(owned(jobId, workerId, leaseId));
}
function renewLease(jobId, workerId, leaseId) {
  return Job.findOneAndUpdate(owned(jobId, workerId, leaseId),
    { $set: { leaseExpiresAt: new Date(Date.now() + LEASE) } }, { new: true });
}
async function finish(job, status, error, retryMs = 0, storage = false) {
  const patch = { status, lastError: error || null, doneAt: new Date(), leaseExpiresAt: null,
    lastLease: job.leaseId, lastWorker: job.claimedBy, lastOutcome: status, leaseId: null, claimedBy: null };
  if (retryMs) Object.assign(patch,{started:false,status:'pending', doneAt:null, nextRunAt:new Date(Date.now()+retryMs)});
  const result = await Job.findOneAndUpdate(owned(job._id, job.claimedBy, job.leaseId),
    { $set: patch, ...(storage ? { $inc:{ storageRetries:1 } } : {}) }, {new:true});
  if (!result) throw ApiError.forbidden('Lease expired or superseded.');
  return result;
}
async function requeueExpiredJobs() {
  const now = new Date();
  const candidates = await Job.find({status:'claimed',leaseExpiresAt:{$lte:now}}).limit(100);
  const results = [];
  for (const job of candidates) {
    // Never replay a running build without reconciliation of its resources.
    const requeued = job.type === 'deploy' && !job.started && job.attempts < job.maxAttempts;
    const result = await Job.findOneAndUpdate({
      _id:job._id, status:'claimed', leaseId:job.leaseId, claimedBy:job.claimedBy,
      leaseExpiresAt:{ $lte:now },started:job.started
    },{ $set:{status:requeued?'pending':'failed', claimedBy:null, leaseId:null,
      leaseExpiresAt:null, doneAt:requeued?null:now, nextRunAt:new Date(Date.now()+15000),
      lastError:'Worker lease expired.'} });
    if (result) results.push({job,requeued});
  }
  return results;
}
module.exports = { createJob, owned, claimNextJob, isJobOwnedBy, finish, renewLease, requeueExpiredJobs };
