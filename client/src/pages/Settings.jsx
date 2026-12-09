import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { endpoints } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Spinner, Alert, ConfirmDialog } from '../components/Ui';
import { formatDateTime } from '../utils/format';

function Section({ title, description, children }) {
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3 style={{ margin: 0 }}>{title}</h3>
          {description ? <span className="card-sub">{description}</span> : null}
        </div>
      </div>
      {children}
    </div>
  );
}

export function Settings() {
  const { user, updateUser } = useAuth();
  const { success, error: toastError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [name, setName] = useState(user?.name || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [savingPassword, setSavingPassword] = useState(false);

  const [github, setGithub] = useState(null);
  const [githubLoading, setGithubLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [pat, setPat] = useState('');
  const [showPat, setShowPat] = useState(false);
  const [savingPat, setSavingPat] = useState(false);
  const [testingPat, setTestingPat] = useState(false);

  useEffect(() => { if (user?.name) setName(user.name); }, [user?.name]);

  const loadGithub = useCallback(async () => {
    setGithubLoading(true);
    try {
      setGithub(await endpoints.githubStatus());
    } catch (err) {
      toastError(err.message);
    } finally {
      setGithubLoading(false);
    }
  }, [toastError]);

  useEffect(() => { loadGithub(); }, [loadGithub]);

  useEffect(() => {
    const result = searchParams.get('github');
    if (!result) return;
    if (result === 'connected') success('GitHub account connected.');
    if (result === 'error') toastError(searchParams.get('message') || 'Could not connect GitHub.');
    if (result === 'expired') toastError('Your session expired. Sign in again and retry connecting GitHub.');
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams, success, toastError]);

  const saveProfile = async (event) => {
    event.preventDefault();
    setSavingProfile(true);
    try {
      const result = await endpoints.updateProfile({ name });
      updateUser(result.user);
      success('Profile updated.');
    } catch (err) {
      toastError(err.message);
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async (event) => {
    event.preventDefault();
    if (passwords.newPassword !== passwords.confirm) {
      toastError('New passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await endpoints.changePassword({ currentPassword: passwords.currentPassword, newPassword: passwords.newPassword });
      setPasswords({ currentPassword: '', newPassword: '', confirm: '' });
      success('Password changed.');
    } catch (err) {
      toastError(err.message);
    } finally {
      setSavingPassword(false);
    }
  };

  const disconnectGithub = async () => {
    setDisconnecting(true);
    try {
      const result = await endpoints.githubDisconnect();
      setGithub(result);
      setPat('');
      success('GitHub disconnected.');
      setConfirmDisconnect(false);
    } catch (err) {
      toastError(err.message);
    } finally {
      setDisconnecting(false);
    }
  };

  const savePat = async (event) => {
    event.preventDefault();
    if (!pat.trim()) { toastError('Paste a GitHub Personal Access Token first.'); return; }
    setSavingPat(true);
    try {
      const result = await endpoints.githubConnectToken(pat.trim());
      setGithub(result.github || (await endpoints.githubStatus()));
      setPat('');
      setShowPat(false);
      success('GitHub token connected securely.');
    } catch (err) {
      toastError(err.message);
    } finally {
      setSavingPat(false);
    }
  };

  const testPat = async () => {
    setTestingPat(true);
    try {
      const result = await endpoints.githubTestToken(pat.trim() || undefined);
      if (result.ok) success(`GitHub token is valid${result.login ? ` for @${result.login}` : ''}.`);
      else toastError(result.message || 'GitHub token validation failed.');
    } catch (err) {
      toastError(err.message);
    } finally {
      setTestingPat(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h2 style={{ marginBottom: 2 }}>Settings</h2>
        <p className="muted" style={{ margin: 0 }}>Manage your account and connected services.</p>
      </div>

      <Section title="Profile" description="Your display name across the dashboard.">
        <form onSubmit={saveProfile} style={{ maxWidth: 420 }}>
          <div className="field">
            <label htmlFor="profile-name">Full name</label>
            <input id="profile-name" className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={60} required />
          </div>
          <div className="field">
            <label>Email</label>
            <input className="input" value={user?.email || ''} disabled />
            <span className="hint">Email addresses cannot be changed at this time.</span>
          </div>
          <button type="submit" className="btn btn-primary" disabled={savingProfile || name === user?.name}>
            {savingProfile ? <Spinner /> : null} Save profile
          </button>
        </form>
      </Section>

      <Section title="Password" description="Use at least 8 characters including a letter and a number.">
        <form onSubmit={savePassword} style={{ maxWidth: 420 }}>
          <div className="field">
            <label htmlFor="cur-pass">Current password</label>
            <input id="cur-pass" type="password" className="input" autoComplete="current-password" value={passwords.currentPassword}
              onChange={(e) => setPasswords({ ...passwords, currentPassword: e.target.value })} required />
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="new-pass">New password</label>
              <input id="new-pass" type="password" className="input" autoComplete="new-password" value={passwords.newPassword}
                onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })} minLength={8} required />
            </div>
            <div className="field">
              <label htmlFor="conf-pass">Confirm new password</label>
              <input id="conf-pass" type="password" className="input" autoComplete="new-password" value={passwords.confirm}
                onChange={(e) => setPasswords({ ...passwords, confirm: e.target.value })} minLength={8} required />
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={savingPassword || !passwords.currentPassword || !passwords.newPassword}>
            {savingPassword ? <Spinner /> : null} Change password
          </button>
        </form>
      </Section>

      <Section title="GitHub" description="Connect GitHub to import repositories and deploy private/public projects.">
        {githubLoading ? (
          <div className="loading-block"><Spinner /> Checking GitHub...</div>
        ) : (
          <div className="stack" style={{ gap: 16 }}>
            {github?.connected ? (
              <div className="row-between">
                <div className="row">
                  {github.avatarUrl ? <img src={github.avatarUrl} alt="" width="40" height="40" style={{ borderRadius: '50%' }} /> : <span className="avatar">GH</span>}
                  <div>
                    <div style={{ fontWeight: 600 }}>@{github.login || 'github-user'}</div>
                    <div className="tiny muted">
                      Connected {github.connectedAt ? formatDateTime(github.connectedAt) : ''}
                      {github.method ? ` · ${github.method.toUpperCase()}` : ''}
                      {github.tokenSuffix ? ` · token ending ${github.tokenSuffix}` : ''}
                    </div>
                  </div>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={testPat} disabled={testingPat}>
                    {testingPat ? <Spinner /> : null} Test connection
                  </button>
                  <button type="button" className="btn btn-danger-outline" onClick={() => setConfirmDisconnect(true)}>Disconnect</button>
                </div>
              </div>
            ) : (
              <div className="row-between" style={{ alignItems: 'flex-start', gap: 12 }}>
                <p className="muted" style={{ margin: 0, maxWidth: 520 }}>
                  Connect GitHub to import repositories and clone private repositories during deployment. You can use OAuth (if configured) or a Personal Access Token.
                </p>
                {github?.configured ? (
                  <a className="btn btn-primary" href="/api/github/connect">Continue with GitHub</a>
                ) : null}
              </div>
            )}

            {!github?.configured && !github?.connected ? (
              <Alert variant="warn" title="GitHub OAuth app is not configured on this server.">
                <p style={{ marginTop: 6 }}>
                  You can still connect using a Personal Access Token below. To enable OAuth, set <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code>.
                </p>
              </Alert>
            ) : null}

            <form onSubmit={savePat} style={{ maxWidth: 560 }}>
              <div className="field">
                <label htmlFor="gh-pat">{github?.connected ? 'Replace Personal Access Token' : 'Personal Access Token (PAT)'}</label>
                <div className="row" style={{ gap: 8 }}>
                  <input
                    id="gh-pat"
                    type={showPat ? 'text' : 'password'}
                    className="input"
                    value={pat}
                    onChange={(e) => setPat(e.target.value)}
                    placeholder={github?.connected ? 'Paste a new token to replace the saved one' : 'ghp_...'}
                    autoComplete="off"
                    spellCheck="false"
                  />
                  <button type="button" className="btn btn-secondary" onClick={() => setShowPat((v) => !v)}>
                    {showPat ? 'Hide' : 'Show'}
                  </button>
                </div>
                <span className="hint">
                  Token is validated with GitHub, encrypted with AES-256-GCM on the server, and never shown again. Required scope: repository access for the repos you deploy.
                </span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button type="submit" className="btn btn-primary" disabled={savingPat || !pat.trim()}>
                  {savingPat ? <Spinner /> : null} {github?.connected ? 'Update token' : 'Connect token'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={testPat} disabled={testingPat || (!pat.trim() && !github?.connected)}>
                  {testingPat ? <Spinner /> : null} Test token
                </button>
              </div>
            </form>
          </div>
        )}
      </Section>

      {confirmDisconnect ? (
        <ConfirmDialog
          title="Disconnect GitHub"
          message="Deployments that rely on private repositories will stop receiving source access. You can reconnect at any time."
          confirmLabel="Disconnect"
          danger
          busy={disconnecting}
          onConfirm={disconnectGithub}
          onCancel={() => setConfirmDisconnect(false)}
        />
      ) : null}
    </div>
  );
}

export default Settings;
