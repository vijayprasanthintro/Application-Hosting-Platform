# VISABEL

**Connect. Deploy. Launch.**

VISABEL is a self-hosted deployment platform for GitHub projects, built end-to-end with the
MERN stack (MongoDB, Express, React, Node.js). It turns a repository into a running
application: connect a GitHub repo, describe how it builds, and a separate deployment worker
clones, builds and launches it — streaming live, secret-redacted logs back to the dashboard.

It is a learning-grade, honest alternative to hosted platforms: statuses only change when a
worker reports them, simulated deployments are labelled as such, and nothing about the runtime
is fabricated.

---

## Highlights

- **Real deployment pipeline** — `queued → building → deploying → ready` (or `failed` /
  `stopped` / `cancelled`), with per-deployment job records, leases and retries.
- **Decoupled worker** — the deployment worker polls the API with a shared secret, so it can
  run on a **different machine** (a second laptop, a server) than the API.
- **Simulator + Docker executors** — explore the entire flow without Docker using the
  simulator, then switch to the Docker executor for real container builds.
- **Live, redacted logs** — command output is streamed to the dashboard and scrubbed of
  environment variable values, `ghp_*` tokens and `Bearer` credentials before storage.
- **Encrypted secrets** — environment variables and GitHub tokens are stored with
  AES-256-GCM and never returned to the browser.
- **Project types** — static sites, React front-ends, Node/Express back-ends, full-stack
  MERN apps and monorepositories.
- **Cookie + CSRF auth** — JWT in an httpOnly cookie with double-submit CSRF protection.

---

## Quick start

Prerequisites: **Node.js ≥ 20**, **npm**, **git**, and a local **MongoDB** server.

```bash
# 1. Install dependencies for server, worker and client
npm run install:all

# 2. Create your environment file
#    (copy .env.example to .env and adjust the secrets)
copy .env.example .env        # Windows
# cp .env.example .env        # macOS / Linux

# 3. Start the API (terminal 1)
npm run dev:server            # http://localhost:5000

# 4. Start a deployment worker (terminal 2)
npm run dev:worker            # simulator executor by default

# 5. Start the React dashboard (terminal 3)
npm run dev:client            # http://localhost:5173
```

Open <http://localhost:5173>, create an account, add a project and press **Deploy**.

> The simulator executor records a realistic, clearly-labelled `[SIMULATED]` build for
> frontend projects so you can explore the full workflow without installing Docker. The
> simulated URL (ending in `.visabel.test`) does not resolve in a browser.

---

## Repository layout

```
visabel/
├─ package.json           # root scripts (install:all, dev:*, build, test, start)
├─ .env.example           # documented environment template
├─ server/                # Express API + MongoDB models + deployment engine
│  ├─ src/
│  │  ├─ config/          # env loading + constants
│  │  ├─ models/          # User, Project, Deployment, DeploymentLog, Job, Worker, Activity
│  │  ├─ services/        # deploymentService, jobService, githubService, envCipher, …
│  │  ├─ controllers/     # auth, project, deployment, dashboard, github, worker
│  │  ├─ routes/          # /api/* routers
│  │  └─ middleware/      # auth, csrf, rate limit, worker auth, error handling
│  └─ test/               # node:test suites (26 tests)
├─ worker/                # deployment worker (zero runtime dependencies)
│  ├─ src/
│  │  ├─ adapters/        # simulator + docker executors
│  │  ├─ jobs/            # deploy / stop / restart handlers + log pump
│  │  └─ services/        # process spawn, git clone, health check
│  └─ test/               # protocol tests (5 tests)
├─ client/                # React (Vite) dashboard
│  └─ src/
│     ├─ pages/           # Landing, Login, Register, Dashboard, Projects, Deployments, …
│     ├─ components/      # ProjectForm, EnvVarManager, LogViewer, StatusBadge, …
│     ├─ context/         # Auth + Toast providers
│     ├─ hooks/           # useAsync, usePolling
│     └─ services/api.js  # fetch wrapper (CSRF, errors)
└─ docs/                  # installation, architecture, API, worker, troubleshooting, …
```

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run install:all` | Install dependencies in `server`, `worker` and `client`. |
| `npm run dev:server` | Run the API with watch mode (`server`). |
| `npm run dev:worker` | Run the deployment worker (`worker`). |
| `npm run dev:client` | Run the Vite dev server for the dashboard (`client`). |
| `npm run build` | Production build of the client. |
| `npm test` | Run the server and worker test suites. |
| `npm start` | Start the API server (production). |

---

## Documentation

| Document | Contents |
| --- | --- |
| [docs/installation.md](docs/installation.md) | Full setup, prerequisites and first run. |
| [docs/environment-variables.md](docs/environment-variables.md) | Every environment variable, explained. |
| [docs/architecture.md](docs/architecture.md) | System design, data model and request flows. |
| [docs/api.md](docs/api.md) | REST API and worker protocol reference. |
| [docs/github-setup.md](docs/github-setup.md) | Creating and wiring a GitHub OAuth App. |
| [docs/deployment-worker.md](docs/deployment-worker.md) | How the worker works and how to run it. |
| [docs/docker-laptop2.md](docs/docker-laptop2.md) | Running the Docker worker on a second machine. |
| [docs/testing.md](docs/testing.md) | Test strategy and how to run the suites. |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Common problems and fixes. |
| [docs/demo.md](docs/demo.md) | A guided end-to-end demo script. |

---

## Security notes

VISABEL is an educational project. Before exposing it beyond your own machine you should at
minimum set strong `JWT_SECRET`, `WORKER_SHARED_SECRET` and `ENCRYPTION_KEY` values, enable
HTTPS (`COOKIE_SECURE=true`), and review the rate limits and CORS origin. See
[docs/environment-variables.md](docs/environment-variables.md).
