'use strict';

/**
 * Smart disk-space management for the deployment worker.
 *
 * All checks use the real filesystem (fs.statfs) of the configured build root —
 * never the Windows host's free space, which says nothing about WSL/Docker
 * storage. Cleanup is conservative: active workspaces are tracked in-process and
 * skipped, Docker cleanup is limited to build cache and dangling images, and
 * volumes/containers are never touched.
 */

const fs = require('fs');
const path = require('path');
const { runProcess } = require('./process');

const HISTORY_FILE = '.visabel-cleanup-history.jsonl';
const HISTORY_MAX_BYTES = 64 * 1024;
const MIN_FREE_INODES = 1000;

// Deployment workspaces currently in use by this worker process. Never pruned.
const activeWorkspaces = new Set();

function workspaceKey(dir) {
  return path.resolve(String(dir || '.'));
}

function markActive(dir) {
  if (dir) activeWorkspaces.add(workspaceKey(dir));
}

function markInactive(dir) {
  if (dir) activeWorkspaces.delete(workspaceKey(dir));
}

function isActive(dir) {
  return activeWorkspaces.has(workspaceKey(dir));
}

function activeCount() {
  return activeWorkspaces.size;
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

/**
 * Real filesystem usage for a directory (the filesystem that actually holds the
 * build workspace). `statfs` is injectable for tests.
 */
async function filesystemStats(dir, { statfs } = {}) {
  const fn = statfs || fs.promises.statfs;
  const target = path.resolve(String(dir || '.'));
  if (typeof fn !== 'function') {
    return { path: target, unsupported: true, total: null, used: null, available: null, percentUsed: null, inodes: null };
  }
  const stat = await fn(target);
  const bsize = Number(stat.bsize) || 0;
  const total = Number(stat.blocks) * bsize;
  const free = Number(stat.bfree) * bsize;
  const available = Number(stat.bavail) * bsize;
  const used = Math.max(0, total - free);
  const filesTotal = Number(stat.files) || 0;
  const filesFree = Number(stat.ffree) || 0;
  const inodes = filesTotal > 0
    ? {
        total: filesTotal,
        used: filesTotal - filesFree,
        available: filesFree,
        percentUsed: Math.round(((filesTotal - filesFree) / filesTotal) * 100),
      }
    : null;
  return {
    path: target,
    total,
    used,
    available,
    percentUsed: total ? Math.round((used / total) * 100) : 0,
    inodes,
  };
}

/**
 * Docker storage usage, best effort. Uses the Docker root dir (which may live on
 * a different filesystem than the build workspace) plus `docker system df`.
 */
async function dockerStorage({ runDocker = runProcess, statfs } = {}) {
  const result = { available: false, rootDir: null, filesystem: null, df: null, error: null };
  try {
    const info = await runDocker('docker', ['info', '--format', '{{.DockerRootDir}}'], { timeoutMs: 15000 });
    const rootDir = String((info && info.stdout) || '').trim();
    if (rootDir) {
      result.rootDir = rootDir;
      try {
        result.filesystem = await filesystemStats(rootDir, { statfs });
      } catch (err) {
        result.filesystemError = err.message;
      }
    }
    const df = await runDocker('docker', ['system', 'df'], { timeoutMs: 20000 });
    result.df = String((df && df.stdout) || '').trim().split(/\r?\n/).slice(0, 10);
    result.available = true;
  } catch (err) {
    result.error = err.message;
  }
  return result;
}

/**
 * Rough build-space estimate for a deployment. Deliberately conservative: a
 * shallow clone plus node_modules and image contexts for both components.
 */
function estimateBuildSize({ frontend = null, backend = null } = {}) {
  const MB = 1024 * 1024;
  let bytes = 300 * MB; // shallow clone + git metadata + logs
  if (frontend) bytes += 700 * MB; // node_modules + production build + nginx context
  if (backend) bytes += 600 * MB; // node_modules + runtime image context
  return bytes;
}

async function recordHistory(dir, entry) {
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, HISTORY_FILE);
    try {
      const stat = await fs.promises.stat(file);
      if (stat.size > HISTORY_MAX_BYTES) await fs.promises.rename(file, `${file}.1`);
    } catch { /* no history yet */ }
    await fs.promises.appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  } catch { /* history must never fail a deployment */ }
}

async function readHistory(dir, limit = 20) {
  try {
    const text = await fs.promises.readFile(path.join(dir, HISTORY_FILE), 'utf8');
    return text.split(/\r?\n/).filter(Boolean)
      .slice(-limit)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean)
      .reverse();
  } catch {
    return [];
  }
}

/**
 * Remove abandoned per-deployment workspace directories older than the
 * retention window. Active workspaces and freshly-used directories are kept.
 */
async function pruneWorkspaces(dir, { retentionDays = 7, now = Date.now(), onLog = () => {}, keep = [] } = {}) {
  const result = { removed: [], kept: 0, failed: [] };
  const keepSet = new Set((keep || []).map(workspaceKey));
  let entries = [];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return result;
  }
  const cutoff = now - Math.max(1, Number(retentionDays) || 7) * 24 * 60 * 60 * 1000;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (isActive(full) || keepSet.has(workspaceKey(full))) { result.kept += 1; continue; }
    try {
      const stat = await fs.promises.stat(full);
      if (stat.mtimeMs >= cutoff) { result.kept += 1; continue; }
      await fs.promises.rm(full, { recursive: true, force: true });
      result.removed.push(full);
      onLog('system', `[storage] Removed abandoned workspace ${entry.name} (last modified ${new Date(stat.mtimeMs).toISOString()}).`);
    } catch (err) {
      result.failed.push({ path: full, error: err.message });
      onLog('system', `[storage] Could not remove workspace ${entry.name}: ${err.message}`);
    }
  }
  return result;
}

/**
 * Safe Docker cleanup: build cache and dangling (unused) images only.
 * Never containers, never tagged images in use, never volumes.
 */
async function pruneDocker({ runDocker = runProcess, onLog = () => {}, pruneImages = true } = {}) {
  const actions = [];
  try {
    const out = await runDocker('docker', ['builder', 'prune', '-f'], { timeoutMs: 120000 });
    const text = `${(out && out.stdout) || ''}${(out && out.stderr) || ''}`.trim();
    actions.push({ action: 'docker_builder_prune', ok: true, output: text.slice(-300) });
    onLog('system', `[storage] Docker build cache pruned.${text ? ` ${text.split(/\r?\n/).filter(Boolean).slice(-1)[0]}` : ''}`);
  } catch (err) {
    actions.push({ action: 'docker_builder_prune', ok: false, error: err.message });
    onLog('system', `[storage] Docker build cache prune failed: ${err.message}`);
  }
  if (pruneImages) {
    try {
      const out = await runDocker('docker', ['image', 'prune', '-f'], { timeoutMs: 120000 });
      const text = `${(out && out.stdout) || ''}${(out && out.stderr) || ''}`.trim();
      actions.push({ action: 'docker_image_prune', ok: true, output: text.slice(-300) });
      onLog('system', `[storage] Dangling Docker images pruned.${text ? ` ${text.split(/\r?\n/).filter(Boolean).slice(-1)[0]}` : ''}`);
    } catch (err) {
      actions.push({ action: 'docker_image_prune', ok: false, error: err.message });
      onLog('system', `[storage] Docker image prune failed: ${err.message}`);
    }
  }
  return actions;
}

function storageError(kind, message, details = {}) {
  const err = new Error(message);
  err.phase = 'clone';
  err.storageKind = kind;
  err.kind = kind;
  err.cloneKind = kind;
  err.storage = details;
  return err;
}

/**
 * Pre-deployment guard: verify the build filesystem has room, run safe cleanup
 * when it does not, re-check, and fail with a structured storage error when
 * space still is not sufficient. Never deletes active workspaces.
 */
async function ensureSpace({
  dir,
  requiredBytes = 0,
  minFreeBytes = 0,
  retentionDays = 7,
  onLog = () => {},
  statfs,
  runDocker,
  now = Date.now(),
  allowDockerCleanup = true,
} = {}) {
  await fs.promises.mkdir(dir, { recursive: true });
  const needed = Math.max(0, Number(requiredBytes) || 0) + Math.max(0, Number(minFreeBytes) || 0);
  const before = await filesystemStats(dir, { statfs });
  const actions = [];

  const problem = (stats) => {
    if (stats.unsupported) return null;
    if (stats.inodes && stats.inodes.available < MIN_FREE_INODES) return 'inode';
    if (Number(stats.available) < needed) return 'space';
    return null;
  };

  let reason = problem(before);
  if (!reason) {
    onLog('system', `[storage] Build workspace ${before.path}: ${formatBytes(before.available)} available of ${formatBytes(before.total)}${before.inodes ? ` (inodes ${before.inodes.percentUsed}% used)` : ''}.`);
    return { ok: true, before, after: before, actions, recovered: false };
  }

  onLog('system', `[storage] Low storage at ${before.path}: ${formatBytes(before.available)} available, ${formatBytes(needed)} required (${reason}). Starting safe cleanup.`);
  const pruned = await pruneWorkspaces(dir, { retentionDays, now, onLog });
  if (pruned.removed.length) actions.push({ action: 'workspace_prune', ok: true, removed: pruned.removed.length });
  if (allowDockerCleanup) actions.push(...await pruneDocker({ runDocker, onLog }));

  const after = await filesystemStats(dir, { statfs });
  reason = problem(after);
  await recordHistory(dir, {
    type: 'auto_recovery',
    reason: reason || 'recovered',
    availableBefore: before.available,
    availableAfter: after.available,
    requiredBytes: needed,
    actions,
  });

  if (reason === 'inode') {
    throw storageError(
      'INODE_EXHAUSTED',
      `The build filesystem (${after.path}) has run out of inodes (${after.inodes ? `${after.inodes.available} free of ${after.inodes.total}` : 'unknown'}), so new files cannot be created even though bytes may be free. Remove abandoned workspaces or unused Docker layers on this filesystem, then redeploy.`,
      { filesystem: after.path, availableBytes: after.available, requiredBytes: needed, inodes: after.inodes }
    );
  }
  if (reason === 'space') {
    throw storageError(
      'DISK_SPACE_EXHAUSTED',
      `Not enough free disk space in the build workspace (${after.path}): ${formatBytes(after.available)} available, ${formatBytes(needed)} required (workspace ${after.percentUsed}% used). Safe cleanup was attempted but did not free enough. Free space on the worker or set VISABEL_BUILD_DIR to a larger persistent volume, then redeploy.`,
      { filesystem: after.path, availableBytes: after.available, requiredBytes: needed, percentUsed: after.percentUsed, actions }
    );
  }

  onLog('system', `[storage] Recovery succeeded: ${formatBytes(after.available)} available now.`);
  return { ok: true, before, after, actions, recovered: true };
}

/**
 * Snapshot sent in the worker heartbeat so the dashboard can show live storage
 * data. Never includes file contents or secrets.
 */
async function summary(dir, { statfs } = {}) {
  let filesystem = null;
  let error = null;
  try {
    filesystem = await filesystemStats(dir, { statfs });
  } catch (err) {
    error = err.message;
  }
  const history = await readHistory(dir, 5);
  return {
    buildRoot: path.resolve(String(dir || '.')),
    checkedAt: new Date().toISOString(),
    filesystem,
    error,
    activeWorkspaces: activeCount(),
    lastCleanupAt: history.length ? history[0].at : null,
    recentCleanups: history,
  };
}

module.exports = {
  markActive,
  markInactive,
  isActive,
  activeCount,
  formatBytes,
  filesystemStats,
  dockerStorage,
  estimateBuildSize,
  pruneWorkspaces,
  pruneDocker,
  ensureSpace,
  storageError,
  recordHistory,
  readHistory,
  summary,
  HISTORY_FILE,
};
