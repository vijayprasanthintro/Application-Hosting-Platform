# Demo walkthrough

A guided, end-to-end demonstration of VISABEL. It takes about ten minutes and needs nothing
beyond Node.js, MongoDB and git — the **simulator** executor does the heavy lifting so no Docker
installation is required.

---

## 0. Start the stack

Three terminals, from the repository root:

```bash
npm run dev:server     # API on :5000
npm run dev:worker     # simulator worker
npm run dev:client     # dashboard on :5173
```

Open <http://localhost:5173>.

> **Talking point:** the worker is a separate process that polls the API. Because it is
> outbound-only, it could be running on a completely different machine — and later it will be,
> with Docker.

---

## 1. The landing page

- Scroll the hero, feature grid, "how it works" steps and FAQ.
- Note the honesty framing: simulated deployments are labelled, and real builds run on a
  connected worker.
- Click **Get started**.

---

## 2. Create an account

- Register with a name, email and a password of at least 8 characters (include a letter and a
  number).
- You land on the **dashboard**. Because no projects exist yet, it invites you to create one.

> **Talking point:** sessions use an httpOnly cookie; every mutating request carries a CSRF
> token. Passwords are hashed with bcrypt.

---

## 3. (Optional) Connect GitHub

- **Settings → GitHub.** If `GITHUB_CLIENT_ID`/`SECRET` are unset, you'll see setup
  instructions instead — that's expected. If configured, click **Connect GitHub** and authorise.
- A connected account unlocks **Import from GitHub** and private-repo deploys.

---

## 4. Create a project

**Projects → New project** and fill in:

- **Name**: `demo-app`
- **Type**: `React`
- **Repository URL**: `https://github.com/octocat/Hello-World` (any public GitHub repo works)
- Leave the branch as `main` and the pre-filled build settings.

Save.

> **Talking point:** the form pre-fills sensible defaults per project type. The repository URL is
> validated as `https://github.com/owner/repo` to prevent SSRF.

---

## 5. Deploy

On the project page, press **Deploy**. You are taken to the deployment detail view.

Watch:

- The **status badge** change: `Queued → Building → Deploying → Ready`.
- The **timeline** update.
- The **build logs** stream in, every line prefixed `[SIMULATED]`, ending with a
  `sim-…visabel.test` URL.

> **Talking point:** the status only changes when the *worker* reports it — the server does not
> fake progress. The simulated URL deliberately does not resolve, and a banner makes the
> simulation explicit.

---

## 6. Inspect the deployment

In the **Details** panel show:

- **Executor**: `simulator`
- **Worker**: the connected worker's id
- **Health check**: `healthy (HTTP 200)`
- **Job attempts**: how the job was claimed and completed

Open **Deployments** in the sidebar to see the deployment in the global list, filter by status,
and search by branch/repo.

---

## 7. Environment variables (and redaction)

1. Back on the project, open the **Environment** tab.
2. Add a variable:
   - **Name**: `SECRET_TOKEN`
   - **Value**: `supersecret123`
   - **Scope**: `Backend`
   - **Store as secret**: checked
3. Trigger another deployment (**Redeploy**).

Show that:

- The value now displays as `••••••••` in the UI — it is never returned to the browser.
- If `supersecret123` appeared in any build output it would show as `[redacted]` in the logs.

> **Talking point:** values are encrypted with AES-256-GCM at rest; the log pipeline scrubs
> secret values, `ghp_*` tokens and `Bearer` credentials before storing them.

> Note: with the simulator, env vars are listed but not exercised. With the Docker executor they
> are injected into the build and the runtime container.

---

## 8. Lifecycle controls

With the deployment **Ready**:

- Press **Stop** → status becomes `Stopped`.
- Press **Restart** → returns to `Ready`.
- Start a **new deployment**, then press **Cancel** while it is still `Queued` → `Cancelled`.

> **Talking point:** stop/restart are queued as jobs exactly like deploys, and the UI disables
> controls while an action is pending.

---

## 9. The dashboard overview

Return to **Overview**:

- **Stats**: projects, total deployments, active, ready.
- **Recent deployments** table.
- **Activity** feed (project created, deployment ready, env updated, …).

---

## 10. Where Docker takes over (preview)

Explain that switching `WORKER_EXECUTOR=docker` on the second laptop (see
[docker-laptop2.md](docker-laptop2.md)) changes everything downstream:

- Real `git clone`, `npm install`, `npm run build`.
- A generated Dockerfile, an image build, a running container and a real health check.
- A real, reachable deployment URL, with the `simulated` flag off and no simulation banner.

---

## Reset between demos

To start clean, drop your development database:

```bash
mongosh visabel --eval "db.dropDatabase()"
```

Then restart the API. (The test database `visabel_test` is dropped automatically by the test
suite.)

---

## Suggested talking points

- **Honest state machine** with enforced transitions (`canTransition`).
- **Decoupled worker** — outbound polling, shared-secret auth, leases and retries.
- **Security** — httpOnly cookie + CSRF, bcrypt, AES-256-GCM, SSRF/path guards, rate limits.
- **Real logs** — server-assigned sequence numbers, incremental fetch, server-side redaction.
- **Clear separation** — simulator to learn the flow, Docker to run it for real.
