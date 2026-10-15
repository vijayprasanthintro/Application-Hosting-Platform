import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { endpoints } from '../services/api';
import { ProjectForm } from '../components/ProjectForm';
import { useToast } from '../context/ToastContext';

export function ProjectNew() {
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [githubConnected, setGithubConnected] = useState(false);

  useEffect(() => {
    endpoints.githubStatus()
      .then((status) => setGithubConnected(Boolean(status && status.connected)))
      .catch(() => setGithubConnected(false));
  }, []);

  const onSubmit = async (payload) => {
    setBusy(true);
    setError(null);
    try {
      const result = await endpoints.createProject(payload);
      success(`Project "${result.project.name}" created.`);
      navigate(`/projects/${result.project.id}`);
    } catch (err) {
      setError(err);
      toastError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h2 style={{ marginBottom: 2 }}>New project</h2>
        <p className="muted" style={{ margin: 0 }}>Connect a repository and configure how it should build and run.</p>
      </div>
      <ProjectForm
        onSubmit={onSubmit}
        submitLabel="Create project"
        busy={busy}
        error={error}
        githubConnected={githubConnected}
      />
    </div>
  );
}

export default ProjectNew;
