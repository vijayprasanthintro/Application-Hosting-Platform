# Testing

VISABEL uses the built-in Node test runner (`node:test` + `node:assert`). There is no external
test framework. Both the server and worker suites are run from the repository root:

```bash
npm test          # runs server tests, then worker tests
```

Or individually:

```bash
npm --prefix server test
npm --prefix worker test
```

> The scripts invoke the runner with a glob and serial concurrency:
> `node --test --test-concurrency=1 "test/**/*.test.js"`.

---

## Server suite (26 tests)

Files under `server/test/`:

| File | Covers |
| --- | --- |
| `helpers.js` | Shared harness: `startTestServer`, `resetDatabase`, `apiFetch`, `createUserClient`, `workerFetch`. |
| `auth.test.js` | Registration, login, CSRF, session expiry, profile/password changes, logout. |
| `projects.test.js` | Project CRUD, validation, ownership isolation, duplicate names, encrypted env vars. |
| `deployments.test.js` | Full deployment lifecycle, status transitions, logs + redaction, cancel/stop/restart, redeploy, worker auth, dashboard aggregation. |

**Database:** the server suite connects to `TEST_MONGODB_URI`
(default `mongodb://127.0.0.1:27017/visabel_test`) and **drops the collections between tests**.
Make sure a MongoDB instance is running. The database is separate from your development
database, so running tests is safe.

Run it:

```bash
npm --prefix server test
```

### What it verifies

- `401`/`SESSION_EXPIRED` handling and cookie/CSRF enforcement.
- Ownership checks (`users cannot access projects/deployments they do not own`).
- The deployment state machine: `queued → building → deploying → ready`, plus `cancelled`,
  `failed`, `stopped` and restart.
- Secret redaction: a secret env value must never appear in stored log lines.
- Worker endpoint authentication (rejects a missing/incorrect bearer token).
- Dashboard overview aggregating real stat counts.

---

## Worker suite (5 tests)

`worker/test/protocol.test.js` spins up a **stub HTTP server** that mimics the worker API and
drives the real `Runner` / executor code against it:

| Test | Verifies |
| --- | --- |
| api client rejects invalid credentials | The client surfaces a `401` correctly. |
| runner executes a simulated deploy job and reports ready | The deploy handler reports `building → deploying → ready` and completes the job. |
| runner reports failure when the executor throws | A failing executor results in a `failed` report. |
| runner executes stop and restart jobs | Stop/restart handlers work end-to-end. |
| simulator never fabricates real network access | The simulator's URL is non-resolvable and its output is labelled `[SIMULATED]`. |

Run it:

```bash
npm --prefix worker test
```

No database is required — the worker suite uses a local stub server.

---

## Manual end-to-end checks

For a realistic smoke test, run the API and a worker and exercise a deployment:

```bash
# terminal 1
npm run dev:server
# terminal 2
npm run dev:worker
# terminal 3
npm run dev:client
```

Then in the dashboard: register → new project (React + a public repo) → Deploy. Watch the
status timeline and logs, then try **Stop**, **Restart**, **Redeploy** and **Cancel**.

You can also script the API directly (see [api.md](api.md)); remember to send the CSRF cookie
value in the `X-CSRF-Token` header for mutating requests.

---

## Adding new tests

- Put server tests in `server/test/<area>.test.js` and use the helpers in `helpers.js` for
  setup/teardown.
- Put worker tests in `worker/test/<area>.test.js` and reuse the stub server pattern from
  `protocol.test.js`.
- Import the runner with `require`; there is no transpilation step.
- Keep tests independent — the server harness resets the database before each test.
