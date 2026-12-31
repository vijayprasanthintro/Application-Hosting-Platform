# Environment variables

VISABEL reads configuration from a `.env` file in the repository root. The API loads it via
`server/src/config/env.js`; the worker parses it directly (`worker/src/config.js`). Copy
`.env.example` to `.env` to begin.

A `.env` file is **git-ignored**. Never commit real secrets.

---

## Server

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `production` or `test`. In `production` the required secrets must be set or the server exits. |
| `PORT` | `5000` | HTTP port for the API. |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/visabel` | MongoDB connection string. |
| `TEST_MONGODB_URI` | `mongodb://127.0.0.1:27017/visabel_test` | Database used by the server test suite. It is dropped between suites. |
| `JWT_SECRET` | *(generated in dev)* | Signs session JWTs. **Required in production.** Use a long random string. |
| `JWT_EXPIRES_IN` | `7d` | Session lifetime. |
| `WORKER_SHARED_SECRET` | dev fallback | Shared secret the worker presents as `Authorization: Bearer …`. Must match the worker. **Required in production.** |
| `ENCRYPTION_KEY` | *(derived from `JWT_SECRET` in dev)* | Material for the AES-256-GCM key that protects env vars and GitHub tokens. **Required in production.** Changing it makes existing ciphertext unreadable. |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin and the base for GitHub redirects. |
| `APP_URL` | `http://localhost:${PORT}` | Public base URL of the API. |
| `COOKIE_SECURE` | `false` | Set `true` when serving over HTTPS so cookies get the `Secure` flag. |
| `AUTH_RATE_LIMIT` | `30` | Max auth requests per 15-minute window per IP+email. |
| `API_RATE_LIMIT` | `600` | Max API requests per minute per client. |

## GitHub integration

Leave `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` empty to run without GitHub. The UI then shows
setup instructions and only public repositories can be deployed by pasting their URL.

| Variable | Default | Description |
| --- | --- | --- |
| `GITHUB_CLIENT_ID` | *(empty)* | OAuth App client ID. Setting both ID and secret enables the integration. |
| `GITHUB_CLIENT_SECRET` | *(empty)* | OAuth App client secret. |
| `GITHUB_CALLBACK_URL` | `http://localhost:${PORT}/api/github/callback` | Must match the callback URL registered on the OAuth App. |

See [github-setup.md](github-setup.md).

## Worker

| Variable | Default | Description |
| --- | --- | --- |
| `WORKER_ID` | `worker-<hostname>-<pid>` | Stable identity used for job ownership and heartbeats. Give each worker a unique id. |
| `WORKER_SERVER_URL` | `http://localhost:5000` | Base URL of the API the worker polls. |
| `WORKER_EXECUTOR` | `simulator` | `simulator` or `docker`. |
| `WORKER_POLL_INTERVAL_MS` | `2500` | How often the worker asks for a pending job. |
| `WORKER_HEARTBEAT_INTERVAL_MS` | `15000` | Heartbeat cadence (the runner also heartbeats on start). |
| `VISABEL_BUILD_DIR` | `/home/vijay/visabel-builds` | Directory where the worker clones and builds projects. Use a persistent disk volume, not a small tmpfs (`/tmp`). |
| `WORKER_BUILD_ROOT` | (legacy alias) | Older name for `VISABEL_BUILD_DIR`; used only when `VISABEL_BUILD_DIR` is unset. |
| `WORKER_MIN_FREE_DISK_BYTES` | `1073741824` | Minimum free space required before a deployment starts (disk-space preflight). |
| `WORKER_WORKSPACE_MAX_AGE_DAYS` | `7` | Leftover workspaces older than this are pruned at worker startup. |
| `WORKER_PUBLIC_HOST` | `localhost` | Host used to build the public deployment URL. Set to the worker machine's LAN address so published apps are reachable from other devices. |

### Docker executor only

| Variable | Default | Description |
| --- | --- | --- |
| `DOCKER_MEMORY_LIMIT` | `512m` | `--memory` limit for build and run. |
| `DOCKER_CPUS` | `1` | `--cpus` limit. |
| `DOCKER_NODE_IMAGE` | `node:20-alpine` | Base image for builds and Node apps. |
| `DOCKER_NGINX_IMAGE` | `nginx:1.27-alpine` | Base image for static front-ends. |

### Simulator only

| Variable | Default | Description |
| --- | --- | --- |
| `SIMULATOR_STEP_MS` | `150` | Delay between simulated log lines (raise it to watch logs stream slowly). |

---

## Secret handling

- Environment variables marked **secret** and the stored GitHub token are encrypted with
  **AES-256-GCM**. The key is derived as `SHA-256(ENCRYPTION_KEY)`.
- Secret values are **never** returned to the browser; the API returns `valueMasked` instead.
  Non-secret values are returned in full.
- Values are **redacted from build logs** before they are stored: any occurrence of a secret
  value, `ghp_*` tokens or `Bearer <token>` sequences is replaced.
- Variable names starting with `VITE_`, `REACT_APP_`, `NEXT_PUBLIC_` or `VUE_APP_` are treated
  as public and flagged with a bundling warning — they end up in client-side JavaScript.

## Generated vs. required secrets

| Secret | Development | Production |
| --- | --- | --- |
| `JWT_SECRET` | Random per start if unset (sessions reset on restart). | Required. |
| `WORKER_SHARED_SECRET` | Built-in fallback value. | Required. |
| `ENCRYPTION_KEY` | Derived from `JWT_SECRET`. | Required. |

Generate strong values with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
