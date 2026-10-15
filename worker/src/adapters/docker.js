const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const config = require('../config');
const { runProcess } = require('../services/process');
const { cloneRepository, detectPackageManager, detectFrontendOutput } = require('../services/gitSource');
const { healthCheck } = require('../services/healthCheck');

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

function buildEnv(entries) {
  const env = {};
  for (const entry of entries || []) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.name)) continue;
    env[entry.name] = String(entry.value);
  }
  return env;
}

function writeNginxConf(contextDir, { spaFallback }) {
  const spa = spaFallback === false ? '' : '        try_files $uri $uri/ /index.html;\n';
  fs.writeFileSync(path.join(contextDir, 'nginx.conf'), `server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;
    location / {
${spa}    }
}
`);
}

function writeDockerfile(contextDir, { frontend, backend }) {
  const lines = [];
  if (frontend) {
    const root = frontend.rootDir || '.';
    lines.push(`FROM ${NODE_IMAGE} AS build`);
    lines.push('WORKDIR /app');
    lines.push('COPY . .');
    if (root !== '.') lines.push(`WORKDIR /app/${root}`);
    lines.push(`RUN ${frontend.installCommand || 'npm install'}`);
    if (frontend.buildCommand) lines.push(`RUN ${frontend.buildCommand}`);
    lines.push('');
    lines.push(`FROM ${NGINX_IMAGE}`);
    lines.push('RUN rm -rf /etc/nginx/conf.d/default.conf');
    lines.push('COPY nginx.conf /etc/nginx/conf.d/default.conf');
    const dist = frontend.outputDir || 'dist';
    const prefix = root === '.' ? '' : `${root}/`;
    lines.push(`COPY --from=build /app/${prefix}${dist} /usr/share/nginx/html`);
    lines.push('EXPOSE 80');
    lines.push('CMD ["nginx", "-g", "daemon off;"]');
  } else if (backend) {
    const root = backend.rootDir || '.';
    const workdir = root === '.' ? '/app' : `/app/${root}`;
    lines.push(`FROM ${NODE_IMAGE} AS build`);
    lines.push('WORKDIR /app');
    lines.push('COPY . .');
    if (root !== '.') lines.push(`WORKDIR /app/${root}`);
    lines.push(`RUN ${backend.installCommand || 'npm install'}`);
    if (backend.buildCommand) lines.push(`RUN ${backend.buildCommand}`);
    lines.push('');
    lines.push(`FROM ${NODE_IMAGE}`);
    lines.push('ENV NODE_ENV=production');
    lines.push(`WORKDIR ${workdir}`);
    lines.push(`COPY --from=build ${workdir}/node_modules ./node_modules`);
    lines.push(`COPY --from=build ${workdir} .`);
    lines.push('USER node');
    lines.push(`EXPOSE ${backend.port || 3000}`);
    const start = (backend.startCommand || 'npm start').replace(/"/g, '\\"');
    lines.push(`CMD ["sh", "-c", "${start}"]`);
  } else {
    throw new Error('No deployable component configured.');
  }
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

async function deploy({ payload, onLog, onStatus, checkCancelled }) {
  const deploymentId = String(payload.deploymentId);
  const contextRoot = path.join(config.buildRoot, deploymentId);
  const repoDir = path.join(contextRoot, 'repo');
  const appConfig = payload.config || {};

  if (appConfig.frontend && appConfig.backend) {
    throw Object.assign(
      new Error('The Docker executor currently deploys frontend-only or backend-only projects. Configure the components separately until full-stack containers land.'),
      { phase: 'config' }
    );
  }
  const component = appConfig.frontend || appConfig.backend;
  if (!component) throw Object.assign(new Error('Project has no frontend or backend component configured.'), { phase: 'config' });

  onLog('system', `Worker ${config.workerId} (docker executor v${config.version}) on ${os.hostname()} starting build.`);

  const { commit } = await cloneRepository({
    repoUrl: payload.source.repoUrl,
    branch: payload.source.branch,
    token: payload.source.githubToken,
    destDir: repoDir,
    onLog,
  });
  if (await checkCancelled()) throw new CancelledError();

  const componentRoot = component.rootDir ? path.join(repoDir, component.rootDir) : repoDir;
  if (!componentRoot.startsWith(repoDir)) {
    throw Object.assign(new Error('Configured root directory escapes the repository.'), { phase: 'config' });
  }

  const contextDir = path.join(contextRoot, 'image');
  await fs.promises.mkdir(contextDir, { recursive: true });
  await fs.promises.cp(repoDir, contextDir, { recursive: true });

  const pm = detectPackageManager(componentRoot);
  const envMap = buildEnv(payload.env);

  if (appConfig.frontend) {
    const buildDir = path.join(contextDir, component.rootDir || '.');
    const installCmd = component.installCommand || pm.install;
    const buildCmd = component.buildCommand || `${pm.run} build`;
    onLog('system', `Running build: ${installCmd} && ${buildCmd}`);
    await runProcess('sh', ['-c', `${installCmd} && ${buildCmd}`], {
      cwd: buildDir,
      env: envMap,
      onStdout: (line) => onLog('stdout', line),
      onStderr: (line) => onLog('stderr', line),
      timeoutMs: 20 * 60 * 1000,
    });
    const outputDir = detectFrontendOutput(buildDir, component.outputDir);
    onLog('system', `Build output detected at ${component.rootDir ? component.rootDir + '/' : ''}${outputDir}.`);
    const distSource = path.join(buildDir, outputDir);
    const staged = path.join(contextDir, '__visabel_dist');
    await fs.promises.rm(staged, { recursive: true, force: true });
    await fs.promises.cp(distSource, staged, { recursive: true });
    writeNginxConf(contextDir, { spaFallback: component.spaFallback !== false });
    writeDockerfile(contextDir, { frontend: { ...component, rootDir: '.', outputDir: '__visabel_dist' } });
  } else {
    const installCmd = component.installCommand || pm.install;
    onLog('system', `Running install: ${installCmd}`);
    await runProcess('sh', ['-c', `${installCmd}${component.buildCommand ? ' && ' + component.buildCommand : ''}`], {
      cwd: componentRoot,
      env: envMap,
      onStdout: (line) => onLog('stdout', line),
      onStderr: (line) => onLog('stderr', line),
      timeoutMs: 20 * 60 * 1000,
    });
    writeDockerfile(contextDir, { backend: component });
  }

  if (await checkCancelled()) throw new CancelledError();
  onStatus('deploying');

  const imageName = sanitizeTag(`visabel-${payload.projectName}-${deploymentId}`);
  onLog('system', `Building Docker image ${imageName} (limits: memory=${MEMORY_LIMIT}, cpus=${CPU_LIMIT}).`);
  await runProcess('docker', ['build', '--memory', MEMORY_LIMIT, '-t', imageName, contextDir], {
    onStdout: (line) => onLog('stdout', line),
    onStderr: (line) => onLog('stderr', line),
    timeoutMs: 25 * 60 * 1000,
  });

  const containerName = sanitizeTag(`visabel-${deploymentId}`);
  if (await removeContainer(containerName)) onLog('system', `Removed previous container ${containerName}.`);

  let hostPort;
  const args = ['run', '-d', '--name', containerName,
    '--memory', MEMORY_LIMIT, '--cpus', CPU_LIMIT, '--pids-limit', '256',
    '--security-opt', 'no-new-privileges', '--restart', 'unless-stopped'];
  for (const [key, value] of Object.entries(envMap)) args.push('-e', `${key}=${value}`);

  if (appConfig.backend) {
    hostPort = appConfig.backend.port || 3000;
    args.push('-p', `127.0.0.1:${hostPort}:${hostPort}`);
  } else {
    hostPort = await getFreePort();
    args.push('--user', '101:101', '--read-only', '--tmpfs', '/var/cache/nginx', '--tmpfs', '/var/run', '--tmpfs', '/tmp');
    args.push('-p', `127.0.0.1:${hostPort}:80`);
  }
  args.push(imageName);

  onLog('system', `Starting container ${containerName} on port ${hostPort}.`);
  await runProcess('docker', args, { onStdout: (line) => onLog('stdout', line), onStderr: (line) => onLog('stderr', line) });

  const localUrl = `http://127.0.0.1:${hostPort}`;
  const checkPath = appConfig.backend ? (appConfig.backend.healthCheckPath || '/') : '/';
  const result = await healthCheck(`${localUrl}${checkPath}`, { attempts: 8, delayMs: 2000 });

  const runtimeLogs = await safeDockerLogs(containerName, 60);
  for (const line of runtimeLogs) onLog('stdout', `[runtime] ${line}`);

  if (!result.ok) {
    const logs = await safeDockerLogs(containerName, 100);
    throw Object.assign(new Error(`Health check failed: ${result.error || 'no response'}\n${logs.slice(-10).join('\n')}`), { phase: 'healthcheck' });
  }

  const publicUrl = config.publicHost && config.publicHost !== 'localhost'
    ? `http://${config.publicHost}:${hostPort}`
    : localUrl;

  onLog('system', `Deployment ready at ${publicUrl} (health check ${result.code}).`);
  return { url: publicUrl, containerRef: containerName, simulated: false, healthCheck: { status: result.status, code: result.code }, commit };
}

async function stop({ payload, onLog }) {
  const containerName = payload.target && payload.target.containerRef;
  if (!containerName) throw new Error('Target deployment has no container reference.');
  onLog('system', `Stopping container ${containerName}.`);
  await removeContainer(containerName);
  onLog('system', `Container ${containerName} stopped.`);
  return { containerRef: containerName };
}

async function restart({ payload, onLog }) {
  const containerName = payload.target && payload.target.containerRef;
  if (!containerName) throw new Error('Target deployment has no container reference.');
  onLog('system', `Restarting container ${containerName}.`);
  await runProcess('docker', ['start', containerName], { timeoutMs: 60000, onStdout: (line) => onLog('stdout', line) });
  const inspect = await runProcess('docker', ['port', containerName], { timeoutMs: 15000 }).catch(() => null);
  let port = null;
  if (inspect) {
    const match = /:(\d+)/.exec(inspect.stdout);
    if (match) port = Number(match[1]);
  }
  if (port) {
    const result = await healthCheck(`http://127.0.0.1:${port}/`, { attempts: 6, delayMs: 2000 });
    if (!result.ok) throw Object.assign(new Error(`Health check failed after restart: ${result.error}`), { phase: 'healthcheck' });
    const publicUrl = config.publicHost && config.publicHost !== 'localhost' ? `http://${config.publicHost}:${port}` : `http://127.0.0.1:${port}`;
    return { url: publicUrl, containerRef: containerName, healthCheck: { status: result.status, code: result.code } };
  }
  return { containerRef: containerName, healthCheck: { status: 'healthy', code: null } };
}

async function cleanup(deploymentId) {
  await fs.promises.rm(path.join(config.buildRoot, String(deploymentId)), { recursive: true, force: true }).catch(() => {});
}

module.exports = { name: 'docker', deploy, stop, restart, cleanup, CancelledError };
