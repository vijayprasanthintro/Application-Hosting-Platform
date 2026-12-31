const {randomUUID}=require('node:crypto');
const RevokedSession=require('../models/RevokedSession');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const ApiError = require('../utils/ApiError');
const User = require('../models/User');

const TOKEN_COOKIE = 'visabel_token';
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
// Sliding sessions are capped so activity cannot extend a session forever.
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function readToken(req) {
  if (req.cookies && req.cookies[TOKEN_COOKIE]) return { token: req.cookies[TOKEN_COOKIE], fromCookie: true };
  const header = req.get('authorization') || '';
  if (header.startsWith('Bearer ')) return { token: header.slice(7).trim(), fromCookie: false };
  return { token: null, fromCookie: false };
}

function signToken(user, issued = Math.floor(Date.now() / 1000), jti=randomUUID()) {
  return jwt.sign({ sub: String(user._id), email: user.email, sid: user.sessionVersion || 0, issued, jti }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
}

function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  };
}

function parseDurationMs(value, fallbackMs) {
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(String(value || '').trim());
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const unit = (match[2] || 'ms').toLowerCase();
  const factor = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[unit] || 1;
  return amount * factor;
}

/**
 * Sliding session: when a valid cookie session is more than half-way through
 * its lifetime, re-issue the cookie so an actively used session does not expire
 * mid-use. Renewal stops after SESSION_MAX_AGE_MS from the original login.
 */
function maybeRenewSession(req, res, user, payload) {
  try {
    if (!req.cookies || !req.cookies[TOKEN_COOKIE]) return;
    if (!payload || !payload.iat || !payload.exp) return;
    const issuedAt = payload.iat * 1000;
    const expiresAt = payload.exp * 1000;
    const now = Date.now();
    if (now - issuedAt > SESSION_MAX_AGE_MS) return;
    const lifetime = expiresAt - issuedAt;
    if (lifetime <= 0) return;
    const remaining = expiresAt - now;
    if (remaining > lifetime / 2) return;
    res.cookie(TOKEN_COOKIE, signToken(user, payload.issued || payload.iat,sessionId(payload)), authCookieOptions());
  } catch { /* session renewal must never fail a request */ }
}

async function loadUserFromToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Your session has expired. Please sign in again.', 'SESSION_EXPIRED');
    }
    throw ApiError.unauthorized('Invalid session. Please sign in again.', 'SESSION_INVALID');
  }
  const issued = Number(payload.issued || payload.iat);
  if (!issued || !payload.exp || Date.now() - issued * 1000 > SESSION_MAX_AGE_MS) {
    throw ApiError.unauthorized('Please sign in again.', 'SESSION_EXPIRED');
  }
  if(await RevokedSession.exists({_id:sessionId(payload)})) throw ApiError.unauthorized('Session ended.','SESSION_INVALID');
  const user = await User.findById(payload.sub);
  if (!user || (payload.sid || 0) !== user.sessionVersion) throw ApiError.unauthorized('Account no longer exists.', 'SESSION_INVALID');
  return { user, payload };
}

function sessionId(payload){
  return payload.jti || 'legacy-'+payload.sub+'-'+(payload.issued || payload.iat);
}

async function revokeSession(req){
  const {token}=readToken(req);
  if(!token)return;
  let payload;
  try { payload=jwt.verify(token,config.jwtSecret,{algorithms:['HS256']}); }
  catch { return; }
  const issued=Number(payload.issued || payload.iat);
  if(!issued || Date.now() - issued*1000 > SESSION_MAX_AGE_MS)return;
  await RevokedSession.updateOne({_id:sessionId(payload)},
    {$setOnInsert:{expiresAt:new Date(issued*1000+SESSION_MAX_AGE_MS)}},{upsert:true});
}

async function requireAuth(req, res, next) {
  try {
    const { token } = readToken(req);
    if (!token) throw ApiError.unauthorized();
    const { user, payload } = await loadUserFromToken(token);
    req.user = user;
    maybeRenewSession(req, res, user, payload);
    next();
  } catch (err) {
    next(err);
  }
}

async function optionalAuth(req, res, next) {
  try {
    const { token } = readToken(req);
    if (token) {
      const { user, payload } = await loadUserFromToken(token);
      req.user = user;
      maybeRenewSession(req, res, user, payload);
    }
  } catch (err) { /* unauthenticated requests continue as guest */ }
  next();
}

module.exports = { revokeSession, requireAuth, optionalAuth, signToken, loadUserFromToken, maybeRenewSession, authCookieOptions, TOKEN_COOKIE };
