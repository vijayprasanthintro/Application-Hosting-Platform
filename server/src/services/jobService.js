const Job = require('../models/Job');

async function createJob({ type, deploymentId = null, targetDeploymentId = null, projectId, userId, maxAttempts = 1 }) {
  return Job.create({ type, deploymentId, targetDeploymentId, projectId, userId, maxAttempts });
}

async function claimNextJob(workerId, leaseMs = 60 * 1000) {
  return Job.findOneAndUpdate(
    { status: 'pending', nextRunAt: { $lte: new Date() } },
    {
      $set: { status: 'claimed', claimedBy: workerId, leaseExpiresAt: new Date(Date.now() + leaseMs) },
      $inc: { attempts: 1 },
    },
    { sort: { createdAt: 1 }, new: true }
  );
}

async function isJobOwnedBy(jobId, workerId) {
  const job = await Job.findById(jobId);
  if (!job) return null;
  if (job.claimedBy !== workerId) return null;
  return job;
}

async function completeJob(jobId, status = 'done', error = null) {
  return Job.findByIdAndUpdate(jobId, { $set: { status, lastError: error, doneAt: new Date(), leaseExpiresAt: null } }, { new: true });
}

async function renewLease(jobId, workerId, leaseMs = 60 * 1000) {
  return Job.findOneAndUpdate(
    { _id: jobId, claimedBy: workerId, status: 'claimed' },
    { $set: { leaseExpiresAt: new Date(Date.now() + leaseMs) } },
    { new: true }
  );
}

async function requeueExpiredJobs() {
  const now = new Date();
  const expired = await Job.find({ status: 'claimed', leaseExpiresAt: { $lt: now } });
  const results = [];
  for (const job of expired) {
    if (job.attempts < job.maxAttempts) {
      await Job.findByIdAndUpdate(job._id, {
        $set: { status: 'pending', claimedBy: null, leaseExpiresAt: null, nextRunAt: new Date(Date.now() + 15000), lastError: 'Worker lease expired; requeued.' },
      });
      results.push({ job, requeued: true });
    } else {
      await Job.findByIdAndUpdate(job._id, {
        $set: { status: 'failed', leaseExpiresAt: null, lastError: 'Worker lease expired and no retries remain.', doneAt: now },
      });
      results.push({ job, requeued: false });
    }
  }
  return results;
}

module.exports = { createJob, claimNextJob, isJobOwnedBy, completeJob, renewLease, requeueExpiredJobs };
