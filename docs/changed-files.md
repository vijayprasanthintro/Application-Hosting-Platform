# Changed files and source history

Baseline f731cac. The final documentation commit adds this inventory and the release report. The package name identifies the final documentation revision.

## Implementation commits

- 614b028 Isolate test databases and validate API configuration and readiness
- 358c9ce Enforce session revocation, component scope and attempt-bound worker leases
- b4b7c18 Gate Docker on independent review and confine builds and cleanup to owned resources
- f9ebf47 Preserve failed deployments and authorize bounded recoveries with evidence
- 546ad41 Acknowledge log batches and constrain Git access with abortable lease monitoring
- a544737 Integrate recovery controls, verified links, simulation labels and accessible dashboard navigation
- 62f96d3 Require full-stack health, asset, SPA and anonymous API routing checks before readiness
- ed1d7ef Align canonical worker lock metadata and verify pinned dependencies separately
- 18b47d0 Exercise disposable end-to-end workflows and harden cancellation, defaults and operator guidance
- 608c742 Revoke individual sessions on logout and retain independent logins

## Inventory

108 changed paths. A indicates added and M indicates modified.

| Status | Path |
|---|---|
| M | .env.example |
| A | .gitattributes |
| M | .gitignore |
| M | client/package.json |
| M | client/src/components/DeploymentTimeline.jsx |
| M | client/src/components/EnvVarManager.jsx |
| M | client/src/components/ProjectForm.jsx |
| A | client/src/components/RecoveryPanel.jsx |
| M | client/src/components/RootCausePanel.jsx |
| M | client/src/components/StatusBadge.jsx |
| M | client/src/components/WorkerStatusBanner.jsx |
| M | client/src/hooks/useAsync.js |
| M | client/src/layouts/DashboardLayout.jsx |
| M | client/src/pages/Dashboard.jsx |
| M | client/src/pages/DeploymentDetail.jsx |
| M | client/src/pages/Deployments.jsx |
| M | client/src/pages/Landing.jsx |
| M | client/src/pages/ProjectDetail.jsx |
| M | client/src/pages/Projects.jsx |
| M | client/src/pages/Register.jsx |
| M | client/src/services/api.js |
| M | client/src/styles/global.css |
| A | client/src/utils/deployment.js |
| A | client/test/dashboard.test.mjs |
| A | client/tools/acceptance.mjs |
| M | client/vite.config.js |
| M | deploy/install-worker.sh |
| M | deploy/visabel-worker.service |
| M | docs/api.md |
| M | docs/architecture.md |
| A | docs/changed-files.md |
| M | docs/demo.md |
| M | docs/deployment-worker.md |
| M | docs/docker-laptop2.md |
| M | docs/environment-variables.md |
| M | docs/github-setup.md |
| M | docs/installation.md |
| A | docs/reconciliation.md |
| A | docs/recovery.md |
| A | docs/release-notes.md |
| A | docs/test-results.md |
| M | docs/testing.md |
| M | docs/troubleshooting.md |
| M | docs/ubuntu-worker.md |
| M | package.json |
| M | README.md |
| M | server/package.json |
| M | server/src/app.js |
| M | server/src/config/db.js |
| M | server/src/config/env.js |
| A | server/src/config/isolation.js |
| M | server/src/controllers/authController.js |
| M | server/src/controllers/dashboardController.js |
| M | server/src/controllers/deploymentController.js |
| M | server/src/controllers/githubController.js |
| M | server/src/controllers/projectController.js |
| M | server/src/controllers/workerController.js |
| M | server/src/index.js |
| M | server/src/middleware/auth.js |
| M | server/src/middleware/csrf.js |
| M | server/src/middleware/errorHandler.js |
| M | server/src/middleware/workerAuth.js |
| M | server/src/models/Deployment.js |
| M | server/src/models/DeploymentLog.js |
| M | server/src/models/Job.js |
| M | server/src/models/Project.js |
| A | server/src/models/RevokedSession.js |
| M | server/src/models/User.js |
| M | server/src/routes/deployments.js |
| M | server/src/services/deploymentService.js |
| M | server/src/services/githubService.js |
| M | server/src/services/jobService.js |
| M | server/src/services/projectConfig.js |
| M | server/src/services/redaction.js |
| M | server/src/services/rootCauseAnalyzer.js |
| M | server/test/auth.test.js |
| M | server/test/deployments.test.js |
| M | server/test/githubPat.test.js |
| M | server/test/helpers.js |
| A | server/test/isolation.test.js |
| A | server/test/ownership.test.js |
| M | server/test/rootCauseAnalyzer.test.js |
| A | server/tools/acceptance.cjs |
| A | server/tools/test-api.cjs |
| A | tools/test/locks.test.cjs |
| A | VISABEL_FINAL_ENGINEERING_HANDOVER.md |
| M | worker/package-lock.json |
| M | worker/src/adapters/docker.js |
| M | worker/src/adapters/simulator.js |
| M | worker/src/apiClient.js |
| M | worker/src/config.js |
| M | worker/src/index.js |
| M | worker/src/jobs/index.js |
| M | worker/src/jobs/logPump.js |
| M | worker/src/runner.js |
| A | worker/src/services/context.js |
| A | worker/src/services/executionBoundary.js |
| M | worker/src/services/gitSource.js |
| M | worker/src/services/process.js |
| A | worker/src/services/routes.js |
| M | worker/src/services/storage.js |
| M | worker/src/services/tunnel.js |
| A | worker/test/boundary.test.js |
| M | worker/test/config.test.js |
| A | worker/test/delivery.test.js |
| M | worker/test/protocol.test.js |
| A | worker/test/routes.test.js |
| M | worker/test/storage.test.js |
