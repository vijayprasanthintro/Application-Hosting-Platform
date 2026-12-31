import { verifiedUrl } from '../utils/deployment';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { endpoints } from '../services/api';
import { useAsync } from '../hooks/useAsync';
import { StatusBadge, StatusLabel } from '../components/StatusBadge';
import { ErrorBanner, LoadingBlock, EmptyState } from '../components/Ui';
import { timeAgo, repoLabel } from '../utils/format';

const STATUSES = ['queued', 'building', 'deploying', 'ready', 'failed', 'stopped', 'cancelled'];

export function Deployments() {
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');

  const qs = useMemo(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (query.trim()) params.set('q', query.trim());
    const s = params.toString();
    return s ? `?${s}` : '';
  }, [status, query]);

  const { data, error, loading, reload } = useAsync(() => endpoints.deployments(qs), [qs]);
  const deployments = data?.deployments || [];

  if (loading && !data) return <LoadingBlock label="Loading deployments…" />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="row-between">
        <div>
          <h2 style={{ marginBottom: 2 }}>Deployments</h2>
          <p className="muted" style={{ margin: 0 }}>Every deployment across your projects.</p>
        </div>
      </div>

      <div className="filters">
        <input className="input search-input" placeholder="Search branch, repo or commit…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{StatusLabel(s)}</option>)}
        </select>
        <button type="button" className="btn btn-secondary" onClick={reload}>Refresh</button>
      </div>

      {deployments.length === 0 ? (
        <div className="card">
          <EmptyState icon="▲" title="No deployments found" description="Deployments will appear here once you trigger them from a project." />
        </div>
      ) : (
        <div className="card card-flush table-responsive">
          <table className="table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Status</th>
                <th>Repository</th>
                <th>Branch</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {deployments.map((d) => (
                <tr key={d.id}>
                  <td><Link to={`/deployments/${d.id}`}>{d.projectName}</Link></td>
                  <td><StatusBadge status={d.status} simulated={d.simulated} /></td>
                  <td className="mono tiny">{repoLabel(d.source?.repoUrl)}</td>
                  <td className="mono tiny">{d.source?.branch || '—'}</td>
                  <td className="tiny muted">{timeAgo(d.createdAt)}</td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <Link className="btn btn-ghost btn-sm" to={`/deployments/${d.id}`}>Details</Link>
                      {verifiedUrl(d) ? (
                        <a className="btn btn-secondary btn-sm" href={verifiedUrl(d)} target="_blank" rel="noreferrer">Open</a>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default Deployments;
