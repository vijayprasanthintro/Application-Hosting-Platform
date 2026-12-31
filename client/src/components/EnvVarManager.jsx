import { useMemo, useState } from 'react';
import { endpoints } from '../services/api';
import { Modal, Spinner, EmptyState } from './Ui';
import { useToast } from '../context/ToastContext';

const SCOPE_LABEL = { frontend: 'Frontend', backend: 'Backend', both: 'Frontend + Backend' };

function EnvRow({ entry, onEdit, onDelete }) {
  const { success } = useToast();
  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(entry.name);
      success(`Copied ${entry.name}.`);
    } catch {
      /* clipboard may be unavailable on insecure origins */
    }
  };
  return (
    <tr>
      <td className="mono">{entry.name}</td>
      <td className="mono tiny">
        {entry.isSecret ? <span className="mask">{entry.valueMasked || '••••••••'}</span> : (entry.value || '')}
      </td>
      <td><span className="pill">{SCOPE_LABEL[entry.scope] || entry.scope}</span></td>
      <td>{entry.isSecret ? <span className="badge badge-violet">Secret</span> : <span className="badge badge-neutral">Plain</span>}</td>
      <td>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={copyName}>Copy name</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(entry)}>Edit</button>
          <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => onDelete(entry)}>Delete</button>
        </div>
      </td>
    </tr>
  );
}

/** Parse .env / KEY=value text. Supports comments, `export`, quotes and values containing '='. */
export function parseEnvText(text) {
  const entries = new Map();
  const errors = [];
  String(text || '').split(/\r?\n/).forEach((raw, index) => {
    let line = raw.trim();
    if (!line || line.startsWith('#')) return;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq === -1) {
      errors.push(`Line ${index + 1}: expected NAME=value`);
      return;
    }
    const name = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2
      && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      errors.push(`Line ${index + 1}: invalid name "${name}"`);
      return;
    }
    if (entries.has(name)) entries.delete(name); // last occurrence wins
    entries.set(name, { name, value });
  });
  return { entries: [...entries.values()], errors };
}

export function EnvVarManager({ projectId, env = [], onChange }) {
  const { success, error: toastError } = useToast();
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const [form, setForm] = useState({ name: '', value: '', scope: 'backend', isSecret: true });

  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState('all');

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkScope, setBulkScope] = useState('backend');
  const [bulkSecret, setBulkSecret] = useState(true);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState(null);

  const filteredEnv = useMemo(() => {
    const q = search.trim().toLowerCase();
    return env.filter((entry) => {
      if (scopeFilter !== 'all' && entry.scope !== scopeFilter) return false;
      if (q && !entry.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [env, search, scopeFilter]);

  const bulkPreview = useMemo(() => parseEnvText(bulkText), [bulkText]);

  const openAdd = () => { setForm({ name: '', value: '', scope: 'backend', isSecret: true }); setFormError(null); setAdding(true); };
  const openEdit = (entry) => { setForm({ name: entry.name, value: '', scope: entry.scope, isSecret: entry.isSecret }); setFormError(null); setEditing(entry); };
  const closeModal = () => { setAdding(false); setEditing(null); setFormError(null); };

  const submitAdd = async () => {
    setBusy(true);
    setFormError(null);
    try {
      const result = await endpoints.addEnv(projectId, { name: form.name, value: form.value, scope: form.scope, isSecret: form.isSecret });
      onChange(result.env);
      success(`Added ${form.name}.`);
      closeModal();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  };

  const submitEdit = async () => {
    setBusy(true);
    setFormError(null);
    try {
      const body = { scope: form.scope, isSecret: form.isSecret };
      if (form.value) body.value = form.value;
      const result = await endpoints.updateEnv(projectId, editing.id, body);
      onChange(result.env);
      success(`Updated ${form.name}.`);
      closeModal();
    } catch (err) {
      setFormError(err);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async (entry) => {
    if (!window.confirm(`Delete environment variable ${entry.name}? This cannot be undone.`)) return;
    try {
      const result = await endpoints.deleteEnv(projectId, entry.id);
      onChange(result.env);
      success(`Deleted ${entry.name}.`);
    } catch (err) {
      toastError(err.message);
    }
  };

  const openBulk = () => {
    setBulkText('');
    setBulkScope('backend');
    setBulkSecret(true);
    setBulkResult(null);
    setBulkOpen(true);
  };

  const submitBulk = async () => {
    const { entries } = parseEnvText(bulkText);
    if (!entries.length) {
      setBulkResult({ error: 'No valid variables found. Use one NAME=value per line.' });
      return;
    }
    setBulkBusy(true);
    setBulkResult(null);
    try {
      const result = await endpoints.bulkEnv(projectId, {
        variables: entries.map((entry) => ({ ...entry, scope: bulkScope, isSecret: bulkSecret })),
        defaultScope: bulkScope,
        isSecret: bulkSecret,
      });
      onChange(result.env);
      setBulkResult(result);
      const msg = `${result.added} added, ${result.updated} updated${result.rejected?.length ? `, ${result.rejected.length} rejected` : ''}.`;
      if (result.rejected?.length) toastError(`Bulk import finished with warnings: ${msg}`);
      else success(`Bulk import complete: ${msg}`);
      if (!result.rejected?.length) {
        setBulkText('');
        setBulkOpen(false);
      }
    } catch (err) {
      setBulkResult({ error: err.message });
      toastError(err.message);
    } finally {
      setBulkBusy(false);
    }
  };

  const modalOpen = adding || Boolean(editing);

  return (
    <div className="card card-flush">
      <div className="card-head" style={{ padding: '18px 20px 0' }}>
        <div>
          <h3 style={{ margin: 0 }}>Environment variables</h3>
          <span className="card-sub">Only backend runtimes receive secrets. Frontend variables are public and must be marked plain.</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={openBulk}>Bulk import</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openAdd}>Add variable</button>
        </div>
      </div>

      {env.length > 0 ? (
        <div className="row" style={{ padding: '12px 20px 0', gap: 8, flexWrap: 'wrap' }}>
          <input
            className="input"
            style={{ maxWidth: 260 }}
            placeholder="Search by name…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="select" style={{ maxWidth: 200 }} value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)}>
            <option value="all">All scopes</option>
            <option value="both">Frontend + Backend</option>
            <option value="frontend">Frontend</option>
            <option value="backend">Backend</option>
          </select>
          <span className="tiny muted" style={{ alignSelf: 'center' }}>
            {filteredEnv.length} of {env.length} shown
          </span>
        </div>
      ) : null}

      {env.length === 0 ? (
        <div style={{ padding: '0 20px 20px' }}>
          <EmptyState icon="≡" title="No environment variables" description="Add variables to make them available to your builds and running application." />
        </div>
      ) : filteredEnv.length === 0 ? (
        <div style={{ padding: '0 20px 20px' }}>
          <p className="muted" style={{ margin: 0 }}>No variables match the current search or scope filter.</p>
        </div>
      ) : (
        <div className="table-responsive">
          <table className="env-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Value</th>
                <th>Scope</th>
                <th>Type</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filteredEnv.map((entry) => (
                <EnvRow key={entry.id} entry={entry} onEdit={openEdit} onDelete={confirmDelete} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen ? (
        <Modal
          title={adding ? 'Add environment variable' : `Edit ${editing?.name}`}
          onClose={busy ? () => {} : closeModal}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={adding ? submitAdd : submitEdit} disabled={busy}>
                {busy ? <Spinner /> : null} {adding ? 'Add variable' : 'Save changes'}
              </button>
            </>
          )}
        >
          {formError ? (
            <div className="alert alert-error">
              <div>
                <strong>{formError.message}</strong>
                {Array.isArray(formError.details) ? <ul>{formError.details.map((d, i) => <li key={i}>{d.message}</li>)}</ul> : null}
              </div>
            </div>
          ) : null}
          {adding ? (
            <div className="field">
              <label htmlFor="env-name">Name</label>
              <input id="env-name" className="input mono" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="DATABASE_URL" />
              <span className="hint">Letters, digits and underscores; must not start with a digit.</span>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="env-value">Value {editing ? '(leave blank to keep current value)' : null}</label>
            <input id="env-value" className="input mono" type={form.isSecret ? 'password' : 'text'} value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder={editing ? '••••••••' : 'value'} autoComplete="off" />
            {editing && editing.bundledWarning ? <span className="error">{editing.bundledWarning}</span> : null}
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="env-scope">Scope</label>
              <select id="env-scope" className="select" disabled={form.isSecret} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
                <option value="both">Frontend + Backend</option>
                <option value="frontend">Frontend</option>
                <option value="backend">Backend</option>
              </select>
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <label htmlFor="env-secret">Visibility</label>
              <label className="checkbox-row" htmlFor="env-secret">
                <input id="env-secret" type="checkbox" checked={form.isSecret} onChange={(e) => setForm({ ...form, isSecret:e.target.checked, scope:e.target.checked?'backend':form.scope })} />
                Store as secret
              </label>
            </div>
          </div>
        </Modal>
      ) : null}

      {bulkOpen ? (
        <Modal
          title="Bulk import environment variables"
          size="lg"
          onClose={bulkBusy ? () => {} : () => setBulkOpen(false)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setBulkOpen(false)} disabled={bulkBusy}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={submitBulk} disabled={bulkBusy || bulkPreview.entries.length === 0}>
                {bulkBusy ? <Spinner /> : null} Import {bulkPreview.entries.length ? `${bulkPreview.entries.length} variable${bulkPreview.entries.length === 1 ? '' : 's'}` : ''}
              </button>
            </>
          )}
        >
          <div className="field">
            <label htmlFor="bulk-env">Paste variables (.env or KEY=value format)</label>
            <textarea
              id="bulk-env"
              className="textarea mono"
              rows={10}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'MONGODB_URI=mongodb+srv://...\nJWT_SECRET=change-me\nNODE_ENV=production\nAPI_URL="https://example.com"'}
              spellCheck="false"
            />
            <span className="hint">
              One variable per line. Comments (#) and export prefixes are ignored. Quoted values are unquoted; values may contain "=".
              Existing variables with the same name and scope are updated.
            </span>
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="bulk-scope">Scope for imported variables</label>
              <select id="bulk-scope" className="select" disabled={bulkSecret} value={bulkScope} onChange={(e) => setBulkScope(e.target.value)}>
                <option value="both">Frontend + Backend</option>
                <option value="backend">Backend only</option>
                <option value="frontend">Frontend only</option>
              </select>
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <label>Visibility</label>
              <label className="checkbox-row">
                <input type="checkbox" checked={bulkSecret} onChange={(e) => {setBulkSecret(e.target.checked);if(e.target.checked)setBulkScope('backend');}} />
                Store as secrets (mask values)
              </label>
            </div>
          </div>

          <div className="tiny muted">
            Preview: <strong>{bulkPreview.entries.length}</strong> valid variable{bulkPreview.entries.length === 1 ? '' : 's'}
            {bulkPreview.errors.length ? <> · <span style={{ color: 'var(--red-500, #c33)' }}>{bulkPreview.errors.length} rejected line{bulkPreview.errors.length === 1 ? '' : 's'}</span></> : null}
            {bulkPreview.entries.length ? <> · {bulkPreview.entries.slice(0, 8).map((entry) => entry.name).join(', ')}{bulkPreview.entries.length > 8 ? '…' : ''}</> : null}
          </div>
          {bulkPreview.errors.length ? (
            <ul className="tiny" style={{ color: 'var(--red-500, #c33)', margin: '4px 0 0', paddingLeft: 18 }}>
              {bulkPreview.errors.slice(0, 6).map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          ) : null}

          {bulkResult ? (
            bulkResult.error ? (
              <div className="alert alert-error" style={{ marginTop: 8 }}><div>{bulkResult.error}</div></div>
            ) : (
              <div className={`alert ${bulkResult.rejected?.length ? 'alert-info' : 'alert-info'}`} style={{ marginTop: 8 }}>
                <div>
                  <strong>{bulkResult.added} added · {bulkResult.updated} updated · {bulkResult.rejected?.length || 0} rejected.</strong>
                  {bulkResult.rejected?.length ? (
                    <ul>{bulkResult.rejected.slice(0, 6).map((r, i) => <li key={i}>{r.name || `entry ${r.index}`}: {r.message}</li>)}</ul>
                  ) : null}
                </div>
              </div>
            )
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}

export default EnvVarManager;
