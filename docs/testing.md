# Local and CI validation

In a clean isolated workspace with Node, npm, installed locked dependencies and mongod, run these commands from the repository root.

```powershell
npm test
npm run smoke
npm run build
```

The first command runs lockfile, API, worker and React tests. The smoke check starts a local Vite proxy, API and disposable MongoDB, authenticates the actual simulator client, and verifies a failed deployment, approved retry and lifecycle. Vite builds only the trusted platform frontend.

Do not run database tests with an existing database. The runner creates a fresh directory and loopback mongod process. Its child receives an explicit environment and random database identity. It verifies process ID, port, loopback host and database name before resets. Tests reject external URI overrides. Running individual database files outside the runner fails the isolation check.

Use an isolated CI runner without production secrets, a Docker socket, deploy permissions or remote database access. Keep integration fixtures serial. No CI publication job is included. [Execution evidence](test-results.md) distinguishes automated contracts from actual runtime validation.
