const bcrypt = require('bcryptjs');
const config = require('../config/env');
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const activityService = require('../services/activityService');
const { signToken, TOKEN_COOKIE, authCookieOptions } = require('../middleware/auth');
const { assertFields, isEmail, isStrongPassword, NAME_PATTERN } = require('../utils/validators');

function setAuthCookies(res, user) {
  res.cookie(TOKEN_COOKIE, signToken(user), authCookieOptions());
}

function clearAuthCookies(res) {
  res.clearCookie(TOKEN_COOKIE, { path: '/' });
}

const register = asyncHandler(async (req, res) => {
  const data = assertFields(req.body, {
    name: { required: true, type: 'string', min: 2, max: 60, pattern: NAME_PATTERN, message: 'Name must be 2-60 characters (letters, numbers, spaces, dots, dashes).' },
    email: { required: true, type: 'string', max: 160 },
    password: { required: true, type: 'string', min: 8, max: 128, trim: false },
  });
  if (!isEmail(data.email)) throw ApiError.badRequest('Please provide a valid email address.', [{ field: 'email', message: 'Invalid email.' }]);
  if (Buffer.byteLength(data.password)>72 || !isStrongPassword(data.password)) {
    throw ApiError.badRequest('Password is too weak.', [{ field: 'password', message: 'Use at least 8 characters including a letter and a number.' }]);
  }
  const email = data.email.toLowerCase();
  const existing = await User.findOne({ email });
  if (existing) throw ApiError.conflict('An account with this email already exists.', 'EMAIL_TAKEN');

  const user = await User.create({ name: data.name, email, passwordHash: await bcrypt.hash(data.password, 10) });
  setAuthCookies(res, user);
  await activityService.record(user._id, 'account.registered', `Welcome to VISABEL, ${user.name}!`);
  res.status(201).json({ user: user.toClient(), csrfToken: req.csrfToken });
});

const login = asyncHandler(async (req, res) => {
  const data = assertFields(req.body, {
    email: { required: true, type: 'string', max: 160 },
    password: { required: true, type: 'string', min: 1, max: 128, trim: false },
  });
  const user = await User.findOne({ email: data.email.toLowerCase() }).select('+passwordHash');
  const valid = user ? await bcrypt.compare(data.password, user.passwordHash) : false;
  if (!user || !valid) throw ApiError.unauthorized('Email or password is incorrect.', 'INVALID_CREDENTIALS');
  setAuthCookies(res, user);
  res.json({ user: user.toClient(), csrfToken: req.csrfToken });
});

const logout = asyncHandler(async (req, res) => {
  await require('../middleware/auth').revokeSession(req);
  clearAuthCookies(res);
  res.json({ ok: true });
});

const me = asyncHandler(async (req, res) => {
  res.json({ user: req.user.toClient(), csrfToken: req.csrfToken });
});

const csrf = asyncHandler(async (req, res) => {
  res.json({ csrfToken: req.csrfToken });
});

const updateProfile = asyncHandler(async (req, res) => {
  const data = assertFields(req.body, {
    name: { required: true, type: 'string', min: 2, max: 60, pattern: NAME_PATTERN, message: 'Name must be 2-60 characters (letters, numbers, spaces, dots, dashes).' },
  });
  req.user.name = data.name;
  await req.user.save();
  res.json({ user: req.user.toClient() });
});

const changePassword = asyncHandler(async (req, res) => {
  const data = assertFields(req.body, {
    currentPassword: { required: true, type: 'string', min: 1, max: 128, trim: false },
    newPassword: { required: true, type: 'string', min: 8, max: 128, trim: false },
  });
  if (Buffer.byteLength(data.newPassword)>72 || !isStrongPassword(data.newPassword)) {
    throw ApiError.badRequest('New password is too weak.', [{ field: 'newPassword', message: 'Use at least 8 characters including a letter and a number.' }]);
  }
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!(await bcrypt.compare(data.currentPassword, user.passwordHash))) {
    throw ApiError.unauthorized('Current password is incorrect.', 'INVALID_CREDENTIALS');
  }
  user.sessionVersion += 1;
  user.passwordHash = await bcrypt.hash(data.newPassword, 10);
  await user.save();
  setAuthCookies(res, user);
  res.json({ ok: true });
});

module.exports = { register, login, logout, me, csrf, updateProfile, changePassword };
