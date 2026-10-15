import { Link } from 'react-router-dom';

export function NotFound() {
  return (
    <div className="container" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', textAlign: 'center' }}>
      <div>
        <div className="eyebrow">404</div>
        <h1>Page not found</h1>
        <p className="muted">The page you were looking for doesn&apos;t exist or has moved.</p>
        <div className="hero-actions">
          <Link className="btn btn-primary" to="/">Back to home</Link>
          <Link className="btn btn-secondary" to="/dashboard">Go to dashboard</Link>
        </div>
      </div>
    </div>
  );
}

export default NotFound;
