const router = require('express').Router();
const projectController = require('../controllers/projectController');
const deploymentController = require('../controllers/deploymentController');
const { requireAuth } = require('../middleware/auth');

router.use(requireAuth);

router.get('/', projectController.listProjects);
router.post('/', projectController.createProject);
router.get('/:projectId', projectController.getProject);
router.patch('/:projectId', projectController.updateProject);
router.delete('/:projectId', projectController.deleteProject);

router.post('/:projectId/env', projectController.addEnvVar);
router.post('/:projectId/env/bulk', projectController.bulkUpsertEnvVars);
router.patch('/:projectId/env/:envId', projectController.updateEnvVar);
router.delete('/:projectId/env/:envId', projectController.deleteEnvVar);

router.post('/:projectId/deployments', deploymentController.createDeployment);

module.exports = router;
