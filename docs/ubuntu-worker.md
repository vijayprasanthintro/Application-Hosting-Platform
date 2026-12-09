# Running the VISABEL worker on Ubuntu (persistent, self-healing)

The worker is designed to run unattended on a laptop that moves between
networks (home Wi-Fi, college Wi-Fi, mobile hotspot). It polls the API server
over outbound HTTPS only, so **no inbound ports, static IPs or router
configuration are required**.

## What you get

- `systemd` service with `Restart=always` — survives reboots and crashes.
- Automatic reconnect: the polling loop backs off exponentially on network
  errors and resumes as soon as connectivity returns.
- Job leasing + stale-job recovery on the server: if the worker disappears
  mid-job, the lease expires and the job is requeued (or the deployment is
  marked failed with a `worker_lease_expiry` diagnosis).
- Deployment containers run with `--restart unless-stopped`, independent of
  any terminal session.
- Optional Cloudflare quick tunnel per deployment → stable public `https://`
  URL reachable from any network (`WORKER_TUNNEL=cloudflare`).

## Install

```bash
sudo bash deploy/install-worker.sh
```

The script installs Node.js 20, Docker and `cloudflared`, creates a `visabel`
service user, clones the repo to `/opt/visabel`, installs worker dependencies
and enables the systemd unit.

## Configure

Edit `/opt/visabel/.env`:

```bash
WORKER_SERVER_URL=https://your-visabel-api.example.com   # the API, not localhost
WORKER_SHARED_SECRET=<same value as the server's WORKER_SHARED_SECRET>
WORKER_EXECUTOR=docker
WORKER_TUNNEL=cloudflare        # or 'none' for local-only URLs
WORKER_POLL_INTERVAL_MS=2500
```

`WORKER_SERVER_URL` must be an address **reachable from the laptop** — a LAN IP,
VPN address or public URL of the machine running the API. `localhost` only works
if the API runs on the same laptop. If the URL is wrong the worker logs
`Cannot reach VISABEL API at <url>: <reason>` (e.g. `ECONNREFUSED`, `ENOTFOUND`)
and keeps retrying with backoff; under systemd it never gives up.

Then:

```bash
sudo systemctl start visabel-worker
journalctl -u visabel-worker -f
```

## Verify

```bash
systemctl status visabel-worker
sudo -u visabel docker ps
curl -s https://your-visabel-api.example.com/api/health   # workers: 1
```

## Network changes

Nothing to do. When Wi-Fi drops, job polling backs off (up to ~60s) and
resumes automatically. In-flight jobs whose lease expires are requeued by the
server and picked up again — deployments are not lost.

## Public URLs

With `WORKER_TUNNEL=cloudflare`, each successful deployment starts a
`cloudflared` quick tunnel and the dashboard shows the resulting
`https://<random>.trycloudflare.com` URL. The tunnel process is tracked by PID
and stopped when the deployment is stopped. If `cloudflared` is not installed
the worker logs a warning and falls back to `http://<WORKER_PUBLIC_HOST>:<port>`
(or `127.0.0.1`), which is only reachable locally.

For a permanent hostname, replace quick tunnels with a named Cloudflare Tunnel
(`cloudflared tunnel route dns …`) and point `WORKER_PUBLIC_HOST`/ingress at it.

## Git authentication

Private repositories authenticate via the user's GitHub OAuth token, passed to
`git` through environment-based config (`GIT_CONFIG_*`) — never in the clone
URL, process arguments, or logs. `GIT_TERMINAL_PROMPT=0` and an empty
credential helper guarantee **no interactive username/password prompt can
appear**, even for public repos or revoked tokens.
