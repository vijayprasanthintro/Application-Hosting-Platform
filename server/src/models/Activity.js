const mongoose = require('mongoose');

const activitySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['project.created', 'project.updated', 'project.deleted', 'deployment.created', 'deployment.ready', 'deployment.failed', 'deployment.stopped', 'deployment.cancelled', 'github.connected', 'github.disconnected', 'account.registered', 'env.updated'], required: true },
  message: { type: String, required: true, maxlength: 300 },
  meta: { type: Object, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

module.exports = mongoose.model('Activity', activitySchema);
