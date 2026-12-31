import { useCallback, useEffect, useMemo, useState } from 'react';
import { frontendDefaults } from '../utils/deployment';
import { endpoints } from '../services/api';
import { Modal, Spinner } from './Ui';
import { useToast } from '../context/ToastContext';
import { GitHubImportWizard } from './GitHubImportWizard';

const TYPES = [
  { value: 'static', label: 'Static website (HTML/CSS/JS)', frontend: true, backend: false },
  { value: 'react', label: 'React frontend', frontend: true, backend: false },
  { value: 'node', label: 'Node.js / Express backend', frontend: false, backend: true },
  { value: 'mern', label: 'Full-stack MERN', frontend: true, backend: true },
  { value: 'monorepo', label: 'Monorepository (frontend + backend)', frontend: true, backend: true },
];

function emptyForm() {
  return {
    name: '',
    description: '',
    type: 'react',
    framework: '',
    repoUrl: '',
    branch: 'main',
    workspaceRoot: '',
    frontend: { enabled: true, rootDir: '', installCommand: 'npm install', buildCommand: 'npm run build', outputDir: 'dist', spaFallback: true },
    backend: { enabled: false, rootDir: '', installCommand: 'npm install', buildCommand: '', startCommand: 'npm start', port: 3000, healthCheckPath: '/', authCheckPath:'' },
  };
}

function fromProject(project) {
  const base = emptyForm();
  return {
    ...base,
    name: project.name || '',
    description: project.description || '',
    type: project.type || 'react',
    framework: project.framework || '',
    repoUrl: project.repoUrl || '',
    branch: project.branch || 'main',
    workspaceRoot: project.workspaceRoot || '',
    frontend: { ...base.frontend, ...(project.frontend || {}) },
    backend: { ...base.backend, ...(project.backend || {}) },
  };
}

export function RepoPicker({ onSelect, onClose }) {
  const { error: toastError } = useToast();
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await endpoints.githubRepos(1);
      setRepos(data.repositories || []);
    } catch (err) {
      setLoadError(err);
      toastError(err.message);
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => { load(); }, [load]);

  return (
    <Modal title="Select a GitHub repository" size="lg" onClose={onClose}>
      {loading ? (
        <div className="loading-block"><Spinner /> Loading repositories…</div>
      ) : loadError ? (
        <div className="alert alert-error">{loadError.message}</div>
      ) : repos.length === 0 ? (
        <p className="muted">No repositories found for the connected GitHub account.</p>
      ) : (
        <div style={{ maxHeight: 420, overflowY: 'auto' }}>
          {repos.map((repo) => (
            <button
              key={repo.id}
              type="button"
              className="row-between"
              style={{ width: '100%', textAlign: 'left', padding: '12px 10px', border: 0, borderBottom: '1px solid var(--ink-100)', background: 'none', cursor: 'pointer' }}
              onClick={() => onSelect(repo)}
            >
              <span>
                <strong>{repo.fullName}</strong>
                <div className="tiny muted">{repo.description || 'No description'}</div>
              </span>
              <span className="row tiny">
                {repo.private ? <span className="pill">private</span> : <span className="pill">public</span>}
                <span className="pill">{repo.defaultBranch}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function ProjectForm({ initial, onSubmit, submitLabel = 'Create project', busy, error, githubConnected, autoImport = false }) {
  const [form, setForm] = useState(() => (initial ? fromProject(initial) : emptyForm()));
  const [manualToggles, setManualToggles] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [showImportWizard, setShowImportWizard] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState(null);

  useEffect(() => {
    if (autoImport && githubConnected) setShowImportWizard(true);
  }, [autoImport, githubConnected]);

  useEffect(() => {
    if (initial) setForm(fromProject(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial && initial.id]);

  const typeMeta = useMemo(() => TYPES.find((t) => t.value === form.type) || TYPES[0], [form.type]);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const setComponent = (component, key, value) => setForm((prev) => ({ ...prev, [component]: { ...prev[component], [key]: value } }));

  const changeType = (value) => {
    const meta = TYPES.find((t) => t.value === value) || TYPES[0];
    setForm((prev) => ({
      ...prev,
      type: value,
      frontend: { ...frontendDefaults(prev.frontend,prev.type,value), enabled: manualToggles ? prev.frontend.enabled : meta.frontend },
      backend: manualToggles ? prev.backend : { ...prev.backend, enabled: meta.backend },
    }));
  };

  const validateRepo = async () => {
    if (!form.repoUrl) return;
    setValidating(true);
    setValidation(null);
    try {
      const data = await endpoints.githubValidate(form.repoUrl);
      setValidation(data);
    } catch (err) {
      setValidation({ ok: false, message: err.message });
    } finally {
      setValidating(false);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    onSubmit(form);
  };

  return (
    <form onSubmit={submit} className="stack" style={{ gap: 20 }}>
      {error ? (
        <div className="alert alert-error">
          <div>
            <strong>{error.message}</strong>
            {Array.isArray(error.details) ? (
              <ul>{error.details.map((d, i) => <li key={i}>{d.field}: {d.message}</li>)}</ul>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head"><h3>Project details</h3></div>
        <div className="field">
          <label htmlFor="pf-name">Project name</label>
          <input id="pf-name" className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="my-portfolio" maxLength={60} required />
        </div>
        <div className="field">
          <label htmlFor="pf-desc">Description</label>
          <textarea id="pf-desc" className="textarea" value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Short description of this application" maxLength={500} />
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="pf-type">Project type</label>
            <select id="pf-type" className="select" value={form.type} onChange={(e) => changeType(e.target.value)}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="pf-framework">Framework / runtime (optional)</label>
            <input id="pf-framework" className="input" value={form.framework} onChange={(e) => set('framework', e.target.value)} placeholder="Vite, Express, CRA…" maxLength={60} />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Repository</h3>
          {githubConnected ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowImportWizard(true)}>Import from GitHub</button>
          ) : (
            <span className="card-sub">Connect GitHub in Settings to browse and import repositories</span>
          )}
        </div>
        <div className="field">
          <label htmlFor="pf-repo">Repository URL</label>
          <div className="row">
            <input id="pf-repo" className="input" value={form.repoUrl} onChange={(e) => { set('repoUrl', e.target.value); setValidation(null); }} placeholder="https://github.com/owner/repo" />
            <button type="button" className="btn btn-secondary nowrap" onClick={validateRepo} disabled={!form.repoUrl || validating}>
              {validating ? <Spinner /> : null} Check
            </button>
          </div>
          <span className="hint">Only https://github.com/owner/repo URLs are supported.</span>
          {validation ? (
            <span className={validation.ok ? 'hint' : 'error'} style={{ color: validation.ok ? 'var(--green-500)' : undefined }}>
              {validation.ok ? `Accessible${validation.repo ? ` · default branch ${validation.repo.defaultBranch}${validation.repo.private ? ' · private' : ''}` : ''}` : validation.message}
            </span>
          ) : null}
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="pf-branch">Branch</label>
            <input id="pf-branch" className="input" value={form.branch} onChange={(e) => set('branch', e.target.value)} placeholder="main" maxLength={200} />
          </div>
          <div className="field">
            <label htmlFor="pf-workspace">Workspace root (monorepo)</label>
            <input id="pf-workspace" className="input" value={form.workspaceRoot} onChange={(e) => set('workspaceRoot', e.target.value)} placeholder=". (repository root)" />
            <span className="hint">Leave blank to install in each component directory. Enter a dot to install at the repository root.</span>
          </div>
        </div>
      </div>

      {typeMeta.frontend || form.frontend.enabled ? (
        <div className="card">
          <div className="card-head">
            <h3>Frontend configuration</h3>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.frontend.enabled} onChange={(e) => { setManualToggles(true); setComponent('frontend', 'enabled', e.target.checked); }} />
              Enabled
            </label>
          </div>
          <div className={form.frontend.enabled ? '' : 'hidden'}>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="fe-root">Root directory</label>
                <input id="fe-root" className="input" value={form.frontend.rootDir} onChange={(e) => setComponent('frontend', 'rootDir', e.target.value)} placeholder="client" />
                <span className="hint">Relative to the repository root.</span>
              </div>
              <div className="field">
                <label htmlFor="fe-output">Output directory</label>
                <input id="fe-output" className="input" value={form.frontend.outputDir} onChange={(e) => setComponent('frontend', 'outputDir', e.target.value)} placeholder="dist" />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="fe-install">Install command</label>
                <input id="fe-install" className="input" value={form.frontend.installCommand} onChange={(e) => setComponent('frontend', 'installCommand', e.target.value)} placeholder="npm install" />
              </div>
              <div className="field">
                <label htmlFor="fe-build">Build command</label>
                <input id="fe-build" className="input" value={form.frontend.buildCommand} onChange={(e) => setComponent('frontend', 'buildCommand', e.target.value)} placeholder="npm run build" />
              </div>
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.frontend.spaFallback !== false} onChange={(e) => setComponent('frontend', 'spaFallback', e.target.checked)} />
              Single-page app fallback (route unknown paths to index.html)
            </label>
          </div>
        </div>
      ) : null}

      {typeMeta.backend || form.backend.enabled ? (
        <div className="card">
          <div className="card-head">
            <h3>Backend configuration</h3>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.backend.enabled} onChange={(e) => { setManualToggles(true); setComponent('backend', 'enabled', e.target.checked); }} />
              Enabled
            </label>
          </div>
          <div className={form.backend.enabled ? '' : 'hidden'}>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="be-root">Root directory</label>
                <input id="be-root" className="input" value={form.backend.rootDir} onChange={(e) => setComponent('backend', 'rootDir', e.target.value)} placeholder="server" />
              </div>
              <div className="field">
                <label htmlFor="be-port">Application port</label>
                <input id="be-port" className="input" type="number" min="1" max="65535" value={form.backend.port} onChange={(e) => setComponent('backend', 'port', e.target.value === '' ? '' : Number(e.target.value))} placeholder="3000" />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="be-install">Install command</label>
                <input id="be-install" className="input" value={form.backend.installCommand} onChange={(e) => setComponent('backend', 'installCommand', e.target.value)} placeholder="npm install" />
              </div>
              <div className="field">
                <label htmlFor="be-build">Build command</label>
                <input id="be-build" className="input" value={form.backend.buildCommand} onChange={(e) => setComponent('backend', 'buildCommand', e.target.value)} placeholder="npm run build (optional)" />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label htmlFor="be-start">Start command</label>
                <input id="be-start" className="input" value={form.backend.startCommand} onChange={(e) => setComponent('backend', 'startCommand', e.target.value)} placeholder="npm start" />
              </div>
              <div className="field">
                <label htmlFor="be-health">Health check path</label>
                <input id="be-health" className="input" value={form.backend.healthCheckPath} onChange={(e) => setComponent('backend', 'healthCheckPath', e.target.value)} placeholder="/" />
              </div>
            </div>
            {form.frontend.enabled && <div className="field">
              <label htmlFor="be-protected">Protected API route</label>
              <input id="be-protected" className="input" value={form.backend.authCheckPath || ''} onChange={e=>setComponent('backend','authCheckPath',e.target.value)} placeholder="/api/auth/me" />
              <span className="hint">Full-stack checks expect 401 or 403 here without a session. The default is /api/auth/me. Use an API health route that returns JSON. A health path of / uses /api/health in full-stack mode.</span>
            </div>}
          </div>
        </div>
      ) : null}

      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? <Spinner /> : null}
          {submitLabel}
        </button>
      </div>

      {showImportWizard ? (
        <GitHubImportWizard
          onClose={() => setShowImportWizard(false)}
          onComplete={(payload) => {
            setForm((prev) => ({
              ...prev,
              name: prev.name || payload.name || prev.name,
              repoUrl: payload.repoUrl || prev.repoUrl,
              branch: payload.branch || prev.branch,
              workspaceRoot: payload.workspaceRoot || '',
              type: payload.type || prev.type,
              framework: payload.framework || prev.framework,
              frontend: { ...prev.frontend, ...(payload.frontend || {}) },
              backend: { ...prev.backend, ...(payload.backend || {}) },
            }));
            setManualToggles(true);
            setValidation(null);
          }}
        />
      ) : null}

      {showPicker ? (
        <RepoPicker
          onClose={() => setShowPicker(false)}
          onSelect={(repo) => {
            setForm((prev) => ({ ...prev, repoUrl: repo.cloneUrl || repo.htmlUrl, branch: repo.defaultBranch || prev.branch }));
            setShowPicker(false);
          }}
        />
      ) : null}
    </form>
  );
}

export default ProjectForm;
