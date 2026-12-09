'use strict';

/**
 * Repository structure analysis for the GitHub import flow.
 *
 * Pure, deterministic functions over a flat list of repository paths plus the
 * contents of package.json files. No network access happens here — the GitHub
 * service fetches the data and this module derives candidate application
 * directories, workspace roots and build configuration suggestions.
 */

const FRONTEND_DEPENDENCIES = [
  'react', 'react-dom', 'react-scripts', 'vite', '@vitejs/plugin-react',
  'next', 'nuxt', 'vue', '@vue/cli-service', 'svelte', '@sveltejs/kit',
  'angular', '@angular/core', 'preact', 'solid-js', 'gatsby', 'astro',
  '@remix-run/react', 'remix', '@redwoodjs/web',
];

const BACKEND_DEPENDENCIES = [
  'express', 'fastify', 'koa', 'hapi', '@hapi/hapi', 'nest', '@nestjs/core',
  'restify', 'polka', 'elysia', 'hono', 'connect',
];

const FRONTEND_NAME_HINTS = /^(client|frontend|front-end|web|www|ui|app|apps\/web|apps\/frontend|packages\/web|packages\/client|site|landing|dashboard)$/i;
const BACKEND_NAME_HINTS = /^(server|backend|back-end|api|apps\/api|apps\/server|packages\/api|packages\/server|service|services)$/i;

const IGNORED_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.output',
  'coverage', '.cache', 'vendor', 'target', 'bin', 'obj', '__pycache__',
]);

const MAX_CANDIDATES = 24;

function normalizePath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function parentDir(path) {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

function baseName(path) {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? path : path.slice(idx + 1);
}

function isIgnoredSegment(segment) {
  return IGNORED_DIRS.has(segment) || segment.startsWith('.') && segment !== '.';
}

function pathSegments(path) {
  return normalizePath(path).split('/').filter(Boolean);
}

/**
 * Build a navigable directory tree from a flat path list.
 * Returns nested nodes: { name, path, type: 'dir'|'file', children? }
 */
function buildTree(paths, { maxDepth = 6 } = {}) {
  const root = { name: '', path: '', type: 'dir', children: new Map() };
  const dirs = new Map([['', root]]);

  const sorted = [...paths].sort();
  for (const entry of sorted) {
    const path = normalizePath(entry.path || entry);
    if (!path) continue;
    const isDir = entry.type === 'dir' || (typeof entry === 'object' && entry.type === 'dir');
    const segments = pathSegments(path);
    let parent = root;
    let currentPath = '';

    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i];
      if (isIgnoredSegment(segment)) break;
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      const isLast = i === segments.length - 1;
      const nodeType = isLast && !isDir ? 'file' : 'dir';

      if (!parent.children.has(segment)) {
        const node = { name: segment, path: currentPath, type: nodeType, children: nodeType === 'dir' ? new Map() : undefined };
        parent.children.set(segment, node);
        if (nodeType === 'dir' && !dirs.has(currentPath)) dirs.set(currentPath, node);
      } else {
        const existing = parent.children.get(segment);
        if (isLast && !isDir) existing.type = 'file';
      }
      if (isLast) break;
      const child = parent.children.get(segment);
      if (!child || child.type !== 'dir') break;
      parent = child;
    }
  }

  function toNested(node, depth) {
    if (depth > maxDepth || !node.children || node.children.size === 0) {
      return { name: node.name, path: node.path, type: node.type, children: [] };
    }
    const children = [...node.children.values()]
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1))
      .map((child) => toNested(child, depth + 1));
    return { name: node.name, path: node.path, type: node.type, children };
  }

  return toNested(root, 0).children;
}

function parsePackageJson(content) {
  if (!content || typeof content !== 'string') return null;
  try {
    const data = JSON.parse(content);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

function dependencyNames(pkg) {
  const names = new Set();
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = pkg && pkg[section];
    if (deps && typeof deps === 'object') {
      for (const name of Object.keys(deps)) names.add(name);
    }
  }
  return names;
}

function hasAnyDependency(pkg, list) {
  const names = dependencyNames(pkg);
  return list.some((dep) => names.has(dep) || [...names].some((n) => n === dep || n.startsWith(`${dep}/`) || dep.startsWith(`${n}/`)));
}

function detectFramework(pkg, dirName) {
  const deps = dependencyNames(pkg);
  const scripts = (pkg && pkg.scripts) || {};
  if (deps.has('vite') || deps.has('@vitejs/plugin-react')) return 'vite';
  if (deps.has('react-scripts')) return 'create-react-app';
  if (deps.has('next')) return 'nextjs';
  if (deps.has('@angular/core')) return 'angular';
  if (deps.has('nuxt') || deps.has('vue') || deps.has('@vue/cli-service')) return 'vue';
  if (deps.has('svelte') || deps.has('@sveltejs/kit')) return 'svelte';
  if (deps.has('gatsby')) return 'gatsby';
  if (deps.has('@remix-run/react') || deps.has('remix')) return 'remix';
  if (deps.has('astro')) return 'astro';
  if (/vite/i.test(String(scripts.build || ''))) return 'vite';
  if (/next build/i.test(String(scripts.build || ''))) return 'nextjs';
  if (/react-scripts build/i.test(String(scripts.build || ''))) return 'create-react-app';
  return '';
}

function guessFrontendOutput(framework, pkg) {
  const scripts = (pkg && pkg.scripts) || {};
  const build = String(scripts.build || '');
  if (/vite/.test(build)) return 'dist';
  if (/react-scripts/.test(build)) return 'build';
  if (framework === 'vite') return 'dist';
  if (framework === 'create-react-app') return 'build';
  if (framework === 'nextjs') return '.next';
  return 'dist';
}

function guessBackendPort(pkg) {
  const scripts = (pkg && pkg.scripts) || {};
  const text = JSON.stringify({ scripts, dependencies: pkg && pkg.dependencies });
  const portMatch = text.match(/\b(?:PORT|port)\b[^\d]{0,20}(\d{4,5})/);
  if (portMatch) return Number(portMatch[1]);
  return 3000;
}

function workspaceInfo(pkgJsonFiles, allPaths) {
  const rootPkg = parsePackageJson(pkgJsonFiles.get('') || pkgJsonFiles.get('.'));
  const info = { isWorkspace: false, manager: null, root: '' };

  const hasPnpmWorkspace = allPaths.some((p) => normalizePath(p.path || p) === 'pnpm-workspace.yaml');
  const hasYarnWorkspaces = rootPkg && rootPkg.workspaces;
  const hasNpmWorkspaces = rootPkg && Array.isArray(rootPkg.workspaces);
  const hasNpmWorkspacesObj = rootPkg && rootPkg.workspaces && typeof rootPkg.workspaces === 'object' && Array.isArray(rootPkg.workspaces.packages);

  if (hasPnpmWorkspace || hasYarnWorkspaces || hasNpmWorkspaces || hasNpmWorkspacesObj) {
    info.isWorkspace = true;
    if (hasPnpmWorkspace) info.manager = 'pnpm';
    else if (rootPkg.packageManager && String(rootPkg.packageManager).startsWith('pnpm')) info.manager = 'pnpm';
    else if (rootPkg.packageManager && String(rootPkg.packageManager).startsWith('yarn')) info.manager = 'yarn';
    else info.manager = 'npm';
    info.root = '';
  }
  return info;
}

function detectPackageManager(pkg, dirPath, workspace, lockfiles = {}) {
  const pm = pkg && pkg.packageManager ? String(pkg.packageManager).split('@')[0] : null;
  if (workspace && workspace.manager) return workspace.manager;
  if (pm === 'pnpm' || pm === 'yarn' || pm === 'npm' || pm === 'bun') return pm;
  const dir = normalizePath(dirPath);
  const has = (name) => Boolean(lockfiles[dir] && lockfiles[dir].includes(name)) || Boolean(lockfiles[''] && lockfiles[''].includes(name));
  if (has('pnpm-lock.yaml')) return 'pnpm';
  if (has('yarn.lock')) return 'yarn';
  if (has('bun.lockb') || has('bun.lock')) return 'bun';
  if (has('package-lock.json')) return 'npm';
  return 'npm';
}

function installCommandFor(manager, lockfileNames = []) {
  if (manager === 'pnpm') return lockfileNames.includes('pnpm-lock.yaml') ? 'pnpm install --frozen-lockfile' : 'pnpm install';
  if (manager === 'yarn') return lockfileNames.includes('yarn.lock') ? 'yarn install --frozen-lockfile' : 'yarn install';
  if (manager === 'bun') return 'bun install';
  return lockfileNames.includes('package-lock.json') ? 'npm ci' : 'npm install';
}

function runCommandFor(manager, script) {
  if (manager === 'pnpm') return `pnpm run ${script}`;
  if (manager === 'yarn') return `yarn ${script}`;
  if (manager === 'bun') return `bun run ${script}`;
  return `npm run ${script}`;
}

function startCommandFor(manager, pkg) {
  const scripts = (pkg && pkg.scripts) || {};
  if (scripts.start) return manager === 'npm' ? 'npm start' : (manager === 'yarn' ? 'yarn start' : `${manager} run start`);
  if (scripts.dev) return runCommandFor(manager, 'dev');
  return manager === 'npm' ? 'npm start' : `${manager} run start`;
}

function classifyDirectory(dirPath, pkg, { hasIndexHtml, workspace, lockfiles = {} }) {
  const dirName = baseName(dirPath) || '(root)';
  const deps = dependencyNames(pkg);
  const scripts = (pkg && pkg.scripts) || {};
  const reasons = [];
  const score = { frontend: 0, backend: 0, fullstack: 0 };

  if (hasAnyDependency(pkg, FRONTEND_DEPENDENCIES)) { score.frontend += 3; reasons.push('frontend dependencies'); }
  if (hasAnyDependency(pkg, BACKEND_DEPENDENCIES)) { score.backend += 3; reasons.push('backend dependencies'); }
  if (hasIndexHtml) { score.frontend += 2; reasons.push('index.html present'); }
  if (FRONTEND_NAME_HINTS.test(dirPath) || FRONTEND_NAME_HINTS.test(dirName)) { score.frontend += 2; reasons.push('directory name suggests frontend'); }
  if (BACKEND_NAME_HINTS.test(dirPath) || BACKEND_NAME_HINTS.test(dirName)) { score.backend += 2; reasons.push('directory name suggests backend'); }
  if (scripts.start && /node|server|api/.test(String(scripts.start))) score.backend += 1;
  if (scripts.dev && /vite|react-scripts|next dev/.test(String(scripts.dev))) score.frontend += 1;

  const framework = detectFramework(pkg, dirName);
  if (framework) reasons.push(`framework: ${framework}`);

  let role = 'unknown';
  if (score.frontend > 0 && score.backend > 0) role = 'fullstack';
  else if (score.frontend > score.backend) role = 'frontend';
  else if (score.backend > score.frontend) role = 'backend';
  else if (score.frontend > 0) role = 'frontend';
  else if (score.backend > 0) role = 'backend';

  const manager = detectPackageManager(pkg, dirPath, workspace, lockfiles);
  const dirLockfiles = lockfiles[normalizePath(dirPath)] || lockfiles[''] || [];
  const installCommand = installCommandFor(manager, dirLockfiles);
  const buildCommand = scripts.build ? runCommandFor(manager, 'build') : '';
  const startCommand = scripts.start ? startCommandFor(manager, pkg) : (scripts.dev ? runCommandFor(manager, 'dev') : '');

  return {
    path: dirPath || '.',
    name: dirName,
    role,
    confidence: Math.min(95, 40 + score.frontend * 8 + score.backend * 8),
    framework,
    packageManager: manager,
    reasons,
    scripts: {
      install: installCommand,
      build: buildCommand,
      start: startCommand,
      dev: scripts.dev ? runCommandFor(manager, 'dev') : '',
    },
    outputDir: role === 'frontend' || role === 'fullstack' ? guessFrontendOutput(framework, pkg) : '',
    port: role === 'backend' || role === 'fullstack' ? guessBackendPort(pkg) : null,
    healthCheckPath: '/',
    hasPackageJson: true,
  };
}

/**
 * Analyze a repository snapshot.
 */
function analyzeRepository({ paths = [], packageJsons = {} } = {}) {
  const pkgMap = packageJsons instanceof Map ? packageJsons : new Map(Object.entries(packageJsons || {}));
  const normalizedPaths = (paths || []).map((entry) => (typeof entry === 'string' ? { path: entry, type: 'file' } : entry));

  const filePaths = normalizedPaths
    .filter((e) => e.type !== 'dir')
    .map((e) => normalizePath(e.path))
    .filter(Boolean);

  const lockfileNames = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock']);
  const lockfiles = {};
  for (const p of filePaths) {
    const name = baseName(p);
    if (!lockfileNames.has(name)) continue;
    const dir = parentDir(p);
    lockfiles[dir] = [...(lockfiles[dir] || []), name];
  }

  const dirsWithPackageJson = [...pkgMap.keys()].map(normalizePath);
  const indexHtmlDirs = new Set(
    filePaths.filter((p) => /(^|\/)index\.html$/i.test(p)).map((p) => parentDir(p))
  );

  const workspace = workspaceInfo(pkgMap, normalizedPaths);

  const candidateDirs = new Set(dirsWithPackageJson);
  for (const dir of indexHtmlDirs) {
    if (![...candidateDirs].some((d) => d === dir || d.startsWith(`${dir}/`))) {
      candidateDirs.add(dir);
    }
  }
  if (pkgMap.has('') || pkgMap.has('.') || indexHtmlDirs.has('')) candidateDirs.add('');

  const candidates = [];
  for (const dir of candidateDirs) {
    if (isIgnoredSegment(baseName(dir)) && dir !== '') continue;
    const pkgContent = pkgMap.get(dir) || pkgMap.get(dir === '.' ? '' : dir);
    const pkg = pkgContent ? parsePackageJson(pkgContent) : null;
    const hasPkg = Boolean(pkg);
    const hasIndex = indexHtmlDirs.has(dir) || indexHtmlDirs.has(dir === '.' ? '' : dir);

    if (!hasPkg && !hasIndex) continue;

    let candidate;
    if (hasPkg) {
      candidate = classifyDirectory(dir, pkg, { hasIndexHtml: hasIndex, workspace, lockfiles });
    } else {
      candidate = {
        path: dir || '.',
        name: baseName(dir) || '(root)',
        role: 'frontend',
        confidence: 55,
        framework: 'static',
        packageManager: null,
        reasons: ['static site (index.html, no package.json)'],
        scripts: { install: '', build: '', start: '', dev: '' },
        outputDir: '.',
        port: null,
        healthCheckPath: '/',
        hasPackageJson: false,
      };
    }
    candidates.push(candidate);
    if (candidates.length >= MAX_CANDIDATES) break;
  }

  candidates.sort((a, b) => b.confidence - a.confidence || a.path.localeCompare(b.path));

  const frontendCandidate = candidates.find((c) => c.role === 'frontend' || c.role === 'fullstack') || null;
  const backendCandidate = candidates.find((c) => c.role === 'backend' || c.role === 'fullstack') || null;
  const toRootRelative = (p) => (p === '.' ? '' : p);

  const warnings = [];
  if (workspace.isWorkspace) {
    warnings.push(`Repository uses ${workspace.manager || 'npm'} workspaces rooted at the repository root. Install dependencies from the workspace root, not inside component folders.`);
  }
  if (candidates.length === 0) {
    warnings.push('No package.json or index.html was detected. The repository structure may need manual configuration.');
  }
  if (frontendCandidate && backendCandidate && frontendCandidate.path === backendCandidate.path) {
    warnings.push('Frontend and backend appear to share the same directory. Confirm the component split before deploying.');
  }

  const type = frontendCandidate && backendCandidate
    ? 'monorepo'
    : backendCandidate
      ? 'node'
      : frontendCandidate
        ? (frontendCandidate.framework === 'static' ? 'static' : 'react')
        : 'static';

  return {
    workspaceRoot: workspace.isWorkspace ? '.' : '',
    workspaceManager: workspace.manager,
    isWorkspace: workspace.isWorkspace,
    candidates,
    suggestions: {
      frontend: frontendCandidate ? toRootRelative(frontendCandidate.path) : '',
      backend: backendCandidate ? toRootRelative(backendCandidate.path) : '',
      type,
    },
    warnings,
  };
}

function detectEnvVars({ paths = [], fileContents = {} } = {}) {
  const found = new Map();
  const add = (name, meta = {}) => {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(name) || name.length > 128) return;
    const prev = found.get(name) || { name, required: false, scope: 'backend', source: null, buildTime: false, runtime: true, defaultValue: null };
    found.set(name, {
      ...prev,
      ...meta,
      name,
      source: prev.source || meta.source || null,
      required: Boolean(prev.required || meta.required),
      buildTime: Boolean(prev.buildTime || meta.buildTime),
      runtime: meta.runtime === false ? prev.runtime : true,
    });
  };

  const scopeFor = (name, filePath = '') => {
    if (/^(VITE_|REACT_APP_|NEXT_PUBLIC_|VUE_APP_)/.test(name)) return 'frontend';
    if (/client|frontend|web|ui/i.test(filePath)) return 'frontend';
    return 'backend';
  };

  for (const [filePath, content] of Object.entries(fileContents || {})) {
    const text = String(content || '');
    const lower = filePath.toLowerCase();

    if (/\.env(\.|$)/.test(lower) || lower.endsWith('docker-compose.yml') || lower.endsWith('docker-compose.yaml')) {
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
        if (!m) continue;
        const [, name, rawValue] = m;
        const value = rawValue.trim();
        const required = value === '' || /replace|changeme|your_|example|todo|required/i.test(value);
        add(name, { required, scope: scopeFor(name, filePath), source: filePath, defaultValue: value && !required ? value.slice(0, 200) : null, runtime: true, buildTime: scopeFor(name, filePath) === 'frontend' });
      }
    }

    const processEnvRe = /process\.env\.([A-Z_][A-Z0-9_]*)|process\.env\[['"]([A-Z_][A-Z0-9_]*)['"]\]/g;
    let m;
    while ((m = processEnvRe.exec(text))) {
      const name = m[1] || m[2];
      add(name, { scope: scopeFor(name, filePath), source: filePath, runtime: true });
    }
    const importMetaRe = /import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g;
    while ((m = importMetaRe.exec(text))) {
      add(m[1], { scope: 'frontend', source: filePath, buildTime: true, runtime: false });
    }
  }

  return [...found.values()].sort((a, b) => {
    if (a.required !== b.required) return a.required ? -1 : 1;
    if (a.scope !== b.scope) return a.scope.localeCompare(b.scope);
    return a.name.localeCompare(b.name);
  });
}

module.exports = {
  analyzeRepository,
  buildTree,
  parsePackageJson,
  classifyDirectory,
  detectEnvVars,
  FRONTEND_DEPENDENCIES,
  BACKEND_DEPENDENCIES,
};
