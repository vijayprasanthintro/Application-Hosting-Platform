const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const config = require('../config');
const { runProcess } = require('../services/process');
const { cloneRepository, detectPackageManager, detectFrontendOutput } = require('../services/gitSource');
const { healthCheck } = require('../services/healthCheck');
const storage = require('../services/storage');
const tunnel = require('../services/tunnel');

const MEMORY_LIMIT = process.env.DOCKER_MEMORY_LIMIT || '512m';
const CPU_LIMIT = process.env.DOCKER_CPUS || '1';
const NODE_IMAGE = process.env.DOCKER_NODE_IMAGE || 'node:20-alpine';
const NGINX_IMAGE = process.env.DOCKER_NGINX_IMAGE || 'nginx:1.27-alpine';

class CancelledError extends Error {
  constructor() { super('Deployment cancelled.'); this.cancelled = true; }
}

function sanitizeTag(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 60);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// Common frontend build-time API URL variables. When a backend is deployed
// alongside the frontend we default them to the same-origin "/api" prefix
// (nginx proxies it to the backend container) unless the user already set one.
const FRONTEND_API_ENV_VARS = ['VITE_API_URL', 'REACT_APP_API_URL', 'NEXT_PUBLIC_API_URL', 'API_URL'];

function withFrontendApiEnv(envMap) {
  const env = { ...(envMap || {}) };
  for (const name of FRONTEND_API_ENV_VARS) {
    if (env[name] === undefined || env[name] === '') env[name] = '/api';
  }
  return env;
}

// The platform owns the container port: PORT tells the app which port the
// health check and (in full-stack mode) the nginx upstream will use, and HOST
// keeps it reachable inside the container network. User-provided values win,
// but a conflicting PORT is logged so the mismatch is diagnosable.
function withBackendRuntimeEnv(envMap, port, onLog) {
  const env = { ...(envMap || {}) };
  if (env.PORT === undefined || env.PORT === '') env.PORT = String(port);
  else if (Number(env.PORT) !== Number(port)) {
    onLog && onLog('system', `[backend] WARNING: PORT=${env.PORT} differs from the configured backend port ${port}. The health check and API proxy use port ${port} — set the backend port to match or remove the PORT override.`);
  }
  if (env.HOST === undefined || env.HOST === '') env.HOST = '0.0.0.0';
  return env;
}

function buildEnv(entries, component) {
  const env = {};
  for (const entry of entries || []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.name)) continue;
    const scope = entry.scope || 'both';
    if (scope !== 'both' && scope !== component) continue;
    env[entry.name] = String(entry.value);
  }
  return env;
}

function writeNginxConf(contextDir, { spaFallback, apiUpstream }) {
  const spa = spaFallback === false ? '' : '        try_files $uri $uri/ /index.html;\n';
  // In full-stack mode nginx proxies /api/* to the backend container over the
  // shared deployment network, so the browser only ever talks to one origin.
  const apiBlock = apiUpstream
    ? `    location /api/ {
        proxy_pass ${apiUpstream}/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
`
    : '';
  fs.writeFileSync(path.join(contextDir, 'nginx.conf'), `server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;
${apiBlock}    location / {
${spa}    }
}
`);
}

function frontendDockerfile(contextDir) {
  const lines = [
    `FROM ${NGINX_IMAGE}`,
    'RUN rm -rf /etc/nginx/conf.d/default.conf',
    // Pre-create nginx temp dirs owned by the nginx user so that, even if a
    // tmpfs is not mounted over them, the unprivileged process can write.
    'RUN mkdir -p /var/cache/nginx/client_temp /var/cache/nginx/proxy_temp /var/cache/nginx/fastcgi_temp /var/cache/nginx/uwsgi_temp /var/cache/nginx/scgi_temp \\',
    '    && chown -R 101:101 /var/cache/nginx /var/run /var/log/nginx',
    'COPY nginx.conf /etc/nginx/conf.d/default.conf',
    'COPY __visabel_dist /usr/share/nginx/html',
    'EXPOSE 80',
    'CMD ["nginx", "-g", "daemon off;"]',
  ];
  fs.writeFileSync(path.join(contextDir, 'Dockerfile'), lines.join('\n') + '\n');
}

function backendDockerfile(contextDir, { backend, workspaceRoot }) {
  const root = backend.rootDir || '.';
  const ws = workspaceRoot || '';
  const workdir = root === '.' ? '/app' : `/app/${root}`;
  const installWorkdir = ws && ws !== '.' ? `/app/${ws}` : '/app';
  const lines = [];
  lines.push(`FROM ${NODE_IMAGE} AS build`);
  lines.push('WORKDIR /app');
  lines.push('COPY . .');
  if (installWorkdir !== '/app') lines.push(`WORKDIR ${installWorkdir}`);
  lines.push('RUN test -f package.json || (echo "VISABEL: no package.json in $PWD - check the backend root directory / Docker build context" && exit 1)');
  lines.push(`RUN ${withBuildDevDeps(backend.installCommand || 'npm install')}`);
  if (ws && ws !== '.' && root !== '.' && root !== ws) lines.push(`WORKDIR /app/${root}`);
  else if (root !== '.') lines.push(`WORKDIR /app/${root}`);
  if (backend.buildCommand) lines.push(`RUN ${backend.buildCommand}`);
  lines.push('');
  lines.push(`FROM ${NODE_IMAGE}`);
  lines.push('ENV NODE_ENV=production');
  if (ws && ws !== '.') {
    // Workspace installs hoist dependencies to the workspace root; copy the
    // whole build output so both the root and component node_modules exist.
    lines.push('COPY --from=build /app /app');
  } else {
    lines.push(`WORKDIR ${workdir}`);
    lines.push(`COPY --from=build ${workdir}/node_modules ./node_modules`);
    lines.push(`COPY --from=build ${workdir} .`);
  }
  lines.push(`WORKDIR ${workdir}`);
  lines.push('USER node');
  lines.push(`EXPOSE ${backend.port || 3000}`);
  const start = (backend.startCommand || 'npm start').replace(/"/g, '\\"');
  lines.push(`CMD ["sh", "-c", "${start}"]`);
  fs.writeFileSync(path.join(contextDir, 'Dockerfile'), lines.join('\n') + '\n');
}

async function safeDockerLogs(containerName, tail) {
  try {
    const result = await runProcess('docker', ['logs', '--tail', String(tail), containerName], { timeoutMs: 15000 });
    return `${result.stdout}\n${result.stderr}`.split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

async function removeContainer(containerName) {
  try {
    await runProcess('docker', ['rm', '-f', containerName], { timeoutMs: 30000 });
    return true;
  } catch {
    return false;
  }
}

function safeOnLog(onLog) {
  return typeof onLog === 'function' ? onLog : () => {};
}

function componentLogger(onLog, component) {
  const emit = safeOnLog(onLog);
  return {
    system: (line) => emit('system', `[${component}] ${line}`),
    stdout: (line) => emit('stdout', `[${component}] ${line}`),
    stderr: (line) => emit('stderr', `[${component}] ${line}`),
  };
}

/**
 * Normalizes the two logging shapes used in this adapter into the
 * (stream, line) callback that runProcess expects:
 *  - a raw function:            (stream, line) => ...
 *  - a componentLogger object:  { system, stdout, stderr }
 * Logger failures are swallowed — a broken log sink must never crash the
 * worker or abort a build; build output still flows through runProcess.
 */
function streamLogger(log) {
  if (typeof log === 'function') {
    return (stream, line) => { try { log(stream, line); } catch { /* logging must not break the build */ } };
  }
  if (log && typeof log === 'object') {
    return (stream, line) => {
      try {
        const fn = stream === 'stderr' ? log.stderr : stream === 'system' ? log.system : log.stdout;
        if (typeof fn === 'function') fn(line);
      } catch { /* logging must not break the build */ }
    };
  }
  return () => {};
}

function listPackageJsonDirs(repoDir, maxDepth = 3) {
  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || found.length >= 30) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.isFile() && e.name === 'package.json')) {
      found.push(path.relative(repoDir, dir).split(path.sep).join('/'));
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (['node_modules', '.git', 'dist', 'build', '.next', 'coverage'].includes(entry.name)) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(repoDir, 0);
  return found;
}

function manifestError(dir, label, repoDir) {
  const candidates = listPackageJsonDirs(repoDir);
  const hint = candidates.length
    ? ` Detected package.json in: ${candidates.map((c) => (c ? `/${c}` : '(repository root)')).join(', ')}. Select the correct ${label} root directory in the project configuration.`
    : ' No package.json was found anywhere in the repository - check the repository URL/branch or commit a package.json.';
  return Object.assign(
    new Error(`The ${label} directory '${dir}' does not contain a package.json.${hint}`),
    { phase: 'config', component: label }
  );
}

function assertManifest(dir, label, repoDir) {
  if (!fs.existsSync(path.join(dir, 'package.json'))) throw manifestError(dir, label, repoDir);
}

// Build-time tools (vite, tsc, react-scripts, ...) live in devDependencies. A
// project NODE_ENV=production would make npm silently omit them and the build
// would fail with "vite: not found". Force dev dependencies for build installs
// unless the user explicitly configured omission.
function withBuildDevDeps(command) {
  return String(command || '').split('||').map((part) => {
    const segment = part.trim();
    if (!/^npm\s+(ci|install|i)\b/.test(segment)) return segment;
    if (/--include=dev|--production\b|--omit=dev|--only=prod/.test(segment)) return segment;
    return `${segment} --include=dev`;
  }).join(' || ');
}

function assertComponentRoot(repoDir, component, label) {
  const rootDir = component.rootDir || '';
  const resolved = rootDir ? path.join(repoDir, rootDir) : repoDir;
  if (!resolved.startsWith(repoDir)) {
    throw Object.assign(new Error(`The ${label} root directory escapes the repository.`), { phase: 'config', component: label });
  }
  const needsPackageJson = Boolean(component.installCommand || component.buildCommand || component.startCommand);
  if (needsPackageJson) assertManifest(resolved, label, repoDir);
  return resolved;
}

async function buildFrontend({ repoDir, contextDir, component, workspaceRoot, envMap, apiUpstream, onLog }) {
  const log = componentLogger(onLog, 'frontend');
  const buildDir = path.join(repoDir, component.rootDir || '.');
  const installDir = workspaceRoot && workspaceRoot !== '.' ? path.join(repoDir, workspaceRoot) : buildDir;
  const pm = detectPackageManager(installDir);
  // Full-stack: bake the same-origin /api base URL into the frontend build
  // unless the user configured their own API URL variable.
  const effectiveEnv = apiUpstream ? withFrontendApiEnv(envMap) : envMap;

  const hasPackageJson = fs.existsSync(path.join(buildDir, 'package.json'));
  const installCmd = component.installCommand || (hasPackageJson ? pm.install : '');
  const buildCmd = component.buildCommand || (hasPackageJson && !component.installCommand ? `${pm.run} build` : '');
  // Verify the manifest before running a package manager in the wrong folder.
  if (installCmd && /\b(?:npm|pnpm|yarn|bun)\s+(?:install|ci|i)\b/.test(installCmd)) assertManifest(installDir, 'frontend install', repoDir);
  if (buildCmd && /^(?:npm\s+run|yarn\s|pnpm\s+(?:run\s+)?)\S+/.test(buildCmd)) assertManifest(buildDir, 'frontend build', repoDir);
  if (installCmd) {
    const installWithDevDeps = withBuildDevDeps(installCmd);
    log.system(`Installing dependencies in ${workspaceRoot && workspaceRoot !== '.' ? workspaceRoot : (component.rootDir || '.')} (${installWithDevDeps}).`);
    await runProcess('sh', ['-c', installWithDevDeps], {
      cwd: installDir,
      env: effectiveEnv,
      onStdout: log.stdout,
      onStderr: log.stderr,
      timeoutMs: 20 * 60 * 1000,
    });
  }
  if (buildCmd) {
    log.system(`Running frontend build in ${component.rootDir || '.'} (${buildCmd}).`);
    await runProcess('sh', ['-c', buildCmd], {
      cwd: buildDir,
      env: effectiveEnv,
      onStdout: log.stdout,
      onStderr: log.stderr,
      timeoutMs: 20 * 60 * 1000,
    });
  }

  const outputDir = detectFrontendOutput(buildDir, component.outputDir);
  const distSource = path.join(buildDir, outputDir);
  if (component.outputDir && !fs.existsSync(distSource)) {
    throw Object.assign(
      new Error(`The configured build output directory '${component.outputDir}' was not produced by the frontend build.`),
      { phase: 'build', component: 'frontend' }
    );
  }
  log.system(`Build output detected at ${component.rootDir ? component.rootDir + '/' : ''}${outputDir}.`);

  const staged = path.join(contextDir, '__visabel_dist');
  await fs.promises.rm(staged, { recursive: true, force: true });
  const sourceRoot = path.resolve(distSource);
  const buildRoot = path.resolve(buildDir);
  await fs.promises.cp(distSource, staged, {
    recursive: true,
    filter(source) {
      if (path.resolve(source) === path.resolve(staged)) return false;
      const rel = path.relative(sourceRoot, source);
      if (!rel) return true;
      const parts = rel.split(path.sep);
      const base = parts[parts.length - 1];
      if (parts.includes('.git') || parts.includes('node_modules') || parts.includes('__visabel_dist')) return false;
      if (base === '.env' || base.startsWith('.env.')) return false;
      if (sourceRoot === buildRoot && ['Dockerfile', '.dockerignore', 'nginx.conf'].includes(base) && parts.length === 1) return false;
      return true;
    },
  });
  writeNginxConf(contextDir, { spaFallback: component.spaFallback !== false, apiUpstream });
  frontendDockerfile(contextDir);
  return { outputDir };
}

async function buildBackendImage({ repoDir, contextDir, component, workspaceRoot, envMap, onLog }) {
  const log = componentLogger(onLog, 'backend');
  const hasWorkspace = Boolean(workspaceRoot && workspaceRoot !== '.');
  const componentDir = component.rootDir ? path.join(repoDir, component.rootDir) : repoDir;
  const installDir = hasWorkspace ? path.join(repoDir, workspaceRoot) : componentDir;
  const pm = detectPackageManager(installDir);
  const installCmd = component.installCommand || pm.install;
  const buildCmd = component.buildCommand;

  if (/\b(?:npm|pnpm|yarn|bun)\s+(?:install|ci|i)\b/.test(installCmd)) assertManifest(installDir, 'backend install', repoDir);
  if (buildCmd && /^(?:npm\s+run|yarn\s|pnpm\s+(?:run\s+)?)\S+/.test(buildCmd)) assertManifest(componentDir, 'backend build', repoDir);

  const installWithDevDeps = withBuildDevDeps(installCmd);
  log.system(`Installing backend dependencies in ${hasWorkspace ? workspaceRoot : (component.rootDir || '.')} (${installWithDevDeps}).`);
  await runProcess('sh', ['-c', installWithDevDeps], {
    cwd: installDir,
    env: envMap,
    onStdout: log.stdout,
    onStderr: log.stderr,
    timeoutMs: 20 * 60 * 1000,
  });
  if (buildCmd) {
    log.system(`Running backend build in ${component.rootDir || '.'} (${buildCmd}).`);
    await runProcess('sh', ['-c', buildCmd], {
      cwd: componentDir,
      env: envMap,
      onStdout: log.stdout,
      onStderr: log.stderr,
      timeoutMs: 20 * 60 * 1000,
    });
  }
  backendDockerfile(contextDir, { backend: component, workspaceRoot });
}

async function dockerBuild(imageName, contextDir, onLog, _run) {
  const run = _run || runProcess;
  const emit = streamLogger(onLog);
  await run('docker', ['build', '--memory', MEMORY_LIMIT, '-t', imageName, contextDir], {
    onStdout: (line) => emit('stdout', line),
    onStderr: (line) => emit('stderr', line),
    timeoutMs: 25 * 60 * 1000,
  });
}

async function dockerRun({ imageName, containerName, envMap, portMappings, readOnlyNginx, network, networkAlias }) {
  const args = ['run', '-d', '--name', containerName,
    '--memory', MEMORY_LIMIT, '--cpus', CPU_LIMIT, '--pids-limit', '256',
    '--security-opt', 'no-new-privileges', '--restart', 'unless-stopped'];
  if (network) {
    args.push('--network', network);
    if (networkAlias) args.push('--network-alias', networkAlias);
  }
  for (const [key, value] of Object.entries(envMap)) args.push('-e', `${key}=${value}`);
  for (const mapping of portMappings) args.push('-p', mapping);
  if (readOnlyNginx) {
    // The container is read-only and runs as the nginx user (101). Docker's
    // tmpfs mounts are root-owned by default, so nginx could not create its
    // client_temp dirs ("mkdir() /var/cache/nginx/client_temp failed (13:
    // Permission denied)"). Mount them world-writable (sticky) inside the
    // isolated, no-new-privileges container instead of disabling the read-only
    // mode or running nginx as root.
    args.push(
      '--user', '101:101', '--read-only',
      '--tmpfs', '/var/cache/nginx:rw,exec,mode=1777',
      '--tmpfs', '/var/run:rw,exec,mode=1777',
      '--tmpfs', '/tmp:rw,exec,mode=1777'
    );
  }
  args.push(imageName);
  await runProcess('docker', args, { timeoutMs: 60000 });
}

async function dockerNetworkCreate(name, onLog) {
  try {
    await runProcess('docker', ['network', 'create', name], { timeoutMs: 30000 });
    onLog('system', `Created deployment network ${name}.`);
    return true;
  } catch (err) {
    onLog('system', `Could not create network ${name}: ${err.message}. Containers will use the default bridge.`);
    return false;
  }
}

async function dockerNetworkRm(name) {
  try { await runProcess('docker', ['network', 'rm', name], { timeoutMs: 30000 }); } catch { /* best-effort */ }
}

async function exposeComponent(localUrl, localPort, onLog, { verifyPath = '/' } = {}) {
  // Prefer a Cloudflare quick tunnel so the deployment gets a public HTTPS URL
  // reachable from outside the worker's network.
  const publicHost = config.publicHost && config.publicHost !== 'localhost' ? config.publicHost : '127.0.0.1';
  const localFallback = { url: `http://${publicHost}:${localPort}`, tunnelPid: null, localUrl, publicUrl: null, publicVerified: false, publicUrlError: null };
  if (tunnel.tunnelEnabled()) {
    const tunnelLines = [];
    const tunnelLog = (stream, line) => { tunnelLines.push(String(line || '')); onLog(stream, line); };
    try {
      const t = await tunnel.startTunnel(localPort, { onLog: tunnelLog });
      if (t && t.url) {
        const publicCheck = await healthCheck(`${t.url}${verifyPath === '/' ? '' : verifyPath}`, { attempts: 6, delayMs: 2000 }).catch(() => ({ ok: false }));
        if (!publicCheck.ok) {
          const reason = `Public URL ${t.url} was not reachable from the worker${publicCheck.error ? `: ${publicCheck.error}` : ''}. Using local URL; tunnel process remains active for debugging.`;
          onLog('system', `[tunnel] ${reason}`);
          return { ...localFallback, tunnelPid: t.pid, publicUrl: t.url, publicVerified: false, publicUrlError: reason };
        }
        onLog('system', `[tunnel] Public URL verified: ${t.url}`);
        return { url: t.url, tunnelPid: t.pid, localUrl, publicUrl: t.url, publicVerified: true, publicUrlError: null };
      }
      const reason = tunnelLines.find((line) => /binary was not found|could not be found|not found/i.test(line))
        || tunnelLines[tunnelLines.length - 1]
        || 'Cloudflare tunnel did not provide a public URL. Review tunnel logs.';
      return { ...localFallback, publicUrlError: reason };
    } catch (err) {
      const reason = err.message || String(err);
      onLog('system', `Tunnel unavailable (${reason}). Using local URL.`);
      return { ...localFallback, publicUrlError: `Cloudflare tunnel unavailable: ${reason}` };
    }
  }
  return localFallback;
}

async function deploy({ payload, onLog, onStatus, checkCancelled }) {
  onLog = safeOnLog(onLog);
  const deploymentId = String(payload.deploymentId);
  const contextRoot = path.join(config.buildRoot, deploymentId);
  const repoDir = path.join(contextRoot, 'repo');
  const appConfig = payload.config || {};
  const workspaceRoot = appConfig.workspaceRoot || '';

  const frontend = appConfig.frontend && appConfig.frontend.enabled !== false ? appConfig.frontend : null;
  const backend = appConfig.backend && appConfig.backend.enabled !== false ? appConfig.backend : null;
  if (!frontend && !backend) {
    throw Object.assign(new Error('Project has no frontend or backend component configured.'), { phase: 'config' });
  }
  // Two jobs must never share one workspace directory.
  if (storage.isActive(contextRoot)) {
    throw Object.assign(
      new Error(`Deployment workspace ${contextRoot} is already in use by another running job. Refusing to run this deployment twice.`),
      { phase: 'config' }
    );
  }
  storage.markActive(contextRoot);
  let released = false;
  const releaseWorkspace = () => {
    if (released) return;
    released = true;
    storage.markInactive(contextRoot);
  };
  const isFullStack = Boolean(frontend && backend);
  const bePort = backend ? (backend.port || 3000) : null;
  const beContainerName = backend ? sanitizeTag(`visabel-${deploymentId}-be`) : null;
  // nginx proxies /api/* to this address inside the shared deployment network.
  const apiUpstream = backend ? `http://${beContainerName}:${bePort}` : null;
  let networkName = isFullStack ? sanitizeTag(`visabel-${deploymentId}-net`) : null;

  onLog('system', `Worker ${config.workerId} (docker executor v${config.version}) on ${os.hostname()} starting build.`);
  onLog('system', `Build root: ${config.buildRoot}${config.buildRootWarning ? ` (WARNING: ${config.buildRootWarning})` : ''}`);
  onLog('system', `Components: ${[frontend && 'frontend', backend && 'backend'].filter(Boolean).join(' + ')}${workspaceRoot ? ` · workspace root: ${workspaceRoot}` : ''}`);

  try {
    await storage.ensureSpace({
      dir: config.buildRoot,
      requiredBytes: storage.estimateBuildSize({ frontend, backend }),
      minFreeBytes: Number(process.env.WORKER_MIN_FREE_DISK_BYTES || 1024 * 1024 * 1024),
      retentionDays: Number(process.env.WORKER_WORKSPACE_RETENTION_DAYS || 7),
      onLog,
      allowDockerCleanup: String(process.env.WORKER_AUTO_DOCKER_CLEANUP || 'true').toLowerCase() !== 'false',
    });
  } catch (err) {
    releaseWorkspace();
    throw err;
  }

  let commit = null;
  try {
    ({ commit } = await cloneRepository({
      repoUrl: payload.source.repoUrl,
      branch: payload.source.branch,
      token: payload.source.githubToken,
      destDir: repoDir,
      onLog,
    }));
    if (await checkCancelled()) throw new CancelledError();

    // Validate component roots before any build work begins.
    if (frontend) assertComponentRoot(repoDir, frontend, 'frontend');
    if (backend) assertComponentRoot(repoDir, backend, 'backend');
  } catch (err) {
    releaseWorkspace();
    throw err;
  }

  const components = {};
  const startedContainers = [];

  try {
    if (frontend) {
      const feContext = path.join(contextRoot, 'image-fe');
      await fs.promises.mkdir(feContext, { recursive: true });
      await fs.promises.cp(repoDir, feContext, { recursive: true });
      await buildFrontend({
        repoDir: feContext, contextDir: feContext, component: frontend,
        workspaceRoot, envMap: buildEnv(payload.env, 'frontend'), apiUpstream, onLog,
      });
      components.frontend = { status: 'building' };
      if (await checkCancelled()) throw new CancelledError();
      const feImage = sanitizeTag(`visabel-${payload.projectName}-${deploymentId}-fe`);
      await dockerBuild(feImage, feContext, componentLogger(onLog, 'frontend'));
      components.frontend.image = feImage;
    }

    if (backend) {
      const beContext = path.join(contextRoot, 'image-be');
      await fs.promises.mkdir(beContext, { recursive: true });
      await fs.promises.cp(repoDir, beContext, { recursive: true });
      await buildBackendImage({
        repoDir: beContext, contextDir: beContext, component: backend,
        workspaceRoot, envMap: buildEnv(payload.env, 'backend'), onLog,
      });
      components.backend = { status: 'building' };
      if (await checkCancelled()) throw new CancelledError();
      const beImage = sanitizeTag(`visabel-${payload.projectName}-${deploymentId}-be`);
      await dockerBuild(beImage, beContext, componentLogger(onLog, 'backend'));
      components.backend.image = beImage;
    }

    onStatus('deploying');

    // Full-stack: both containers share a per-deployment bridge network so the
    // frontend nginx can reach the backend as http://<be-container>:<port>.
    if (isFullStack && networkName) {
      if (!(await dockerNetworkCreate(networkName, onLog))) networkName = null;
    }
    const runNetwork = networkName;

    // In full-stack mode the backend starts first so the frontend nginx
    // upstream resolves as soon as the frontend container boots.
    const runOrder = isFullStack ? ['backend', 'frontend'] : ['frontend', 'backend'];

    for (const which of runOrder) {
      if (which === 'frontend' && !frontend) continue;
      if (which === 'backend' && !backend) continue;

      if (which === 'frontend') {
        const containerName = sanitizeTag(`visabel-${deploymentId}-fe`);
        const hostPort = await getFreePort();
        onLog('system', `[frontend] Starting container ${containerName} on port ${hostPort}${runNetwork ? ` on network ${runNetwork}` : ''}.`);
        await dockerRun({
          imageName: components.frontend.image, containerName,
          envMap: buildEnv(payload.env, 'frontend'),
          portMappings: [`127.0.0.1:${hostPort}:80`], readOnlyNginx: true,
          network: runNetwork,
        });
        startedContainers.push(containerName);
        components.frontend.containerRef = containerName;
        components.frontend.port = hostPort;
        components.frontend.status = 'deploying';

        const localUrl = `http://127.0.0.1:${hostPort}`;
        const result = await healthCheck(`${localUrl}/`, { attempts: 8, delayMs: 2000 });
        const runtimeLogs = await safeDockerLogs(containerName, 60);
        for (const line of runtimeLogs) onLog('stdout', `[frontend] [runtime] ${line}`);
        if (!result.ok) {
          const logs = await safeDockerLogs(containerName, 100);
          components.frontend.status = 'failed';
          components.frontend.error = `Health check failed: ${result.error || 'no response'}`;
          throw Object.assign(
            new Error(`Frontend health check failed: ${result.error || 'no response'}\n${logs.slice(-10).join('\n')}`),
            { phase: 'healthcheck', component: 'frontend' }
          );
        }
        components.frontend.status = 'ready';
        components.frontend.healthCheck = { status: result.status, code: result.code };
        const exposed = await exposeComponent(localUrl, hostPort, onLog);
        components.frontend.url = exposed.url;
        components.frontend.localUrl = exposed.localUrl;
        components.frontend.tunnelPid = exposed.tunnelPid;
        components.frontend.publicUrl = exposed.publicUrl || null;
        components.frontend.publicVerified = Boolean(exposed.publicVerified);
        components.frontend.publicUrlError = exposed.publicUrlError || null;
        onLog('system', `[frontend] Ready at ${exposed.url} (health check ${result.code}${exposed.tunnelPid ? ', via Cloudflare tunnel' : ''}).`);
      }

      if (which === 'backend') {
        const containerName = beContainerName || sanitizeTag(`visabel-${deploymentId}-be`);
        // The host-side port is ephemeral so concurrent deployments never
        // collide; the container itself always listens on the configured
        // backend port that nginx/health checks target inside the network.
        const hostPort = await getFreePort();
        onLog('system', `[backend] Starting container ${containerName} (app port ${bePort}) on host port ${hostPort}${runNetwork ? ` on network ${runNetwork}` : ''}.`);
        await dockerRun({
          imageName: components.backend.image, containerName,
          envMap: withBackendRuntimeEnv(buildEnv(payload.env, 'backend'), bePort, onLog),
          portMappings: [`127.0.0.1:${hostPort}:${bePort}`],
          network: runNetwork, networkAlias: runNetwork ? 'backend' : undefined,
        });
        startedContainers.push(containerName);
        components.backend.containerRef = containerName;
        components.backend.port = bePort;
        components.backend.hostPort = hostPort;
        components.backend.status = 'deploying';

        const localUrl = `http://127.0.0.1:${hostPort}`;
        const checkPath = backend.healthCheckPath || '/';
        const result = await healthCheck(`${localUrl}${checkPath}`, { attempts: 8, delayMs: 2000 });
        const runtimeLogs = await safeDockerLogs(containerName, 60);
        for (const line of runtimeLogs) onLog('stdout', `[backend] [runtime] ${line}`);
        if (!result.ok) {
          const logs = await safeDockerLogs(containerName, 100);
          components.backend.status = 'failed';
          components.backend.error = `Health check failed: ${result.error || 'no response'}`;
          throw Object.assign(
            new Error(`Backend health check failed at ${checkPath}: ${result.error || 'no response'}\n${logs.slice(-10).join('\n')}`),
            { phase: 'healthcheck', component: 'backend' }
          );
        }
        components.backend.status = 'ready';
        components.backend.healthCheck = { status: result.status, code: result.code };

        if (isFullStack) {
          // One public URL: the frontend origin also serves the API under /api.
          // The frontend container starts after the backend in full-stack mode,
          // so the shared URL is attached once both are up (see below).
          components.backend.localUrl = localUrl;
          onLog('system', `[backend] Ready internally on ${localUrl}; API will be reachable at the frontend origin under /api${checkPath === '/' ? '' : checkPath}.`);
        } else {
          const exposed = await exposeComponent(localUrl, hostPort, onLog, { verifyPath: checkPath });
          components.backend.url = exposed.url;
          components.backend.localUrl = exposed.localUrl;
          components.backend.tunnelPid = exposed.tunnelPid;
          components.backend.publicUrl = exposed.publicUrl || null;
          components.backend.publicVerified = Boolean(exposed.publicVerified);
          components.backend.publicUrlError = exposed.publicUrlError || null;
          onLog('system', `[backend] Ready at ${exposed.url}${checkPath} (health check ${result.code}${exposed.tunnelPid ? ', via Cloudflare tunnel' : ''}).`);
        }
      }
    }

    // Full-stack: the backend shares the frontend's public URL — nginx proxies
    // /api/* to it. Attach it now that the frontend URL is known.
    if (isFullStack && components.backend && components.frontend && components.frontend.url) {
      components.backend.url = components.frontend.url;
      components.backend.publicUrl = components.frontend.publicUrl || null;
      components.backend.publicVerified = Boolean(components.frontend.publicVerified);
      components.backend.publicUrlError = components.frontend.publicUrlError || null;
    }

    // Verify the frontend -> backend proxy path end-to-end when full-stack.
    if (isFullStack && components.frontend && components.frontend.localUrl && backend) {
      const apiPath = backend.healthCheckPath || '/';
      const proxied = await healthCheck(`${components.frontend.localUrl}/api${apiPath === '/' ? '/' : apiPath}`, { attempts: 4, delayMs: 1500 }).catch(() => ({ ok: false }));
      if (proxied.ok) {
        onLog('system', `[frontend] API proxy verified: /api${apiPath === '/' ? '/' : apiPath} -> backend (HTTP ${proxied.code}).`);
      } else {
        onLog('system', `[frontend] WARNING: /api proxy check did not return success (HTTP ${proxied.code || 'no response'}). The frontend is up but backend API routing may be broken — check backend logs.`);
      }
    }
  } catch (err) {
    // Tear down anything that did start so a half-deployed stack is not left running.
    for (const name of startedContainers) {
      onLog('system', `Cleaning up container ${name} after failure.`);
      await removeContainer(name);
      for (const key of Object.keys(components)) {
        if (components[key] && components[key].containerRef === name) components[key].containerRef = null;
      }
    }
    for (const key of Object.keys(components)) {
      const pid = components[key] && components[key].tunnelPid;
      if (pid) { tunnel.stopTunnel(pid); components[key].tunnelPid = null; }
    }
    if (networkName) await dockerNetworkRm(networkName);
    const filtered = {};
    for (const [k, v] of Object.entries(components)) if (v) filtered[k] = v;
    err.components = filtered;
    err.startedContainers = startedContainers;
    releaseWorkspace();
    throw err;
  }

  const feUrl = components.frontend ? components.frontend.url : null;
  const beUrl = components.backend ? components.backend.url : null;
  const url = feUrl || beUrl;

  const primaryHealth = components.frontend ? components.frontend.healthCheck : components.backend.healthCheck;
  onLog('system', `Deployment ready. ${[frontend && `frontend: ${feUrl}`, backend && `backend: ${beUrl}`].filter(Boolean).join(' · ')}`);

  const primaryRef = (components.frontend && components.frontend.containerRef)
    || (components.backend && components.backend.containerRef)
    || null;

  releaseWorkspace();

  return {
    url,
    containerRef: primaryRef,
    simulated: false,
    healthCheck: primaryHealth || null,
    commit,
    components: {
      ...(components.frontend ? {
        frontend: {
          status: components.frontend.status,
          url: feUrl,
          localUrl: components.frontend.localUrl || null,
          containerRef: components.frontend.containerRef,
          port: components.frontend.port,
          tunnelPid: components.frontend.tunnelPid || null,
          publicUrl: components.frontend.publicUrl || null,
          publicVerified: Boolean(components.frontend.publicVerified),
          publicUrlError: components.frontend.publicUrlError || null,
          healthCheck: components.frontend.healthCheck,
        },
      } : {}),
      ...(components.backend ? {
        backend: {
          status: components.backend.status,
          url: beUrl,
          localUrl: components.backend.localUrl || null,
          containerRef: components.backend.containerRef,
          port: components.backend.port,
          tunnelPid: components.backend.tunnelPid || null,
          publicUrl: components.backend.publicUrl || null,
          publicVerified: Boolean(components.backend.publicVerified),
          publicUrlError: components.backend.publicUrlError || null,
          healthCheck: components.backend.healthCheck,
        },
      } : {}),
    },
  };
}

function collectContainerRefs(payload) {
  const refs = [];
  const components = payload.target && payload.target.components;
  if (components && typeof components === 'object') {
    for (const key of ['frontend', 'backend']) {
      if (components[key] && components[key].containerRef) refs.push(components[key].containerRef);
    }
  }
  const single = payload.target && payload.target.containerRef;
  if (single && !refs.includes(single)) refs.push(single);
  return refs;
}

function collectTunnelPids(payload) {
  const pids = [];
  const components = payload.target && payload.target.components;
  if (components && typeof components === 'object') {
    for (const key of ['frontend', 'backend']) {
      const pid = components[key] && components[key].tunnelPid;
      if (pid) pids.push(pid);
    }
  }
  return pids;
}

async function stop({ payload, onLog }) {
  onLog = safeOnLog(onLog);
  const refs = collectContainerRefs(payload);
  if (!refs.length) throw new Error('Target deployment has no container reference.');
  for (const ref of refs) {
    onLog('system', `Stopping container ${ref}.`);
    await removeContainer(ref);
    onLog('system', `Container ${ref} stopped.`);
  }
  for (const pid of collectTunnelPids(payload)) {
    onLog('system', `Stopping tunnel process ${pid}.`);
    tunnel.stopTunnel(pid);
  }
  // Remove the per-deployment bridge network if this was a full-stack deploy.
  const netName = sanitizeTag(`visabel-${payload.deploymentId}-net`);
  await dockerNetworkRm(netName);
  return { containerRef: refs[0] };
}

async function restart({ payload, onLog }) {
  onLog = safeOnLog(onLog);
  const refs = collectContainerRefs(payload);
  if (!refs.length) throw new Error('Target deployment has no container reference.');
  const backendConfig = payload.target && payload.target.config && payload.target.config.backend;
  const beHealthCheckPath = backendConfig && backendConfig.healthCheckPath ? backendConfig.healthCheckPath : '/';
  let last = null;
  for (const ref of refs) {
    onLog('system', `Restarting container ${ref}.`);
    await runProcess('docker', ['start', ref], { timeoutMs: 60000, onStdout: (line) => onLog('stdout', line) });
    const inspect = await runProcess('docker', ['port', ref], { timeoutMs: 15000 }).catch(() => null);
    let port = null;
    if (inspect) {
      const match = /:(\d+)/.exec(inspect.stdout);
      if (match) port = Number(match[1]);
    }
    if (port) {
      const isBackend = ref.endsWith('-be');
      const checkPath = isBackend ? beHealthCheckPath : '/';
      const result = await healthCheck(`http://127.0.0.1:${port}${checkPath}`, { attempts: 6, delayMs: 2000 });
      if (!result.ok) throw Object.assign(new Error(`Health check failed after restart: ${result.error}`), { phase: 'healthcheck' });
      const publicUrl = config.publicHost && config.publicHost !== 'localhost' ? `http://${config.publicHost}:${port}` : `http://127.0.0.1:${port}`;
      last = { url: publicUrl, containerRef: ref, healthCheck: { status: result.status, code: result.code } };
    } else {
      last = { containerRef: ref, healthCheck: { status: 'healthy', code: null } };
    }
  }
  return last || {};
}

async function cleanup(deploymentId) {
  const dir = path.join(config.buildRoot, String(deploymentId));
  storage.markInactive(dir);
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
}

/**
 * Remove leftover per-deployment workspaces from previous runs. Only
 * directories older than maxAgeDays are removed and active workspaces are
 * always skipped, so a workspace belonging to an active deployment is never
 * touched. Docker images/containers/volumes are untouched.
 */
async function pruneWorkspaces(maxAgeDays = Number(process.env.WORKER_WORKSPACE_MAX_AGE_DAYS || 7)) {
  return storage.pruneWorkspaces(config.buildRoot, { retentionDays: maxAgeDays });
}

/** Live storage snapshot for heartbeats / the dashboard. */
async function getStorageInfo() {
  return storage.summary(config.buildRoot);
}

module.exports = { name: 'docker', deploy, stop, restart, cleanup, pruneWorkspaces, getStorageInfo, dockerBuild, componentLogger, streamLogger, CancelledError, withFrontendApiEnv, withBackendRuntimeEnv, withBuildDevDeps, FRONTEND_API_ENV_VARS };
