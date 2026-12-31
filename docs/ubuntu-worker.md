# Future isolated validation

Keep the protected worker and shared engine unchanged. The following checklist applies only to a new, independently approved disposable environment.

1. Record reviewer, expiry, host and engine provenance, pinned images, disk quotas, internal mirror, allowed egress, kernel enforcement, socket ownership and absence of shared mounts. Establish worker identity and API transport separately.
2. Test refusal of missing, expired or mismatched approval and unrelated resource labels using fixtures first. Verify authenticated registration precedes any engine call.
3. With separate approval, run controlled first-party fixtures in frontend, backend and combined modes. Observe identity, read-only mount behavior, cache and PID files, resource caps and no worker secrets in child environments. Verify no adjacent workload or platform credential is reachable.
4. Validate the generated Nginx syntax inside that isolated environment. Compare direct and proxied path and query responses. Test a healthy JSON route, anonymous 401 or 403, SPA fallback and static MIME types. Stop one upstream and confirm readiness fails. Observe at least one restart and cancellation.
5. Simulate lease loss and process interruption. Reconcile owned resources by full ID and generation. Record any residuals. Validate a controlled database path and rollback before considering Vijaycart. Publication is a separate approval.

Record the exact image digests, evidence and limitations in the operator's private validation report. None of these live checks passed on Laptop 1.
