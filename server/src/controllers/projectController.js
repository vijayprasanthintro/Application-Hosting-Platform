const Project = require('../models/Project');
const Deployment = require('../models/Deployment');
const DeploymentLog = require('../models/DeploymentLog');
const Job = require('../models/Job');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const envCipher = require('../services/envCipher');
const activityService = require('../services/activityService');
const { resolveDeploymentConfig } = require('../services/projectConfig');
const {
  assertFields, isEnvName, normalizeRepoUrl, isRelativePath, isCommand, isPort,
} = require('../utils/validators');
const { PROJECT_TYPES, ENV_SCOPES } = require('../config/constants');

const DEFAULT_FRONTEND_BY_TYPE = { static: true, react: true, mern: true, monorepo: true, node: false };
const DEFAULT_BACKEND_BY_TYPE = { static: false, react: false, node: true, mern: true, monorepo: true };

function serializeEnv(project) {
  return (project.env || []).map((entry) => {
    const isPublic = /(_|^)(VITE|REACT_APP|NEXT_PUBLIC|VUE_APP)_/.test(entry.name) || entry.name.startsWith('VITE_') || entry.name.startsWith('REACT_APP_');
    return {
      id: String(entry._id),
      name: entry.name,
      scope: entry.scope,
      isSecret: entry.isSecret,
      value: entry.isSecret ? null : envCipher.tryDecrypt(entry.valueCipher),
      valueMasked: entry.isSecret ? '••••••••' : null,
      bundledWarning: isPublic ? 'Variables exposed to frontend code are bundled into public JavaScript and are visible to every visitor.' : null,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  });
}

function toClientFull(project) {
  const base = project.toClient();
  base.env = serializeEnv(project);
  return base;
}

function validateComponent(component, label, errors) {
  if (!component) return;
  if (component.rootDir !== undefined && component.rootDir !== '' && !isRelativePath(component.rootDir)) {
    errors.push({ field: `${label}.rootDir`, message: 'Root directory must be a relative path inside the repository (no "..", no leading "/").' });
  }
  for (const key of ['installCommand', 'buildCommand', 'startCommand']) {
    if (component[key] !== undefined && component[key] !== '' && !isCommand(component[key])) {
      errors.push({ field: `${label}.${key}`, message: `${key} must be a single-line command (max 500 characters).` });
    }
  }
  if (component.outputDir !== undefined && component.outputDir !== '' && !isRelativePath(component.outputDir)) {
    errors.push({ field: `${label}.outputDir`, message: 'Output directory must be a relative path inside the repository.' });
  }
  for (const field of ['healthCheckPath','authCheckPath']) {
    const route=component[field];
    if(route && (typeof route!=='string' || !/^\/(?!\/)[a-zA-Z0-9_./~-]{0,180}$/.test(route) ||
        route.split('/').some(part=>['.','..'].includes(part)) || (field==='authCheckPath' && !route.startsWith('/api/'))))
      errors.push({field:label+'.'+field,message:'Use a local route without a query. Protected paths must start with /api/.'});
  }
  if (component.port !== undefined && component.port !== '' && component.port !== null && !isPort(component.port)) {
    errors.push({ field: `${label}.port`, message: 'Port must be between 1 and 65535.' });
  }
}

function buildComponentInput(source, { withBuild = true, withStart = false, withOutput = false, withHealth = false, withPort = false } = {}) {
  if (!source || typeof source !== 'object') return undefined;
  const out = {};
  if (source.enabled !== undefined) out.enabled = Boolean(source.enabled);
  if (source.rootDir !== undefined) out.rootDir = String(source.rootDir || '').trim();
  if (source.installCommand !== undefined) out.installCommand = String(source.installCommand || '').trim();
  if (withBuild && source.buildCommand !== undefined) out.buildCommand = String(source.buildCommand || '').trim();
  if (withOutput && source.outputDir !== undefined) out.outputDir = String(source.outputDir || '').trim();
  if (source.spaFallback !== undefined) out.spaFallback = Boolean(source.spaFallback);
  if (withStart && source.startCommand !== undefined) out.startCommand = String(source.startCommand || '').trim();
  if (withHealth && source.authCheckPath!==undefined)out.authCheckPath=String(source.authCheckPath || '').trim();
  if (withHealth && source.healthCheckPath !== undefined) out.healthCheckPath = String(source.healthCheckPath || '').trim();
  if (withPort && source.port !== undefined && source.port !== '' && source.port !== null) out.port = Number(source.port);
  return out;
}

const listProjects = asyncHandler(async (req, res) => {
  const filter = { userId: req.user._id };
  if (req.query.type && PROJECT_TYPES.includes(req.query.type)) filter.type = req.query.type;
  if (req.query.q) filter.name = { $regex: String(req.query.q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };

  const projects = await Project.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
  const ids = projects.map((p) => p._id);
  const latest = ids.length ? await Deployment.find({ projectId: { $in: ids } }).sort({ createdAt: -1 }).limit(200).lean() : [];
  const latestByProject = new Map();
  for (const d of latest) {
    const key = String(d.projectId);
    if (!latestByProject.has(key)) latestByProject.set(key, d);
  }

  const client = projects.map((p) => {
    const doc = Project.hydrate(p);
    const out = toClientFull(doc);
    const last = latestByProject.get(String(p._id));
    out.lastDeployment = last ? {
      id: String(last._id), status: last.status, simulated: last.simulated,
      createdAt: last.createdAt, url: Deployment.hydrate(last).toClient().url, publicVerified:Deployment.hydrate(last).toClient().publicVerified, logsAvailable: last.logsAvailable,
    } : null;
    return out;
  });
  res.json({ projects: client });
});

const createProject = asyncHandler(async (req, res) => {
  const data = assertFields(req.body, {
    name: { required: true, type: 'string', min: 2, max: 60 },
    description: { type: 'string', max: 500, default: '' },
    type: { required: true, type: 'enum', values: PROJECT_TYPES },
    framework: { type: 'string', max: 60, default: '' },
    repoUrl: { type: 'string', max: 300, default: '' },
    branch: { type: 'string', max: 200, default: 'main' },
  });

  const errors = [];
  let repoUrl = '';
  if (data.repoUrl) {
    repoUrl = normalizeRepoUrl(data.repoUrl);
    if (!repoUrl) errors.push({ field: 'repoUrl', message: 'Repository URL must look like https://github.com/owner/repo.' });
  }
  const workspaceRoot = req.body.workspaceRoot === undefined ? '' : String(req.body.workspaceRoot || '').trim();
  if (workspaceRoot && workspaceRoot !== '.' && !isRelativePath(workspaceRoot)) {
    errors.push({ field: 'workspaceRoot', message: 'Workspace root must be a relative path inside the repository ("." for repository root or empty for component directory).' });
  }
  validateComponent(req.body.frontend, 'frontend', errors);
  validateComponent(req.body.backend, 'backend', errors);
  if (errors.length) throw ApiError.badRequest('Validation failed.', errors);

  const duplicate = await Project.findOne({ userId: req.user._id, name: data.name });
  if (duplicate) throw ApiError.conflict('You already have a project with this name.', 'PROJECT_NAME_TAKEN');

  const project = await Project.create({
    userId: req.user._id,
    name: data.name,
    description: data.description,
    type: data.type,
    framework: data.framework,
    repoUrl,
    branch: data.branch || 'main',
    workspaceRoot,
    frontend: { enabled: DEFAULT_FRONTEND_BY_TYPE[data.type], ...(buildComponentInput(req.body.frontend, { withBuild: true, withOutput: true }) || {}) },
    backend: { enabled: DEFAULT_BACKEND_BY_TYPE[data.type], ...(buildComponentInput(req.body.backend, { withStart: true, withHealth: true, withPort: true }) || {}) },
  });

  await activityService.record(req.user._id, 'project.created', `Created project "${project.name}" (${project.type}).`, { projectId: String(project._id) });
  res.status(201).json({ project: toClientFull(project) });
});

const getProject = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');
  const deployments = await Deployment.find({ projectId: project._id }).sort({ createdAt: -1 }).limit(10).lean();
  res.json({
    project: toClientFull(project),
    resolvedConfig: resolveDeploymentConfig(project),
    deployments: deployments.map((d) => Deployment.hydrate(d).toClient()),
  });
});

const updateProject = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');

  const body = req.body || {};
  const errors = [];
  const updates = {};
  if (body.name !== undefined) {
    const parsed = assertFields({ name: body.name }, { name: { required: true, type: 'string', min: 2, max: 60 } });
    const duplicate = await Project.findOne({ userId: req.user._id, name: parsed.name, _id: { $ne: project._id } });
    if (duplicate) errors.push({ field: 'name', message: 'You already have a project with this name.' });
    updates.name = parsed.name;
  }
  if (body.description !== undefined) updates.description = String(body.description || '').slice(0, 500);
  if (body.framework !== undefined) updates.framework = String(body.framework || '').slice(0, 60);
  if (body.branch !== undefined) {
    const branch = String(body.branch || '').trim();
    if (!branch || branch.length > 200) errors.push({ field: 'branch', message: 'Branch name is required and must be under 200 characters.' });
    else updates.branch = branch;
  }
  if (body.repoUrl !== undefined) {
    const raw = String(body.repoUrl || '').trim();
    if (!raw) updates.repoUrl = '';
    else {
      const normalized = normalizeRepoUrl(raw);
      if (!normalized) errors.push({ field: 'repoUrl', message: 'Repository URL must look like https://github.com/owner/repo.' });
      else updates.repoUrl = normalized;
    }
  }
  if (body.type !== undefined) {
    if (!PROJECT_TYPES.includes(body.type)) errors.push({ field: 'type', message: `Type must be one of: ${PROJECT_TYPES.join(', ')}.` });
    else updates.type = body.type;
  }
  if (body.workspaceRoot !== undefined) {
    const wr = String(body.workspaceRoot || '').trim();
    if (wr && wr !== '.' && !isRelativePath(wr)) errors.push({ field: 'workspaceRoot', message: 'Workspace root must be a relative path inside the repository ("." for repository root or empty for component directory).' });
    else updates.workspaceRoot = wr;
  }

  validateComponent(body.frontend, 'frontend', errors);
  validateComponent(body.backend, 'backend', errors);
  if (errors.length) throw ApiError.badRequest('Validation failed.', errors);

  const frontendInput = buildComponentInput(body.frontend, { withBuild: true, withOutput: true });
  const backendInput = buildComponentInput(body.backend, { withStart: true, withHealth: true, withPort: true });
  if (frontendInput) project.frontend = { ...(project.frontend?.toObject?.() || project.frontend || {}), ...frontendInput };
  if (backendInput) project.backend = { ...(project.backend?.toObject?.() || project.backend || {}), ...backendInput };
  Object.assign(project, updates);
  await project.save();
  await activityService.record(req.user._id, 'project.updated', `Updated project "${project.name}".`, { projectId: String(project._id) });
  res.json({ project: toClientFull(project), resolvedConfig: resolveDeploymentConfig(project) });
});

const deleteProject = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');
  if(await Deployment.exists({projectId:project._id,$or:[
    {status:{$in:['queued','building','deploying']}},{activeLease:{$ne:null}},{pendingAction:{$ne:null}},
    {simulated:false,containerRef:{$ne:null}},{simulated:false,components:{$ne:null}}
  ]}))throw ApiError.conflict('Retain the project until its jobs and owned resources are reconciled.');
  const deployments = await Deployment.find({ projectId: project._id }).select('_id').lean();
  const deploymentIds = deployments.map((d) => d._id);
  if (deploymentIds.length) await DeploymentLog.deleteMany({ deploymentId: { $in: deploymentIds } });
  await Job.deleteMany({ projectId: project._id });
  await Deployment.deleteMany({ projectId: project._id });
  await Project.deleteOne({ _id: project._id });
  await activityService.record(req.user._id, 'project.deleted', `Deleted project "${project.name}".`, { name: project.name });
  res.json({ ok: true });
});

const addEnvVar = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');
  const data = assertFields(req.body, {
    name: { required: true, type: 'string', min: 1, max: 128 },
    value: { required: true, type: 'string', min: 1, max: 10000, trim: false },
    scope: { type: 'enum', values: ENV_SCOPES, default: project.frontend?.enabled && project.backend?.enabled ? 'both' : (project.backend?.enabled ? 'backend' : 'frontend') },
    isSecret: { type: 'boolean', default: true },
  });
  if (!isEnvName(data.name)) {
    throw ApiError.badRequest('Invalid variable name.', [{ field: 'name', message: 'Use letters, digits and underscores; must not start with a digit.' }]);
  }
  const existing = (project.env || []).find((v) => v.name === data.name && v.scope === data.scope);
  if (existing) throw ApiError.conflict(`A variable named ${data.name} already exists for this scope.`, 'ENV_EXISTS');
  project.env.push({ name: data.name, valueCipher: envCipher.encrypt(data.value), scope: data.scope, isSecret: data.isSecret });
  await project.save();
  await activityService.record(req.user._id, 'env.updated', `Added environment variable ${data.name} to "${project.name}".`, { projectId: String(project._id) });
  res.status(201).json({ env: serializeEnv(project), envCount: project.env.length });
});

const updateEnvVar = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');
  const entry = project.env.id(req.params.envId);
  if (!entry) throw ApiError.notFound('Environment variable not found.');
  const body = req.body || {};
  if (body.value !== undefined && body.value !== null && body.value !== '') {
    if (String(body.value).length > 10000) throw ApiError.badRequest('Value is too long.');
    entry.valueCipher = envCipher.encrypt(String(body.value));
  }
  if (body.scope !== undefined) {
    if (!ENV_SCOPES.includes(body.scope)) throw ApiError.badRequest('Invalid scope.');
    entry.scope = body.scope;
  }
  if (body.isSecret !== undefined) entry.isSecret = Boolean(body.isSecret);
  await project.save();
  res.json({ env: serializeEnv(project) });
});

const deleteEnvVar = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');
  const entry = project.env.id(req.params.envId);
  if (!entry) throw ApiError.notFound('Environment variable not found.');
  const name = entry.name;
  entry.deleteOne();
  await project.save();
  await activityService.record(req.user._id, 'env.updated', `Removed environment variable ${name} from "${project.name}".`, { projectId: String(project._id) });
  res.json({ env: serializeEnv(project) });
});

const bulkUpsertEnvVars = asyncHandler(async (req, res) => {
  const project = await Project.findOne({ _id: req.params.projectId, userId: req.user._id });
  if (!project) throw ApiError.notFound('Project not found.');

  const body = req.body || {};
  const variables = body.variables;
  if (!Array.isArray(variables) || variables.length === 0) {
    throw ApiError.badRequest('variables must be a non-empty array.', [{ field: 'variables', message: 'Provide at least one variable.' }]);
  }
  if (variables.length > 200) {
    throw ApiError.badRequest('Too many variables in one request (max 200).');
  }
  const defaultScope = ENV_SCOPES.includes(body.defaultScope) ? body.defaultScope : 'both';
  const defaultSecret = body.isSecret === undefined ? true : Boolean(body.isSecret);

  const errors = [];
  const normalized = new Map(); // key = `${name}::${scope}`
  variables.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') {
      errors.push({ index, name: null, message: 'Entry must be an object with name and value.' });
      return;
    }
    const name = String(entry.name || '').trim();
    const value = entry.value === undefined || entry.value === null ? '' : String(entry.value);
    const scope = entry.scope === undefined ? defaultScope : entry.scope;
    const isSecret = entry.isSecret === undefined ? defaultSecret : Boolean(entry.isSecret);
    if (!isEnvName(name)) {
      errors.push({ index, name, message: 'Invalid variable name. Use letters, digits and underscores; must not start with a digit.' });
      return;
    }
    if (!ENV_SCOPES.includes(scope)) {
      errors.push({ index, name, message: `Invalid scope. Use one of: ${ENV_SCOPES.join(', ')}.` });
      return;
    }
    if (value.length > 10000) {
      errors.push({ index, name, message: 'Value is too long (max 10000 characters).' });
      return;
    }
    // Later entries for the same name+scope win (last one counts as an update).
    normalized.set(`${name}::${scope}`, { name, value, scope, isSecret });
  });

  let added = 0;
  let updated = 0;
  for (const entry of normalized.values()) {
    const existing = (project.env || []).find((v) => v.name === entry.name && v.scope === entry.scope);
    if (existing) {
      existing.valueCipher = envCipher.encrypt(entry.value);
      existing.isSecret = entry.isSecret;
      updated += 1;
    } else {
      project.env.push({ name: entry.name, valueCipher: envCipher.encrypt(entry.value), scope: entry.scope, isSecret: entry.isSecret });
      added += 1;
    }
  }
  await project.save();
  await activityService.record(req.user._id, 'env.updated', `Bulk-imported environment variables into "${project.name}" (${added} added, ${updated} updated).`, { projectId: String(project._id) });
  res.json({ added, updated, rejected: errors, env: serializeEnv(project), envCount: project.env.length });
});

module.exports = {
  listProjects, createProject, getProject, updateProject, deleteProject,
  addEnvVar, updateEnvVar, deleteEnvVar, bulkUpsertEnvVars, serializeEnv, toClientFull,
};
