const LABELS = {
  queued: 'Queued',
  building: 'Building',
  deploying: 'Deploying',
  ready: 'Ready',
  failed: 'Failed',
  stopped: 'Stopped',
  cancelled: 'Cancelled',
};

const ACTIVE = new Set(['queued', 'building', 'deploying']);

export function StatusBadge({ status, simulated, title }) {
  const value = status || 'queued';
  const label = simulated && value==='ready' ? 'Simulation complete' : LABELS[value] || value;
  return (
    <span className={`badge badge-${simulated && value==='ready' ? 'violet' : value}${ACTIVE.has(value) ? ' badge-pulse' : ''}`} title={title || undefined}>
      <span className="dot" aria-hidden="true" />
      {label}
      {simulated && value!=='ready' ? ' · simulation' : ''}
    </span>
  );
}

export function StatusLabel(status) {
  return LABELS[status] || status;
}

export default StatusBadge;
