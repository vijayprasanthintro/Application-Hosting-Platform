import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Spinner } from '../components/Ui';

function AuthAside() {
  return (
    <div className="auth-aside">
      <Link to="/" className="logo"><span className="logo-mark">V</span>VISABEL</Link>
      <div>
        <h2>Your repository, running in minutes.</h2>
        <p>Create a project, pick a branch and follow the build logs as your application comes to life.</p>
      </div>
      <div className="tiny" style={{ color: 'rgba(255,255,255,0.6)' }}>Self-hosted · Docker-ready worker</div>
    </div>
  );
}

export function Register() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await register(form);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const details = error && Array.isArray(error.details) ? error.details : null;

  return (
    <div className="auth-shell">
      <AuthAside />
      <div className="auth-main">
        <div className="auth-card">
          <h1>Create your account</h1>
          <p className="muted">Start deploying your GitHub projects in a couple of minutes.</p>

          {error ? (
            <div className="alert alert-error" role="alert">
              <div>
                <strong>{error.message}</strong>
                {details ? <ul>{details.map((d, i) => <li key={i}>{d.message}</li>)}</ul> : null}
              </div>
            </div>
          ) : null}

          <form onSubmit={submit} className="stack" style={{ marginTop: 18 }}>
            <div className="field">
              <label htmlFor="name">Full name</label>
              <input id="name" className="input" autoComplete="name" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={60} />
            </div>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" className="input" autoComplete="email" value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" type="password" className="input" autoComplete="new-password" value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} />
              <span className="hint">At least 8 characters, including a letter and a number.</span>
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? <Spinner /> : null} Create account
            </button>
          </form>

          <div className="auth-switch">
            Already have an account? <Link to="/login">Sign in</Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Register;
