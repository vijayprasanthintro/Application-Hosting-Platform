const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const asyncHandler = require('../utils/asyncHandler');
const activityService = require('../services/activityService');
const deploymentService = require('../services/deploymentService');
const githubService = require('../services/githubService');
const { DEPLOYMENT_STATUSES } = require('../config/constants');

const overview = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const [projects, deployments, latest, readyReal] = await Promise.all([
    Project.countDocuments({ userId }),
    Deployment.aggregate([
      { $match: { userId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Deployment.find({ userId }).sort({ createdAt: -1 }).limit(6).lean(),
    Deployment.countDocuments({userId,status:'ready',simulated:false,executor:'docker','healthCheck.status':'healthy'}),
  ]);

  const byStatus = Object.fromEntries(DEPLOYMENT_STATUSES.map((s) => [s, 0]));
  for (const row of deployments) byStatus[row._id] = row.count;
  const totalDeployments = deployments.reduce((sum, row) => sum + row.count, 0);

  const projectIds = [...new Set(latest.map((d) => String(d.projectId)))];
  const projectDocs = projectIds.length ? await Project.find({ _id: { $in: projectIds } }).select('name type').lean() : [];
  const nameById = new Map(projectDocs.map((p) => [String(p._id), p.name]));

  const workerStatus = await deploymentService.getWorkerStatus();
  const activity = await activityService.list(userId, 8);

  res.json({
    stats: {
      projects,
      deployments: { total: totalDeployments, readyReal, byStatus },
    },
    recentDeployments: latest.map((d) => ({
      ...Deployment.hydrate(d).toClient(),
      projectName: nameById.get(String(d.projectId)) || 'Unknown project',
    })),
    activity: activity.map((a) => ({ id: String(a._id), type: a.type, message: a.message, createdAt: a.createdAt })),
    deploymentMode: workerStatus,
    github: {
      configured: githubService.isConfigured(),
      connected: Boolean(req.user.github && req.user.github.connected),
      login: (req.user.github && req.user.github.login) || null,
    },
    hasData: projects > 0 || totalDeployments > 0,
  });
});

module.exports = { overview };
