import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ToastStack } from '../components/ToastStack';
import { WorkerStatusBanner } from '../components/WorkerStatusBanner';
import { usePolling } from '../hooks/useAsync';
import { endpoints } from '../services/api';

const NAV = [
  { to: '/dashboard', label: 'Overview', icon: '▤', end: true },
  { to: '/projects', label: 'Projects', icon: '▣' },
  { to: '/deployments', label: 'Deployments', icon: '▲' },
  { to: '/settings', label: 'Settings', icon: '⚙' },
];

function initials(name) {
  return (name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

export function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [workerStatus, setWorkerStatus] = useState(null);

  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  const panel=useRef(null);
  const toggle=useRef(null);
  useEffect(()=>{
    if(!menuOpen)return;
    const query=window.matchMedia('(max-width: 860px)');
    const close=()=>setMenuOpen(false);
    const previous=document.body.style.overflow;
    document.body.style.overflow='hidden';
    const controls=Array.from(panel.current.querySelectorAll('button,a'));
    controls[0]?.focus();
    const key=e=>{
      if(e.key==='Escape')close();
      if(e.key!=='Tab')return;
      if(e.shiftKey && document.activeElement===controls[0]){e.preventDefault();controls.at(-1)?.focus();}
      else if(!e.shiftKey && document.activeElement===controls.at(-1)){e.preventDefault();controls[0]?.focus();}
    };
    document.addEventListener('keydown',key);
    query.addEventListener('change',close);
    return ()=>{
      document.body.style.overflow=previous;
      document.removeEventListener('keydown',key);
      query.removeEventListener('change',close);
      toggle.current?.focus();
    };
  },[menuOpen]);
  usePolling(async () => {
    try {
      const data = await endpoints.workerStatus();
      setWorkerStatus(data.worker || data);
    } catch {
      /* ignore transient polling errors */
    }
  }, 20000, { runImmediately: true });

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="dash">
      {menuOpen ? <div className="sidebar-scrim" onClick={() => setMenuOpen(false)} /> : null}
      <aside ref={panel} id="dashboard-nav" aria-label="Workspace" className={`sidebar${menuOpen ? ' open' : ''}`}>
        <button type="button" className="dash-menu-btn btn btn-ghost nav-close" aria-label="Close navigation" onClick={()=>setMenuOpen(false)}>×</button>
        <Link to="/dashboard" className="logo">
          <span className="logo-mark">V</span>
          VISABEL
        </Link>
        <nav aria-label="Main navigation" onClick={()=>setMenuOpen(false)} className="side-nav">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}
            >
              <span className="side-icon" aria-hidden="true">{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="side-user">
            <span className="avatar">{initials(user?.name)}</span>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: '0.85rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.name}</div>
              <div className="tiny muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.email}</div>
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm btn-block" style={{ marginTop: 6 }} onClick={onLogout}>
            Sign out
          </button>
        </div>
      </aside>

      <div className="dash-main">
        <div className="topbar">
          <button
            type="button"
            className="btn btn-ghost btn-sm dash-menu-btn"
            ref={toggle} aria-expanded={menuOpen} aria-controls="dashboard-nav"
            aria-label="Toggle navigation"
            onClick={() => setMenuOpen((v) => !v)}
          >
            ☰
          </button>
          <h1>VISABEL</h1>
          <div className="topbar-actions">
            <Link className="btn btn-primary btn-sm" to="/projects/new">New project</Link>
          </div>
        </div>
        <div className="dash-content">
          <WorkerStatusBanner workerStatus={workerStatus} />
          <Outlet />
        </div>
      </div>

      <ToastStack />
    </div>
  );
}

export default DashboardLayout;
