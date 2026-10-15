import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Spinner } from '../components/Ui';

function AuthAside() {
  return (
    <div className="auth-aside">
      <Link to="/" className="logo"><span className="logo-mark">V</span>VISABEL</Link>
      <div>
        <h2>Ship your projects with a platform you actually understand.</h2>
        <p>Repositories in, running applications out. Live logs, honest statuses and a worker you can host anywhere.</p>
      </div>
      <div className="tiny" style={{ color: 'rgba(255,255,255,0.6)' }}>MongoDB · Express · React · Node.js</div>
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const from = (location.state && location.state.from) || '/dashboard';

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(form);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <AuthAside />
      <div className="auth-main">
        <div className="auth-card">
          <h1>Welcome back</h1>
          <p className="muted">Sign in to manage your projects and deployments.</p>

          {error ? (
            <div className="alert alert-error" role="alert">
              <div>{error.message}</div>
            </div>
          ) : null}

          <form onSubmit={submit} className="stack" style={{ marginTop: 18 }}>
            <div className="field">
              <label htmlFor="email">Email</label>
              <input id="email" type="email" className="input" autoComplete="email" value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" type="password" className="input" autoComplete="current-password" value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? <Spinner /> : null} Sign in
            </button>
          </form>

          <div className="auth-switch">
            Don&apos;t have an account? <Link to="/register">Create one</Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Login;
