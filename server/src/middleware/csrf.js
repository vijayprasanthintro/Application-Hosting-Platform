const crypto = require('crypto');
const ApiError = require('../utils/ApiError');

const CSRF_COOKIE = 'visabel_csrf';
const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function ensureCsrfCookie(req, res, next) {
  let token = req.cookies && req.cookies[CSRF_COOKIE];
  if (!token || token.length < 32) {
    token = crypto.randomBytes(24).toString('hex');
    res.cookie(CSRF_COOKIE, token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: require('../config/env').cookieSecure,
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    // Make the new value visible to handlers that read req.cookies in the same request.
    req.cookies = req.cookies || {};
    req.cookies[CSRF_COOKIE] = token;
  }
  req.csrfToken = token;
  next();
}

function requireCsrf(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const cookieToken = req.cookies && req.cookies[CSRF_COOKIE];
  const headerToken = req.get(CSRF_HEADER);
  if (!cookieToken || !headerToken || Buffer.byteLength(cookieToken) !== Buffer.byteLength(headerToken) ||
      !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))) {
    return next(new ApiError(403, 'CSRF token missing or invalid. Refresh the page and try again.', 'CSRF_INVALID'));
  }
  next();
}

module.exports = { ensureCsrfCookie, requireCsrf, CSRF_COOKIE, CSRF_HEADER };
