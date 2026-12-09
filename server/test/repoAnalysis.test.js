const { test } = require('node:test');
const assert = require('node:assert/strict');
const { analyzeRepository, buildTree } = require('../src/services/repoAnalysis');

const MERN_PATHS = [
  { path: 'frontend/package.json', type: 'file' },
  { path: 'frontend/src/App.jsx', type: 'file' },
  { path: 'frontend/index.html', type: 'file' },
  { path: 'frontend/vite.config.js', type: 'file' },
  { path: 'backend/package.json', type: 'file' },
  { path: 'backend/src/index.js', type: 'file' },
  { path: 'backend/server.js', type: 'file' },
  { path: 'README.md', type: 'file' },
];

const MERN_PACKAGE_JSONS = {
  frontend: JSON.stringify({
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    dependencies: { react: '^18.0.0', 'react-dom': '^18.0.0' },
    devDependencies: { vite: '^6.0.0' },
  }),
  backend: JSON.stringify({
    scripts: { start: 'node server.js', dev: 'nodemon server.js' },
    dependencies: { express: '^4.0.0' },
  }),
};

test('detects frontend and backend directories in a classic MERN layout', () => {
  const result = analyzeRepository({ paths: MERN_PATHS, packageJsons: MERN_PACKAGE_JSONS });

  assert.equal(result.suggestions.frontend, 'frontend');
  assert.equal(result.suggestions.backend, 'backend');
  assert.equal(result.suggestions.type, 'monorepo');

  const fe = result.candidates.find((c) => c.path === 'frontend');
  const be = result.candidates.find((c) => c.path === 'backend');
  assert.equal(fe.role, 'frontend');
  assert.equal(fe.framework, 'vite');
  assert.equal(fe.outputDir, 'dist');
  assert.equal(be.role, 'backend');
  assert.equal(be.scripts.start, 'npm start');
  assert.equal(be.scripts.install, 'npm install');
  assert.equal(fe.packageManager, 'npm');
});

test('detects npm workspace configuration at the repository root', () => {
  const paths = [
    ...MERN_PATHS,
    { path: 'package.json', type: 'file' },
    { path: 'apps/web/package.json', type: 'file' },
    { path: 'apps/api/package.json', type: 'file' },
  ];
  const packageJsons = {
    '': JSON.stringify({ private: true, workspaces: ['apps/*'] }),
    'apps/web': JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { react: '^18' }, devDependencies: { vite: '^6' } }),
    'apps/api': JSON.stringify({ scripts: { start: 'node index.js' }, dependencies: { express: '^4' } }),
  };

  const result = analyzeRepository({ paths, packageJsons });

  assert.equal(result.isWorkspace, true);
  assert.equal(result.workspaceManager, 'npm');
  assert.equal(result.workspaceRoot, '.');
  assert.ok(result.warnings.some((w) => /workspace/i.test(w)));
});

test('detects pnpm workspace file', () => {
  const paths = [
    { path: 'pnpm-workspace.yaml', type: 'file' },
    { path: 'packages/ui/package.json', type: 'file' },
  ];
  const packageJsons = {
    'packages/ui': JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { react: '^18' } }),
  };

  const result = analyzeRepository({ paths, packageJsons });
  assert.equal(result.isWorkspace, true);
  assert.equal(result.workspaceManager, 'pnpm');
});

test('handles single-package backend-only repository', () => {
  const paths = [
    { path: 'package.json', type: 'file' },
    { path: 'index.js', type: 'file' },
    { path: 'routes/users.js', type: 'file' },
  ];
  const packageJsons = {
    '': JSON.stringify({ scripts: { start: 'node index.js' }, dependencies: { express: '^4', mongoose: '^8' } }),
  };

  const result = analyzeRepository({ paths, packageJsons });
  assert.equal(result.suggestions.backend, '');
  assert.equal(result.suggestions.frontend, '');
  assert.equal(result.suggestions.type, 'node');
  const root = result.candidates.find((c) => c.path === '.');
  assert.equal(root.role, 'backend');
});

test('detects static site without package.json via index.html', () => {
  const paths = [
    { path: 'index.html', type: 'file' },
    { path: 'assets/app.js', type: 'file' },
    { path: 'styles/main.css', type: 'file' },
  ];

  const result = analyzeRepository({ paths, packageJsons: {} });
  assert.equal(result.suggestions.type, 'static');
  assert.equal(result.candidates[0].role, 'frontend');
  assert.equal(result.candidates[0].framework, 'static');
  assert.equal(result.candidates[0].outputDir, '.');
});

test('does not hardcode folder names — arbitrary app directories are detected', () => {
  const paths = [
    { path: 'apps/web/package.json', type: 'file' },
    { path: 'apps/web/src/main.jsx', type: 'file' },
    { path: 'services/payments/package.json', type: 'file' },
    { path: 'services/payments/index.js', type: 'file' },
  ];
  const packageJsons = {
    'apps/web': JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { react: '^18' }, devDependencies: { vite: '^6' } }),
    'services/payments': JSON.stringify({ scripts: { start: 'node index.js' }, dependencies: { fastify: '^4' } }),
  };

  const result = analyzeRepository({ paths, packageJsons });
  assert.equal(result.suggestions.frontend, 'apps/web');
  assert.equal(result.suggestions.backend, 'services/payments');
});

test('returns honest warnings when nothing is detected', () => {
  const result = analyzeRepository({ paths: [{ path: 'docs/readme.md', type: 'file' }], packageJsons: {} });
  assert.equal(result.candidates.length, 0);
  assert.ok(result.warnings.length > 0);
});

test('buildTree produces a nested directory structure', () => {
  const tree = buildTree(MERN_PATHS);
  const names = tree.map((n) => n.name);
  assert.ok(names.includes('frontend'));
  assert.ok(names.includes('backend'));
  const fe = tree.find((n) => n.name === 'frontend');
  assert.ok(fe.children.some((c) => c.name === 'package.json'));
});
