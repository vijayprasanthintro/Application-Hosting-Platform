const router = require('express').Router();
const deploymentController = require('../controllers/deploymentController');
const { requireAuth } = require('../middleware/auth');

router.use(requireAuth);

router.get('/worker-status', deploymentController.workerStatus);
router.get('/', deploymentController.listDeployments);
router.post('/', deploymentController.createDeployment);
router.post('/redeploy', deploymentController.redeploy);
router.get('/:deploymentId', deploymentController.getDeployment);
router.get('/:deploymentId/logs', deploymentController.getLogs);
router.post('/:deploymentId/recover', deploymentController.recover);
router.post('/:deploymentId/cancel', deploymentController.cancel);
router.post('/:deploymentId/stop', deploymentController.stop);
router.post('/:deploymentId/restart', deploymentController.restart);

module.exports = router;
