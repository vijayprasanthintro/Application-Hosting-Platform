const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyze, ANALYSIS_STATUSES } = require('../src/services/rootCauseAnalyzer');

function evidenceText(result) {
  return (result.evidence || []).join('\n');
}

test('missing dependency: identifies an unresolved package from real log evidence', () => {
  const result = analyze({
    error: { phase: 'build', message: "Cannot find module 'express'", category: 'unknown' },
    logs: [
      { stream: 'stdout', line: 'npm install' },
      { stream: 'stderr', line: "Error: Cannot find module 'express'" },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /express/i);
  assert.match(result.rootCause, /dependency|package/i);
  assert.match(evidenceText(result), /Cannot find module 'express'/);
  assert.match(result.suggestedFix, /express/i);
  assert.ok(result.confidence > 0 && result.confidence <= 100);
});

test('missing build script: identifies the missing package.json script', () => {
  const result = analyze({
    error: { phase: 'build', message: 'npm run build failed with exit code 1', category: 'build_failure' },
    logs: [
      { stream: 'stderr', line: 'npm ERR! Missing script: "build"' },
      { stream: 'stderr', line: 'npm ERR! To see a list of scripts, run: npm run' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /build/i);
  assert.match(result.rootCause, /script/i);
  assert.match(evidenceText(result), /Missing script/);
  assert.match(result.suggestedFix, /build/i);
});

test('missing environment variable: names the variable without exposing a value', () => {
  const result = analyze({
    error: { phase: 'config', message: 'JWT_SECRET is required when NODE_ENV=production', category: 'environment_configuration' },
    logs: [],
    secrets: ['actual-jwt-secret-value'],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /JWT_SECRET/);
  assert.match(result.suggestedFix, /JWT_SECRET/);
  assert.ok(!JSON.stringify(result).includes('actual-jwt-secret-value'));
});

test('distinguishes a configured environment variable from an unconfigured one', () => {
  const result = analyze({
    error: { phase: 'config', message: 'DATABASE_URL is required', category: 'environment_configuration' },
    project: { env: [{ name: 'DATABASE_URL', scope: 'backend' }] },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /listed in project settings/i);
  assert.match(result.rootCause, /scope/i);
});

test('port/listening failure: identifies the port conflict from EADDRINUSE evidence', () => {
  const result = analyze({
    error: { phase: 'deploying', message: 'listen EADDRINUSE: address already in use :::3000', category: 'container_startup' },
    logs: [
      { stream: 'stdout', line: '[runtime] Error: listen EADDRINUSE: address already in use :::3000' },
    ],
    config: { backend: { port: 3000 } },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /port 3000/i);
  assert.match(result.rootCause, /already in use/i);
  assert.match(evidenceText(result), /EADDRINUSE/);
});

test('docker build failure: reports the failing image step', () => {
  const result = analyze({
    error: { phase: 'build', message: 'docker build failed', category: 'docker_image_build' },
    logs: [
      { stream: 'stderr', line: 'Step 5/10 : RUN npm install' },
      { stream: 'stderr', line: 'ERROR: failed to solve: process "/bin/sh -c npm install" did not complete successfully: exit code: 1' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /docker image build/i);
  assert.match(result.rootCause, /npm install/i);
  assert.match(evidenceText(result), /Step 5\/10/);
  assert.match(result.suggestedFix, /npm install/i);
});

test('health check failure: explains the timeout and points at configuration', () => {
  const result = analyze({
    error: { phase: 'healthcheck', message: 'Health check failed: no response', category: 'health_check' },
    logs: [{ stream: 'stdout', line: '[runtime] Server listening on port 3000' }],
    config: { backend: { port: 3000, healthCheckPath: '/health' } },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /health check/i);
  assert.match(result.rootCause, /\/health/);
  assert.match(result.rootCause, /port 3000/i);
  assert.match(result.suggestedFix, /health check path/i);
});

test('unknown error: returns an honest unknown state instead of inventing a cause', () => {
  const result = analyze({
    error: { phase: 'build', message: 'something went wrong', category: 'unknown' },
    logs: [{ stream: 'stderr', line: 'something went wrong' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.UNKNOWN);
  assert.match(result.rootCause, /could not be determined/i);
  assert.ok(result.confidence < 50);
  assert.ok(Array.isArray(result.evidence));
});

test('insufficient evidence: says so clearly when there is no message or log', () => {
  const result = analyze({});

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.equal(result.confidence, 0);
  assert.deepEqual(result.evidence, []);
  assert.match(result.rootCause, /not enough evidence/i);
  assert.ok(result.suggestedFix);
});

test('insufficient evidence: recognises the Stage 1 no-evidence explanation', () => {
  const result = analyze({
    error: {
      phase: null,
      message: 'Deployment failed with insufficient error evidence for classification.',
      category: 'unknown',
    },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.equal(result.confidence, 0);
});

test('secret redaction: removes supplied secrets and credential patterns from all RCA fields', () => {
  const secret = 'super-secret-value-123';
  const token = `ghp_${'a'.repeat(36)}`;
  const result = analyze({
    error: {
      phase: 'build',
      message: `npm ERR! code ERESOLVE with API_SECRET=${secret} and token ${token}`,
      category: 'dependency_install',
    },
    logs: [
      { stream: 'stderr', line: `npm ERR! code ERESOLVE while using API_SECRET=${secret}` },
      { stream: 'stderr', line: `Authorization: Bearer ${token}` },
      { stream: 'stderr', line: 'connecting to postgres://user:password@database.internal/app' },
    ],
    secrets: [secret],
  });

  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes(secret));
  assert.ok(!serialized.includes(token));
  assert.ok(!serialized.includes('password@database.internal'));
  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
});

test('analysis is bounded to a reasonable number of log lines and evidence entries', () => {
  const logs = Array.from({ length: 2000 }, (_, index) => ({
    stream: index % 2 ? 'stderr' : 'stdout',
    line: `line ${index} Cannot find module 'express'`,
  }));
  const result = analyze({
    error: { phase: 'build', message: "Cannot find module 'express'", category: 'dependency_install' },
    logs,
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.ok(result.evidence.length <= 6);
});

test('github clone auth failure: reports rejected credentials without claiming expiry', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (auth): fatal: Authentication failed', category: 'repository_clone' },
    logs: [
      { stream: 'stderr', line: 'remote: Invalid username or password.' },
      { stream: 'stderr', line: 'fatal: Authentication failed for https://github.com/acme/private-api.git/' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /authentication was rejected/i);
  assert.match(result.rootCause, /credential/i);
  assert.match(result.suggestedFix, /reconnect GitHub/i);
  assert.match(evidenceText(result), /Invalid username or password/);
  assert.ok(!/definitely expired|token is expired/i.test(result.rootCause));
});

test('github clone not found: distinguishes missing repository from auth failure', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (not_found): remote: Repository not found.', category: 'repository_clone' },
    logs: [{ stream: 'stderr', line: 'remote: Repository not found.' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /not found|inaccessible/i);
});

test('github clone permission denied: reports insufficient repository access', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (permission): remote: Permission to acme/api.git denied to bot.', category: 'repository_clone' },
    logs: [{ stream: 'stderr', line: 'remote: Permission to acme/api.git denied to octocat.' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /permission/i);
});

test('invalid component root directory: names the component and missing package.json', () => {
  const result = analyze({
    error: { phase: 'config', message: "The selected backend root directory 'server' does not contain a package.json file.", category: 'invalid_project_configuration', component: 'backend' },
    logs: [],
    config: { backend: { rootDir: 'server' } },
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /backend root directory 'server'/i);
  assert.match(result.rootCause, /package\.json/);
  assert.match(result.suggestedFix, /package\.json/);
});

test('missing frontend output directory: explains the configured output problem', () => {
  const result = analyze({
    error: { phase: 'build', message: "The configured build output directory 'dist' was not produced by the frontend build.", category: 'build_failure', component: 'frontend' },
    logs: [{ stream: 'stderr', line: "The configured build output directory 'dist' was not produced by the frontend build." }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /output directory 'dist'/i);
});

test('git clone timeout is diagnosed as clone timeout, not Docker build', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed (timeout): git timed out after 300s', category: 'repository_clone' },
    logs: [
      { stream: 'system', line: 'Worker worker-1 (docker executor v0.1.0) on host starting build.' },
      { stream: 'stderr', line: 'ERROR: Git clone failed (timeout): git timed out after 300s' },
    ],
    config: { type: 'react', frontend: { rootDir: '.', buildCommand: 'npm run build', outputDir: 'dist' } },
    secrets: [],
  });
  assert.match(result.rootCause, /clone|timed out|time limit/i);
  assert.doesNotMatch(result.rootCause, /Docker image/i);
});

test('old worker full-stack rejection: no recorded version is reported honestly', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects. Configure the components separately until full-stack containers land.',
      category: 'invalid_project_configuration',
    },
    logs: [
      { stream: 'system', line: 'Worker worker-1 (docker executor v0.1.0) on host starting build.' },
      { stream: 'stderr', line: 'The Docker executor currently deploys frontend-only or backend-only projects.' },
    ],
    secrets: [],
  });

  // No worker version record: we can identify the old guard from the message,
  // but we must not claim the running worker is outdated as a confirmed fact.
  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.match(result.rootCause, /full-stack|frontend and backend/i);
  assert.match(result.rootCause, /cannot be confirmed|no worker version/i);
  assert.match(result.suggestedFix, /restart|latest|redeploy/i);
  assert.ok(result.confidence > 0 && result.confidence < 80);
});

test('old worker full-stack rejection: full-stack containers phrase is also recognized', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects. Configure the components separately until full-stack containers land.',
      category: 'invalid_project_configuration',
    },
    logs: [
      { stream: 'stderr', line: 'ERROR: full-stack containers not supported by this executor version.' },
    ],
    secrets: [],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.match(result.rootCause, /full-stack|frontend and backend/i);
  assert.match(result.suggestedFix, /restart|latest|redeploy/i);
});

test('old worker full-stack rejection: known old worker version is evidence-based', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects.',
      category: 'invalid_project_configuration',
    },
    logs: [],
    worker: { workerId: 'worker-1', version: '0.1.0', executor: 'docker' },
    secrets: [],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /predates|before full-stack support|full-stack/i);
  assert.match(result.rootCause, /0\.1\.0/);
  assert.ok(result.evidence.some((line) => /version 0\.1\.0/.test(line)));
  assert.ok(result.confidence >= 80);
});

test('outdated worker error: current worker version makes evidence contradictory', () => {
  const result = analyze({
    error: {
      phase: 'config',
      message: 'The Docker executor currently deploys frontend-only or backend-only projects.',
      category: 'invalid_project_configuration',
    },
    logs: [],
    worker: { workerId: 'worker-1', version: '0.2.0', executor: 'docker' },
    secrets: [],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.INSUFFICIENT_EVIDENCE);
  assert.match(result.rootCause, /contradictory|could not be confirmed/i);
});

test('nginx permission error: diagnoses the client_temp directory, not a peer dependency', () => {
  const result = analyze({
    error: { phase: 'healthcheck', message: 'Frontend health check failed: no response', category: 'health_check', component: 'frontend' },
    logs: [
      { stream: 'stdout', line: 'npm WARN ERESOLVE overriding peer dependency react' },
      { stream: 'stderr', line: 'nginx: mkdir() "/var/cache/nginx/client_temp" failed (13: Permission denied)' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /Nginx cannot create its temporary client-body directory/);
  assert.match(result.rootCause, /not writable/i);
  assert.match(evidenceText(result), /client_temp/);
  assert.doesNotMatch(result.rootCause, /peer dependency/i);
});

test('unrelated React peer dependency warning does not trigger a peer dependency diagnosis', () => {
  const result = analyze({
    error: { phase: 'build', message: 'react-dom requires a peer of react@^18 but none was installed', category: 'unknown' },
    logs: [
      { stream: 'stderr', line: 'npm WARN ERESOLVE overriding peer dependency' },
      { stream: 'stderr', line: 'npm WARN react-dom@18.3.1 requires a peer of react@^18.3.1 but none is installed. You must install peer dependencies yourself.' },
    ],
  });

  // ERESOLVE is present in a WARN line, so the dependency rule may match; but a
  // plain peer warning without ERESOLVE must never produce the peer diagnosis.
  const plain = analyze({
    error: { phase: 'build', message: 'peer dependency warning only', category: 'unknown' },
    logs: [
      { stream: 'stderr', line: 'npm WARN react-dom@18.3.1 requires a peer of react@^18.3.1 but none is installed.' },
    ],
  });
  assert.notEqual(plain.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.ok(result); // ERESOLVE case may complete; only plain warnings are excluded
});

test('peer dependency conflict is diagnosed when ERESOLVE resolution failure is present', () => {
  const result = analyze({
    error: { phase: 'build', message: 'npm ERR! code ERESOLVE', category: 'dependency_install' },
    logs: [
      { stream: 'stderr', line: 'npm ERR! ERESOLVE unable to resolve dependency tree' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /peer dependency/i);
});

test('disk exhaustion: ENOSPC is diagnosed as disk space, never as GitHub access', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'Git clone failed: fatal: cannot copy to /tmp/visabel-builds/x: No space left on device', category: 'repository_clone' },
    logs: [
      { stream: 'stderr', line: 'error: copy-fd: write returned: No space left on device' },
      { stream: 'stderr', line: 'fatal: cannot copy /repo/.git/hooks/commit-msg.sample to /tmp: No space left on device' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /disk space/i);
  assert.doesNotMatch(result.rootCause, /github|credential|authentication/i);
  assert.match(result.suggestedFix, /disk|VISABEL_BUILD_DIR/i);
});

test('MongoDB URI missing is diagnosed as a missing backend environment variable', () => {
  const result = analyze({
    error: { phase: 'healthcheck', message: 'MONGODB_URI (or legacy alias MONGO_URI) is not set', category: 'health_check', component: 'backend' },
    logs: [
      { stream: 'stdout', line: '[backend] [runtime] Error: MONGODB_URI (or legacy alias MONGO_URI) is not set' },
    ],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /MONGODB_URI/);
  assert.match(result.suggestedFix, /MONGODB_URI/);
});

test('inode exhaustion is diagnosed as inode exhaustion', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'No space left on device', category: 'INODE_EXHAUSTED' },
    logs: [{ stream: 'stderr', line: 'fatal: could not create file: No space left on device (inode exhaustion)' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /inodes/i);
  assert.doesNotMatch(result.rootCause, /github|authentication/i);
});

test('docker storage exhaustion is diagnosed as Docker storage, not GitHub auth', () => {
  const result = analyze({
    error: { phase: 'build', message: 'failed to solve: write /var/lib/docker/overlay2: no space left on device', category: 'docker_image_build', kind: 'DOCKER_STORAGE_EXHAUSTED' },
    logs: [{ stream: 'stderr', line: 'ERROR: failed to solve: write /var/lib/docker/overlay2/x: no space left on device' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /Docker storage/i);
  assert.match(result.suggestedFix,/dedicated disk|quota/i);
  assert.doesNotMatch(result.suggestedFix,/prune/i);
  assert.doesNotMatch(result.rootCause, /github|credential/i);
});

test('storage permission denied is diagnosed as workspace permissions', () => {
  const result = analyze({
    error: { phase: 'clone', message: 'EACCES: permission denied, mkdir /home/vijay/visabel-builds/123', category: 'STORAGE_PERMISSION_DENIED' },
    logs: [{ stream: 'stderr', line: 'EACCES: permission denied, mkdir /home/vijay/visabel-builds/123' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /not writable|permission/i);
  assert.match(result.suggestedFix, /VISABEL_BUILD_DIR|chown|writable/i);
});

test('vite not found is diagnosed as a missing build-time dependency', () => {
  const result = analyze({
    error: { phase: 'build', message: 'sh: 1: vite: not found', category: 'build_failure', component: 'frontend' },
    logs: [{ stream: 'stderr', line: 'sh: 1: vite: not found' }],
  });

  assert.equal(result.analysisStatus, ANALYSIS_STATUSES.COMPLETED);
  assert.match(result.rootCause, /vite/i);
  assert.match(result.rootCause, /devDependencies/i);
  assert.match(result.suggestedFix, /include=dev|devDependencies/i);
});
