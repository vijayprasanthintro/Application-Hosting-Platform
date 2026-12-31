# Docker isolation assessment

**Live execution is blocked.** The shared Docker Desktop environment on Laptop 2 is protected. Nothing in these instructions authorizes interacting with that engine or its existing worker, Nginx containers or data.

## Conditions before any future review

The implementation expects a separate disposable Linux boundary with a dedicated non-root worker account, separate rootless engine, enforced cgroup v2 limits, seccomp, disk and inode quotas, and operator inspection of the network, tools, image layers and storage. Require independent verification of these conditions. A policy file alone is not a security assessment.

The gate reads /etc/visabel/disposable-engine.json under a root-owned, non-writable-by-others directory. Required fields are purpose (visabel-disposable), independentReview, expires, daemonId, uid, socket, root, nodeImage and nginxImage. It checks the process UID, private canonical workspace under /var/lib/visabel/workspaces, dedicated visabel-prefixed Unix socket under the appropriate runtime user directory, daemon ID, security options, expiry and image digest syntax. The Docker client is /usr/bin/docker with dedicated control settings. No enabling policy is shipped.

Use offline, reviewed base images. Both base images must be pinned and pre-existing, with no unexpected volumes, ONBUILD actions or entrypoint behavior. The Node image must support UID 1000. Nginx must run as UID 101 and accept the generated configuration. Build traffic defaults to none. An optional operator-controlled internal buildNetwork needs a separately approved, restricted dependency mirror. Runtime networks are internal. Applications requiring unrestricted external MongoDB or other external services cannot run with this default. Engineer and validate approved connectivity independently.

## Controls and limits

- The Git client performs fixed-argument HTTPS checkout. Credentials are passed only to Git after private repository access checks. Repository install, build and start strings are interpreted inside constrained containers. The host does not run project shell strings.
- A filtered context rejects symlinks, special files, oversized trees, local settings and repository Dockerfiles. Platform recipes supply the images. Build containers have no host mounts or engine socket. Builds receive only plain scoped values. Backend runtime values travel to the Docker client via stdin. They remain visible to administrators of that dedicated engine and to application code.
- Workloads use non-root identities, all capabilities dropped, no new privileges, 1 CPU, 512 MiB memory, 192 PIDs and bounded logs. Runtimes use read-only filesystems. Nginx writable tmpfs directories at /var/cache/nginx and /run are owned by 101. The proxy listens on 8080.
- Each generation has random names and project, deployment and worker labels. Operations require exact immutable IDs and matching ownership labels. A workspace is removed only by its owner with the matching file identity and nonce. Unknown, stale and active neighbor directories are retained. There is no shared pruning.
- The optional public tunnel needs both operator policy allowPublicTunnel and WORKER_TUNNEL selection. Do not enable it without separate publication approval. A public address is returned only after the HTTPS origin passes repeated checks. Creation itself can temporarily expose the service before verification.

## What remains unproven

No real image build, network, cache write, socket, cap, limit, quota, static artifact, startup, shutdown or tunnel test ran. A rootless engine shares kernel risk. Labels are evidence inside a trusted dedicated boundary. They cannot protect against a hostile daemon or controller. A worker crash or uncertain final acknowledgement can leave resources for manual reconciliation. Stopped resources are retained for restart. Tunnel handles are process-local. External supervision, continuous reachability, container crash recovery, orphan handling and full teardown require validation before release.
