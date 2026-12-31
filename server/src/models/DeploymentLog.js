const mongoose = require('mongoose');

const deploymentLogSchema = new mongoose.Schema({
  deploymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Deployment', required: true, index: true },
  eventKey:String,
  seq: { type: Number, required: true },
  stream: { type: String, enum: ['stdout', 'stderr', 'system'], default: 'stdout' },
  line: { type: String, required: true },
  at: { type: Date, default: Date.now },
});

deploymentLogSchema.index({eventKey:1},{unique:true,sparse:true});
deploymentLogSchema.index({ deploymentId: 1, seq: 1 }, { unique: true });

module.exports = mongoose.model('DeploymentLog', deploymentLogSchema);
