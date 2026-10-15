export function WorkerStatusBanner({ workerStatus }) {
  if (!workerStatus) return null;
  if (workerStatus.mode === 'available') {
    const simulated = workerStatus.workers.some((w) => w.simulated);
    if (!simulated) return null;
    return (
      <div className="banner" role="status">
        <span aria-hidden="true">⚠</span>
        <div>
          <strong>Simulation mode:</strong> the connected worker is a simulator. Deployments are labelled
          {' '}<em>SIMULATED</em> and their URLs (ending in <code>.visabel.test</code>) do not resolve. Connect a Docker
          worker on the deployment machine for real builds.
        </div>
      </div>
    );
  }
  return (
    <div className="banner" role="status">
      <span aria-hidden="true">⚙</span>
      <div>
        <strong>Deployment execution is not configured.</strong> {workerStatus.note || 'No deployment worker is connected.'}
        {' '}New deployments are recorded as <em>Queued</em> but will not run until a worker connects.
      </div>
    </div>
  );
}

export default WorkerStatusBanner;
