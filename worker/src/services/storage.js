// Storage checks never authorize removal. Only a verified workspace owner may clean up.
const fs = require('fs');
const path = require('path');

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
async function dockerStorage({ runDocker, statfs } = {}) {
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

async function pruneWorkspaces(dir) { return {removed:[],kept:(await fs.promises.readdir(dir)).length}; }
async function pruneDocker() { return [{ok:false,error:'Shared cleanup disabled.'}]; }

function storageError(kind, message, details = {}) {
  const err = new Error(message);
  err.phase = 'clone';
  err.storageKind = kind;
  err.kind = kind;
  err.cloneKind = kind;
  err.storage = details;
  return err;
}

async function ensureSpace({
  dir,
  requiredBytes = 0,
  minFreeBytes = 0,
  onLog = () => {},
  statfs,
} = {}) {
  await fs.promises.mkdir(dir, { recursive: true });
  const needed = Math.max(0, Number(requiredBytes) || 0) + Math.max(0, Number(minFreeBytes) || 0);
  const before = await filesystemStats(dir, { statfs });
  const actions = [];

  const problem = (stats) => {
    if (stats.unsupported) throw Error('Storage telemetry unavailable.');
    if (stats.inodes && stats.inodes.available < MIN_FREE_INODES) return 'inode';
    if (Number(stats.available) < needed) return 'space';
    return null;
  };

  let reason = problem(before);
  if (!reason) {
    onLog('system', `[storage] Build workspace ${before.path}: ${formatBytes(before.available)} available of ${formatBytes(before.total)}${before.inodes ? ` (inodes ${before.inodes.percentUsed}% used)` : ''}.`);
    return { ok: true, before, after: before, actions, recovered: false };
  }

  onLog('system', `[storage] Low storage at ${before.path}: ${formatBytes(before.available)} available, ${formatBytes(needed)} required (${reason}). Rechecking available space.`);
  const after = await filesystemStats(dir, { statfs });
  reason = problem(after);
  await recordHistory(dir, {
    type: 'storage_check',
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
      `Not enough free disk space in the build workspace (${after.path}): ${formatBytes(after.available)} available, ${formatBytes(needed)} required (workspace ${after.percentUsed}% used). Check the dedicated storage quota.`,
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
