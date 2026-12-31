# Troubleshooting

| Symptom | Check | Next safe action |
|---|---|---|
| querySrv ECONNREFUSED | The SRV DNS lookup failed before authentication. Check that the configured development resolver can answer an SRV lookup. | Use the disposable local UAT stack. For a separate development Atlas setup verify the host and an approved DNS resolver. VISABEL_DNS_SERVERS optionally sets process-only DNS in development. Never paste connection strings into logs. |
| API fails to start | Check required setting names, database name, local listener and port availability. | Use /api/live and /api/health once listening. Initial connection failure terminates startup. Restore the intended development DB before retrying. |
| HTTP 503 | MongoDB ping failed, timed out or the database identity changed. | Keep traffic away until health is 200 with db ok. |
| UI cannot reach API | Client 5173 and API 5050 should both use 127.0.0.1. | Check origin, /api proxy target and cookie settings. The hosted application's backend port is a separate project setting. |
| Jobs stay queued | Worker mode, stable ID, secret, heartbeat and pending actions. | Use an authenticated simulator with matching mode. Do not replace a protected worker. |
| Incomplete logs | Worker connectivity, bounded queue, active lease, batch acknowledgements and required indexes. | Inspect retained sequence numbers and deployment warning before retrying. |
| Clone refused | Repository owner, access scope, branch, expiration, URL and rate limit. | Review read access separately. No embedded token belongs in a URL or build command. |
| Build fails before install | Workspace root, component root, manifest, image policy, disk quota and mirror access. | Blank workspace installs in each component. A dot installs in the repository root. Use an explicit output directory for compiled frontends. |
| Nginx fails to create temporary files | Verify unprivileged UID, /run, /var/cache/nginx and actual image layout on a new disposable engine. | Collect evidence first. Do not alter existing containers. |
| API verification fails | Check direct JSON health, /api prefix, protected route, frontend HTML, assets and SPA fallback. | Confirm a successful JSON response and 401 or 403 without a session. Fix project configuration before requesting recovery. |
| No public address | Simulation, local-only policy or failed public verification. | A URL requires separate publication authorization and verified HTTPS. |
