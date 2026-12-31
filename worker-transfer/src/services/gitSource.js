const fs = require('fs');
const path = require('path');
const { runProcess } = require('./process');

function assertSafeRepoUrl(repoUrl) {
  if (!/^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\.git)?$/.test(repoUrl)) {
    throw new Error('Only https://github.com/owner/repo repository URLs are supported.');
  }
}

function authHeader(token) {
  // GitHub HTTPS git accepts Basic auth for PATs (classic/fine-grained) and OAuth tokens.
  // Use x-access-token as the username; token is never embedded in the URL.
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return `AUTHORIZATION: basic ${basic}`;
}

async function cloneRepository({ repoUrl, branch, token, destDir, onLog }) {
  assertSafeRepoUrl(repoUrl);
  await fs.promises.mkdir(path.dirname(destDir), { recursive: true });
  await fs.promises.rm(destDir, { recursive: true, force: true });

  const args = [];
  // Prevent credential helpers from prompting or using stale cached creds.
  args.push('-c', 'credential.helper=');
  if (token) {
    args.push('-c', `http.extraheader=${authHeader(token)}`);
  }
  args.push('clone', '--depth', '1', '--branch', branch, '--single-branch', '--', repoUrl, destDir);

  await runProcess('git', args, {
    onStdout: (line) => onLog('stdout', line),
    onStderr: (line) => onStderrSafe(line, onLog),
    timeoutMs: 5 * 60 * 1000,
  });

  let sha = null;
  let message = null;
  let author = null;
  try {
    sha = (await runProcess('git', ['-C', destDir, 'rev-parse', 'HEAD'])).stdout.trim();
    message = (await runProcess('git', ['-C', destDir, 'log', '-1', '--pretty=%s'])).stdout.trim() || null;
    author = (await runProcess('git', ['-C', destDir, 'log', '-1', '--pretty=%an'])).stdout.trim() || null;
  } catch { /* commit metadata is best-effort */ }

  return { dir: destDir, commit: { sha, message, author } };
}

function onStderrSafe(line, onLog) {
  // git prints progress on stderr; keep it but strip any token/header accidentally echoed.
  const redacted = String(line)
    .replace(/AUTHORIZATION:\s*basic\s+\S+/gi, 'AUTHORIZATION: basic [REDACTED]')
    .replace(/AUTHORIZATION:\s*bearer\s+\S+/gi, 'AUTHORIZATION: bearer [REDACTED]')
    .replace(/Authorization: Bearer\s+\S+/gi, 'Authorization: Bearer [REDACTED]')
    .replace(/x-access-token:[^@\s]+/gi, 'x-access-token:[REDACTED]');
  onLog('stderr', redacted);
}

function detectPackageManager(rootDir) {
  if (fs.existsSync(path.join(rootDir, 'pnpm-lock.yaml'))) return { install: 'pnpm install --frozen-lockfile || pnpm install', run: 'pnpm' };
  if (fs.existsSync(path.join(rootDir, 'yarn.lock'))) return { install: 'yarn install --frozen-lockfile || yarn install', run: 'yarn' };
  if (fs.existsSync(path.join(rootDir, 'package-lock.json'))) return { install: 'npm ci || npm install', run: 'npm run' };
  return { install: 'npm install', run: 'npm run' };
}

function detectFrontendOutput(rootDir, configured) {
  if (configured === '.') return '.';
  if (configured) {
    // Return the requested directory when it was not produced so callers can
    // report the exact missing output instead of accidentally serving the repo.
    return configured;
  }
  for (const candidate of ['dist', 'build', 'out', 'public']) {
    if (fs.existsSync(path.join(rootDir, candidate))) return candidate;
  }
  if (fs.existsSync(path.join(rootDir, 'index.html'))) return '.';
  return 'dist';
}

module.exports = { cloneRepository, detectPackageManager, detectFrontendOutput, assertSafeRepoUrl };
