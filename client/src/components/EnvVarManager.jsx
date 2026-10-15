import { useState } from 'react';
import { endpoints } from '../services/api';
import { Modal, Spinner, EmptyState } from './Ui';
import { useToast } from '../context/ToastContext';

const SCOPE_LABEL = { frontend: 'Frontend', backend: 'Backend', both: 'Frontend + Backend' };

function EnvRow({ entry, onEdit, onDelete }) {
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
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onEdit(entry)}>Edit</button>
          <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => onDelete(entry)}>Delete</button>
        </div>
      </td>
    </tr>
  );
}

export function EnvVarManager({ projectId, env = [], onChange }) {
  const { success, error: toastError } = useToast();
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const [form, setForm] = useState({ name: '', value: '', scope: 'both', isSecret: true });

  const openAdd = () => { setForm({ name: '', value: '', scope: 'both', isSecret: true }); setFormError(null); setAdding(true); };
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

  const modalOpen = adding || Boolean(editing);

  return (
    <div className="card card-flush">
      <div className="card-head" style={{ padding: '18px 20px 0' }}>
        <div>
          <h3 style={{ margin: 0 }}>Environment variables</h3>
          <span className="card-sub">Secrets are encrypted at rest and redacted from build logs.</span>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={openAdd}>Add variable</button>
      </div>
      {env.length === 0 ? (
        <div style={{ padding: '0 20px 20px' }}>
          <EmptyState icon="≡" title="No environment variables" description="Add variables to make them available to your builds and running application." />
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
              {env.map((entry) => (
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
              <select id="env-scope" className="select" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
                <option value="both">Frontend + Backend</option>
                <option value="frontend">Frontend</option>
                <option value="backend">Backend</option>
              </select>
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <label htmlFor="env-secret">Visibility</label>
              <label className="checkbox-row" htmlFor="env-secret">
                <input id="env-secret" type="checkbox" checked={form.isSecret} onChange={(e) => setForm({ ...form, isSecret: e.target.checked })} />
                Store as secret
              </label>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export default EnvVarManager;
