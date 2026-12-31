# Test execution record

The final root regression command passed **177 tests** with zero failures, cancellations or skips. The integrated smoke scenario, browser review and production client compilation are additional checks. Earlier runs below are reruns, not extra coverage counts. Reproduction assumes a Windows PowerShell terminal at the candidate root.

## Commands

- C1 — `node server/tools/test-api.cjs`
- C2 — `$env:NODE_ENV='test'; node --test --test-concurrency=1 --test-reporter=tap "worker/test/**/*.test.js"`
- C3 — `node --test --test-reporter=tap "client/test/**/*.test.mjs"`
- C4 — `node client/node_modules/vite/bin/vite.js build client --outDir dist-Gbuild`
- C5 — `node client/node_modules/vite/bin/vite.js build client --outDir dist-Gbuild2`
- C6 — `node client/node_modules/vite/bin/vite.js build client --outDir dist-Hbuild`
- C7 — `node --test --test-reporter=tap tools/test/locks.test.cjs`
- C8 — `node server/tools/test-api.cjs --smoke`
- C9 — `node client/node_modules/vite/bin/vite.js build client --outDir dist-Jbuild1`
- C10 — `node client/node_modules/vite/bin/vite.js build client --outDir dist-Jbuild2`
- C11 — `npm.cmd test`
- UI — `node server/tools/test-api.cjs --review` with a three-minute disposable simulator.
- SHELL — `& 'C:\Program Files\Git\bin\bash.exe' -n deploy/install-worker.sh`.

API, worker, Vite and browser checks used approved local access when the sandbox restricted loopback sockets or ancestor directories. Test output was filtered to avoid disclosing credentials. Builds used distinct output directories. npm test sequences the locked-dependency, API, worker and client checks. Client tests use React server rendering via Vite. Each build and smoke run counts as one check.

| Run | Command | Total | Pass | Fail | Skip | Blocked before start | Evidence or action |
|---|---|---:|---:|---:|---:|---:|---|
| B | C1 | 0 | 0 | 0 | 0 | 1 | Blocked before tests. Windows mongod rejected a Unix-only option. The launcher now checks the OS. |
| B2 | C1 | 105 | 62 | 43 | 0 | 0 | Sandbox denied loopback. Reran with local fixture access. |
| B3 | C1 | 106 | 106 | 0 | 0 | 0 | Isolated database verified. Includes additional coverage. |
| C1 | C1 | 110 | 109 | 1 | 0 | 0 | Short commit ID rejected. Restored compatibility with abbreviated IDs. |
| C2 | C1 | 110 | 110 | 0 | 0 | 0 | Passed. |
| D1 | C2 | 35 | 35 | 0 | 0 | 0 | Passed. |
| E1 | C1 | 112 | 111 | 1 | 0 | 0 | Workspace guidance no longer mentioned writability. Corrected operator advice. |
| E2 | C1 | 112 | 112 | 0 | 0 | 0 | Passed. |
| Fworker1 | C2 | 40 | 40 | 0 | 0 | 0 | Passed. |
| Fapi1 | C1 | 113 | 113 | 0 | 0 | 0 | Passed. |
| G1 | C3 | 5 | 0 | 5 | 0 | 0 | Vite hook denied ancestor-directory reads in the sandbox. All five cases reported failure. |
| G2 | C3 | 5 | 5 | 0 | 0 | 0 | Passed. |
| Gbuild | C4 | 1 | 0 | 1 | 0 | 0 | Blocked by the same sandbox path-resolution error. |
| Gbuild2 | C5 | 1 | 1 | 0 | 0 | 0 | Vite completed 63 modules. |
| Hapi1 | C1 | 114 | 114 | 0 | 0 | 0 | Passed. |
| Hworker1 | C2 | 50 | 50 | 0 | 0 | 0 | Passed. |
| Hbuild | C6 | 1 | 1 | 0 | 0 | 0 | Vite completed 63 modules. |
| I1 | C7 | 3 | 3 | 0 | 0 | 0 | Passed. |
| Jsmoke1 | C8 | 1 | 1 | 0 | 0 | 0 | Isolated application workflow passed. |
| Jlock1 | C7 | 3 | 3 | 0 | 0 | 0 | Passed. |
| Japi1 | C1 | 114 | 114 | 0 | 0 | 0 | Passed. |
| Jworker1 | C2 | 52 | 52 | 0 | 0 | 0 | Passed. |
| Jclient1 | C3 | 5 | 5 | 0 | 0 | 0 | Passed. |
| Jbuild1 | C9 | 1 | 1 | 0 | 0 | 0 | Vite completed 63 modules. |
| Japi2 | C1 | 115 | 115 | 0 | 0 | 0 | Passed. |
| Jworker2 | C2 | 52 | 52 | 0 | 0 | 0 | Passed. |
| Jclient2 | C3 | 6 | 6 | 0 | 0 | 0 | Passed. |
| Jbuild2 | C10 | 1 | 1 | 0 | 0 | 0 | Vite completed 63 modules. |
| Jsmoke2 | C8 | 1 | 1 | 0 | 0 | 0 | Isolated application workflow passed. |
| Jnpm | C11 | 176 | 176 | 0 | 0 | 0 | Aggregate before per-login revocation. |
| Japi3 | C1 | 116 | 116 | 0 | 0 | 0 | Passed. |
| Jsmoke3 | C8 | 1 | 1 | 0 | 0 | 0 | Isolated application workflow passed. |
| Jnpm2 | C11 | 177 | 177 | 0 | 0 | 0 | Final aggregate. 3 locks, 116 API, 52 worker and 6 client. |
| Browser | UI | 1 | 1 | 0 | 0 | 0 | Registration, dashboard, phone navigation, Escape and focus, MERN project roots, simulator logs, cancel stop dialog and sign-out. |
| Installer syntax | SHELL | 1 | 1 | 0 | 0 | 0 | Bash syntax only. Installer did not run. |

## Scope

- The browser passed the exercised workflow at 390 × 844 and normal desktop width. It exposed premature timeline wording and a misleading stop description. Both were corrected after the interactive review. The timeline has a regression test. The exact final dialog copy was compiled but not visually retested.
- API fixtures start a separate local mongod. Identity checks precede resets. Controlled failure and recovery, duplicate authorization, owner isolation, stale leases, status receipts and redaction were tested. The API, Vite proxy and actual simulator protocol also ran together.
- The worker suite exercised a mock Git transport, Docker command plans, engine refusal, label mismatches, permission paths, host-environment isolation, lost acknowledgements, delivery retries, cancellation, routing and authentication responses. The Nginx checks examine generated configuration and synthetic HTTP responses. They do not execute Nginx.
- Live GitHub OAuth, private checkout, Atlas connectivity, independent Docker, actual frontend/backend/MERN workloads, Nginx syntax in the pinned image, real routing, public publication and Vijaycart were not run. These are external acceptance gates. They are excluded from the TAP counts. No dependency advisory clearance, third-party penetration test or load certification is claimed.
