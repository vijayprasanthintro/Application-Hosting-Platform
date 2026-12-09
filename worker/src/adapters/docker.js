const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const config = require('../config');
const { runProcess } = require('../services/process');
const { cloneRepository, detectPackageManager, detectFrontendOutput } = require('../services/gitSource');
const { healthCheck } = require('../services/healthCheck');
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
  lines.push(`RUN ${backend.installCommand || 'npm install'}`);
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

function assertComponentRoot(repoDir, component, label) {
  const rootDir = component.rootDir || '';
  if (!rootDir) return repoDir;
  const resolved = path.join(repoDir, rootDir);
  if (!resolved.startsWith(repoDir)) {
    throw Object.assign(new Error(`The ${label} root directory escapes the repository.`), { phase: 'config', component: label });
  }
  const needsPackageJson = Boolean(component.installCommand || component.buildCommand || component.startCommand);
  if (needsPackageJson && !fs.existsSync(path.join(resolved, 'package.json'))) {
    throw Object.assign(
      new Error(`The selected ${label} root directory '${rootDir}' does not contain a package.json file.`),
      { phase: 'config', component: label }
    );
  }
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

  const installCmd = component.installCommand || pm.install;
  const buildCmd = component.buildCommand || (component.installCommand ? '' : `${pm.run} build`);
  log.system(`Installing dependencies in ${workspaceRoot && workspaceRoot !== '.' ? workspaceRoot : (component.rootDir || '.')} (${installCmd}).`);
  await runProcess('sh', ['-c', installCmd], {
    cwd: installDir,
    env: effectiveEnv,
    onStdout: log.stdout,
    onStderr: log.stderr,
    timeoutMs: 20 * 60 * 1000,
  });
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
  await fs.promises.cp(distSource, staged, { recursive: true });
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

  log.system(`Installing backend dependencies in ${hasWorkspace ? workspaceRoot : (component.rootDir || '.')} (${installCmd}).`);
  await runProcess('sh', ['-c', installCmd], {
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
    args.push('--user', '101:101', '--read-only', '--tmpfs', '/var/cache/nginx', '--tmpfs', '/var/run', '--tmpfs', '/tmp');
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

async function exposeComponent(localUrl, localPort, onLog) {
  // Prefer a Cloudflare quick tunnel so the deployment gets a stable public
  // HTTPS URL that works from any network. Falls back to the local URL.
  if (tunnel.tunnelEnabled()) {
    try {
      const t = await tunnel.startTunnel(localPort, { onLog });
      if (t && t.url) {
        return { url: t.url, tunnelPid: t.pid, localUrl };
      }
    } catch (err) {
      onLog('system', `Tunnel unavailable (${err.message}). Using local URL.`);
    }
  }
  const publicHost = config.publicHost && config.publicHost !== 'localhost' ? config.publicHost : '127.0.0.1';
  return { url: `http://${publicHost}:${localPort}`, tunnelPid: null, localUrl };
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
  const isFullStack = Boolean(frontend && backend);
  const bePort = backend ? (backend.port || 3000) : null;
  const beContainerName = backend ? sanitizeTag(`visabel-${deploymentId}-be`) : null;
  // nginx proxies /api/* to this address inside the shared deployment network.
  const apiUpstream = backend ? `http://${beContainerName}:${bePort}` : null;
  const networkName = isFullStack ? sanitizeTag(`visabel-${deploymentId}-net`) : null;

  onLog('system', `Worker ${config.workerId} (docker executor v${config.version}) on ${os.hostname()} starting build.`);
  onLog('system', `Components: ${[frontend && 'frontend', backend && 'backend'].filter(Boolean).join(' + ')}${workspaceRoot ? ` · workspace root: ${workspaceRoot}` : ''}`);

  const { commit } = await cloneRepository({
    repoUrl: payload.source.repoUrl,
    branch: payload.source.branch,
    token: payload.source.githubToken,
    destDir: repoDir,
    onLog,
  });
  if (await checkCancelled()) throw new CancelledError();

  // Validate component roots before any build work begins.
  if (frontend) assertComponentRoot(repoDir, frontend, 'frontend');
  if (backend) assertComponentRoot(repoDir, backend, 'backend');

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
    let networkName = null;
    if (isFullStack) {
      networkName = sanitizeTag(`visabel-${deploymentId}-net`);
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
          const exposed = await exposeComponent(localUrl, hostPort, onLog);
          components.backend.url = exposed.url;
          components.backend.localUrl = exposed.localUrl;
          components.backend.tunnelPid = exposed.tunnelPid;
          onLog('system', `[backend] Ready at ${exposed.url}${checkPath} (health check ${result.code}${exposed.tunnelPid ? ', via Cloudflare tunnel' : ''}).`);
        }
      }
    }

    // Full-stack: the backend shares the frontend's public URL — nginx proxies
    // /api/* to it. Attach it now that the frontend URL is known.
    if (isFullStack && components.backend && components.frontend && components.frontend.url) {
      components.backend.url = components.frontend.url;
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
  await fs.promises.rm(path.join(config.buildRoot, String(deploymentId)), { recursive: true, force: true }).catch(() => {});
}

module.exports = { name: 'docker', deploy, stop, restart, cleanup, dockerBuild, componentLogger, streamLogger, CancelledError, withFrontendApiEnv, withBackendRuntimeEnv, FRONTEND_API_ENV_VARS };
