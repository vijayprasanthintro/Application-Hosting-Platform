const jwt = require('jsonwebtoken');
const config = require('../config/env');
const ApiError = require('../utils/ApiError');
const User = require('../models/User');

const TOKEN_COOKIE = 'visabel_token';

function readToken(req) {
  if (req.cookies && req.cookies[TOKEN_COOKIE]) return req.cookies[TOKEN_COOKIE];
  const header = req.get('authorization') || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

function signToken(user) {
  return jwt.sign({ sub: String(user._id), email: user.email }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
}

async function loadUserFromToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw ApiError.unauthorized('Your session has expired. Please sign in again.', 'SESSION_EXPIRED');
    }
    throw ApiError.unauthorized('Invalid session. Please sign in again.', 'SESSION_INVALID');
  }
  const user = await User.findById(payload.sub).select('+passwordHash');
  if (!user) throw ApiError.unauthorized('Account no longer exists.', 'SESSION_INVALID');
  return user;
}

async function requireAuth(req, res, next) {
  try {
    const token = readToken(req);
    if (!token) throw ApiError.unauthorized();
    req.user = await loadUserFromToken(token);
    next();
  } catch (err) {
    next(err);
  }
}

async function optionalAuth(req, res, next) {
  try {
    const token = readToken(req);
    if (token) req.user = await loadUserFromToken(token);
  } catch (err) { /* unauthenticated requests continue as guest */ }
  next();
}

module.exports = { requireAuth, optionalAuth, signToken, loadUserFromToken, TOKEN_COOKIE };
