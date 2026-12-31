# Release candidate notes

This branch introduces a disposable local acceptance stack, stricter API settings, database readiness, session revocation, owner-bound execution, authenticated worker startup, restricted build and cleanup plans, log acknowledgements, evidence-led recovery, scoped project variables, dashboard improvements and full-stack readiness checks.

The worker lockfile now agrees with its existing 0.3.0 manifest. Dependency versions were unchanged. Use matching API and worker revisions. The lease header, execution mode and readiness contract are mandatory. The worker version string alone does not establish compatibility. The historical Ubuntu installer is now a read-only preflight.

Review database indexes and migration safety before installing anywhere persistent. Release approval is withheld until independent infrastructure testing and source reconciliation are complete. See the [handover](../VISABEL_FINAL_ENGINEERING_HANDOVER.md).
