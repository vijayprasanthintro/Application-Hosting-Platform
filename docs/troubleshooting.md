# Troubleshooting

## Startup

### The API exits immediately with a port error

```
Error: listen EADDRINUSE: address already in use :::5000
```

Another process — possibly a different project — is using port 5000. Check the owner:

```powershell
# Windows
Get-NetTCPConnection -LocalPort 5000 -State Listen | Select-Object OwningProcess
Get-Process -Id <pid>
```

```bash
# Linux / macOS
lsof -i :5000
```

Either stop that process or change VISABEL's `PORT` in `.env`. If you change the port you must
also update:

- `APP_URL` and `GITHUB_CALLBACK_URL` (server),
- `WORKER_SERVER_URL` (worker),
- the Vite dev proxy in `client/vite.config.js`.

### `JWT_SECRET is required when NODE_ENV=production`

In production the API requires `JWT_SECRET`, `WORKER_SHARED_SECRET` and `ENCRYPTION_KEY`. Add
them to `.env`. In development these fall back to generated/default values.

### `MongooseServerSelectionError` / cannot connect to MongoDB

MongoDB is not running or `MONGODB_URI` is wrong.

- Windows: ensure the *MongoDB Server* service is running.
- macOS: `brew services start mongodb-community`.
- Linux: `sudo systemctl start mongod`.
- Verify with `mongosh --eval "db.runCommand({ ping: 1 })"`.

---

## Deployments

### A deployment stays "Queued" forever

No worker is connected. The dashboard shows a *Deployment execution is not configured* banner.

- Start a worker: `npm run dev:worker`.
- Confirm `WORKER_SERVER_URL` points at the API and `WORKER_SHARED_SECRET` matches.
- Check `/api/deployments/worker-status` — `mode` should be `available`.

### `worker endpoints require the shared secret` (401) in the worker log

`WORKER_SHARED_SECRET` differs between the API and the worker. Set the same value on both and
restart both processes. In development the default matches automatically — this only bites when
you have set a custom secret on one side.

### The worker logs "cannot reach API server (attempt 1..10)" and exits

`WORKER_SERVER_URL` is wrong or the API is not reachable. From the worker machine:

```bash
curl http://<api-host>:5000/api/health
```

On a second laptop this is usually a firewall issue (see
[docker-laptop2.md](docker-laptop2.md)).

### Deployment failed with `phase: "config"` and "frontend-only or backend-only"

The Docker executor does not yet support projects with **both** frontend and backend enabled
(full-stack / monorepo). Create separate projects for the frontend and backend, or use the
simulator.

### Deployment failed with `phase: "healthcheck"`

The container started but did not respond in time.

- Check the `[runtime]` log lines the worker appends from `docker logs`.
- For backends, verify `startCommand`, `port` and `healthCheckPath` match what your app actually
  uses. The app must listen on `0.0.0.0`, not only `127.0.0.1`, inside the container.
- The health check accepts any HTTP status `< 500`.

### "Logs are unavailable because no worker has processed this deployment yet"

Expected while a deployment is still `queued`. Logs only exist once a worker begins
(`logsAvailable` becomes `true` when the first status/log arrives).

### Logs stop updating mid-build

- The worker may have crashed or been killed. Check its terminal.
- If a worker dies mid-job, the job lease expires; the API then either retries the job (up to
  `maxAttempts`) or marks the deployment `failed` with a timeout error.

### Stop/Restart buttons are disabled

Controls are only enabled in valid states: **Stop** only when `ready`, **Restart** only when
`stopped`. Buttons are also disabled while a `pendingAction` (`stopping`/`restarting`) is in
flight.

---

## GitHub

### "GitHub integration is not configured on this server"

Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env` and restart the API. Both are
required.

### `redirect_uri_mismatch`

The OAuth App callback URL must exactly match `GITHUB_CALLBACK_URL`, including host, port and
path (`http://localhost:5000/api/github/callback`).

### "GitHub OAuth state mismatch"

The state cookie expired or cookies are blocked. Retry connecting in the same browser; make sure
third-party/`SameSite` restrictions are not stripping the cookie.

### "Stored GitHub credentials could not be decrypted"

`ENCRYPTION_KEY` changed after the account was connected. Reconnect GitHub. (The same applies to
environment variables stored with the old key.)

---

## Dashboard / client

### The dashboard can't reach the API

- The Vite proxy forwards `/api` to `http://localhost:5000`. If you changed the API port, update
  `client/vite.config.js`.
- In development, `CLIENT_ORIGIN` should be `http://localhost:5173` so CORS allows the browser
  origin.

### `CSRF token missing or invalid`

The client fetches `/api/auth/csrf` and sends `X-CSRF-Token`. This error usually means cookies
are blocked or the page was loaded without priming CSRF. Reload the page. If you are calling the
API by hand, remember to include both the `visabel_csrf` cookie and the matching header.

### "Could not reach the VISABEL API. Is the server running?"

The client's fetch failed at the network level. Start the API (`npm run dev:server`).

### I'm signed out every restart

You are running without a stable `JWT_SECRET`. Set one in `.env` so sessions survive restarts.

---

## Docker (Laptop 2)

### `docker: command not found` / "Cannot connect to the Docker daemon"

Install Docker and ensure the engine is running. On Linux add your user to the `docker` group
(`sudo usermod -aG docker $USER`) and re-login. Verify with `docker run --rm hello-world`.

### Build fails with permission or out-of-space errors

Check disk space and Docker Desktop's allocated resources. Clean up with
`docker system prune` and remove stale build directories under `WORKER_BUILD_ROOT`.

### The deployed URL doesn't open from another device

Set `WORKER_PUBLIC_HOST` to Laptop 2's LAN IP and restart the worker so it reports
`http://<ip>:<port>`. Ensure the host firewall allows the container's published port.

---

## Still stuck?

- Check the server console for `[server]` warnings and the worker console for `[worker]` lines.
- Inspect the deployment's **Details** panel: phase, executor, worker id, job attempts and the
  full (redacted) log.
- Review `GET /api/health` and `GET /api/deployments/worker-status` for a quick system picture.
