# Architecture

VISABEL is split into three processes that can run on the same machine or on different ones:

```
┌──────────────────────┐        REST /api (cookie + CSRF)        ┌──────────────────────┐
│  React dashboard     │ ───────────────────────────────────────▶│  Express API         │
│  (Vite, browser)     │ ◀─────────────────────────────────────── │  + MongoDB           │
└──────────────────────┘                                          └──────────┬───────────┘
                                                                             │
                                        poll jobs / report status            │
                                        Authorization: Bearer <secret>       │
                                                                             ▼
                                                                  ┌──────────────────────┐
                                                                  │  Deployment worker   │
                                                                  │  simulator | docker  │
                                                                  └──────────┬───────────┘
                                                                             │ clone → build → run
                                                                             ▼
                                                                  ┌──────────────────────┐
                                                                  │  Deployed app        │
                                                                  └──────────────────────┘
```

The key design decision is that **the worker polls the API** rather than the API pushing work.
This keeps the worker outbound-only, so it can sit behind a firewall or on a second laptop and
still receive jobs.

---

## Components

### 1. API server (`server/`)

An Express application backed by MongoDB (via Mongoose). Responsibilities:

- Authentication, sessions and CSRF.
- Project and environment-variable management.
- The deployment **engine** (`services/deploymentService.js`): creating deployments, building
  worker payloads, applying status transitions, storing/redacting logs, leasing and requeueing
  jobs, and computing live worker status.
- GitHub OAuth and repository APIs.

The HTTP surface is mounted in `server/src/app.js`:

- `/api/worker/v1/*` — worker routes, authenticated by shared secret, **before** CSRF.
- `/api/*` — browser routes, behind the API rate limiter and CSRF middleware.

### 2. Deployment worker (`worker/`)

A dependency-free Node process. It:

1. Sends a heartbeat on start (and every 15s) so the API knows it is alive.
2. Polls `GET /api/worker/v1/jobs/pending` for work.
3. Executes the job through an **executor** adapter, streaming logs and status updates.
4. Completes the job.

Two executors ship:

- **simulator** — no side effects; writes clearly labelled `[SIMULATED]` logs and a
  non-resolvable `http://sim-<slug>--<id>.visabel.test` URL.
- **docker** — clones the repo, runs install/build, generates a Dockerfile, builds and runs a
  container, and health-checks it. Supports frontend-only and backend-only projects.

### 3. Dashboard (`client/`)

A React + Vite single-page app. `client/src/services/api.js` wraps `fetch` with
`credentials: 'include'`, reads the CSRF cookie, and attaches the `X-CSRF-Token` header for
mutating requests. Pages poll the API at modest intervals for live status and logs.

---

## Data model

| Collection | Purpose | Key fields |
| --- | --- | --- |
| **User** | Accounts + GitHub link. | `email`, `passwordHash`, `github.{connected,login,tokenCipher}` |
| **Project** | A deployable unit. | `type`, `repoUrl`, `branch`, `frontend{}`, `backend{}`, `env[]` |
| **Deployment** | One deploy/stop/restart attempt of a project. | `status`, `source{}`, `configSnapshot`, `simulated`, `url`, `logSeq`, `cancelRequested` |
| **DeploymentLog** | Immutable, ordered log lines. | `deploymentId`, `seq`, `stream`, `line` |
| **Job** | Unit of work for the worker queue. | `type`, `status`, `claimedBy`, `leaseExpiresAt`, `attempts` |
| **Worker** | Heartbeat registry. | `workerId`, `executor`, `lastSeenAt`, `activeJobs` |
| **Activity** | Human-readable audit feed. | `userId`, `type`, `message` |

`Deployment` and `Job` are deliberately separate: a deployment is the user-facing record, while
a Job is the schedulable unit with its own lifecycle (`pending → claimed → done/failed/cancelled`).

### Deployment statuses

```
queued ─▶ building ─▶ deploying ─▶ ready
   │          │            │         │
   └──────────┴────────────┴────────▶ failed
                                      ▲
   ready ──▶ stopped ──▶ (restart) ───┘
   queued/building/deploying ─▶ cancelled
```

Transitions are guarded by `canTransition(from, to)` in `server/src/config/constants.js`. The
API rejects any illegal transition a worker tries to report, so a deployment can never jump
from, say, `ready` back to `queued`.

---

## Deployment lifecycle

1. **Create.** `POST /api/deployments` (or the project's *Deploy* button) creates a
   `Deployment` in `queued` state and a `Job` in `pending` state. The project's resolved
   configuration is snapshotted onto the deployment so later config edits don't affect an
   in-flight deploy.
2. **Claim.** A worker polls `jobs/pending`. The API atomically claims the job (setting
   `claimedBy` + `leaseExpiresAt`) and returns a **payload** containing the repo URL, branch, a
   short-lived GitHub token if available, the resolved config, and the environment entries.
3. **Build.** The worker reports `building`, streams logs, and (Docker) clones + builds.
4. **Deploy.** On success it reports `deploying`, starts the container, and health-checks it.
5. **Ready.** It reports `ready` with the URL, health check result and container reference,
   then completes the job. The API records an activity entry and stamps `finishedAt`.
6. **Failure / cancel.** Errors report `failed` with a phase (`build`, `healthcheck`, …).
   `cancel` before a claim flips the deployment straight to `cancelled`. If a worker dies
   mid-job, the lease expires and the job is either retried (up to `maxAttempts`) or the
   deployment is marked `failed` with a timeout error.

**Stop / restart** are separate jobs targeting an already-`ready` deployment. Stop moves it to
`stopped`; restart moves it back to `ready`. While such a job is in flight the deployment
carries a `pendingAction` (`stopping` / `restarting`) so the UI can disable controls.

---

## Worker protocol

All endpoints live under `/api/worker/v1` and require:

```
Authorization: Bearer <WORKER_SHARED_SECRET>
X-Visabel-Worker-Id: <WORKER_ID>
```

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/heartbeat` | Register liveness: executor, version, host, capabilities, active jobs. |
| `GET` | `/jobs/pending` | Atomically claim the next pending job (or `{ "job": null }`). |
| `GET` | `/jobs/:jobId/state` | Poll cancellation state for a claimed job. |
| `POST` | `/jobs/:jobId/status` | Report a status transition (and optional url/commit/health/error). |
| `POST` | `/jobs/:jobId/logs` | Append log lines (batched, redacted server-side). |
| `POST` | `/jobs/:jobId/complete` | Finalise the job. |

Every worker call is ownership-checked: the job must be `claimedBy` the calling `workerId`, and
the shared secret is compared with `crypto.timingSafeEqual`.

### Liveness

`deploymentService.getWorkerStatus()` counts workers whose `lastSeenAt` is within the last
**60 seconds**:

```json
{ "mode": "available", "workers": [{ "workerId": "…", "executor": "simulator", "simulated": true }], "note": null }
```

When no worker is online, `mode` is `unavailable` and `note` explains how to start one. The
dashboard uses this to show an honest banner — a deployment is only ever displayed as *Ready*
when a worker actually reported it.

---

## Log pipeline

1. The executor emits lines via `onLog(stream, line)`.
2. The worker's **log pump** batches lines and flushes them every ~900ms (and on completion),
   never dropping more than one in-flight batch on error.
3. `deploymentService.appendJobLogs`:
   - caps each line at 4000 chars and keeps the last 500 lines per call,
   - **redacts** any environment secret value, `ghp_*` token or `Bearer …` credential,
   - allocates monotonically increasing sequence numbers with `$inc: { logSeq }`,
   - inserts `DeploymentLog` documents.
4. The dashboard polls `GET /api/deployments/:id/logs?since=<lastSeq>` and appends new lines.

Because sequence numbers are assigned server-side, log ordering is consistent even with
concurrent writers, and `since` makes incremental fetching cheap.

---

## Configuration resolution

`resolveDeploymentConfig(project)` merges per-type defaults (`server/src/services/projectConfig.js`)
with whatever the user stored. For example a `react` project defaults to
`npm install` / `npm run build` / output `dist`. The result is snapshotted onto the deployment
and sent to the worker, so the worker never needs to re-derive defaults.

Environment variables are scoped (`frontend`, `backend`, `both`). When building a payload, the
API only includes variables whose scope applies to a component the project actually has.

---

## Security model

- **Sessions**: JWT in an httpOnly `visabel_token` cookie (7 days, `SameSite=Lax`).
- **CSRF**: double-submit. A non-httpOnly `visabel_csrf` cookie plus an `X-CSRF-Token` header on
  every unsafe method; worker routes bypass this since they authenticate separately.
- **Passwords**: bcryptjs, 10 rounds.
- **Secrets at rest**: AES-256-GCM (`services/envCipher.js`), key = SHA-256 of `ENCRYPTION_KEY`.
- **SSRF guard**: repository URLs are restricted to `https://github.com/owner/repo`; the worker
  re-validates before cloning.
- **Path safety**: root/output directories must be relative with no `..` traversal.
- **Rate limiting**: separate strict limiter for auth and a general API limiter.
- **Headers**: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`.
