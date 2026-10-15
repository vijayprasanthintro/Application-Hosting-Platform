# API reference

Base URL: `http://localhost:5000`. All browser endpoints are under `/api` and, where noted,
require a session cookie (`visabel_token`). Mutating browser requests must also send the
`X-CSRF-Token` header matching the `visabel_csrf` cookie.

## Conventions

- **Auth**: *Public* = no session needed. *User* = session cookie required. *Worker* = shared
  secret required.
- **Content type**: `application/json` for request bodies.
- **Errors** use a consistent envelope:

```json
{
  "error": {
    "message": "Human readable summary.",
    "code": "MACHINE_CODE",
    "details": [ { "field": "email", "message": "Invalid email." } ]
  }
}
```

Common status codes: `400` validation, `401` unauthenticated, `403` CSRF/forbidden, `404` not
found, `409` conflict, `429` rate limited.

---

## Health

### `GET /api/health` — Public

```json
{ "ok": true, "name": "visabel", "db": "ok", "deploymentMode": "available", "workers": 1 }
```

---

## Authentication

### `GET /api/auth/csrf` — Public
Returns the CSRF token and ensures the `visabel_csrf` cookie exists.
```json
{ "csrfToken": "…" }
```

### `POST /api/auth/register` — Public
```json
{ "name": "Ada Lovelace", "email": "ada@example.com", "password": "Password123" }
```
Creates the account, sets the session cookie, and returns `{ "user": { … }, "csrfToken": "…" }`.
`409 EMAIL_TAKEN` if the email is in use.

### `POST /api/auth/login` — Public
```json
{ "email": "ada@example.com", "password": "Password123" }
```
Returns `{ "user": { … }, "csrfToken": "…" }` and sets the session cookie. Invalid credentials
return `401 INVALID_CREDENTIALS`.

### `POST /api/auth/logout` — Public
Clears the session cookie. Returns `{ "ok": true }`.

### `GET /api/auth/me` — User
Returns `{ "user": { … }, "csrfToken": "…" }`. Expired sessions return `401 SESSION_EXPIRED`.

### `PATCH /api/auth/profile` — User
```json
{ "name": "Ada L." }
```
Returns `{ "user": { … } }`.

### `POST /api/auth/password` — User
```json
{ "currentPassword": "Password123", "newPassword": "Password456" }
```
Returns `{ "ok": true }` and re-issues the session cookie.

---

## Projects

### `GET /api/projects` — User
Query: `type` (filter), `q` (name search). Returns projects with their environment metadata and
the most recent deployment summary:
```json
{
  "projects": [
    {
      "id": "…", "name": "my-app", "type": "react", "repoUrl": "https://github.com/owner/repo.git",
      "branch": "main", "frontend": { "enabled": true }, "backend": { "enabled": false },
      "envCount": 2, "env": [ { "id": "…", "name": "API_URL", "isSecret": false, "value": "…" } ],
      "lastDeployment": { "id": "…", "status": "ready", "simulated": false, "url": "…" }
    }
  ]
}
```

### `POST /api/projects` — User
```json
{
  "name": "my-app",
  "description": "Optional",
  "type": "react",
  "framework": "Vite",
  "repoUrl": "https://github.com/owner/repo",
  "branch": "main",
  "frontend": { "enabled": true, "rootDir": "client", "installCommand": "npm install",
                "buildCommand": "npm run build", "outputDir": "dist", "spaFallback": true },
  "backend":  { "enabled": true, "rootDir": "server", "installCommand": "npm install",
                "buildCommand": "", "startCommand": "npm start", "port": 3000, "healthCheckPath": "/" }
}
```
`type` ∈ `static | react | node | mern | monorepo`. Per-type defaults fill any omitted component
fields. Returns `201 { "project": { … } }`. `409 PROJECT_NAME_TAKEN` on duplicates.

### `GET /api/projects/:projectId` — User
Returns `{ "project": { … }, "resolvedConfig": { … }, "deployments": [ … ] }` (last 10).

### `PATCH /api/projects/:projectId` — User
Partial update accepting any of the fields above. Returns `{ "project": { … } }`.

### `DELETE /api/projects/:projectId` — User
Deletes the project and its deployments, logs and jobs. Returns `{ "ok": true }`.

### `POST /api/projects/:projectId/env` — User
```json
{ "name": "DATABASE_URL", "value": "postgres://…", "scope": "both", "isSecret": true }
```
`scope` ∈ `frontend | backend | both`. Returns `201 { "env": [ … ], "envCount": 3 }`.
`409 ENV_EXISTS` if the same name+scope exists.

### `PATCH /api/projects/:projectId/env/:envId` — User
```json
{ "value": "new-secret", "scope": "backend", "isSecret": true }
```
`value` is optional (omit to keep the current value). Returns `{ "env": [ … ] }`.

### `DELETE /api/projects/:projectId/env/:envId` — User
Returns `{ "env": [ … ] }`.

> `value` is returned only for non-secret variables. Secret variables return `valueMasked` and a
> `bundledWarning` when their name looks public (`VITE_*`, `REACT_APP_*`, …).

---

## Deployments

### `GET /api/deployments` — User
Query: `projectId`, `status`, `q` (repo/branch/commit search), `limit` (1–100, default 25).
Returns `{ "deployments": [ { …, "projectName": "my-app" } ] }`.

### `POST /api/deployments` — User
```json
{ "projectId": "…" }
```
Creates a deployment (status `queued`) and a pending job. Returns
`201 { "deployment": { … }, "workerStatus": { … } }`.

### `POST /api/deployments/redeploy` — User
Same body as above; marks the new deployment as a redeploy.

### `GET /api/deployments/worker-status` — User
Returns the current worker status object (`mode`, `workers[]`, `note`).

### `GET /api/deployments/:deploymentId` — User
```json
{
  "deployment": { "id": "…", "status": "ready", "url": "…", "projectName": "my-app", "projectType": "react", "…": "…" },
  "job": { "id": "…", "status": "done", "attempts": 1, "maxAttempts": 3, "lastError": null },
  "workerStatus": { "mode": "available", "workers": [ … ] }
}
```

### `GET /api/deployments/:deploymentId/logs` — User
Query: `since` (last seen sequence number, default 0), `limit` (1–2000, default 500).
```json
{
  "available": true,
  "deployment": { … },
  "lines": [ { "seq": 12, "stream": "stdout", "line": "Building…", "at": "2026-01-01T00:00:00.000Z" } ]
}
```
When no worker has processed the deployment yet, `available` is `false`, `lines` is empty and a
`note` explains why.

### `POST /api/deployments/:deploymentId/cancel` — User
Cancels a deployment that is still `queued`/`building`/`deploying`. Returns `{ "deployment": { … } }`.

### `POST /api/deployments/:deploymentId/stop` — User
Queues a stop job for a `ready` deployment. Returns `{ "deployment": { "pendingAction": "stopping", … } }`.

### `POST /api/deployments/:deploymentId/restart` — User
Queues a restart job for a `stopped` deployment. Returns `{ "deployment": { "pendingAction": "restarting", … } }`.

---

## Dashboard

### `GET /api/dashboard/overview` — User
```json
{
  "stats": { "projects": 3, "deployments": { "total": 12, "byStatus": { "ready": 8, "failed": 4, "…": 0 } } },
  "recentDeployments": [ { "id": "…", "status": "ready", "projectName": "my-app" } ],
  "activity": [ { "id": "…", "type": "deployment.ready", "message": "…", "createdAt": "…" } ],
  "deploymentMode": { "mode": "available", "workers": [ … ] },
  "github": { "configured": true, "connected": true, "login": "octocat" },
  "hasData": true
}
```

---

## GitHub

### `GET /api/github/status` — User
```json
{ "configured": true, "connected": true, "login": "octocat", "avatarUrl": "…", "connectedAt": "…", "setupInstructions": null }
```

### `GET /api/github/connect` — User
Redirects (302) to GitHub's OAuth authorize URL. Use it as a link, not a fetch.

### `GET /api/github/callback` — Public
OAuth callback. Exchanges the code for a token, stores it encrypted, and redirects the browser
to `${CLIENT_ORIGIN}/settings?github=connected` (or `?github=error&message=…`).

### `DELETE /api/github/disconnect` — User
Clears the stored token and returns the updated status object.

### `GET /api/github/repos` — User
Query: `page` (1–10). Returns `{ "repositories": [ { "id", "fullName", "cloneUrl", "defaultBranch", "private", … } ], "page": 1 }`.
Requires a connected account.

### `POST /api/github/validate` — User
```json
{ "repoUrl": "https://github.com/owner/repo" }
```
Returns `{ "ok": true, "checked": true, "repo": { "fullName", "defaultBranch", "private" } }`.
Without a connected account it returns `{ "ok": false, "checked": false, "message": "…" }`.

---

## Worker protocol

Base: `/api/worker/v1`. Every request must include:

```
Authorization: Bearer <WORKER_SHARED_SECRET>
X-Visabel-Worker-Id: <WORKER_ID>
```

### `POST /api/worker/v1/heartbeat`
```json
{ "executor": "simulator", "version": "0.1.0", "host": "laptop-2",
  "capabilities": ["deploy", "stop", "restart"], "activeJobs": 0 }
```
Returns `{ "ok": true }`.

### `GET /api/worker/v1/jobs/pending`
Atomically claims the next pending job. Returns `{ "job": null }` when idle, otherwise
`{ "job": { … }, "payload": { … } }`. The payload contains the repo URL, branch, an optional
short-lived GitHub token, the resolved config, environment entries and their secret values.

### `GET /api/worker/v1/jobs/:jobId/state`
```json
{ "jobId": "…", "status": "building", "cancelRequested": false, "jobStatus": "claimed" }
```
Used by long-running jobs to honour cancellation.

### `POST /api/worker/v1/jobs/:jobId/status`
```json
{
  "status": "deploying",
  "simulated": false,
  "executor": "docker",
  "workerId": "laptop-2",
  "url": "http://192.168.1.20:32768",
  "containerRef": "visabel-…",
  "healthCheck": { "status": "healthy", "code": 200 },
  "commit": { "sha": "…", "message": "…", "author": "…" },
  "error": null
}
```
The API validates the status transition and returns `{ "ok": true, "status": "deploying" }`.

### `POST /api/worker/v1/jobs/:jobId/logs`
```json
{ "lines": [ { "stream": "stdout", "line": "added 214 packages in 8s" } ] }
```
`stream` ∈ `stdout | stderr | system`. Returns `{ "stored": 1 }`. Lines are redacted and capped
server-side.

### `POST /api/worker/v1/jobs/:jobId/complete`
```json
{ "status": "done", "error": null }
```
`status` ∈ `done | failed | cancelled`. Returns `{ "ok": true, "requeued": false }`. A failed job
with attempts remaining is automatically requeued (`"requeued": true`).

---

## Worker job payload

For a `deploy` job:

```json
{
  "job": { "id": "…", "type": "deploy", "leaseExpiresAt": "…" },
  "payload": {
    "jobId": "…", "type": "deploy", "deploymentId": "…", "projectId": "…", "projectName": "my-app",
    "source": { "repoUrl": "https://github.com/owner/repo.git", "branch": "main", "githubToken": "…|null" },
    "config": { "type": "react", "framework": "Vite", "frontend": { … }, "backend": null },
    "env": [ { "name": "API_URL", "value": "https://…", "scope": "frontend" } ],
    "secrets": [ "…" ]
  }
}
```

For `stop`/`restart` jobs the payload carries a `target` object instead:
`{ deploymentId, containerRef, url, config }`.
