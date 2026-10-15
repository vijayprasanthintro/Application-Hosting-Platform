import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const FEATURES = [
  { icon: '⤴', title: 'GitHub-driven deploys', body: 'Connect a GitHub repository and trigger deployments with a single click. Branch, repository and commit information travel with every deployment.' },
  { icon: '▤', title: 'Live build logs', body: 'Every command the worker runs is streamed back to the dashboard, labelled by phase and redacted of secrets before it is stored.' },
  { icon: '◱', title: 'Environment variables', body: 'Define per-project variables scoped to the frontend, the backend or both. Secrets are encrypted at rest and never returned to the browser.' },
  { icon: '◎', title: 'Real status tracking', body: 'Queued, Building, Deploying, Ready, Failed, Stopped. Statuses change only when a worker reports them — nothing is faked.' },
  { icon: '⧉', title: 'Frontend, backend or both', body: 'Static sites, React apps, Node/Express APIs and full-stack MERN projects share one consistent configuration model.' },
  { icon: '⇄', title: 'Lifecycle controls', body: 'Redeploy, stop and restart running applications, or cancel a deployment that has not been picked up yet.' },
];

const STEPS = [
  { title: 'Create a project', body: 'Give your project a name, choose its type and point it at a GitHub repository.' },
  { title: 'Configure the build', body: 'Set the root directory, install/build/start commands, output folder and port. Sensible defaults are pre-filled for each project type.' },
  { title: 'Deploy', body: 'VISABEL records the deployment and queues a job for the deployment worker to pick up.' },
  { title: 'Watch it go live', body: 'Follow the build logs in real time and open the deployment URL once the health check passes.' },
];

const FAQ = [
  { q: 'Do I need Docker?', a: 'Not to explore the platform. VISABEL ships with a simulator executor that records realistic build logs and marks its output as SIMULATED. Real builds run on a deployment worker using Docker, which can be hosted on a second machine.' },
  { q: 'Where do deployments actually run?', a: 'A separate deployment worker process polls the API for queued jobs, clones the repository, builds the project and starts it. The worker is decoupled so it can run on a different laptop or server than the API.' },
  { q: 'Is my source code stored?', a: 'The API stores repository metadata and configuration, not your repository contents. The worker clones the repository into a temporary working directory when it processes a job.' },
  { q: 'What happens to secrets?', a: 'Environment variables marked as secret and GitHub tokens are encrypted with AES-256-GCM. Secret values are never returned to the browser and are redacted from build logs.' },
  { q: 'Which project types are supported?', a: 'Static sites, React front-ends, Node/Express back-ends, full-stack MERN applications and monorepositories with a separate frontend and backend directory.' },
];

export function Landing() {
  const { isAuthenticated } = useAuth();

  return (
    <>
      <section className="hero">
        <div className="container">
          <div className="eyebrow">Self-hosted deployment platform</div>
          <h1>Deploy your GitHub projects from one clean dashboard.</h1>
          <p className="lead">
            VISABEL turns a repository into a running application. Connect GitHub, define how your project
            builds, and let the deployment worker handle the rest — with live logs and honest statuses.
          </p>
          <div className="hero-actions">
            {isAuthenticated ? (
              <Link className="btn btn-primary btn-lg" to="/dashboard">Open dashboard</Link>
            ) : (
              <>
                <Link className="btn btn-primary btn-lg" to="/register">Get started free</Link>
                <Link className="btn btn-secondary btn-lg" to="/login">Sign in</Link>
              </>
            )}
          </div>
          <div className="hero-note">Built on MongoDB, Express, React and Node.js — a learning-grade alternative to hosted platforms.</div>

          <div className="hero-visual">
            <div className="window">
              <div className="window-bar">
                <div className="window-dots"><span /><span /><span /></div>
                <span className="window-title">visabel · deployment #42 · building</span>
              </div>
              <div className="window-body">
                <div>$ git clone https://github.com/you/my-app.git</div>
                <div>Cloning into &apos;/work/my-app&apos;...</div>
                <div>$ npm install</div>
                <div>added 214 packages in 8s</div>
                <div>$ npm run build</div>
                <div>vite v6 building for production...</div>
                <div>✓ 38 modules transformed.</div>
                <div>✓ built in 1.42s</div>
                <div style={{ color: '#86efac' }}>[SIMULATED] health check passed · deployment is ready</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section-sm" id="features">
        <div className="container">
          <div className="section-head">
            <div className="eyebrow">Features</div>
            <h2>Everything you need to ship a project</h2>
            <p>Purpose-built for the way you actually build: repository in, running application out, with full visibility along the way.</p>
          </div>
          <div className="feature-grid">
            {FEATURES.map((feature) => (
              <div className="card feature-card" key={feature.title}>
                <div className="feature-icon" aria-hidden="true">{feature.icon}</div>
                <h3>{feature.title}</h3>
                <p>{feature.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section" id="how">
        <div className="container">
          <div className="section-head">
            <div className="eyebrow">How it works</div>
            <h2>From repository to running app in four steps</h2>
          </div>
          <div className="steps">
            {STEPS.map((step) => (
              <div className="step" key={step.title}>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section-sm" id="stack">
        <div className="container">
          <div className="split">
            <div>
              <div className="eyebrow">Architecture</div>
              <h2>A clean split between control plane and execution plane</h2>
              <ul className="checklist">
                <li>The API (Express + MongoDB) owns accounts, projects, configuration and deployment history.</li>
                <li>A separate worker polls for jobs over a shared secret, so it can run on another machine.</li>
                <li>Frontend-only projects can be simulated without Docker; real deployments use the Docker executor.</li>
                <li>Statuses and URLs are only ever shown when a worker has genuinely reported them.</li>
              </ul>
              <div className="tech-grid" style={{ justifyContent: 'flex-start' }}>
                <span className="tech-chip">MongoDB</span>
                <span className="tech-chip">Express</span>
                <span className="tech-chip">React</span>
                <span className="tech-chip">Node.js</span>
                <span className="tech-chip">Docker-ready worker</span>
              </div>
            </div>
            <div className="window">
              <div className="window-bar">
                <div className="window-dots"><span /><span /><span /></div>
                <span className="window-title">architecture</span>
              </div>
              <div className="window-body">
                <div>[ Browser ] React dashboard</div>
                <div>      │ REST /api (cookie + CSRF)</div>
                <div>      ▼</div>
                <div>[ API ] Express · MongoDB</div>
                <div>      ▲  poll jobs (Bearer secret)</div>
                <div>      │</div>
                <div>[ Worker ] clone → build → run</div>
                <div>      │ docker run / simulator</div>
                <div>      ▼</div>
                <div>[ App ] your deployment URL</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="faq">
        <div className="container">
          <div className="section-head">
            <div className="eyebrow">FAQ</div>
            <h2>Questions, answered</h2>
          </div>
          <div className="faq">
            {FAQ.map((item) => (
              <details className="faq-item" key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="section-sm">
        <div className="container">
          <div className="card" style={{ textAlign: 'center', padding: '40px 24px' }}>
            <h2 style={{ marginBottom: 8 }}>Ready to deploy your first project?</h2>
            <p className="muted" style={{ maxWidth: 520, margin: '0 auto 20px' }}>
              Create an account and connect a repository. You can explore the full deployment flow with the
              simulator before wiring up Docker.
            </p>
            <div className="hero-actions">
              {isAuthenticated ? (
                <Link className="btn btn-primary btn-lg" to="/projects/new">Create a project</Link>
              ) : (
                <Link className="btn btn-primary btn-lg" to="/register">Create your account</Link>
              )}
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

export default Landing;
