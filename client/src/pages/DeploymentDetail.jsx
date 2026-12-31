import { verifiedUrl, mergeLines } from '../utils/deployment';
import { RecoveryPanel } from '../components/RecoveryPanel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { endpoints } from '../services/api';
import { useAsync, usePolling } from '../hooks/useAsync';
import { StatusBadge, StatusLabel } from '../components/StatusBadge';
import { LogViewer } from '../components/LogViewer';
import { DeploymentTimeline } from '../components/DeploymentTimeline';
import { RootCausePanel } from '../components/RootCausePanel';
import { ErrorBanner, LoadingBlock, Spinner, ConfirmDialog } from '../components/Ui';
import { repoLabel, formatDateTime, durationBetween, shortSha } from '../utils/format';
import { useToast } from '../context/ToastContext';

const ACTIVE = new Set(['queued', 'building', 'deploying']);

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

function Meta({ label, value, mono }) {
  return (<><dt>{label}</dt><dd className={mono ? 'mono' : ''}>{value ?? '—'}</dd></>);
}

export function DeploymentDetail() {
  const { deploymentId } = useParams();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  const [confirmRetry,setConfirmRetry]=useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  const [lines, setLines] = useState([]);
  const [logsInfo, setLogsInfo] = useState({ available: false, note: null });
  const maxSeq = useRef(0);
  const current=useRef(deploymentId);
  current.current=deploymentId;
  const logsRef = useRef(null);

  const { data, error, loading, reload } = useAsync(() => endpoints.deployment(deploymentId), [deploymentId]);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await endpoints.deploymentLogs(deploymentId, maxSeq.current);
      if(current.current!==deploymentId) return;
      if (res.lines && res.lines.length) {
        setLines((prev) => mergeLines(prev,res.lines));
        maxSeq.current = res.lines[res.lines.length - 1].seq;
      }
      setLogsInfo({ available: Boolean(res.available), note: res.note || null });
    } catch {
      /* transient polling errors are ignored */
    }
  }, [deploymentId]);

  useEffect(() => {
    setConfirmRetry(false);
    setConfirmStop(false);
    setLines([]);
    setLogsInfo({ available: false, note: null });
    maxSeq.current = 0;
  }, [deploymentId]);

  usePolling(reload, 3000, { enabled: Boolean(data) });
  usePolling(fetchLogs, 2500, { enabled: Boolean(data) });

  const deployment = data?.deployment || null;
  const job = data?.job || null;
  const workerStatus = data?.workerStatus || null;
  const workerStorage = (workerStatus && workerStatus.workers && workerStatus.workers[0] && workerStatus.workers[0].storage) || null;

  const runAction = async (fn, message) => {
    setBusy(true);
    try {
      await fn();
      if (message) success(message);
      await reload();
    } catch (err) {
      toastError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (data && data.deployment?.id!==deploymentId && !error) return <LoadingBlock label="Loading deployment" />;
  if (loading && !data) return <LoadingBlock label="Loading deployment…" />;
  if (error && data?.deployment?.id!==deploymentId) return <ErrorBanner error={error} onRetry={reload} />;
  if (!deployment) return null;

  const isActive = ACTIVE.has(deployment.status);
  const simulated = deployment.simulated;
  const components = deployment.components && typeof deployment.components === 'object' ? deployment.components : {};
  const frontendComponent = components.frontend || null;
  const backendComponent = components.backend || null;
  const publicUrl = verifiedUrl(deployment);
  const publicUrlProvisioningError = frontendComponent?.publicUrlError || backendComponent?.publicUrlError || null;

  const copyDeploymentUrl = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      success('Deployment URL copied.');
    } catch (err) {
      toastError(err.message || 'Could not copy deployment URL.');
    }
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row-between">
        <div>
          <div className="tiny soft">
            <Link to="/deployments">Deployments</Link> / <span className="mono">{deployment.id.slice(-8)}</span>
          </div>
          <div className="row" style={{ gap: 10, marginTop: 4 }}>
            <h2 style={{ margin: 0 }}>{deployment.projectName}</h2>
            <StatusBadge status={deployment.status} simulated={simulated} />
          </div>
        </div>
        <div className="row wrap">
          {publicUrl ? (
            <a className="btn btn-secondary btn-sm" href={publicUrl} target="_blank" rel="noreferrer">Open deployment</a>
          ) : null}
          {publicUrl ? (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={copyDeploymentUrl}>Copy URL</button>
          ) : null}
          {isActive ? (
            <button type="button" className="btn btn-danger-outline btn-sm" disabled={busy}
              onClick={() => runAction(() => endpoints.cancelDeployment(deployment.id), 'Cancellation requested.')}>Cancel</button>
          ) : null}
          {deployment.status === 'ready' ? (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || Boolean(deployment.pendingAction)}
              onClick={() => setConfirmStop(true)}>Stop</button>
          ) : null}
          {deployment.status === 'stopped' ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || Boolean(deployment.pendingAction)}
              onClick={() => runAction(() => endpoints.restartDeployment(deployment.id), 'Restart queued.')}>Restart</button>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || isActive || Boolean(deployment.pendingAction)}
            onClick={() => runAction(async () => {
              const res = await endpoints.redeploy(deployment.projectId);
              navigate(`/deployments/${res.deployment.id}`);
            })}>Redeploy</button>
        </div>
      </div>

      {simulated ? (
        <div className="banner" role="status">
          <span aria-hidden="true">!</span>
          <div>
            <strong>Simulation only.</strong> This workflow does not build, host or publish an application.
          </div>
        </div>
      ) : null}

      {deployment.status === 'queued' && workerStatus && workerStatus.mode === 'unavailable' ? (
        <div className="banner" role="status">
          <span aria-hidden="true">•</span>
          <div>
            <strong>Waiting for a worker.</strong> {deployment.executionNote || workerStatus.note}
          </div>
        </div>
      ) : null}

      {deployment.status === 'ready' && publicUrlProvisioningError ? (
        <div className="alert alert-error" role="alert">
          <div>
            <strong>Public URL provisioning failed.</strong>
            <div>{publicUrlProvisioningError}</div>
          </div>
        </div>
      ) : null}

      {deployment.status === 'failed' && deployment.error ? (
        <div className="alert alert-error" role="alert">
          <div>
            <strong>Deployment failed{deployment.error.phase ? ` during ${deployment.error.phase}` : ''}.</strong>
            <div>{deployment.error.message}</div>
          </div>
        </div>
      ) : null}

      {deployment.pendingAction ? (
        <div className="alert alert-info"><div>{deployment.pendingAction}… this may take a moment.</div></div>
      ) : null}

      {deployment.status === 'failed' && deployment.rootCauseAnalysis ? (
        <RootCausePanel analysis={deployment.rootCauseAnalysis} error={deployment.error} />
      ) : null}

      {deployment.executionNote && deployment.status!=='queued' && <div className="banner" role="status">{deployment.executionNote}</div>}
      <RecoveryPanel deployment={deployment} recovery={data.recovery} busy={busy} onRetry={()=>setConfirmRetry(true)} />
      {confirmRetry && <ConfirmDialog title="Start a recovery attempt?" confirmLabel="Retry deployment" busy={busy}
        message="Queue a separate deployment of the current branch with the latest project settings. The original failure and logs will stay available."
        onCancel={()=>setConfirmRetry(false)} onConfirm={()=>runAction(async()=>{
          const result=await endpoints.recoverDeployment(deployment.id);
          setConfirmRetry(false);
          navigate('/deployments/'+result.deployment.id);
        })} />}
      <div className="detail-grid">
        <div className="card card-flush">
          <div className="card-head" style={{ padding: '18px 20px 0' }}>
            <h3 style={{ margin: 0 }}>Build logs</h3>
            <div className="row" style={{ gap: 8 }}>
              {isActive ? <Spinner /> : null}
              <span className="card-sub">{isActive ? 'Streaming…' : logsInfo.available ? 'Captured' : 'Not started'}</span>
            </div>
          </div>
          <div style={{ padding: '14px 20px 20px' }}>
            <LogViewer
              lines={lines}
              emptyMessage={isActive ? 'Waiting for the worker to start producing output…' : (logsInfo.note || 'No log output was produced for this deployment.')}
            />
          </div>
        </div>

        <div className="stack" style={{ gap: 20 }}>
          <div className="card">
            <div className="card-head"><h3>Timeline</h3></div>
            <DeploymentTimeline deployment={deployment} />
          </div>

          {(frontendComponent || backendComponent) ? (
            <div className="card">
              <div className="card-head"><h3>Services</h3></div>
              <dl className="kv">
                {frontendComponent ? (
                  <>
                    <Meta label="Frontend" value={StatusLabel(frontendComponent.status === 'ready' ? 'ready' : frontendComponent.status === 'failed' ? 'failed' : 'building')} />
                    {frontendComponent.healthCheck ? <Meta label="Frontend health" value={`${frontendComponent.healthCheck.status || 'checked'}${frontendComponent.healthCheck.code ? ` (HTTP ${frontendComponent.healthCheck.code})` : ''}`} /> : null}
                  </>
                ) : null}
                {backendComponent ? (
                  <>
                    <Meta label="Backend" value={StatusLabel(backendComponent.status === 'ready' ? 'ready' : backendComponent.status === 'failed' ? 'failed' : 'building')} />
                    {backendComponent.healthCheck ? <Meta label="Backend health" value={`${backendComponent.healthCheck.status || 'checked'}${backendComponent.healthCheck.code ? ` (HTTP ${backendComponent.healthCheck.code})` : ''}`} /> : null}
                  </>
                ) : null}
              </dl>
            </div>
          ) : null}

          <div className="card">
            <div className="card-head"><h3>Details</h3></div>
            <dl className="kv">
              <Meta label="Status" value={simulated ? 'Simulation' : StatusLabel(deployment.status)} />
              <Meta label="Project" value={<Link to={`/projects/${deployment.projectId}`}>{deployment.projectName}</Link>} />
              <Meta label="Repository" value={repoLabel(deployment.source?.repoUrl)} mono />
              <Meta label="Branch" value={deployment.source?.branch} mono />
              <Meta label="Commit" value={shortSha(deployment.source?.commitSha)} mono />
              {deployment.source?.commitMessage ? <Meta label="Message" value={deployment.source.commitMessage} /> : null}
              <Meta label="Executor" value={deployment.executor || (simulated ? 'simulator' : '—')} />
              <Meta label="Worker" value={deployment.workerId} mono />
              <Meta label="Triggered" value={formatDateTime(deployment.createdAt)} />
              {deployment.startedAt ? <Meta label="Started" value={formatDateTime(deployment.startedAt)} /> : null}
              {deployment.finishedAt ? <Meta label="Finished" value={formatDateTime(deployment.finishedAt)} /> : null}
              {deployment.startedAt ? <Meta label="Duration" value={durationBetween(deployment.startedAt, deployment.finishedAt)} /> : null}
              {deployment.healthCheck ? <Meta label="Health check" value={`${deployment.healthCheck.status}${deployment.healthCheck.code ? ` (HTTP ${deployment.healthCheck.code})` : ''}`} /> : null}
              {publicUrl ? (
                <Meta label="Public HTTPS URL" value={<a href={publicUrl} target="_blank" rel="noreferrer" className="mono">{publicUrl}</a>} />
              ) : null}
              {job ? <Meta label="Job attempts" value={`${job.attempts} / ${job.maxAttempts}`} /> : null}
            </dl>
          </div>

          {workerStorage && workerStorage.filesystem ? (
            <div className="card">
              <div className="card-head"><h3>Worker storage</h3></div>
              <dl className="kv">
                <Meta label="Build root" value={workerStorage.buildRoot} mono />
                <Meta label="Available" value={formatBytes(workerStorage.filesystem.available)} />
                <Meta label="Used" value={`${workerStorage.filesystem.percentUsed}% of ${formatBytes(workerStorage.filesystem.total)}`} />
                {workerStorage.filesystem.inodes ? <Meta label="Inodes used" value={`${workerStorage.filesystem.inodes.percentUsed}%`} /> : null}
                <Meta label="Active workspaces" value={workerStorage.activeWorkspaces} />
                {workerStorage.lastCleanupAt ? <Meta label="Last cleanup" value={formatDateTime(workerStorage.lastCleanupAt)} /> : null}
                <Meta label="Checked" value={formatDateTime(workerStorage.checkedAt)} />
              </dl>
              {Number(workerStorage.filesystem.available) < 1024 * 1024 * 1024 ? (
                <div className="alert alert-error" style={{ margin: '0 20px 16px' }}>
                  <div>Less than 1 GB free on the worker build filesystem. New deployments may be paused until space is reclaimed.</div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {confirmStop ? (
        <ConfirmDialog
          title="Stop deployment"
          message="Stopping will take this application offline. You can restart it later."
          confirmLabel="Stop"
          danger
          busy={busy}
          onConfirm={async () => {
            await runAction(() => endpoints.stopDeployment(deployment.id), 'Stop requested.');
            setConfirmStop(false);
          }}
          onCancel={() => setConfirmStop(false)}
        />
      ) : null}
    </div>
  );
}

export default DeploymentDetail;
