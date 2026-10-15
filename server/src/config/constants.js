const DEPLOYMENT_STATUSES = ['queued', 'building', 'deploying', 'ready', 'failed', 'stopped', 'cancelled'];
const PROJECT_TYPES = ['static', 'react', 'node', 'mern', 'monorepo'];
const ENV_SCOPES = ['frontend', 'backend', 'both'];
const JOB_TYPES = ['deploy', 'stop', 'restart'];
const JOB_STATUSES = ['pending', 'claimed', 'done', 'failed', 'cancelled'];

const STATUS_TRANSITIONS = {
  queued: ['building', 'deploying', 'failed', 'cancelled'],
  building: ['deploying', 'failed', 'cancelled', 'ready'],
  deploying: ['ready', 'failed', 'cancelled'],
  ready: ['stopped', 'failed', 'building'],
  stopped: ['ready', 'building', 'failed', 'cancelled'],
  failed: ['queued', 'building'],
  cancelled: [],
};

function canTransition(from, to) {
  if (from === to) return true;
  const allowed = STATUS_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

module.exports = {
  DEPLOYMENT_STATUSES, PROJECT_TYPES, ENV_SCOPES, JOB_TYPES, JOB_STATUSES,
  STATUS_TRANSITIONS, canTransition,
};
