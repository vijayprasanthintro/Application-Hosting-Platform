# Running the Docker worker on a second laptop (Laptop 2)

This guide covers the intended **two-machine** setup:

- **Laptop 1** — runs the API, MongoDB and the React dashboard.
- **Laptop 2** — runs the deployment worker with the **Docker** executor, performing real
  builds and running real containers.

The worker polls Laptop 1 over your local network, so no inbound ports need to be opened on
Laptop 2.

```
Laptop 1 (192.168.1.10)                      Laptop 2 (192.168.1.20)
┌─────────────────────────┐   HTTP poll      ┌─────────────────────────┐
│ MongoDB                 │ ◀─────────────── │ visabel-worker          │
│ API :5000               │ ───────────────▶ │  (EXECUTOR=docker)      │
│ Dashboard :5173         │                  │  Docker Engine          │
└─────────────────────────┘                  │  → deployed containers  │
                                             └─────────────────────────┘
```

---

## Prerequisites

### Laptop 1
- VISABEL installed and running (`npm run dev:server`, `npm run dev:client`).
- Reachable on the LAN. Note its IPv4 address: `ipconfig` (Windows) / `ip addr` (Linux) /
  `ifconfig` (macOS).
- `WORKER_SHARED_SECRET` set to a strong value in `.env`.

### Laptop 2
- **Node.js ≥ 20** and **git**.
- **Docker Engine** installed and running:
  - **Windows/macOS**: Docker Desktop.
  - **Linux**: `docker` + `dockerd`, and your user in the `docker` group.
- The `worker/` directory (copy it, or clone the repo and use `worker/`).
- Verified Docker: `docker run --rm hello-world`.

---

## Step 1 — Make the API reachable from Laptop 2

By default Express listens on all interfaces, so Laptop 2 can reach it at
`http://<laptop-1-ip>:5000`. Confirm from Laptop 2:

```bash
curl http://192.168.1.10:5000/api/health
```

If this fails:

- **Firewall (Windows)** — allow inbound TCP `5000` for Node, or add a rule:
  ```powershell
  New-NetFirewallRule -DisplayName "VISABEL API 5000" -Direction Inbound -Protocol TCP -LocalPort 5000 -Action Allow
  ```
- **Ensure both laptops are on the same network/subnet** and not on an isolated guest Wi-Fi.
- Confirm the API is actually running on Laptop 1.

> If you cannot expose port 5000, run a tunnel (e.g. an SSH reverse tunnel or a VPN such as
> Tailscale) and point `WORKER_SERVER_URL` at the tunnel address.

---

## Step 2 — Configure and start the worker on Laptop 2

From the `worker/` directory on Laptop 2:

```powershell
# Windows PowerShell
$env:WORKER_SERVER_URL = 'http://192.168.1.10:5000'
$env:WORKER_SHARED_SECRET = '<the same secret as Laptop 1>'
$env:WORKER_ID = 'laptop-2-docker'
$env:WORKER_EXECUTOR = 'docker'
$env:WORKER_PUBLIC_HOST = '192.168.1.20'   # so deployed apps are reachable on the LAN
node src/index.js
```

```bash
# Linux / macOS
WORKER_SERVER_URL=http://192.168.1.10:5000 \
WORKER_SHARED_SECRET='<same secret>' \
WORKER_ID=laptop-2-docker \
WORKER_EXECUTOR=docker \
WORKER_PUBLIC_HOST=192.168.1.20 \
node src/index.js
```

Or put the values in the repository root `.env` on Laptop 2 (the worker reads it) and run
`npm run dev:worker`.

Expected output:

```
[worker] VISABEL worker laptop-2-docker (v0.1.0) starting on LAPTOP-2
[worker] API server: http://192.168.1.10:5000
[worker] Executor: docker
[worker] connected and authenticated with the API server.
```

> **Windows path note:** set `WORKER_BUILD_ROOT` to a Docker-shareable path (e.g. under your
> user profile) if Docker Desktop file sharing complains.

---

## Step 3 — Verify from Laptop 1

1. On Laptop 1, log in to the dashboard. The worker banner should now be gone (a real Docker
   worker is online — no "simulation" warning).
2. `GET http://localhost:5000/api/deployments/worker-status` returns:
   ```json
   { "mode": "available",
     "workers": [ { "workerId": "laptop-2-docker", "executor": "docker", "host": "LAPTOP-2", "simulated": false } ] }
   ```

---

## Step 4 — Deploy a real project

1. **Laptop 1 dashboard → New project.**
2. Choose **React** (frontend-only) or **Node / Express** (backend-only) —
   the Docker executor supports one component per project. Set the repository URL, branch and
   build settings.
3. Press **Deploy**. On Laptop 2 you will see the worker claim the job, clone, run install and
   build, produce a Docker image, start the container and health-check it.
4. The deployment reaches **Ready** with a real URL such as
   `http://192.168.1.20:32768` (frontend) or `http://192.168.1.20:3000` (backend).
5. Open the URL from any device on the LAN.

### What runs on Laptop 2

```bash
docker ps
# CONTAINER ID  IMAGE                        ...  PORTS
# abc123…       visabel-my-app-<deployment>  ...  127.0.0.1:32768->80/tcp
```

Clean build artefacts live under `WORKER_BUILD_ROOT` and can be deleted safely.

---

## Notes and limitations

- **Frontend-only or backend-only.** Full-stack and monorepo projects (both components enabled)
  currently raise a `config`-phase error: *"The Docker executor currently deploys frontend-only
  or backend-only projects."* Split such projects into two VISABEL projects, or wait for
  full-stack container support.
- **Resource limits** default to `--memory 512m --cpus 1 --pids-limit 256`. Tune with
  `DOCKER_MEMORY_LIMIT` and `DOCKER_CPUS`.
- **Ports.** Backend projects bind the configured application port on `127.0.0.1` (Laptop 2). For
  a frontend, the worker picks a free host port. To reach these from other machines, set
  `WORKER_PUBLIC_HOST` to Laptop 2's LAN IP — the worker then reports
  `http://<WORKER_PUBLIC_HOST>:<port>`.
- **Security.** The Docker socket is powerful; only run the worker on a machine you trust. The
  worker applies `no-new-privileges`, a read-only rootfs for static sites, and pid limits, but
  this is a learning project — do not expose it to untrusted users.
- **`ENCRYPTION_KEY` must match** between the machines only insofar as the *server* decrypts
  secrets before sending them in the payload; the worker itself does not need the encryption
  key.

---

## Sharing configuration between machines

The two values that **must** match are:

1. `WORKER_SHARED_SECRET` — identical on the API and every worker.
2. The network address in `WORKER_SERVER_URL` (worker) must point at the API host.

Everything else (`WORKER_ID`, `WORKER_EXECUTOR`, `WORKER_PUBLIC_HOST`, limits) is per-worker.

---

## Going back to the simulator

On Laptop 2, unset `WORKER_EXECUTOR` (defaults to `simulator`) or set it to `simulator`. The
dashboard will switch to the simulation banner again, and new deployments will be labelled
`[SIMULATED]`.
