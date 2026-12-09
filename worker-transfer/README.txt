VISABEL WORKER TRANSFER PACKAGE
===============================

Prepared from: E:\VISABEL PROJECT\worker (Windows source)
Prepared date: 2026-12-05
Worker name:   visabel-worker
Worker version: 0.3.0 (from package.json / package-lock.json)

WHAT THIS PACKAGE IS
--------------------
This folder contains the latest verified VISABEL worker source from the Windows
project. It is intended to replace the outdated 0.2.0 worker copy on the Ubuntu
laptop.

Included:
- package.json
- package-lock.json
- src/ (index.js, config.js, apiClient.js, runner.js, adapters/, jobs/, services/)
- test/

NOT included (by design):
- .env (keep your existing Ubuntu .env / environment variables)
- node_modules (install fresh on Ubuntu)
- any secrets, tokens, passwords, or credentials

VERIFIED BEFORE PACKAGING (Windows)
-----------------------------------
- Worker tests: 32/32 passed (`npm test` in worker)
- Package version: 0.3.0
- Full-stack Docker support present in code (worker/src/adapters/docker.js):
  frontend build + backend container + nginx /api proxy + shared Docker network,
  health checks, and component status reporting.
- GitHub clone auth hardening present (worker/src/services/gitSource.js):
  safe diagnostics (no token printed), anonymous probe, bearer/basic auth,
  anonymous fallback for public repos when a bad token is stored.

IMPORTANT LIMITATIONS (honest)
------------------------------
- This package was prepared/tested on Windows. It was NOT installed on Ubuntu.
- Real Docker deployments were NOT executed by this packaging step.
- Full-stack deployment still requires: Docker installed/running on Ubuntu,
  correct WORKER_SERVER_URL/WORKER_SHARED_SECRET, correct project config
  (roots/commands/ports/health path), and required app env vars (e.g. MongoDB).
- GitHub clone will still fail if the connected GitHub credential is invalid,
  expired, revoked, or lacks repository access. Reconnect/fix the token in
  VISABEL Settings -> GitHub.

REQUIRED ENVIRONMENT VARIABLES (PRESERVE EXISTING VALUES)
---------------------------------------------------------
WORKER_SERVER_URL      = VISABEL API URL reachable from Ubuntu (e.g. http://<server-ip>:5050)
WORKER_SHARED_SECRET   = must match the API server's WORKER_SHARED_SECRET
WORKER_ID              = unique worker id (keep existing if already set)
WORKER_EXECUTOR        = docker (for real Docker deploys) or simulator
WORKER_POLL_INTERVAL_MS= optional (default 2500)
WORKER_HEARTBEAT_INTERVAL_MS = optional (default 15000)
WORKER_BUILD_ROOT      = optional build directory
WORKER_PUBLIC_HOST     = optional, for public URL/tunnel scenarios
WORKER_TUNNEL          = optional (none/cloudflared)

DO NOT put GitHub tokens or secrets into source files.

UBUNTU PATHS (from your message)
--------------------------------
Main worker:   /home/vijay/visabel-server/worker
Backup worker: /home/vijay/visabel-worker-backup/worker

The Ubuntu folders are copied folders (NOT git repos). Do NOT run git pull there.

TRANSFER + INSTALL (run on Ubuntu)
----------------------------------
1) Stop the old worker process (pick the one that applies):

   # If running in a terminal: press Ctrl+C in that terminal.

   # If you started it with pm2:
   pm2 stop visabel-worker || true
   pm2 status

   # If you started it with systemd (service name may differ):
   sudo systemctl stop visabel-worker || true
   sudo systemctl status visabel-worker --no-pager || true

   # If you are unsure, find it:
   ps aux | grep visabel

2) Back up the current worker (keeps your existing .env and files):

   cd /home/vijay/visabel-server
   cp -a worker "worker.backup.$(date +%Y%m%d-%H%M%S)"
   ls -la /home/vijay/visabel-server | grep worker.backup

   # Optional: also back up the backup copy
   cd /home/vijay/visabel-worker-backup
   cp -a worker "worker.backup.$(date +%Y%m%d-%H%M%S)"

3) Transfer this package from Windows to Ubuntu.
   Run this on Windows PowerShell (adjust Ubuntu IP/user/path as needed):

   scp -r "E:\VISABEL PROJECT\worker-transfer" vijay@<UBUNTU_IP>:/home/vijay/visabel-server/worker-transfer

   (Or use WinSCP/FileZilla to copy the worker-transfer folder.)

4) Replace the old worker files safely (PRESERVES .env).
   Run on Ubuntu:

   cd /home/vijay/visabel-server
   # Preserve existing env file if present
   if [ -f worker/.env ]; then cp worker/.env /tmp/visabel-worker.env.bak; fi

   # Replace source files (keeps backup folder you created above)
   rsync -a --delete --exclude '.env' --exclude 'node_modules' /home/vijay/visabel-server/worker-transfer/ /home/vijay/visabel-server/worker/

   # Restore env file if it existed
   if [ -f /tmp/visabel-worker.env.bak ]; then cp /tmp/visabel-worker.env.bak worker/.env; fi

   # Optional: update the secondary backup copy the same way
   if [ -f /home/vijay/visabel-worker-backup/worker/.env ]; then cp /home/vijay/visabel-worker-backup/worker/.env /tmp/visabel-worker-backup.env.bak; fi
   rsync -a --delete --exclude '.env' --exclude 'node_modules' /home/vijay/visabel-server/worker-transfer/ /home/vijay/visabel-worker-backup/worker/
   if [ -f /tmp/visabel-worker-backup.env.bak ]; then cp /tmp/visabel-worker-backup.env.bak /home/vijay/visabel-worker-backup/worker/.env; fi

5) Install dependencies on Ubuntu:

   cd /home/vijay/visabel-server/worker
   npm ci || npm install

6) Confirm the worker version (before starting):

   cd /home/vijay/visabel-server/worker
   node -p "require('./package.json').version"
   # Expected: 0.3.0

7) Start the updated worker:

   cd /home/vijay/visabel-server/worker
   # Ensure your .env or exported vars contain WORKER_SERVER_URL and WORKER_SHARED_SECRET
   npm start

   # Or with pm2 (if you use pm2):
   pm2 start npm --name visabel-worker -- start
   pm2 logs visabel-worker

8) Verify startup / API connectivity (check worker terminal output):
   Expected lines include:
   - "[worker] VISABEL worker ... (v0.3.0) starting ..."
   - "[worker] API server: <your WORKER_SERVER_URL>"
   - "[worker] connected and authenticated with the API server."

   If it fails with "cannot reach API server", check WORKER_SERVER_URL,
   WORKER_SHARED_SECRET, API server running on port 5050, and network/firewall.

9) Verify in VISABEL dashboard:
   - Open VISABEL dashboard -> worker/deployment status.
   - Worker should appear online with version 0.3.0.
   - Then redeploy a project.

ROLLBACK
--------
If something goes wrong:

   # stop new worker
   pm2 stop visabel-worker || true

   cd /home/vijay/visabel-server
   ls -la | grep worker.backup
   # pick the backup folder name, then:
   rm -rf worker.rollback-failed || true
   mv worker worker.rollback-failed
   cp -a worker.backup.YYYYMMDD-HHMMSS worker
   cd /home/vijay/visabel-server/worker
   npm ci || npm install
   npm start

SAFETY NOTES
------------
- Do not expose WORKER_SHARED_SECRET or GitHub tokens.
- Do not run git pull in /home/vijay/visabel-server (not a git repo).
- Do not touch the separate Portfolio API on port 5000.
- Keep the existing .env on Ubuntu.
