const mongoose = require('mongoose');
const { JOB_TYPES, JOB_STATUSES } = require('../config/constants');

const jobSchema = new mongoose.Schema({
  type: { type: String, enum: JOB_TYPES, required: true },
  deploymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Deployment', default: null, index: true },
  targetDeploymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Deployment', default: null },
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: JOB_STATUSES, default: 'pending', index: true },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 1 },
  targetWorker: { type: String, default:null },
  executor: { type:String, enum:['docker','simulator',null], default:null },
  leaseId: String, lastLease: String, lastWorker: String, lastOutcome: String,
  started: {type:Boolean, default:false},
  storageRetries: { type: Number, default: 0 },
  claimedBy: { type: String, default: null },
  leaseExpiresAt: { type: Date, default: null },
  nextRunAt: { type: Date, default: () => new Date() },
  lastError: { type: String, default: null },
  doneAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('Job', jobSchema);
