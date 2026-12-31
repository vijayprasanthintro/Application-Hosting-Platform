const crypto = require('crypto');
const config = require('../config/env');
const ApiError = require('../utils/ApiError');

function timingSafeEqualString(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireWorkerAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : (req.get('x-visabel-worker-secret') || '');
  if (!token || !timingSafeEqualString(token, config.workerSecret)) {
    return next(new ApiError(401, 'Invalid worker credentials.', 'WORKER_UNAUTHORIZED'));
  }
  const workerId = req.get('x-visabel-worker-id') || '';
  if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(workerId)) return next(ApiError.badRequest('Invalid worker ID.'));
  req.leaseId = req.get('x-visabel-lease');
  req.workerId = workerId;
  next();
}

module.exports = { requireWorkerAuth };
