# Deployment worker

The deployment worker is a standalone Node process that executes deployment jobs. It is
deliberately decoupled from the API so it can run on a **different machine** — for example, the
API and dashboard on one laptop and the worker (with Docker) on a second.

The worker has **zero runtime dependencies**; it only uses the Node standard library and `git`
/ `docker` when those executors are used.

---

## How it works

```
start ─▶ heartbeat (register) ─▶ poll jobs/pending
                                     │
                     claim job ◀─────┘
                        │
                        ├─ report status (building)
                        ├─ stream logs  (batched every ~900ms)
                        ├─ report status (deploying)
                        ├─ health check
                        ├─ report status (ready / failed)
                        └─ complete job
```

1. **Startup** — sends a heartbeat and retries up to 10 times (3s apart). If it cannot reach the
   API it exits with an error, so misconfiguration is obvious immediately.
2. **Heartbeat** — sent on start and every 15s. The API treats a worker as online if its last
   heartbeat was within **60 seconds**.
3. **Poll** — every `WORKER_POLL_INTERVAL_MS` (default 2500ms) the worker claims a job. Only one
   job runs at a time (`busy` guard).
4. **Execute** — the job is dispatched to the configured executor.
5. **Logs** — buffered and flushed in batches; each line is capped at 4000 chars and redacted
   server-side.
6. **Cancellation** — long jobs poll `jobs/:id/state` between steps and abort if the deployment
   was cancelled.

---

## Running the worker

### Simulator (default, no Docker)

```bash
npm run dev:worker
```

Environment:

```ini
WORKER_ID=worker-local-1
WORKER_SERVER_URL=http://localhost:5000
WORKER_EXECUTOR=simulator
```

The simulator produces clearly-labelled output:

```
[SIMULATED] This deployment is a SIMULATION. No application was built or started.
[SIMULATED] Preparing simulated environment for project "my-app".
[SIMULATED] Cloning https://github.com/owner/repo.git (branch main) — skipped in simulation.
[SIMULATED] Detected project type: react (Vite)
[SIMULATED] Frontend: root=. build="npm run build" output=dist
...
[SIMULATED] Deployment ready at http://sim-my-app--a1b2c3d4.visabel.test (simulated URL — it does not resolve in a browser).
```

Simulated deployments are flagged `simulated: true`, and the dashboard shows a *Simulated
deployment* banner. The URL never resolves — this is intentional.

### Docker (real builds)

```bash
# Linux/macOS
WORKER_EXECUTOR=docker npm run dev:worker

# Windows PowerShell
$env:WORKER_EXECUTOR='docker'; npm run dev:worker
```

See [docker-laptop2.md](docker-laptop2.md) for the full Docker walkthrough.

---

## Executors

### Simulator (`worker/src/adapters/simulator.js`)

- No filesystem or network side effects.
- Emits a realistic build sequence with `[SIMULATED]` on every line.
- Returns a `sim-…visabel.test` URL and a fake `healthy`/200 health check.
- Supports `deploy`, `stop` and `restart`.

### Docker (`worker/src/adapters/docker.js`)

- Clones the repository (`git clone --depth 1 --branch <branch>`), optionally with a token via
  `http.extraheader`.
- Runs the configured install/build commands using the detected package manager.
- Generates a Dockerfile:
  - **frontend** → multi-stage build, then serve static output with nginx (with optional SPA
    fallback).
  - **backend** → build stage, then run with `npm start` on the configured port.
- Builds and runs the container with memory/CPU/pid limits, `no-new-privileges`, and a
  read-only rootfs for static sites.
- Health-checks the running container before reporting `ready`.
- Support: **frontend-only** or **backend-only**. Full-stack / monorepo projects (both
  components enabled) currently throw a `config`-phase error.

---

## Configuration reference

| Variable | Default | Notes |
| --- | --- | --- |
| `WORKER_ID` | `worker-<hostname>-<pid>` | Must be unique per worker; used for job ownership. |
| `WORKER_SERVER_URL` | `http://localhost:5000` | The API base URL. |
| `WORKER_EXECUTOR` | `simulator` | `simulator` or `docker`. |
| `WORKER_POLL_INTERVAL_MS` | `2500` | Poll cadence. |
| `WORKER_HEARTBEAT_INTERVAL_MS` | `15000` | Heartbeat cadence. |
| `VISABEL_BUILD_DIR` | `/home/vijay/visabel-builds` | Where clones/builds live. Must be a persistent disk path, not a small tmpfs. |
| `WORKER_BUILD_ROOT` | (legacy alias) | Used only when `VISABEL_BUILD_DIR` is unset. |
| `WORKER_PUBLIC_HOST` | `localhost` | Public host for the deployment URL (use the LAN IP for cross-device access). |
| `DOCKER_MEMORY_LIMIT` / `DOCKER_CPUS` | `512m` / `1` | Container limits. |
| `DOCKER_NODE_IMAGE` | `node:20-alpine` | Build/runtime base image. |
| `DOCKER_NGINX_IMAGE` | `nginx:1.27-alpine` | Static front-end base image. |

`WORKER_SHARED_SECRET` (from the root `.env`) must match the API server's value, and
`WORKER_SERVER_URL` must point at the API.

---

## Security

- All worker requests present `Authorization: Bearer <WORKER_SHARED_SECRET>` plus
  `X-Visabel-Worker-Id`. The server compares the secret with `crypto.timingSafeEqual`.
- The worker re-validates that repository URLs are `https://github.com/owner/repo` before
  cloning.
- Commands are spawned with `shell: false` and explicit argument arrays.
- Configured root/output directories are checked to stay inside the cloned repository.
- Log lines are redacted of secret values before they are stored.

Never expose `WORKER_SHARED_SECRET` to the browser, and use a strong value in any environment
that is not purely local.

---

## Exporting to another machine

The worker is a plain Node project. To run it on a second machine:

1. Copy the `worker/` directory (or clone the repo).
2. Run `npm install` in `worker/` (no dependencies, so this is fast).
3. Set `WORKER_SERVER_URL` to the API machine's LAN address, e.g. `http://192.168.1.10:5000`,
   and give it a distinct `WORKER_ID`.
4. Ensure `WORKER_SHARED_SECRET` matches the API's value.
5. Start it: `node src/index.js` (or `npm run dev`).

The API will show the new worker in `/api/deployments/worker-status` within a heartbeat,
including its host and executor.
