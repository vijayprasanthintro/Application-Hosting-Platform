import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { endpoints } from '../services/api';
import { useAsync, usePolling } from '../hooks/useAsync';
import { StatusBadge } from '../components/StatusBadge';
import { ErrorBanner, EmptyState, LoadingBlock, Spinner } from '../components/Ui';
import { timeAgo, repoLabel } from '../utils/format';
import { useAuth } from '../context/AuthContext';

const ACTIVITY_ICON = {
  'account.registered': '★',
  'project.created': '+',
  'project.updated': '~',
  'project.deleted': '−',
  'deployment.created': '▲',
  'deployment.ready': '✓',
  'deployment.failed': '!',
  'deployment.stopped': '■',
  'deployment.cancelled': '×',
  'env.updated': '≡',
  'github.connected': '⚑',
  'github.disconnected': '⚐',
};

function StatCard({ label, value, foot }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {foot ? <div className="stat-foot">{foot}</div> : null}
    </div>
  );
}

export function Dashboard() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useAsync(() => endpoints.overview(), []);
  usePolling(() => { reload(); }, 12000, { enabled: true });

  const onManualRefresh = useCallback(() => { reload(); }, [reload]);

  if (loading && !data) return <LoadingBlock label="Loading your overview…" />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;

  const stats = data.stats;
  const recent = data.recentDeployments || [];
  const active = (stats.deployments.byStatus.queued || 0) + (stats.deployments.byStatus.building || 0) + (stats.deployments.byStatus.deploying || 0);
  const ready = stats.deployments.readyReal || 0;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="row-between">
        <div>
          <h2 style={{ marginBottom: 2 }}>Welcome back, {user?.name?.split(' ')[0] || 'there'}</h2>
          <p className="muted" style={{ margin: 0 }}>Here&apos;s what&apos;s happening across your projects.</p>
        </div>
        <div className="row">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onManualRefresh}>Refresh</button>
          <Link className="btn btn-primary btn-sm" to="/projects/new">New project</Link>
        </div>
      </div>

      <div className="stat-grid">
        <StatCard label="Projects" value={stats.projects} foot={stats.projects === 0 ? 'Create your first project' : 'Repositories connected'} />
        <StatCard label="Deployments" value={stats.deployments.total} foot="All time" />
        <StatCard label="Active" value={active} foot="Queued, building or deploying" />
        <StatCard label="Ready" value={ready} foot="Passed service checks" />
      </div>

      {!data.hasData ? (
        <div className="card">
          <EmptyState
            icon="＋"
            title="Create your first project"
            description="Connect a GitHub repository to start deploying. You can try the full flow with the simulator before wiring up Docker."
            action={<Link className="btn btn-primary" to="/projects/new">New project</Link>}
          />
        </div>
      ) : null}

      <div className="detail-grid">
        <div className="card card-flush">
          <div className="card-head" style={{ padding: '18px 20px 0' }}>
            <h3>Recent deployments</h3>
            <Link className="card-sub" to="/deployments">View all</Link>
          </div>
          {recent.length === 0 ? (
            <div style={{ padding: '0 20px 20px' }} className="muted">No deployments yet.</div>
          ) : (
            <div className="table-responsive">
              <table className="table">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Status</th>
                    <th>Branch</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((d) => (
                    <tr key={d.id}>
                      <td><Link to={`/deployments/${d.id}`}>{d.projectName}</Link></td>
                      <td><StatusBadge status={d.status} simulated={d.simulated} /></td>
                      <td className="mono tiny">{d.source?.branch || '—'}</td>
                      <td className="tiny muted">{timeAgo(d.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head"><h3>Activity</h3></div>
          {(!data.activity || data.activity.length === 0) ? (
            <p className="muted" style={{ margin: 0 }}>Activity will appear here as you work.</p>
          ) : (
            <ul className="activity-list">
              {data.activity.map((item) => (
                <li key={item.id}>
                  <span className="activity-icon" aria-hidden="true">{ACTIVITY_ICON[item.type] || '•'}</span>
                  <div className="grow">
                    <div>{item.message}</div>
                    <div className="tiny soft">{timeAgo(item.createdAt)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
