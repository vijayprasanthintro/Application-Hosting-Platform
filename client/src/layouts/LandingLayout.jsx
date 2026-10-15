import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ToastStack } from '../components/ToastStack';

function Logo() {
  return (
    <Link to="/" className="logo" aria-label="VISABEL home">
      <span className="logo-mark">V</span>
      VISABEL
    </Link>
  );
}

export function LandingLayout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { isAuthenticated } = useAuth();
  const location = useLocation();

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  return (
    <>
      <header className="landing-header">
        <div className="container">
          <Logo />
          <nav className={`landing-nav${menuOpen ? ' open' : ''}`}>
            <a href="/#features">Features</a>
            <a href="/#how">How it works</a>
            <a href="/#stack">Stack</a>
            <a href="/#faq">FAQ</a>
          </nav>
          <div className="actions">
            {isAuthenticated ? (
              <Link className="btn btn-primary btn-sm" to="/dashboard">Dashboard</Link>
            ) : (
              <>
                <Link className="btn btn-secondary btn-sm" to="/login">Sign in</Link>
                <Link className="btn btn-primary btn-sm" to="/register">Get started</Link>
              </>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm menu-toggle"
              aria-label="Toggle menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              ☰
            </button>
          </div>
        </div>
      </header>

      <main>
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="container">
          <div className="footer-grid">
            <div className="footer-col">
              <Logo />
              <p className="muted" style={{ marginTop: 12, maxWidth: 300 }}>
                A self-hosted deployment platform for GitHub projects, built as a learning-grade
                alternative to Vercel using the MERN stack.
              </p>
            </div>
            <div className="footer-col">
              <h4>Product</h4>
              <ul>
                <li><a href="/#features">Features</a></li>
                <li><a href="/#how">How it works</a></li>
                <li><a href="/#stack">Technology</a></li>
                <li><a href="/#faq">FAQ</a></li>
              </ul>
            </div>
            <div className="footer-col">
              <h4>Get started</h4>
              <ul>
                <li><Link to="/register">Create an account</Link></li>
                <li><Link to="/login">Sign in</Link></li>
                <li><Link to="/dashboard">Dashboard</Link></li>
              </ul>
            </div>
            <div className="footer-col">
              <h4>Learn more</h4>
              <ul>
                <li><a href="/#stack">Architecture</a></li>
                <li><a href="/#faq">Deployment worker</a></li>
              </ul>
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} VISABEL. Educational project.</span>
            <span>Frontend-only deployments can be simulated without Docker; real builds run on a connected worker.</span>
          </div>
        </div>
      </footer>

      <ToastStack />
    </>
  );
}

export default LandingLayout;
