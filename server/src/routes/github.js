const router = require('express').Router();
const githubController = require('../controllers/githubController');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const config = require('../config/env');

router.get('/callback', optionalAuth, (req, res, next) => {
  if (!req.user) return res.redirect(`${config.clientOrigin}/login?next=%2Fsettings%3Fgithub%3Dexpired`);
  return githubController.callback(req, res, next);
});

router.use(requireAuth);

router.get('/status', githubController.status);
router.get('/connect', githubController.connect);
router.get('/callback', githubController.callback);
router.delete('/disconnect', githubController.disconnect);
router.get('/repos', githubController.repos);
router.get('/tree', githubController.tree);
router.get('/analyze', githubController.analyze);
router.post('/validate', githubController.validateRepo);
router.post('/token', githubController.connectToken);
router.post('/token/test', githubController.testToken);

module.exports = router;
