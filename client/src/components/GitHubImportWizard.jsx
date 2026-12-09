import { useCallback, useEffect, useMemo, useState } from 'react';
import { endpoints } from '../services/api';
import { Modal, Spinner } from './Ui';
import { useToast } from '../context/ToastContext';
import { timeAgo } from '../utils/format';

function TreeNode({ node, depth = 0 }) {
  const [open, setOpen] = useState(depth < 2);
  if (node.type === 'file') {
    return (
      <div className="tree-row" style={{ paddingLeft: 8 + depth * 14 }}>
        <span className="tree-icon">·</span> {node.name}
      </div>
    );
  }
  return (
    <div>
      <button
        type="button"
        className="tree-row tree-dir"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="tree-icon">{open ? '▾' : '▸'}</span> {node.name}/
      </button>
      {open && (node.children || []).map((child) => (
        <TreeNode key={child.path || child.name} node={child} depth={depth + 1} />
      ))}
    </div>
  );
}

function RepoBrowser({ onPick, onClose }) {
  const { error: toastError } = useToast();
  const [repos, setRepos] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async (targetPage, append) => {
    if (append) setLoadingMore(true); else { setLoading(true); setError(null); }
    try {
      const data = await endpoints.githubRepos(targetPage, 50);
      const list = data.repositories || [];
      setRepos((prev) => (append ? [...prev, ...list] : list));
      setPage(targetPage);
      setHasMore(Boolean(data.hasMore));
    } catch (err) {
      setError(err);
      toastError(err.message);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [toastError]);

  useEffect(() => { load(1, false); }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter((r) =>
      (r.fullName || '').toLowerCase().includes(q)
      || (r.description || '').toLowerCase().includes(q)
      || (r.language || '').toLowerCase().includes(q)
      || (r.owner || '').toLowerCase().includes(q));
  }, [repos, query]);

  return (
    <Modal title="Import from GitHub" size="lg" onClose={onClose}>
      <div className="field" style={{ marginBottom: 12 }}>
        <input
          className="input"
          placeholder="Search loaded repositories…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="hint">
          {repos.length} repository{repos.length === 1 ? '' : 'ies'} loaded
          {hasMore ? ' — more available on GitHub' : ''}
        </span>
      </div>

      {loading ? (
        <div className="loading-block"><Spinner /> Loading repositories…</div>
      ) : error ? (
        <div className="alert alert-error">
          <div>
            <strong>{error.message}</strong>
            {error.code === 'GITHUB_NOT_CONNECTED' ? (
              <div className="hint" style={{ marginTop: 6 }}>
                <a href="/api/github/connect">Connect your GitHub account</a> to browse repositories.
              </div>
            ) : null}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <p className="muted">
          {query ? 'No loaded repository matches your search.' : 'No repositories found for the connected GitHub account.'}
          {hasMore ? ' Use "Load more" to fetch additional pages.' : ''}
        </p>
      ) : (
        <div style={{ maxHeight: 380, overflowY: 'auto' }}>
          {filtered.map((repo) => (
            <button
              key={repo.id}
              type="button"
              className="row-between"
              style={{ width: '100%', textAlign: 'left', padding: '12px 10px', border: 0, borderBottom: '1px solid var(--ink-100)', background: 'none', cursor: 'pointer' }}
              onClick={() => onPick(repo)}
            >
              <span style={{ minWidth: 0 }}>
                <strong>{repo.fullName}</strong>
                <div className="tiny muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {repo.description || 'No description'}
                </div>
                <div className="tiny muted">
                  {repo.language ? `${repo.language} · ` : ''}
                  updated {repo.pushedAt || repo.updatedAt ? timeAgo(repo.pushedAt || repo.updatedAt) : '—'}
                  {repo.private ? ' · private' : ' · public'}
                </div>
              </span>
              <span className="row tiny" style={{ flexShrink: 0 }}>
                <span className="pill">{repo.defaultBranch || 'main'}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => load(1, false)} disabled={loading}>
          Refresh
        </button>
        {hasMore ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => load(page + 1, true)} disabled={loadingMore}>
            {loadingMore ? <Spinner /> : null} Load more
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

function ComponentConfig({ title, component, candidates, dirOptions, onChange, kind }) {
  const set = (key, value) => onChange({ ...component, [key]: value });
  const dirValue = component.rootDir === undefined ? '' : component.rootDir;
  const customDir = dirValue !== '' && !dirOptions.includes(dirValue);

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="card-head">
        <h3 style={{ margin: 0 }}>{title}</h3>
        <label className="checkbox-row">
          <input type="checkbox" checked={Boolean(component.enabled)} onChange={(e) => set('enabled', e.target.checked)} />
          Enabled
        </label>
      </div>
      {component.enabled ? (
        <div>
          <div className="grid-2">
            <div className="field">
              <label>Root directory</label>
              <select
                className="select"
                value={customDir ? '__custom' : dirValue}
                onChange={(e) => {
                  if (e.target.value === '__custom') onChange({ ...component, rootDir: dirValue || candidates[0]?.path || '' });
                  else set('rootDir', e.target.value);
                }}
              >
                <option value="">(repository root)</option>
                {dirOptions.map((d) => <option key={d} value={d}>{d === '' ? '(repository root)' : `/${d}`}</option>)}
                <option value="__custom">Custom directory…</option>
              </select>
              {customDir ? (
                <input
                  className="input"
                  style={{ marginTop: 6 }}
                  placeholder="apps/web"
                  value={dirValue}
                  onChange={(e) => set('rootDir', e.target.value)}
                />
              ) : null}
            </div>
            {kind === 'backend' ? (
              <div className="field">
                <label>Port</label>
                <input className="input" type="number" min="1" max="65535" value={component.port ?? ''} onChange={(e) => set('port', e.target.value === '' ? '' : Number(e.target.value))} />
              </div>
            ) : (
              <div className="field">
                <label>Output directory</label>
                <input className="input" value={component.outputDir || ''} onChange={(e) => set('outputDir', e.target.value)} placeholder="dist" />
              </div>
            )}
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Install command</label>
              <input className="input" value={component.installCommand || ''} onChange={(e) => set('installCommand', e.target.value)} placeholder="npm install" />
            </div>
            <div className="field">
              <label>{kind === 'backend' ? 'Build command (optional)' : 'Build command'}</label>
              <input className="input" value={component.buildCommand || ''} onChange={(e) => set('buildCommand', e.target.value)} placeholder={kind === 'backend' ? 'npm run build' : 'npm run build'} />
            </div>
          </div>
          {kind === 'backend' ? (
            <div className="grid-2">
              <div className="field">
                <label>Start command</label>
                <input className="input" value={component.startCommand || ''} onChange={(e) => set('startCommand', e.target.value)} placeholder="npm start" />
              </div>
              <div className="field">
                <label>Health check path</label>
                <input className="input" value={component.healthCheckPath || '/'} onChange={(e) => set('healthCheckPath', e.target.value)} placeholder="/" />
              </div>
            </div>
          ) : (
            <label className="checkbox-row">
              <input type="checkbox" checked={component.spaFallback !== false} onChange={(e) => set('spaFallback', e.target.checked)} />
              Single-page app fallback
            </label>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AnalyzeStep({ repo, onBack, onComplete }) {
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [frontend, setFrontend] = useState({ enabled: false, rootDir: '', installCommand: '', buildCommand: '', outputDir: 'dist', spaFallback: true });
  const [backend, setBackend] = useState({ enabled: false, rootDir: '', installCommand: '', buildCommand: '', startCommand: '', port: 3000, healthCheckPath: '/' });
  const [showTree, setShowTree] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    endpoints.githubAnalyzeRepo(repo.owner, repo.name, repo.defaultBranch)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        const candidates = result.analysis?.candidates || [];
        const feCandidate = candidates.find((c) => c.role === 'frontend' || c.role === 'fullstack');
        const beCandidate = candidates.find((c) => c.role === 'backend' || c.role === 'fullstack');
        const isWorkspace = Boolean(result.analysis?.isWorkspace);
        const workspaceManager = result.analysis?.workspaceManager;

        if (feCandidate) {
          setFrontend({
            enabled: true,
            rootDir: feCandidate.path === '.' ? '' : feCandidate.path,
            installCommand: feCandidate.scripts?.install || 'npm install',
            buildCommand: feCandidate.scripts?.build || 'npm run build',
            outputDir: feCandidate.outputDir || 'dist',
            spaFallback: true,
          });
        }
        if (beCandidate) {
          setBackend({
            enabled: true,
            rootDir: beCandidate.path === '.' ? '' : beCandidate.path,
            installCommand: beCandidate.scripts?.install || 'npm install',
            buildCommand: beCandidate.scripts?.build || '',
            startCommand: beCandidate.scripts?.start || 'npm start',
            port: beCandidate.port || 3000,
            healthCheckPath: beCandidate.healthCheckPath || '/',
          });
        }
        if (isWorkspace) {
          const wsInstall = workspaceManager === 'pnpm' ? 'pnpm install' : workspaceManager === 'yarn' ? 'yarn install' : workspaceManager === 'bun' ? 'bun install' : 'npm install';
          setFrontend((f) => ({ ...f, installCommand: wsInstall }));
          setBackend((b) => ({ ...b, installCommand: wsInstall }));
        }
      })
      .catch((err) => { if (!cancelled) { setError(err); toastError(err.message); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [repo, toastError]);

  const dirOptions = useMemo(() => {
    const dirs = new Set(['']);
    for (const c of (data?.analysis?.candidates || [])) {
      if (c.path && c.path !== '.') dirs.add(c.path);
    }
    // Also offer parent dirs of candidates for monorepo layouts.
    for (const c of (data?.analysis?.candidates || [])) {
      let p = c.path || '';
      while (p.includes('/')) {
        p = p.slice(0, p.lastIndexOf('/'));
        if (p) dirs.add(p);
      }
    }
    return [...dirs].sort();
  }, [data]);

  const handleComplete = () => {
    const meta = data?.repository || {};
    const owner = repo.owner || meta.owner;
    const name = repo.name || meta.name;
    onComplete({
      name: name || 'imported-project',
      repoUrl: meta.cloneUrl || `https://github.com/${owner}/${name}.git`,
      branch: data?.ref || repo.defaultBranch || 'main',
      repo: {
        owner, name,
        repoId: meta.id ?? repo.id ?? null,
        htmlUrl: meta.htmlUrl || repo.htmlUrl || '',
        cloneUrl: meta.cloneUrl || `https://github.com/${owner}/${name}.git`,
        private: Boolean(meta.private ?? repo.private),
        defaultBranch: data?.ref || repo.defaultBranch || 'main',
      },
      workspaceRoot: data?.analysis?.workspaceRoot || '',
      type: suggestions_type(data),
      framework: (data?.analysis?.candidates || []).find((c) => (c.role === 'frontend' || c.role === 'fullstack') && c.framework)?.framework || '',
      frontend,
      backend,
    });
  };

  function suggestions_type(d) {
    const s = d?.analysis?.suggestions?.type;
    return s || (frontend.enabled && backend.enabled ? 'monorepo' : frontend.enabled ? 'react' : backend.enabled ? 'node' : 'static');
  }

  if (loading) {
    return (
      <Modal title={`Analyzing ${repo.fullName}`} size="lg" onClose={onBack}>
        <div className="loading-block"><Spinner /> Reading repository structure and detecting components…</div>
      </Modal>
    );
  }

  if (error) {
    return (
      <Modal title="Repository analysis failed" size="lg" onClose={onBack}>
        <div className="alert alert-error"><div>{error.message}</div></div>
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
        </div>
      </Modal>
    );
  }

  const analysis = data?.analysis || {};
  const candidates = analysis.candidates || [];

  return (
    <Modal title={`Configure ${repo.fullName}`} size="lg" onClose={onBack}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="tiny muted">
          {data?.repository?.private ? 'Private repository' : 'Public repository'} · default branch{' '}
          <span className="mono">{data?.ref}</span>
          {analysis.isWorkspace ? ` · ${analysis.workspaceManager || 'npm'} workspace detected` : ''}
        </div>

        {(analysis.warnings || []).map((w, i) => (
          <div key={i} className="alert alert-info"><div>{w}</div></div>
        ))}

        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowTree((v) => !v)}>
            {showTree ? '▾' : '▸'} Repository file tree
          </button>
          {showTree ? (
            <div className="card" style={{ marginTop: 8, maxHeight: 260, overflowY: 'auto', padding: '8px 12px' }}>
              {(data?.tree || []).length === 0 ? (
                <p className="muted tiny">Tree unavailable.</p>
              ) : (
                data.tree.map((node) => <TreeNode key={node.path || node.name} node={node} />)
              )}
            </div>
          ) : null}
        </div>

        {candidates.length ? (
          <div className="tiny muted">
            Detected {candidates.length} application {candidates.length === 1 ? 'directory' : 'directories'}:
            {' '}{candidates.slice(0, 6).map((c) => `${c.path === '.' ? '/' : `/${c.path}`} (${c.role})`).join(', ')}
            {candidates.length > 6 ? '…' : ''}
          </div>
        ) : null}

        <ComponentConfig title="Frontend" component={frontend} candidates={candidates} dirOptions={dirOptions} onChange={setFrontend} kind="frontend" />
        <ComponentConfig title="Backend" component={backend} candidates={candidates} dirOptions={dirOptions} onChange={setBackend} kind="backend" />

        {analysis.workspaceRoot ? (
          <div className="tiny muted">
            Workspace root: <span className="mono">{analysis.workspaceRoot === '.' ? '/' : analysis.workspaceRoot}</span> — dependencies install from the workspace root.
          </div>
        ) : null}

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onBack}>Back</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleComplete}
            disabled={!frontend.enabled && !backend.enabled}
          >
            Use this configuration
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function GitHubImportWizard({ onClose, onComplete }) {
  const [step, setStep] = useState('repos');
  const [repo, setRepo] = useState(null);

  return step === 'repos' ? (
    <RepoBrowser
      onClose={onClose}
      onPick={(selected) => { setRepo(selected); setStep('analyze'); }}
    />
  ) : (
    <AnalyzeStep
      repo={repo}
      onBack={() => setStep('repos')}
      onComplete={(payload) => { onComplete(payload); onClose(); }}
    />
  );
}

export default GitHubImportWizard;
