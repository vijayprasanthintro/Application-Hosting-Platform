const router = require('express').Router();
const authController = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');
const { createLimiter } = require('../middleware/rateLimit');
const config = require('../config/env');

const authLimiter = createLimiter({
  name: 'auth',
  windowMs: config.rateLimit.authWindowMs,
  max: config.rateLimit.authMax,
  keyFn: (req) => `${req.ip}|${(req.body && req.body.email) || ''}`,
});

router.get('/csrf', authController.csrf);
router.post('/register', authLimiter, authController.register);
router.post('/login', authLimiter, authController.login);
router.post('/logout', authController.logout);
router.get('/me', requireAuth, authController.me);
router.patch('/profile', requireAuth, authController.updateProfile);
router.post('/password', requireAuth, authLimiter, authController.changePassword);

module.exports = router;
