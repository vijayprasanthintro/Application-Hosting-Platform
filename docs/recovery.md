# Smart Deployment Recovery

A failed attempt stores its error, phase, redacted evidence, suggested correction and assessment. Rules cover GitHub access, missing variables, package installation, build output, root selection, port and connectivity issues, DNS, API proxy failure, container startup, Nginx and storage. Confidence is a heuristic. A matching file and line are displayed only when an evidence line contains a source location. A diagnosis is probable until a separate check confirms it.

1. Open the failed deployment. Compare the reported error with the evidence and build logs.
2. Use Review settings to make any authorized correction separately. The recovery operation never edits code, credentials, Docker infrastructure or saved project settings.
3. Choose Review retry and confirm Retry deployment. The API accepts POST /api/deployments/:id/recover with JSON `{"action":"retry-current-config","confirm":true}`. Only the authenticated owner can request it. A unique index prevents competing requests from generating duplicate children. The chain permits two recovery levels.
4. The child uses the latest saved configuration and selected branch. It has its own deployment, logs, job and result. Follow View previous failure or View recovery attempt to compare evidence. A simulation exercises the protocol only. A real recovery needs verified service health and routing.

Scheduling retries are separate. A pre-start lease expiry may be requeued within the attempt budget. Started jobs are not blindly replayed. Eligible disk and inode failures can back off for 60 and 120 seconds. Failure evidence remains in attemptsHistory. No retry is authorized to prune resources. A service crash during acknowledgement requires reconciliation.

Run `npm run smoke` to exercise a controlled proxy failure with a file location, explicit retry, successful simulated child, unchanged parent and lifecycle actions.
