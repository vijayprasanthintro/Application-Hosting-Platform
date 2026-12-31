import { Link } from 'react-router-dom';
import { StatusBadge } from './StatusBadge';

export function RecoveryPanel({ deployment, recovery, onRetry, busy }) {
  const failed = deployment.status === 'failed';
  if (!failed && !deployment.recoveryOf) return null;
  return (
    <section className="recovery-card" aria-labelledby="recovery-heading">
      <div>
        <h3 id="recovery-heading">{deployment.recoveryOf ? 'Recovery attempt ' + deployment.recoveryDepth : 'Deployment recovery'}</h3>
        {deployment.recoveryOf && <Link to={'/deployments/' + deployment.recoveryOf}>View previous failure</Link>}
        {recovery ? (
          <p role="status"><Link to={'/deployments/' + recovery.id}>View recovery attempt</Link>{' '}
            <StatusBadge status={recovery.status} simulated={recovery.simulated} />
          </p>
        ) : failed ? (
          deployment.recoveryDepth >= 2 ? <p>Retry limit reached. Review your settings before starting a new deployment.</p>
          : <p>Review the evidence, then retry with the latest branch and saved settings. This failure stays in your history.</p>
        ) : deployment.simulated ? <p>Simulation only. A running deployment has not been verified.</p>
        : <p role="status">{deployment.status === 'ready' ? 'Recovery passed the required service checks.' : 'Follow the current status and worker logs below.'}</p>}
      </div>
      {failed && !recovery && deployment.recoveryDepth < 2 && (
        <div className="row">
          <Link className="btn btn-secondary btn-sm" to={'/projects/' + deployment.projectId}>Review settings</Link>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onRetry}>Review retry</button>
        </div>
      )}
    </section>
  );
}
