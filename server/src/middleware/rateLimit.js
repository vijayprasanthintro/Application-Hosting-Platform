const ApiError = require('../utils/ApiError');

const stores = new Map();

function createLimiter({ windowMs, max, name = 'default', keyFn }) {
  if (!stores.has(name)) stores.set(name, new Map());
  const hits = stores.get(name);

  return function rateLimit(req, res, next) {
    const key = keyFn ? keyFn(req) : (req.ip || 'unknown');
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { windowStart: now, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (hits.size > 10000) {
      for (const [k, v] of hits) if (now - v.windowStart >= windowMs) hits.delete(k);
    }
    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.windowStart + windowMs - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      return next(new ApiError(429, 'Too many requests. Please wait and try again.', 'RATE_LIMITED'));
    }
    next();
  };
}

function resetLimiters() {
  for (const hits of stores.values()) hits.clear();
}

module.exports = { createLimiter, resetLimiters };
