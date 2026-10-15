const Activity = require('../models/Activity');

async function record(userId, type, message, meta = null) {
  try {
    await Activity.create({ userId, type, message, meta });
  } catch { /* activity logging must never break the main flow */ }
}

async function list(userId, limit = 12) {
  return Activity.find({ userId }).sort({ createdAt: -1 }).limit(limit).lean();
}

module.exports = { record, list };
