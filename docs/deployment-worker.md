# Worker setup

Use the canonical worker directory. The simplest safe setup is `npm run uat`, which wires the simulator to an isolated API and database automatically.

For a persistent development worker use a unique WORKER_ID, a matching WORKER_SHARED_SECRET supplied through secure local configuration, WORKER_EXECUTOR set to simulator and WORKER_TUNNEL set to none. Start `npm run dev:worker` only against the intended development API. Set the API's VISABEL_DEPLOY_MODE to match the worker. Connect only over HTTPS or local loopback. Do not reuse a production secret or a protected worker identity.

The startup heartbeat must return a valid acknowledgement before any execution policy or workspace checks. The runner handles one job at a time. It renews the claim and checks cancellation every 15 seconds. Rejected renewals interrupt the operation. Errors increase the polling delay up to 60 seconds. Logs are queued in bounded batches with stable IDs and retries. On terminal delivery failure, recorded status may carry an incomplete-log warning. Check the API and retained job state before resuming work after a crash.

The legacy installer is now a read-only preflight. The supplied service unit is an example for a new simulator host only. No installation, account management, group changes or service restarts are performed. A Docker host needs separate security engineering and approval. See [execution security](docker-laptop2.md).
