const mongoose = require('mongoose');
const { PROJECT_TYPES, ENV_SCOPES } = require('../config/constants');

const envVarSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, match: [/^[A-Za-z_][A-Za-z0-9_]*$/, 'Environment variable names must match /^[A-Za-z_][A-Za-z0-9_]*$/.'] },
  valueCipher: { type: String, required: true },
  scope: { type: String, enum: ENV_SCOPES, default: 'both' },
  isSecret: { type: Boolean, default: true },
}, { timestamps: true });

const frontendConfigSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  rootDir: { type: String, default: '', trim: true },
  installCommand: { type: String, default: '', trim: true },
  buildCommand: { type: String, default: '', trim: true },
  outputDir: { type: String, default: '', trim: true },
  spaFallback: { type: Boolean, default: true },
}, { _id: false });

const backendConfigSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  rootDir: { type: String, default: '', trim: true },
  installCommand: { type: String, default: '', trim: true },
  buildCommand: { type: String, default: '', trim: true },
  startCommand: { type: String, default: '', trim: true },
  port: { type: Number, default: 3000 },
  authCheckPath: {type:String,default:'',trim:true},
  healthCheckPath: { type: String, default: '/', trim: true },
}, { _id: false });

const projectSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  description: { type: String, default: '', maxlength: 500, trim: true },
  type: { type: String, enum: PROJECT_TYPES, required: true },
  framework: { type: String, default: '', trim: true, maxlength: 60 },
  repoUrl: { type: String, default: '', trim: true },
  branch: { type: String, default: 'main', trim: true },
  workspaceRoot: { type: String, default: '', trim: true },
  frontend: { type: frontendConfigSchema, default: () => ({}) },
  backend: { type: backendConfigSchema, default: () => ({}) },
  env: { type: [envVarSchema], default: [] },
  lastDeploymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Deployment', default: null },
}, { timestamps: true });

projectSchema.index({ userId: 1, name: 1 }, { unique: true });

projectSchema.methods.toClient = function toClient() {
  return {
    id: String(this._id),
    userId: String(this.userId),
    name: this.name,
    description: this.description,
    type: this.type,
    framework: this.framework,
    repoUrl: this.repoUrl,
    branch: this.branch,
    workspaceRoot: this.workspaceRoot || '',
    frontend: this.frontend || { enabled: false },
    backend: this.backend || { enabled: false },
    env: (this.env || []).map((v) => ({
      id: String(v._id),
      name: v.name,
      scope: v.scope,
      isSecret: v.isSecret,
      valueMasked: v.isSecret ? null : '••••••••',
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    })),
    envCount: (this.env || []).length,
    lastDeploymentId: this.lastDeploymentId ? String(this.lastDeploymentId) : null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Project', projectSchema);
