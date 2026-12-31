# Environment reference

The API reads existing process settings first, then root .env and server/.env outside tests. The worker reads only worker variables and the compatibility build directory from root .env. Use separate process environments in permanent installations. Keep the API environment inaccessible to worker hosts.

| Area | Names | Contract |
|---|---|---|
| API | NODE_ENV, API_HOST, PORT, CLIENT_ORIGIN, APP_URL | development, test or production. Development binds 127.0.0.1 on 5050 and uses client port 5173. Production requires HTTPS origins. |
| Database | MONGODB_URI, MONGODB_DB_NAME | Include the database name in the URI. Supply the identical explicit name in production. Reserved system and test names are refused. |
| DNS | VISABEL_DNS_SERVERS | Optional comma-separated approved resolver IPs. Development API process only. Leave empty by default. |
| Sessions | JWT_SECRET, JWT_EXPIRES_IN, COOKIE_SECURE, ENCRYPTION_KEY | Use separate random secrets. Default token duration is 7d. Use secure cookies in production. Without persistent development secrets, restart can invalidate sessions and encrypted data. |
| Limits | AUTH_RATE_LIMIT, API_RATE_LIMIT, LOG_LEVEL | Positive request counts per 15 minutes and one minute respectively. Logs support debug, info, warn and error. |
| GitHub | GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, GITHUB_CALLBACK_URL | Provide both client settings to enable OAuth. Callback defaults to APP_URL with /api/github/callback. |
| Control plane | VISABEL_DEPLOY_MODE, WORKER_SHARED_SECRET | Default simulator. Docker requires a separate approval and policy. A matching secret is mandatory for a standalone worker. |
| Worker | WORKER_SERVER_URL, WORKER_ID, WORKER_EXECUTOR, WORKER_POLL_INTERVAL_MS, WORKER_HEARTBEAT_INTERVAL_MS | API origin only, HTTPS or loopback. Use a unique stable ID of up to 64 safe characters. Defaults are simulator, 2500 ms and 15000 ms. |
| Publication | WORKER_TUNNEL, CLOUDFLARED_PATH | Default none. Cloudflare also requires independent operator permission. No publication in UAT. |
| Compatibility | WORKER_PUBLIC_HOST, VISABEL_BUILD_DIR, WORKER_BUILD_ROOT | Legacy configuration. Docker execution trusts only the policy workspace and a verified address. |
| Client | VITE_API_PROXY_TARGET | Optional trusted development API target. Browser requests use same-origin /api. Never place secrets in VITE_ variables. |
| Fixtures | VISABEL_TEST_MONGOD, SIMULATOR_STEP_MS | Optional executable location and simulator timing. VISABEL_TEST_DB, VISABEL_TEST_PID and VISABEL_TEST_PORT are created by the isolated runner. Never set them manually. |

Project values are encrypted in MongoDB. Plain values remain visible to project owners. Build variables must be plain. Frontend names use VITE_, REACT_APP_, NEXT_PUBLIC_, VUE_APP_ or API_URL. Use backend scope for secrets. Disable unused components. The platform supplies HOST, NODE_ENV and PORT to backend runtimes. A conflicting PORT or multiline Docker runtime variable fails the job.
