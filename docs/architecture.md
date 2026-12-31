# Architecture

| Layer | Responsibility | Main entry points |
|---|---|---|
| React dashboard | Authentication, imports, settings, live state, environment editor, logs and diagnostics | client/src/App.jsx, layouts/DashboardLayout.jsx, services/api.js |
| Express API | Cookie and CSRF controls, ownership, worker protocol, readiness | server/src/index.js, app.js, middleware, routes, controllers |
| MongoDB | Users, encrypted project values, durable jobs, deployment evidence, activity, worker presence and revoked sessions | server/src/config/db.js and models |
| Job controller | Schedule, claim, renew, transition, reconcile, redact, classify | server/src/services/deploymentService.js, jobService.js, rootCauseAnalyzer.js |
| Worker | Authenticated polling, cancellable execution, bounded log batches and completion acknowledgement | worker/src/index.js, runner.js, jobs |
| Execution | Simulator by default. Separately reviewed Linux engine for future live use | worker/src/adapters, services/executionBoundary.js, context.js |
| Routing | Local component probes, non-root Nginx proxy, optional checked HTTPS tunnel | worker/src/services/routes.js |

## One deployment

The owner saves a repository, branch, component settings and environment. The API snapshots build settings with a deployment and allocates a job ID. The repository branch is resolved at checkout. Environment and credentials are selected at claim time. A worker must be registered for the configured executor. A claim binds the active worker, target, attempt and expiring lease. Only matching current leases authorize mutation. The API records terminal state and a completion receipt. A periodic sweep handles interruptions between documents. This is compensating reconciliation on standalone MongoDB, not a multidocument transaction.

A full-stack runtime uses a private deployment network with a backend alias, one public frontend origin if enabled, and a path-preserving /api proxy. A ready record describes the last successful probes. There is no continuous public uptime guarantee. The simulator never clones, runs or publishes the project.

## Operating boundaries

Worker host trust is essential. A shared control-plane secret authenticates a worker fleet. Lease checks isolate attempts but cannot protect against a compromised holder impersonating another worker. Use separate worker trust domains. Public multi-tenant operation needs independent identity, network and isolation review. Storage checks report workspace bytes and inodes. There is no global garbage collection.
