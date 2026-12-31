const mongoose = require('mongoose');
const { DEPLOYMENT_STATUSES } = require('../config/constants');

const deploymentSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  kind: { type: String, enum: ['deploy', 'redeploy'], default: 'deploy' },
  status: { type: String, enum: DEPLOYMENT_STATUSES, default: 'queued', index: true },
  source: {
    repoUrl: { type: String, default: '' },
    branch: { type: String, default: '' },
    commitSha: { type: String, default: null },
    commitMessage: { type: String, default: null },
    commitAuthor: { type: String, default: null },
  },
  configSnapshot: { type: Object, default: null },
  simulated: { type: Boolean, default: false },
  executor: { type: String, default: null },
  workerId: { type: String, default: null },
  activeLease: String,
  receipt: Object,
  recoveryOf: { type: mongoose.Schema.Types.ObjectId, ref:'Deployment', default:null },
  recoveryKey: String,
  recoveryDepth: {type:Number,default:0},
  attemptsHistory: {type:[Object],default:[]},
  jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', default: null },
  url: { type: String, default: null },
  error: {
    phase: { type: String, default: null },
    message: { type: String, default: null },
    category: { type: String, default: null },
    explanation: { type: String, default: null },
    component: { type: String, default: null },
    kind: { type: String, default: null },
  },
  rootCauseAnalysis: {
    analysisStatus: { type: String, default: null },
    file:String, line:Number, assessment:String,
    rootCause: { type: String, default: null },
    confidence: { type: Number, default: 0 },
    evidence: { type: [String], default: [] },
    suggestedFix: { type: String, default: null },
    category: { type: String, default: null },
    phase: { type: String, default: null },
    analyzedAt: { type: Date, default: null },
  },
  healthCheck: {
    status: { type: String, default: null },
    code: { type: Number, default: null },
    checkedAt: { type: Date, default: null },
  },
  logsAvailable: { type: Boolean, default: false },
  logSeq: { type: Number, default: 0 },
  cancelRequested: { type: Boolean, default: false },
  pendingAction: { type: String, default: null },
  containerRef: { type: String, default: null },
  components: { type: Object, default: null },
  executionNote: { type: String, default: null },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null },
}, { timestamps: true });

deploymentSchema.index({recoveryKey:1},{unique:true,sparse:true});

deploymentSchema.methods.toClient = function toClient() {
  const rca = this.rootCauseAnalysis && this.rootCauseAnalysis.analysisStatus
    ? {
        analysisStatus: this.rootCauseAnalysis.analysisStatus,
        file:this.rootCauseAnalysis.file, line:this.rootCauseAnalysis.line, assessment:this.rootCauseAnalysis.assessment,
        rootCause: this.rootCauseAnalysis.rootCause,
        confidence: this.rootCauseAnalysis.confidence,
        evidence: Array.isArray(this.rootCauseAnalysis.evidence) ? this.rootCauseAnalysis.evidence : [],
        suggestedFix: this.rootCauseAnalysis.suggestedFix,
        category: this.rootCauseAnalysis.category || null,
        phase: this.rootCauseAnalysis.phase || null,
        analyzedAt: this.rootCauseAnalysis.analyzedAt || null,
      }
    : null;

  const primary=this.components?.frontend || this.components?.backend;
  const verified=this.status==='ready' && !this.simulated && primary?.publicVerified===true &&
    primary.publicUrl===this.url && /^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(this.url || '');
  const components=this.components?Object.fromEntries(['frontend','backend'].filter(k=>this.components[k]).map(k=>{
    const c=this.components[k];
    return [k,{status:c.status,healthCheck:c.healthCheck,publicVerified:verified,
      publicUrl:verified?this.url:null,url:verified?this.url:null,publicUrlError:c.publicUrlError || null}];
  })):null;
  return {
    id: String(this._id),
    projectId: String(this.projectId),
    userId: String(this.userId),
    kind: this.kind,
    status: this.status,
    source: this.source,
    simulated: this.simulated,
    executor: this.executor,
    workerId: this.workerId,
    jobId: this.jobId ? String(this.jobId) : null,
    url:verified?this.url:null, publicVerified:verified,
    recoveryOf: this.recoveryOf?.toString() || null, recoveryDepth:this.recoveryDepth,
    attemptsHistory:this.attemptsHistory,
    error: this.error && this.error.message ? this.error : null,
    rootCauseAnalysis: rca,
    healthCheck: this.healthCheck && this.healthCheck.status ? this.healthCheck : null,
    logsAvailable: this.logsAvailable,
    logSeq: this.logSeq,
    cancelRequested: this.cancelRequested,
    pendingAction: this.pendingAction,
    components,
    executionNote: this.executionNote,
    startedAt: this.startedAt,
    finishedAt: this.finishedAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Deployment', deploymentSchema);
