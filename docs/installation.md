# Installation and local development

## Fresh checkout or unpacked ZIP

1. Use a new directory, Node.js 22.13+ with npm, Git, and mongod. Verification used Node 24.13 and a local MongoDB 8.2 binary. If mongod is outside PATH, point VISABEL_TEST_MONGOD to its executable. The runner recognizes the default Windows MongoDB 8.2 location.
2. From the new root run `npm run install:all`. This runs npm ci separately in server, worker and client. It replaces installed dependencies in those directories. The prepared worktree already has the required packages.
3. Run `npm run smoke` to verify the integrated simulator. Run `npm run uat` to open a manual session. Use only fictional data. A local mongod subprocess and a private temporary database are created for each run. No database service is required. Ctrl+C ends the session.
4. Open http://127.0.0.1:5173. The API is on http://127.0.0.1:5050. If either port is occupied, leave the existing service alone and use the isolated smoke check.

## Persistent development

Use a separate, privately managed development MongoDB. In a new checkout only, supply local settings based on .env.example. Set independent random JWT_SECRET, ENCRYPTION_KEY and WORKER_SHARED_SECRET values with at least 32 characters each. Keep keys stable to read previously encrypted records. Inject worker settings separately where possible. No real settings belong in Git. The DB in the template is for local development.

Run `npm run dev:server`, `npm run dev:worker` and `npm run dev:client` in separate terminals. Confirm /api/health, then check that the worker shows simulation mode. Use `npm run build` to compile the dashboard. Serving the client and routing /api through one HTTPS origin are operator responsibilities. Do not point the candidate at a protected service.

## Release checks

Review index definitions in server/src/models before any approved migration. The API does not enable automatic indexing in production. A separate operator must review duplicates, backups, migration and rollback. Required indexes include user and worker identities, a sparse unique recoveryKey on deployments, unique (deploymentId, seq) and sparse unique eventKey on deployment logs, and a TTL on revoked session expiresAt. No migrations run during packaging.
