const router = require('express').Router();
const workerController = require('../controllers/workerController');
const { requireWorkerAuth } = require('../middleware/workerAuth');
const { createLimiter } = require('../middleware/rateLimit');

const limiter = createLimiter({ name: 'worker', windowMs: 60 * 1000, max: 1200 });

router.use(requireWorkerAuth, limiter);

router.post('/heartbeat', workerController.heartbeat);
router.get('/jobs/pending', workerController.claimJob);
router.get('/jobs/:jobId/state', workerController.jobState);
router.post('/jobs/:jobId/status', workerController.reportStatus);
router.post('/jobs/:jobId/logs', workerController.appendLogs);
router.post('/jobs/:jobId/complete', workerController.completeJob);
router.post('/jobs/:jobId/lease', workerController.renewLease);

module.exports = router;
