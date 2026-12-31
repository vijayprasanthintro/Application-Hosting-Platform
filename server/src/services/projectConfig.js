const DEFAULTS = {
  static: {
    frontend: { installCommand: '', buildCommand: '', outputDir: '.', spaFallback: true },
    backend: null,
  },
  react: {
    frontend: { installCommand: 'npm install', buildCommand: 'npm run build', outputDir: 'dist', spaFallback: true },
    backend: null,
  },
  node: {
    frontend: null,
    backend: { installCommand: 'npm install', buildCommand: '', startCommand: 'npm start', port: 3000, healthCheckPath: '/' },
  },
  mern: {
    frontend: { installCommand: 'npm install', buildCommand: 'npm run build', outputDir: 'dist', spaFallback: true },
    backend: { installCommand: 'npm install', buildCommand: '', startCommand: 'npm start', port: 3000, healthCheckPath: '/' },
  },
  monorepo: {
    frontend: { installCommand: 'npm install', buildCommand: 'npm run build', outputDir: 'dist', spaFallback: true },
    backend: { installCommand: 'npm install', buildCommand: '', startCommand: 'npm start', port: 3000, healthCheckPath: '/' },
  },
};

function mergeComponent(defaults, stored) {
  const source = stored || {};
  const out = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (source[key] !== undefined && source[key] !== null && String(source[key]).trim() !== '') {
      out[key] = source[key];
    }
  }
  if (source.enabled !== undefined) out.enabled = Boolean(source.enabled);
  return out;
}

function resolveDeploymentConfig(project) {
  const type = project.type || 'static';
  const defaults = DEFAULTS[type] || DEFAULTS.static;
  const result = { type, framework: project.framework || null, workspaceRoot: (project.workspaceRoot || '').trim(), frontend: null, backend: null };

  if (defaults.frontend) {
    const merged = mergeComponent(defaults.frontend, project.frontend);
    merged.enabled = project.frontend ? project.frontend.enabled !== false : true;
    merged.rootDir = (project.frontend && project.frontend.rootDir) || '';
    result.frontend = merged;
  }
  if (defaults.backend) {
    const merged = mergeComponent(defaults.backend, project.backend);
    merged.enabled = project.backend ? project.backend.enabled !== false : true;
    merged.rootDir = (project.backend && project.backend.rootDir) || '';
    merged.port = Number((project.backend && project.backend.port) || defaults.backend.port);
    merged.healthCheckPath = (project.backend && project.backend.healthCheckPath) || defaults.backend.healthCheckPath;
    merged.authCheckPath=project.backend?.authCheckPath || (result.frontend?.enabled && merged.enabled ? '/api/auth/me' : '');
    result.backend = merged;
  }
  return result;
}

function envScopeAppliesTo(scope, component) {
  return scope === 'both' || scope === component;
}

module.exports = { resolveDeploymentConfig, envScopeAppliesTo };
