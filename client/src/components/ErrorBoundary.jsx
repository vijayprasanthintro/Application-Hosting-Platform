import { Component } from 'react';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('UI error boundary caught:', error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
          <div className="card" style={{ maxWidth: 560, width: '100%', textAlign: 'center' }}>
            <div className="eyebrow">Something went wrong</div>
            <h2 style={{ marginBottom: 8 }}>The page hit an error</h2>
            <p className="muted" style={{ marginBottom: 18 }}>{this.state.error.message || 'An unexpected UI error occurred.'}</p>
            <button type="button" className="btn btn-primary" onClick={() => { this.setState({ error: null }); window.location.reload(); }}>
              Retry
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
