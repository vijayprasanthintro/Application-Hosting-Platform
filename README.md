# VISABEL

VISABEL is a self-hosted application hosting platform. React and Vite provide the dashboard. An Express API stores account, project, deployment and recovery data in MongoDB. A separate Node worker processes leased jobs.

**Release decision — local workflow verified in simulation. Live deployment blocked.** No public site is created in simulation. Do not connect this candidate to shared Docker Desktop, a protected worker or a production database.

## Start a disposable review

Use Node.js 22.13 or newer, npm and a local mongod executable. The checked development worktree already has dependencies. For a fresh copy, run `npm run install:all` once in that new directory. Run `npm run uat` and open [the dashboard](http://127.0.0.1:5173). Register a fictional account. Stop with Ctrl+C. This discards the test database.

Run `npm test`, `npm run smoke` and `npm run build` for automated checks. No application .env file is required for the acceptance session.

## Guide

- [Engineering handover](VISABEL_FINAL_ENGINEERING_HANDOVER.md) and [release notes](docs/release-notes.md)
- [Installation](docs/installation.md), [configuration](docs/environment-variables.md) and [acceptance steps](docs/demo.md)
- [Architecture](docs/architecture.md), [API contract](docs/api.md) and [GitHub](docs/github-setup.md)
- [Worker](docs/deployment-worker.md), [execution security](docs/docker-laptop2.md) and [operator checklist](docs/ubuntu-worker.md)
- [Recovery](docs/recovery.md), [troubleshooting](docs/troubleshooting.md), [test guide](docs/testing.md) and [test evidence](docs/test-results.md)
- [Source reconciliation](docs/reconciliation.md) and [changed files](docs/changed-files.md)

Only `worker/` is active. Historical ZIPs, alternate worker directories and source fragments in Git are references. They are excluded from the candidate ZIP.
