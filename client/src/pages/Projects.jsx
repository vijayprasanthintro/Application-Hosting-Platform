import { verifiedUrl } from '../utils/deployment';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { endpoints } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, LoadingBlock, EmptyState, Spinner } from '../components/Ui';
import { repoLabel, timeAgo } from '../utils/format';
import { useToast } from '../context/ToastContext';

const TYPE_LABEL = {
  static: 'Static site',
  react: 'React',
  node: 'Node / Express',
  mern: 'Full-stack MERN',
  monorepo: 'Monorepo',
};

function ProjectCard({ project, onDeploy, deployingId }) {
  const last = project.lastDeployment;
  const busy = deployingId === project.id;
  return (
    <div className="card project-card">
      <div className="row-between">
        <h3><Link to={`/projects/${project.id}`}>{project.name}</Link></h3>
        {last ? <StatusBadge status={last.status} simulated={last.simulated} /> : <span className="pill">No deploys</span>}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: '0.88rem', minHeight: 20 }}>
        {project.description || 'No description'}
      </p>
      <div className="project-meta">
        <span className="pill">{TYPE_LABEL[project.type] || project.type}</span>
        <span className="pill mono">{repoLabel(project.repoUrl)}</span>
        <span className="pill mono">{project.branch}</span>
        <span className="pill">{project.envCount} env</span>
      </div>
      <div className="tiny soft">
        {last ? `Last deploy ${timeAgo(last.createdAt)}` : 'Never deployed'}
      </div>
      <div className="project-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onDeploy(project)} disabled={busy || !project.repoUrl}>
          {busy ? <Spinner /> : null} Deploy
        </button>
        {last && verifiedUrl(last) ? (
          <a className="btn btn-secondary btn-sm" href={verifiedUrl(last)} target="_blank" rel="noreferrer">Open</a>
        ) : null}
        <Link className="btn btn-ghost btn-sm" to={`/projects/${project.id}`}>Manage</Link>
      </div>
    </div>
  );
}

export function Projects() {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [deployingId, setDeployingId] = useState(null);

  const { data, error, loading, reload } = useAsync(() => endpoints.projects(), []);
  const projects = data?.projects || [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (type && p.type !== type) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || (p.repoUrl || '').toLowerCase().includes(q);
    });
  }, [projects, query, type]);

  const onDeploy = async (project) => {
    setDeployingId(project.id);
    try {
      const result = await endpoints.createDeployment(project.id);
      success(`Deployment of "${project.name}" queued.`);
      navigate(`/deployments/${result.deployment.id}`);
    } catch (err) {
      toastError(err.message);
    } finally {
      setDeployingId(null);
    }
  };

  if (loading) return <LoadingBlock label="Loading projects…" />;
  if (error) return <ErrorBanner error={error} onRetry={reload} />;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row-between">
        <div>
          <h2 style={{ marginBottom: 2 }}>Projects</h2>
          <p className="muted" style={{ margin: 0 }}>{projects.length} project{projects.length === 1 ? '' : 's'} in your workspace.</p>
        </div>
        <Link className="btn btn-primary" to="/projects/new">New project</Link>
      </div>

      {projects.length > 0 ? (
        <div className="filters">
          <input className="input search-input" placeholder="Search projects…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {Object.entries(TYPE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      ) : null}

      {projects.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="▣"
            title="No projects yet"
            description="Create a project and connect a GitHub repository to get started."
            action={<Link className="btn btn-primary" to="/projects/new">New project</Link>}
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card"><EmptyState icon="⌕" title="No matching projects" description="Try a different search term or filter." /></div>
      ) : (
        <div className="project-grid">
          {filtered.map((project) => (
            <ProjectCard key={project.id} project={project} onDeploy={onDeploy} deployingId={deployingId} />
          ))}
        </div>
      )}
    </div>
  );
}

export default Projects;
