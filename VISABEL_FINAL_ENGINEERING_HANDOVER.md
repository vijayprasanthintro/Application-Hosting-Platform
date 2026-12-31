# VISABEL engineering handover

**Decision — BLOCKED for live deployment. VERIFIED for a disposable local simulator review.**

The control plane and dashboard can be reviewed now. The candidate has not hosted Vijaycart or any other real application. No shared Docker resources, production credentials, protected worker, Laptop 2 services or existing project archives were changed. No main-branch merge or deployment was performed.

## Run the acceptance review

Use the prepared feature worktree, or unpack the candidate ZIP into a new directory. Node.js 22.13+, npm and a local mongod binary are needed. The prepared worktree already contains dependencies. In a fresh unpacked directory only, run `npm run install:all` first. The temporary review process does not need application secrets, Atlas, Docker or a GitHub account.

1. Run `npm run smoke` from the candidate root. Expect PASS for the integrated API, Vite proxy, simulator, failed-parent recovery, logs and lifecycle.
2. Run `npm run uat` and open [VISABEL](http://127.0.0.1:5173). Check [API readiness](http://127.0.0.1:5050/api/health) for HTTP 200 with db ok. Use free loopback ports. Leave existing services alone.
3. Register a fictional example.test account. Expect the simulation notice. Click New project, enter Acceptance Demo, select Full-stack MERN, use https://github.com/example/fixture and main as inert metadata. Leave workspace blank and set frontend root to client, backend root to server, health to /api/health and protected route to /api/auth/me. Save.
4. In Environment save a dummy backend secret and a plain VITE_ frontend value. Verify masking. Click Deploy now. Review the labeled logs, history and Simulation complete badge. There should be no site link or increased real-ready count. Stop and restart the simulation.
5. At phone width use Toggle navigation, then Escape. Sign out. Stop the session with Ctrl+C. It discards the test database. The smoke scenario separately exercises a controlled failure and retry. Real project credentials should never be entered into this session.

See [the walkthrough](docs/demo.md) and [development setup](docs/installation.md) for more detail.

## Source and custody

| Item | Result |
|---|---|
| Baseline | main at f731cac2ff4c437b213903ece18c9e73afab38c1 |
| Verified baseline tree | 46a6101446da73da6f84266bd9abf2d5945417f1 |
| Implementation | feature/visabel-complete-engineering in a separate worktree. The original checkout stayed on main. |
| Last application revision | 608c742. The final documentation revision contains the report and inventory. |
| Canonical paths | client/ for React, server/ for Express and MongoDB, worker/ for execution. deploy/ contains non-installing preflight and a simulator unit example. |
| Package manifests | Root package.json orchestrates tasks. Client, server and worker each contain package.json and package-lock.json. No root lockfile existed. |
| History | [All 108 changed paths and implementation commits](docs/changed-files.md). Historical backups and alternate sources remain in Git outside the release ZIP. |
| Missing comparison | The itemized Laptop 2 staging comparison and complete Phase 1D–1F records were unavailable. No conclusion about parity or newer staging code is justified. All 42 items remain open. [Local reconciliation](docs/reconciliation.md) covers available references and five ZIPs. |

## Task register

| ID | State | Evidence and remaining work |
|---|---|---|
| A | Partial | Verified Git identities, preserved both repositories, reviewed 27 canonical and alternate worker paths. Staging comparison blocked. |
| B | Verified locally | API settings, disposable database identity, startup error sanitization, readiness ping and loopback defaults. Atlas DNS remains external. |
| C | Verified locally | Login, per-session logout, password revocation, CSRF, project scope, atomic claims, current lease checks, receipt reconciliation and owner-specific lifecycle. |
| D | Contract tested | Build commands isolated from host shells, explicit control environments, policy gate, private workspaces, owner checks and no shared cleanup. Engine enforcement awaits K. |
| E | Verified in fixtures | Evidence-based diagnosis, owner confirmation, one recovery child per parent, depth limit, preserved history and separate result. |
| F | Verified in fixtures | Bounded API requests, Git credential scoping, batch deduplication, log acknowledgements, worker backoff and cancellation. Actual private clone untested. |
| G | Verified locally | React build, rendering tests, mobile menu, focus return, project creation, log view and truthful simulation state. |
| H | Contract tested | Full-stack health, static assets, SPA, proxy, protected endpoint and publication gate. No running Nginx container was tested. |
| I | Verified locally | Worker 0.3.0 lock correction, registry and integrity metadata checks, installed versions and repository exclusions. No upgrades. |
| J | Completed within local scope | Final automated suites, smoke check, client compilation, isolated UI walkthrough and handover. |
| K | Blocked | No independently verified disposable Linux Docker daemon. No real build, deployment or live recovery was attempted. |

## Architecture and integration

The browser talks to /api. Express checks session and project ownership, encrypts project values and stores deployments, logs, jobs, worker heartbeats and audit events in MongoDB. The worker registers, leases one job, sends batches and renews its claim. The API records terminal receipts for safe repeated acknowledgements. An expiry sweep requeues eligible unstarted work, records interrupted jobs and avoids blind replay of started builds.

The simulator does not fetch repositories, handle decrypted deployment values or publish links. For real operation, the proposed executor uses a reviewed socket and pinned images, then builds inside constrained containers. A single frontend origin would proxy /api without rewriting the path. It must pass local checks and any requested public verification. The dashboard only advertises a verified HTTPS origin associated with a ready, non-simulated record. The check is point-in-time.

[Architecture](docs/architecture.md) · [API contract](docs/api.md) · [Settings](docs/environment-variables.md) · [GitHub setup](docs/github-setup.md) · [Worker setup](docs/deployment-worker.md)

## Validation record

| Check | Passed | Failed | Skipped | Method |
|---|---:|---:|---:|---|
| Lock and package consistency | 3 | 0 | 0 | Manifest, resolved registry and version checks |
| API and database | 116 | 0 | 0 | Dedicated local MongoDB with verified process, port and DB identity |
| Worker | 52 | 0 | 0 | Temporary HTTP fixtures, mock transport, routing contracts, storage and ownership |
| Client | 6 | 0 | 0 | React rendering and state tests |
| **Root npm test** | **177** | **0** | **0** | Final aggregate. The four rows above make up this total. |

Separately, the smoke scenario passed, Vite compiled 63 modules, the installer passed Bash syntax checking and the interactive fixture completed. The desktop and 390-pixel viewport checks covered registration, responsive navigation, a simulated MERN project, logs and sign-out. The browser review exposed a premature timeline label and misleading stop wording. Both were corrected and recompiled. The final stop wording has not had a second visual check.

[Exact commands, earlier failures and reruns](docs/test-results.md) · [Testing instructions](docs/testing.md)

## Recovery result

The smoke fixture induced a proxy verification failure with a source position. The API retained the original failed record, stored evidence and queued a separate, explicitly authorized retry. The child completed in simulation, with no public address. Concurrent requests in the API tests produced one creation and one conflict. An unrelated user, missing consent and excessive depth were rejected. No automated code rewriting or production correction is performed. Read [recovery behavior](docs/recovery.md).

The original querySrv ECONNREFUSED message identifies failed MongoDB DNS discovery. The API now supports approved development-only process DNS settings, sanitizes startup errors and exposes readiness after startup. Local acceptance avoids Atlas entirely. Resolution of the original Atlas host and the original terminal session remains unverified. No production database was contacted.

## Security and deployment decision

| Gate | Current assessment | Evidence required before approval |
|---|---|---|
| Critical — independent execution | BLOCKED | Separate disposable host, reviewer, socket and engine identity, limits, no shared mounts, offline images, network restrictions, quotas and isolation tests. |
| Critical — actual applications | NOT TESTED | Controlled static, Node and MERN builds. Verify backend connectivity, read-only Nginx cache and PID permissions, JSON health, SPA, upstream path and query, anonymous access rejection and failure behavior. |
| High — data and source parity | BLOCKED | Review all 42 staging deltas individually. Review index creation, data migration, backups and rollback in an approved staging environment. |
| High — external integrations | NOT TESTED | GitHub application OAuth, private repository access and clone, Atlas DNS, Vijaycart and any authorized HTTPS endpoint. |
| High — operations | OPEN | Per-worker trust, external supervision, restart and orphan reconciliation, secret handling under hostile workloads, network egress, persistent ingress, dependency advisories and load testing. |

The simulator is the safe default. A shared worker credential is still a trust boundary. Runtime administrators and application code can see backend environment values. Redaction reduces accidental disclosure and cannot make an intentionally hostile application safe. Network isolation currently limits access to registries and external databases. Review a restricted mirror and database path before live tests. A crash may leave owned resources and an interrupted log stream. No global cleanup is permitted. There is no claim that existing restarting Nginx containers have been repaired.

[Execution security](docs/docker-laptop2.md) · [Isolated validation checklist](docs/ubuntu-worker.md) · [Troubleshooting](docs/troubleshooting.md)

## Rollback and release custody

End the disposable review with Ctrl+C and return to the untouched main checkout for the original source. Keep the feature branch and its history intact. No production rollback is needed. If future approved testing touches persistent data, take an isolated backup first and verify restore independently. Roll back the API, worker and frontend as a compatible set, with the matching schema and key material. Stop scheduling new jobs and reconcile existing leases before switching versions. Never use a blind database reset, cleanup command or force-push.

The clean source ZIP excludes Git metadata, installed packages, caches, logs, builds, private environment files, historical worker ZIPs, the alternate worker, patch and backup fragments. It includes .env.example with blank secret fields, tests, the documentation and this report. Use the ZIP checksum and Git revision in the accompanying delivery information.

**Stop here.** Release to production, publication, changes to Laptop 2 and any merge need separate approval.
