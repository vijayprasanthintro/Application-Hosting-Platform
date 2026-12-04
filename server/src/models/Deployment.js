const mongoose = require('mongoose');
const { DEPLOYMENT_STATUSES } = require('../config/constants');

const deploymentSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['deploy', 'redeploy'], default: 'deploy' },
  status: { type: String, enum: DEPLOYMENT_STATUSES, default: 'queued', index: true },
  source: {
    repoUrl: { type: String, default: '' },
    branch: { type: String, default: '' },
    commitSha: { type: String, default: null },
    commitMessage: { type: String, default: null },
    commitAuthor: { type: String, default: null },
  },
  configSnapshot: { type: Object, default: null },
  simulated: { type: Boolean, default: false },
  executor: { type: String, default: null },
  workerId: { type: String, default: null },
  jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', default: null },
  url: { type: String, default: null },
  error: {
    phase: { type: String, default: null },
    message: { type: String, default: null },
    category: { type: String, default: null },
    explanation: { type: String, default: null },
  },
  healthCheck: {
    status: { type: String, default: null },
    code: { type: Number, default: null },
    checkedAt: { type: Date, default: null },
  },
  logsAvailable: { type: Boolean, default: false },
  logSeq: { type: Number, default: 0 },
  cancelRequested: { type: Boolean, default: false },
  pendingAction: { type: String, default: null },
  containerRef: { type: String, default: null },
  executionNote: { type: String, default: null },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
}, { timestamps: true });

deploymentSchema.methods.toClient = function toClient() {
  return {
    id: String(this._id),
    projectId: String(this.projectId),
    userId: String(this.userId),
    kind: this.kind,
    status: this.status,
    source: this.source,
    simulated: this.simulated,
    executor: this.executor,
    workerId: this.workerId,
    jobId: this.jobId ? String(this.jobId) : null,
    url: this.url,
    error: this.error && this.error.message ? this.error : null,
    healthCheck: this.healthCheck && this.healthCheck.status ? this.healthCheck : null,
    logsAvailable: this.logsAvailable,
    logSeq: this.logSeq,
    cancelRequested: this.cancelRequested,
    pendingAction: this.pendingAction,
    executionNote: this.executionNote,
    startedAt: this.startedAt,
    finishedAt: this.finishedAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Deployment', deploymentSchema);
