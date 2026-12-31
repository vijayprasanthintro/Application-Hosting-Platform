const mongoose = require('mongoose');

const workerSchema = new mongoose.Schema({
  workerId: { type: String, required: true, unique: true },
  executor: { type: String, enum: ['simulator', 'docker'], default: 'simulator' },
  version: { type: String, default: '' },
  host: { type: String, default: '' },
  capabilities: { type: [String], default: [] },
  lastSeenAt: { type: Date, default: Date.now },
  activeJobs: { type: Number, default: 0 },
  storage: { type: Object, default: null },
}, { timestamps: true });

module.exports = mongoose.model('Worker', workerSchema);
