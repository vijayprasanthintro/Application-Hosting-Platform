# Source reconciliation

**Authoritative Git baseline** — f731cac2ff4c437b213903ece18c9e73afab38c1 on main, tree 46a6101446da73da6f84266bd9abf2d5945417f1. The isolated feature worktree inherits this history. No merge, pull, checkout replacement or staging import was performed. The main checkout and the nested server Git metadata remain separate. The parent repository tracks server source as files. Use root-level Git commands in the feature checkout. Never copy the nested .git directory.

**Evidence limit** — the earlier issue summaries describe 42 substantive differences. The actual file-by-file Laptop 2 comparison and repaired staging tree were absent from available sources. No cross-machine access was assumed. All 42 remain unverified against staging. The following local comparison cannot establish those 42 identities or establish that staging is newer. Git remains authoritative unless an individually reviewed change and its regression evidence justify a correction.

## Preserved worker archives

Only matching JavaScript source, test and package entries were streamed for SHA-256 comparisons. The reference columns count exact byte matches at the same relative path. They can overlap. Different line endings can affect results. No archive was extracted, executed or imported.

| Historical file | ZIP entries | Code or package entries | Candidate worker match | Match worker-transfer |
|---|---:|---:|---:|---:|
| visabel-worker.zip | 18 | 18 | 0 | 5 |
| worker-transfer-clean.zip | 22 | 22 | 5 | 6 |
| worker-transfer-final-compatibility.zip | 31 | 31 | 4 | 4 |
| worker-transfer-final-verified.zip | 31 | 31 | 5 | 5 |
| worker-update.zip | 24 | 18 | 0 | 3 |

The active worker is worker/. The alternate tree carries older regression cases. The reviewed requirements retained same-origin API defaults, backend port and host handling, anonymous public checkout, credential-safe diagnostics, tunnel URL parsing and log callback safety. Failed or inconclusive repository authorization now withholds the credential. Host builds, global pruning and cleanup based on age or names were rejected. Worker transfer tests and packages are outside the active test scripts.

## Baseline worker and reference review

The table compares normalized text at the baseline with the preserved alternate directory. Reference-only source was reviewed as a behavior guide. The release uses the canonical implementation and dedicated regression cases.

| Relative file | Baseline compared to worker-transfer | Review area |
|---|---|---|
| README.txt | Reference only | Worker startup and integration |
| package-lock.json | Different | Canonical package and lock |
| package.json | Same after normalization | Canonical package and lock |
| src/adapters/docker.js | Same after normalization | Build isolation and component configuration |
| src/adapters/simulator.js | Same after normalization | Worker startup and integration |
| src/apiClient.js | Different | Worker startup and integration |
| src/config.js | Same after normalization | Worker configuration |
| src/index.js | Same after normalization | Worker startup and integration |
| src/jobs/index.js | Different | Status and log delivery |
| src/jobs/logPump.js | Same after normalization | Status and log delivery |
| src/runner.js | Same after normalization | Worker startup and integration |
| src/services/gitSource.js | Same after normalization | Git transport and authentication |
| src/services/healthCheck.js | Same after normalization | Worker startup and integration |
| src/services/process.js | Same after normalization | Worker startup and integration |
| src/services/storage.js | Same after normalization | No shared cleanup |
| src/services/tunnel.js | Same after normalization | Publication and handle ownership |
| test/buildEnv.test.js | Canonical only | Protocol or helper coverage |
| test/config.test.js | Canonical only | Worker configuration |
| test/dockerBuild.test.js | Reference only | Build isolation and component configuration |
| test/dockerEnv.test.js | Reference only | Build isolation and component configuration |
| test/frontendOutput.test.js | Canonical only | Protocol or helper coverage |
| test/gitSource.test.js | Reference only | Git transport and authentication |
| test/healthCheck.test.js | Canonical only | Protocol or helper coverage |
| test/process.test.js | Canonical only | Protocol or helper coverage |
| test/protocol.test.js | Different | Protocol or helper coverage |
| test/storage.test.js | Canonical only | No shared cleanup |
| test/tunnel.test.js | Reference only | Publication and handle ownership |

## Decisions on the four overlapping text differences

- package-lock.json had a divergent worker version. Regenerated only the two canonical version fields and checked the manifest graph.
- src/apiClient.js in the alternate copy added fetch diagnostics. The candidate validates lease claims and redirect behavior and limits logs to status and error codes. It avoids relaying raw upstream messages or internal URLs.
- src/jobs/index.js varied renewal scheduling. The candidate monitors deployment, stop and restart operations, aborts on renewal loss and preserves final acknowledgement semantics.
- test/protocol.test.js in the alternate copy exercised polling backoff and renewal. The candidate tests these contracts against its own Runner, mock API, delivery queue and isolated end-to-end flow.

Future reconciliation requires an authorized, secret-free path list and paired content hashes or the relevant redacted changes for each of the 42 entries. Compare each against the named baseline, candidate commits and test outcomes. Do not treat a newer timestamp as proof of correctness.
