import { verifiedUrl } from '../utils/deployment';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { endpoints } from '../services/api';
import { useAsync, usePolling } from '../hooks/useAsync';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, LoadingBlock, EmptyState, Spinner, ConfirmDialog } from '../components/Ui';
import { Tabs } from '../components/Tabs';
import { ProjectForm } from '../components/ProjectForm';
import { EnvVarManager } from '../components/EnvVarManager';
import { DeploymentTimeline } from '../components/DeploymentTimeline';
import { repoLabel, timeAgo, formatDateTime } from '../utils/format';
import { useToast } from '../context/ToastContext';

const TYPE_LABEL = { static: 'Static site', react: 'React', node: 'Node / Express', mern: 'Full-stack MERN', monorepo: 'Monorepo' };
const ACTIVE = new Set(['queued', 'building', 'deploying']);

function ConfigRow({ label, value }) {
  return (<><dt>{label}</dt><dd className="mono">{value || '—'}</dd></>);
}

function Overview({ project, latest, onDeploy, onRedeploy, actionBusy }) {
  const frontendOn = project.frontend?.enabled;
  const backendOn = project.backend?.enabled;
  return (
    <div className="detail-grid">
      <div className="stack" style={{ gap: 20 }}>
        <div className="card">
          <div className="card-head">
            <h3>Latest deployment</h3>
            {latest ? <StatusBadge status={latest.status} simulated={latest.simulated} /> : <span className="pill">Never deployed</span>}
          </div>
          {latest ? (
            <>
              <p className="muted" style={{ marginTop: 0 }}>
                Deployed from <span className="mono">{latest.source?.branch || project.branch}</span> {timeAgo(latest.createdAt)}.
              </p>
              <DeploymentTimeline deployment={latest} />
              <div className="hero-actions" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
                <Link className="btn btn-secondary btn-sm" to={`/deployments/${latest.id}`}>View logs</Link>
                {verifiedUrl(latest) ? (
                  <a className="btn btn-secondary btn-sm" href={verifiedUrl(latest)} target="_blank" rel="noreferrer">Open site</a>
                ) : null}
                <button type="button" className="btn btn-primary btn-sm" onClick={onRedeploy} disabled={actionBusy}>
                  {actionBusy ? <Spinner /> : null} Redeploy
                </button>
              </div>
            </>
          ) : (
            <EmptyState icon="▲" title="Not deployed yet" description="Trigger the first deployment for this project."
              action={<button type="button" className="btn btn-primary" onClick={onDeploy} disabled={actionBusy || !project.repoUrl}>Deploy now</button>} />
          )}
        </div>
      </div>

      <div className="stack" style={{ gap: 20 }}>
        <div className="card">
          <div className="card-head"><h3>Project</h3></div>
          <dl className="kv">
            <ConfigRow label="Type" value={TYPE_LABEL[project.type] || project.type} />
            <ConfigRow label="Repository" value={repoLabel(project.repoUrl)} />
            <ConfigRow label="Branch" value={project.branch} />
            <ConfigRow label="Framework" value={project.framework} />
            <ConfigRow label="Updated" value={formatDateTime(project.updatedAt)} />
          </dl>
        </div>

        <div className="card">
          <div className="card-head"><h3>Build configuration</h3></div>
          {frontendOn ? (
            <dl className="kv" style={{ marginBottom: backendOn ? 16 : 0 }}>
              <ConfigRow label="Frontend root" value={project.frontend.rootDir || '(repo root)'} />
              <ConfigRow label="Install" value={project.frontend.installCommand} />
              <ConfigRow label="Build" value={project.frontend.buildCommand} />
              <ConfigRow label="Output" value={project.frontend.outputDir} />
            </dl>
          ) : null}
          {backendOn ? (
            <dl className="kv">
              <ConfigRow label="Backend root" value={project.backend.rootDir || '(repo root)'} />
              <ConfigRow label="Install" value={project.backend.installCommand} />
              <ConfigRow label="Build" value={project.backend.buildCommand} />
              <ConfigRow label="Start" value={project.backend.startCommand} />
              <ConfigRow label="Port" value={String(project.backend.port)} />
              <ConfigRow label="Health check" value={project.backend.healthCheckPath} />
            </dl>
          ) : null}
          {!frontendOn && !backendOn ? <p className="muted" style={{ margin: 0 }}>No components enabled.</p> : null}
        </div>
      </div>
    </div>
  );
}

export function ProjectDetail() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [tab, setTab] = useState('overview');
  const [actionBusy, setActionBusy] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [localProject, setLocalProject] = useState(null);

  const { data, error, loading, reload, setData } = useAsync(() => endpoints.project(projectId), [projectId]);
  usePolling(() => { reload(); }, 8000, { enabled: Boolean(data) });

  const project = localProject || data?.project || null;
  const deployments = data?.deployments || [];
  const latest = deployments[0] || null;

  useEffect(() => { setLocalProject(null); }, [projectId]);

  const trigger = useCallback(async (kind) => {
    setActionBusy(true);
    try {
      const result = kind === 'redeploy'
        ? await endpoints.redeploy(projectId)
        : await endpoints.createDeployment(projectId);
      success('Deployment queued.');
      navigate(`/deployments/${result.deployment.id}`);
    } catch (err) {
      toastError(err.message);
    } finally {
      setActionBusy(false);
    }
  }, [projectId, navigate, success, toastError]);

  const saveSettings = async (payload) => {
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const result = await endpoints.updateProject(projectId, payload);
      setLocalProject(result.project);
      success('Project updated.');
      reload();
    } catch (err) {
      setSettingsError(err);
    } finally {
      setSavingSettings(false);
    }
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await endpoints.deleteProject(projectId);
      success('Project deleted.');
      navigate('/projects');
    } catch (err) {
      toastError(err.message);
      setDeleting(false);
    }
  };

  const setEnv = (env) => {
    setData((prev) => prev ? { ...prev, project: { ...prev.project, env } } : prev);
    if (localProject) setLocalProject({ ...localProject, env });
  };

  if (loading && !data) return <LoadingBlock label="Loading project…" />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  if (!project) return null;

  const isActive = latest && ACTIVE.has(latest.status);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row-between">
        <div className="row" style={{ gap: 12 }}>
          <div>
            <div className="tiny soft"><Link to="/projects">Projects</Link> / {project.name}</div>
            <h2 style={{ margin: '2px 0 0' }}>{project.name}</h2>
          </div>
        </div>
        <div className="row">
          {isActive ? (
            <Link className="btn btn-secondary btn-sm" to={`/deployments/${latest.id}`}>View running deploy</Link>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => trigger('deploy')} disabled={actionBusy || !project.repoUrl}>
              {actionBusy ? <Spinner /> : null} Deploy
            </button>
          )}
        </div>
      </div>

      {!project.repoUrl ? (
        <div className="banner" role="status">
          <span aria-hidden="true">⚑</span>
          <div>This project has no repository connected yet. Add a GitHub repository URL in the <strong>Settings</strong> tab before deploying.</div>
        </div>
      ) : null}

      <Tabs
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'deployments', label: 'Deployments', count: deployments.length },
          { id: 'environment', label: 'Environment', count: project.env?.length || 0 },
          { id: 'settings', label: 'Settings' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'overview' ? (
        <Overview
          project={project}
          latest={latest}
          onDeploy={() => trigger('deploy')}
          onRedeploy={() => trigger('redeploy')}
          actionBusy={actionBusy}
        />
      ) : null}

      {tab === 'deployments' ? (
        deployments.length === 0 ? (
          <div className="card"><EmptyState icon="▲" title="No deployments yet" description="Trigger a deployment to see it here." /></div>
        ) : (
          <div className="card card-flush table-responsive">
            <table className="table">
              <thead>
                <tr><th>Status</th><th>Branch</th><th>Commit</th><th>Created</th><th /></tr>
              </thead>
              <tbody>
                {deployments.map((d) => (
                  <tr key={d.id}>
                    <td><StatusBadge status={d.status} simulated={d.simulated} /></td>
                    <td className="mono tiny">{d.source?.branch || '—'}</td>
                    <td className="mono tiny">{d.source?.commitSha ? d.source.commitSha.slice(0, 7) : '—'}</td>
                    <td className="tiny muted">{timeAgo(d.createdAt)}</td>
                    <td><Link className="btn btn-ghost btn-sm" to={`/deployments/${d.id}`}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {tab === 'environment' ? (
        <EnvVarManager projectId={projectId} env={project.env || []} onChange={setEnv} />
      ) : null}

      {tab === 'settings' ? (
        <div className="stack" style={{ gap: 20 }}>
          <ProjectForm
            initial={project}
            onSubmit={saveSettings}
            submitLabel="Save changes"
            busy={savingSettings}
            error={settingsError}
            githubConnected
          />
          <div className="card" style={{ borderColor: '#f3b7b7' }}>
            <div className="card-head"><h3 style={{ color: 'var(--red-500)' }}>Danger zone</h3></div>
            <p className="muted" style={{ marginTop: 0 }}>
              Deleting this project removes its configuration, environment variables and deployment history. This cannot be undone.
            </p>
            <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>Delete project</button>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete project"
          message={`Are you sure you want to delete "${project.name}"? All deployments and logs for this project will be permanently removed.`}
          confirmLabel="Delete project"
          danger
          busy={deleting}
          onConfirm={doDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </div>
  );
}

export default ProjectDetail;
