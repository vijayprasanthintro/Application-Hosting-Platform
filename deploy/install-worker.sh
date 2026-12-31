#!/bin/sh
# Read-only preflight. No package, service, workspace or Docker changes.
set -eu
cd "$(dirname "$0")/.."
command -v node >/dev/null || { echo "Node.js required" >&2; exit 1; }
node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<22 || (major===22 && minor<13))process.exit(1)'
node --check worker/src/index.js
node --check worker/src/adapters/docker.js
node --check worker/src/services/executionBoundary.js
echo "Source preflight passed. No service installed. Review docs/deployment-worker.md before provisioning any new host."
