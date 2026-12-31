# API contract

All routes below use the /api prefix. The browser uses same-origin credentials. Fetch GET /auth/csrf before mutations, then supply X-CSRF-Token matching the CSRF cookie. Sessions use an HTTP-only cookie. Invalid or inaccessible resources return 400, 401, 403, 404 or 409 according to context. Error responses contain error.message and error.code. Treat 429 and 5xx as failures.

| Route | Methods and behavior |
|---|---|
| /live and /health | GET liveness and bounded database ping. Readiness can return 503 after connection loss. Initial database connection failure exits startup. |
| /auth/register, /auth/login, /auth/logout | POST with local registration fields, login credentials or an empty object for logout. |
| /auth/me, /auth/profile, /auth/password | GET account, PATCH profile, POST password change. Password changes invalidate earlier sessions. |
| /dashboard/overview | GET owned counts, recent deployments, activity, integration and worker state. readyReal excludes simulations. |
| /github/status, /github/connect, /github/callback, /github/repos, /github/tree, /github/analyze | GET integration status, OAuth start and return, repository pages, tree and detection. |
| /github/token, /github/token/test, /github/validate, /github/disconnect | POST credential, test or validation. DELETE disconnect. |
| /projects and /projects/:id | GET list or detail, POST create, PATCH update, DELETE inactive projects subject to resource checks. |
| /projects/:id/env, /env/bulk, /env/:envId | POST one or bulk entries under the project. PATCH or DELETE a specific entry. Fields include name, value, scope and isSecret. |
| /deployments and /deployments/redeploy | GET list with projectId, status, q and limit filters. POST with projectId. POST /projects/:id/deployments also queues the URL project. |
| /deployments/:id and /deployments/:id/logs | GET owner-only detail, job and recovery summaries, or logs with since and limit. Advance using the last returned seq. |
| /deployments/:id/cancel, /stop, /restart, /recover | POST to the action under a deployment. Recovery requires action retry-current-config and confirm true. |
| /deployments/worker-status | GET availability for configured mode. |

## Worker v1

Authenticate with a Bearer worker secret and X-Visabel-Worker-Id. POST /worker/v1/heartbeat with executor, version, host, activeJobs, capabilities and optional storage. GET /worker/v1/jobs/pending returns a null job when idle, otherwise job and payload. Send X-Visabel-Lease from job.leaseId for every following request under /worker/v1/jobs/:id.

GET /state checks cancellation. POST /lease renews a 60-second claim. POST /logs sends lines and a stable batchId. POST /status reports building, deploying or a permitted final status. Real readiness requires healthy enabled components and ownership references. Full-stack readiness also requires asset, SPA where enabled, proxy and authentication evidence. POST /complete acknowledges done, failed or cancelled. A repeated matching acknowledgement is idempotent. Older workers without lease support are incompatible.
