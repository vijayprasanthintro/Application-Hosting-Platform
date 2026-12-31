const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const storage = require('../src/services/storage');

const MB = 1024 * 1024;

async function makeRoot() {
  return fs.promises.mkdtemp(path.join(os.tmpdir(), 'visabel-storage-test-'));
}

async function makeDir(root, name, ageDays = 0) {
  const dir = path.join(root, name);
  await fs.promises.mkdir(dir, { recursive: true });
  if (ageDays > 0) {
    const when = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000);
    await fs.promises.utimes(dir, when, when);
  }
  return dir;
}

function fakeStatfs(overrides = {}) {
  const bsize = 4096;
  return async () => ({
    bsize,
    blocks: 1000000,
    bfree: 900000,
    bavail: 800000,
    files: 1000000,
    ffree: 900000,
    ...overrides,
  });
}

function sequenceStatfs(frames) {
  let index = 0;
  return async () => {
    const frame = frames[Math.min(index, frames.length - 1)];
    index += 1;
    return { bsize: 4096, blocks: 1000000, bfree: 0, bavail: 0, files: 1000000, ffree: 900000, ...frame };
  };
}

const noopLog = () => {};
const okDocker = async () => ({ stdout: 'Total reclaimed space: 100MB', stderr: '' });

test('filesystemStats reports real totals, usage and inodes', async () => {
  const stats = await storage.filesystemStats(process.cwd(), {
    statfs: fakeStatfs({ blocks: 1000, bfree: 400, bavail: 300, files: 1000, ffree: 250 }),
  });
  assert.equal(stats.total, 1000 * 4096);
  assert.equal(stats.used, 600 * 4096);
  assert.equal(stats.available, 300 * 4096);
  assert.equal(stats.percentUsed, 60);
  assert.equal(stats.inodes.percentUsed, 75);
});

test('low disk space throws a structured DISK_SPACE_EXHAUSTED error after cleanup', async () => {
  const root = await makeRoot();
  const dockerCalls = [];
  const runDocker = async (cmd, args) => { dockerCalls.push(args.join(' ')); return { stdout: '', stderr: '' }; };
  await assert.rejects(
    () => storage.ensureSpace({
      dir: root,
      requiredBytes: 900 * MB,
      minFreeBytes: 100 * MB,
      statfs: fakeStatfs({ bavail: 10 }), // ~40 KB free
      runDocker,
      onLog: noopLog,
    }),
    (err) => {
      assert.equal(err.storageKind, 'DISK_SPACE_EXHAUSTED');
      assert.equal(err.phase, 'clone');
      assert.ok(err.storage && err.storage.filesystem);
      assert.ok(err.storage.availableBytes < err.storage.requiredBytes);
      return true;
    }
  );
  // Safe cleanup must have been attempted: build cache + dangling images only.
  assert.ok(dockerCalls.some((c) => c === 'builder prune -f'));
  assert.ok(dockerCalls.some((c) => c === 'image prune -f'));
  assert.ok(!dockerCalls.some((c) => c.includes('prune -a')), 'must never prune all images');
  assert.ok(!dockerCalls.some((c) => c.includes('volume')), 'must never touch volumes');
  assert.ok(!dockerCalls.some((c) => c.includes('rm ')), 'must never remove containers');
});

test('successful cleanup frees space and lets the deployment continue', async () => {
  const root = await makeRoot();
  await makeDir(root, 'old-deployment', 30);
  const statfs = sequenceStatfs([{ bavail: 10 }, { bavail: 800000 }]);
  const result = await storage.ensureSpace({
    dir: root,
    requiredBytes: 500 * MB,
    minFreeBytes: 100 * MB,
    statfs,
    runDocker: okDocker,
    onLog: noopLog,
  });
  assert.equal(result.ok, true);
  assert.equal(result.recovered, true);
  assert.ok(result.actions.some((a) => a.action === 'workspace_prune'));
  assert.ok(!fs.existsSync(path.join(root, 'old-deployment')), 'abandoned workspace should be removed');
});

test('active deployment workspaces are never deleted', async () => {
  const root = await makeRoot();
  const active = await makeDir(root, 'active-deployment', 30);
  const stale = await makeDir(root, 'stale-deployment', 30);
  storage.markActive(active);
  try {
    const result = await storage.pruneWorkspaces(root, { retentionDays: 7, onLog: noopLog });
    assert.ok(fs.existsSync(active), 'active workspace must survive pruning');
    assert.ok(!fs.existsSync(stale), 'stale workspace should be pruned');
    assert.ok(result.removed.includes(stale));
    assert.ok(!result.removed.includes(active));
  } finally {
    storage.markInactive(active);
  }
});

test('recent workspaces are kept (crash recovery respects retention)', async () => {
  const root = await makeRoot();
  const recent = await makeDir(root, 'recent-deployment', 0);
  const old = await makeDir(root, 'old-deployment', 10);
  const result = await storage.pruneWorkspaces(root, { retentionDays: 7, onLog: noopLog });
  assert.ok(fs.existsSync(recent));
  assert.ok(!fs.existsSync(old));
  assert.equal(result.removed.length, 1);
});

test('docker cleanup failure is recorded, not silently swallowed', async () => {
  const failDocker = async () => { throw new Error('docker daemon is not running'); };
  const actions = await storage.pruneDocker({ runDocker: failDocker, onLog: noopLog });
  assert.equal(actions.length, 2);
  assert.ok(actions.every((a) => a.ok === false));
  assert.match(actions[0].error, /daemon/);
});

test('docker storage check is honest when docker is unavailable', async () => {
  const result = await storage.dockerStorage({ runDocker: async () => { throw new Error('no docker'); } });
  assert.equal(result.available, false);
  assert.match(result.error, /no docker/);
});

test('docker storage check reports the real Docker root filesystem', async () => {
  const runDocker = async (cmd, args) => {
    if (args[0] === 'info') return { stdout: '/var/lib/docker\n' };
    return { stdout: 'TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE\nImages          5         2         1.2GB     500MB' };
  };
  const result = await storage.dockerStorage({ runDocker, statfs: fakeStatfs() });
  assert.equal(result.available, true);
  assert.equal(result.rootDir, '/var/lib/docker');
  assert.ok(result.filesystem.total > 0);
  assert.ok(Array.isArray(result.df));
});

test('inode exhaustion throws INODE_EXHAUSTED even when bytes are free', async () => {
  const root = await makeRoot();
  await assert.rejects(
    () => storage.ensureSpace({
      dir: root,
      requiredBytes: 1,
      statfs: fakeStatfs({ bavail: 800000, files: 1000000, ffree: 5 }),
      runDocker: okDocker,
      onLog: noopLog,
    }),
    (err) => {
      assert.equal(err.storageKind, 'INODE_EXHAUSTED');
      assert.ok(err.storage.inodes);
      return true;
    }
  );
});

test('workspace summary includes live filesystem data and cleanup history', async () => {
  const root = await makeRoot();
  await storage.recordHistory(root, { type: 'auto_recovery', reason: 'recovered' });
  const summary = await storage.summary(root, { statfs: fakeStatfs() });
  assert.equal(summary.buildRoot, path.resolve(root));
  assert.ok(summary.filesystem.available > 0);
  assert.ok(summary.lastCleanupAt);
  assert.equal(summary.recentCleanups[0].type, 'auto_recovery');
});

test('build size estimate grows with the number of components', () => {
  const frontendOnly = storage.estimateBuildSize({ frontend: {} });
  const full = storage.estimateBuildSize({ frontend: {}, backend: {} });
  assert.ok(full > frontendOnly);
  assert.ok(frontendOnly >= 300 * MB);
});

test('concurrent protection: a marked workspace reports as active', () => {
  const dir = path.join(os.tmpdir(), 'visabel-concurrent-lock');
  assert.equal(storage.isActive(dir), false);
  storage.markActive(dir);
  assert.equal(storage.isActive(dir), true);
  storage.markInactive(dir);
  assert.equal(storage.isActive(dir), false);
});
