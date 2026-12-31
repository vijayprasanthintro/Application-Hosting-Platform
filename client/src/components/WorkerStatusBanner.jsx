export function WorkerStatusBanner({ workerStatus }) {
  if (!workerStatus) return null;
  if (workerStatus.mode === 'available') {
    const simulated = workerStatus.workers.some((w) => w.simulated);
    if (!simulated) return null;
    return (
      <div className="banner" role="status">
        <span aria-hidden="true">⚠</span>
        <div>
          <strong>Simulation mode.</strong> You can try the workflow here. No application or public URL will be created.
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
