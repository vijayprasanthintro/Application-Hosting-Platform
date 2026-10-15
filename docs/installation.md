# Installation

This guide gets VISABEL running locally for development.

## 1. Prerequisites

| Requirement | Notes |
| --- | --- |
| **Node.js ≥ 20** | Built and tested with Node 24. `node --version`. |
| **npm** | Ships with Node. |
| **git** | The worker shells out to `git` to clone repositories. |
| **MongoDB** | A local `mongod` on `127.0.0.1:27017`. Community Server or MongoDB as a service. |
| **Docker** *(optional)* | Only needed for the **Docker executor**. The simulator needs no Docker. |

Verify the essentials:

```bash
node --version     # v20.x or newer
npm --version
git --version
```

### MongoDB

- **Windows**: install MongoDB Community Server and ensure the *MongoDB Server* service is
  running (`services.msc`), or run `mongod` manually.
- **macOS**: `brew tap mongodb/brew && brew install mongodb-community && brew services start mongodb-community`.
- **Linux**: follow the official package instructions, then `sudo systemctl start mongod`.

The default connection string is `mongodb://127.0.0.1:27017/visabel`. You can point VISABEL at
any MongoDB instance with `MONGODB_URI`.

## 2. Install dependencies

From the repository root:

```bash
npm run install:all
```

This runs `npm install` in `server/`, `worker/` and `client/`. The worker has **no runtime
dependencies**.

Alternatively install each workspace directly:

```bash
npm --prefix server install
npm --prefix worker install
npm --prefix client install
```

## 3. Configure the environment

Copy the template and edit the secrets:

```bash
copy .env.example .env      # Windows
cp .env.example .env        # macOS / Linux
```

For local development the only values you should set explicitly are stable secrets so sessions
and encrypted data survive a restart:

```ini
JWT_SECRET=<a long random string>
WORKER_SHARED_SECRET=<a different long random string>
ENCRYPTION_KEY=<another long random string>
```

Replace the placeholders with your own values, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
Do not commit the resulting `.env`.

If these are omitted in development, the API generates an ephemeral `JWT_SECRET` on each start
and derives the encryption key from it — sessions and stored secrets will not survive restarts.
See [environment-variables.md](environment-variables.md) for the complete reference.

> **Important:** changing `ENCRYPTION_KEY` makes previously stored environment variables and
> GitHub tokens undecryptable. Keep it stable.

## 4. Run the stack

Use three terminals.

**Terminal 1 — API server**

```bash
npm run dev:server
# [server] MongoDB connected
# [server] VISABEL API listening on http://localhost:5000
```

**Terminal 2 — deployment worker** (simulator by default)

```bash
npm run dev:worker
# [worker] VISABEL worker <id> starting on <host>
# [worker] Executor: simulator — deployments are SIMULATED and labelled as such
# [worker] connected and authenticated with the API server.
```

The worker polls the API every `WORKER_POLL_INTERVAL_MS` (default 2500 ms) and sends a
heartbeat every 15 s. Once connected, the dashboard banner switches from *"Deployment execution
is not configured"* to (for the simulator) a simulation-mode notice.

> **Port conflict?** The API defaults to port `5000`. If something else is using it, set
> `PORT` in `.env` **and** restart the worker (its `WORKER_SERVER_URL` must match). See
> [troubleshooting.md](troubleshooting.md).

## 4. Start the dashboard

```bash
npm run dev:client
```

Open <http://localhost:5173>. Vite proxies `/api` to `http://localhost:5000`, so no CORS
configuration is needed in development.

## 5. Create your first project

1. **Register** an account at `/register`.
2. Go to **Projects → New project**.
3. Give it a name, choose a **type** (e.g. *React*), and paste a GitHub repository URL such as
   `https://github.com/owner/repo` (public repos work without connecting GitHub).
4. Save, then press **Deploy** from the project page or the projects list.
5. Open the deployment to watch the **build logs** and follow the status timeline.

With the simulator you will see the deployment move to **Ready** with clearly labelled
`[SIMULATED]` logs.

## 6. Production build (optional)

```bash
npm run build          # builds the client into client/dist
npm start              # starts the API in production (NODE_ENV=production)
```

In production `JWT_SECRET`, `WORKER_SHARED_SECRET` and `ENCRYPTION_KEY` are **required** — the
server refuses to start without them. Serve `client/dist` behind a static host or reverse proxy
and point it at the API.

## Next steps

- Wire up GitHub → [github-setup.md](github-setup.md)
- Understand the worker → [deployment-worker.md](deployment-worker.md)
- Move to real Docker builds → [docker-laptop2.md](docker-laptop2.md)
