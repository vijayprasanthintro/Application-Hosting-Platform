import { useEffect, useRef } from 'react';
import { StatusBadge } from './StatusBadge';

function formatTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString();
}

export function DeploymentTimeline({ deployment }) {
  if (!deployment) return null;
  const { status, createdAt, startedAt, finishedAt, updatedAt } = deployment;
  const failed = status === 'failed';
  const cancelled = status === 'cancelled';
  const stopped = status === 'stopped';
  const ready = status === 'ready';

  const steps = [
    { key: 'created', title: 'Deployment queued', time: createdAt, state: 'done' },
    {
      key: 'build',
      title: failed ? 'Build phase failed' : 'Building application',
      time: startedAt,
      state: startedAt ? (failed ? 'error' : 'done') : (['queued'].includes(status) ? 'active' : 'pending'),
    },
    {
      key: 'deploy',
      title: 'Starting application',
      time: ['deploying', 'ready', 'stopped'].includes(status) ? (finishedAt || updatedAt) : null,
      state: ['ready', 'stopped'].includes(status) ? 'done' : (status === 'deploying' ? 'active' : (failed ? 'error' : 'pending')),
    },
    {
      key: 'health',
      title: failed ? 'Deployment failed' : stopped ? 'Deployment stopped' : cancelled ? 'Deployment cancelled' : deployment.simulated ? (ready ? 'Simulation complete' : 'Finish simulation') : ready ? 'Health checks passed' : 'Verify health',
      time: finishedAt,
      state: ready ? 'done' : (failed || cancelled || stopped ? 'error' : 'pending'),
    },
  ];

  return (
    <ul className="timeline">
      {steps.map((step) => (
        <li key={step.key} className={step.state === 'done' ? 'done' : step.state === 'active' ? 'active' : step.state === 'error' ? 'error' : ''}>
          <div className="tl-title">{step.title}</div>
          <div className="tl-time">{step.time ? formatTime(step.time) : '—'}</div>
        </li>
      ))}
    </ul>
  );
}

export function StatusSummary({ deployment }) {
  if (!deployment) return null;
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <StatusBadge status={deployment.status} simulated={deployment.simulated} />
      {deployment.pendingAction ? <span className="pill">{deployment.pendingAction}…</span> : null}
      {deployment.executor ? <span className="pill">executor: {deployment.executor}</span> : null}
    </div>
  );
}
