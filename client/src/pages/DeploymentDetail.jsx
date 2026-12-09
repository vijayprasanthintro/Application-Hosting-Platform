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

function Meta({ label, value, mono }) {
  return (<><dt>{label}</dt><dd className={mono ? 'mono' : ''}>{value ?? 'ΓÇö'}</dd></>);
}

export function DeploymentDetail() {
  const { deploymentId } = useParams();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  const [lines, setLines] = useState([]);
  const [logsInfo, setLogsInfo] = useState({ available: false, note: null });
  const maxSeq = useRef(0);
  const logsRef = useRef(null);

  const { data, error, loading, reload } = useAsync(() => endpoints.deployment(deploymentId), [deploymentId]);

  const fetchLogs = useCallback(async () => {
    try {
      const res = await endpoints.deploymentLogs(deploymentId, maxSeq.current);
      if (res.lines && res.lines.length) {
        setLines((prev) => [...prev, ...res.lines].slice(-3000));
        maxSeq.current = res.lines[res.lines.length - 1].seq;
      }
      setLogsInfo({ available: Boolean(res.available), note: res.note || null });
    } catch {
      /* transient polling errors are ignored */
    }
  }, [deploymentId]);

  useEffect(() => {
    setLines([]);
    setLogsInfo({ available: false, note: null });
    maxSeq.current = 0;
  }, [deploymentId]);

  usePolling(() => { reload(); }, 3000, { enabled: Boolean(data) });
  usePolling(fetchLogs, 2500, { enabled: Boolean(data) });

  const deployment = data?.deployment || null;
  const job = data?.job || null;
  const workerStatus = data?.workerStatus || null;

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

  if (loading && !data) return <LoadingBlock label="Loading deploymentΓÇª" />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!deployment) return null;

  const isActive = ACTIVE.has(deployment.status);
  const simulated = deployment.simulated;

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
          {deployment.status === 'ready' && deployment.url ? (
            <a className="btn btn-secondary btn-sm" href={deployment.url} target="_blank" rel="noreferrer">Open site</a>
          ) : null}
          {isActive ? (
            <button type="button" className="btn btn-danger-outline btn-sm" disabled={busy}
              onClick={() => runAction(() => endpoints.cancelDeployment(deployment.id), 'Deployment cancelled.')}>Cancel</button>
          ) : null}
          {deployment.status === 'ready' ? (
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || Boolean(deployment.pendingAction)}
              onClick={() => setConfirmStop(true)}>Stop</button>
          ) : null}
          {deployment.status === 'stopped' ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy || Boolean(deployment.pendingAction)}
              onClick={() => runAction(() => endpoints.restartDeployment(deployment.id), 'Restart queued.')}>Restart</button>
          ) : null}
          <button type="button" className="btn btn-primary btn-sm" disabled={busy}
            onClick={() => runAction(async () => {
              const res = await endpoints.redeploy(deployment.projectId);
              navigate(`/deployments/${res.deployment.id}`);
            })}>Redeploy</button>
        </div>
      </div>

      {simulated ? (
        <div className="banner" role="status">
          <span aria-hidden="true">ΓÜá</span>
          <div>
            <strong>Simulated deployment.</strong> This deployment was processed by the simulator worker. Its logs are
            illustrative and its URL does not resolve to a real server.
          </div>
        </div>
      ) : null}

      {deployment.status === 'queued' && workerStatus && workerStatus.mode === 'unavailable' ? (
        <div className="banner" role="status">
          <span aria-hidden="true">ΓÜÖ</span>
          <div>
            <strong>Waiting for a worker.</strong> {deployment.executionNote || workerStatus.note}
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
        <div className="alert alert-info"><div>{deployment.pendingAction}ΓÇª this may take a moment.</div></div>
      ) : null}

      {deployment.status === 'failed' && deployment.rootCauseAnalysis ? (
        <RootCausePanel analysis={deployment.rootCauseAnalysis} />
      ) : null}

      <div className="detail-grid">
        <div className="card card-flush">
          <div className="card-head" style={{ padding: '18px 20px 0' }}>
            <h3 style={{ margin: 0 }}>Build logs</h3>
            <div className="row" style={{ gap: 8 }}>
              {isActive ? <Spinner /> : null}
              <span className="card-sub">{isActive ? 'StreamingΓÇª' : logsInfo.available ? 'Complete' : 'Not started'}</span>
            </div>
          </div>
          <div style={{ padding: '14px 20px 20px' }}>
            <LogViewer
              lines={lines}
              emptyMessage={isActive ? 'Waiting for the worker to start producing outputΓÇª' : (logsInfo.note || 'No log output was produced for this deployment.')}
            />
          </div>
        </div>

        <div className="stack" style={{ gap: 20 }}>
          <div className="card">
            <div className="card-head"><h3>Timeline</h3></div>
            <DeploymentTimeline deployment={deployment} />
          </div>

          <div className="card">
            <div className="card-head"><h3>Details</h3></div>
            <dl className="kv">
              <Meta label="Status" value={StatusLabel(deployment.status)} />
              <Meta label="Project" value={<Link to={`/projects/${deployment.projectId}`}>{deployment.projectName}</Link>} />
              <Meta label="Repository" value={repoLabel(deployment.source?.repoUrl)} mono />
              <Meta label="Branch" value={deployment.source?.branch} mono />
              <Meta label="Commit" value={shortSha(deployment.source?.commitSha)} mono />
              {deployment.source?.commitMessage ? <Meta label="Message" value={deployment.source.commitMessage} /> : null}
              <Meta label="Executor" value={deployment.executor || (simulated ? 'simulator' : 'ΓÇö')} />
              <Meta label="Worker" value={deployment.workerId} mono />
              <Meta label="Triggered" value={formatDateTime(deployment.createdAt)} />
              {deployment.startedAt ? <Meta label="Started" value={formatDateTime(deployment.startedAt)} /> : null}
              {deployment.finishedAt ? <Meta label="Finished" value={formatDateTime(deployment.finishedAt)} /> : null}
              {deployment.startedAt ? <Meta label="Duration" value={durationBetween(deployment.startedAt, deployment.finishedAt)} /> : null}
              {deployment.healthCheck ? <Meta label="Health check" value={`${deployment.healthCheck.status}${deployment.healthCheck.code ? ` (HTTP ${deployment.healthCheck.code})` : ''}`} /> : null}
              {deployment.url ? (
                <Meta label="URL" value={<a href={deployment.url} target="_blank" rel="noreferrer" className="mono">{deployment.url}</a>} />
              ) : null}
              {job ? <Meta label="Job attempts" value={`${job.attempts} / ${job.maxAttempts}`} /> : null}
            </dl>
          </div>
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
