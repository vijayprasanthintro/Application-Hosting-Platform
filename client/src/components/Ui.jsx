export function Spinner({ large }) {
  return <span className={`spinner${large ? ' spinner-lg' : ''}`} role="status" aria-label="Loading" />;
}

export function LoadingBlock({ label = 'Loading…' }) {
  return (
    <div className="loading-block">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ icon = '＋', title, description, action }) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">{icon}</div>
      <h3>{title}</h3>
      {description ? <p>{description}</p> : null}
      {action}
    </div>
  );
}

export function ErrorBanner({ error, onRetry, title = 'Something went wrong' }) {
  if (!error) return null;
  const message = typeof error === 'string' ? error : error.message;
  const details = typeof error === 'object' && error && Array.isArray(error.details) ? error.details : null;
  return (
    <div className="alert alert-error" role="alert">
      <div className="grow">
        <strong>{title}</strong>
        <div>{message}</div>
        {details ? (
          <ul>
            {details.slice(0, 6).map((d, i) => <li key={i}>{d.field ? `${d.field}: ` : ''}{d.message}</li>)}
          </ul>
        ) : null}
      </div>
      {onRetry ? <button type="button" className="btn btn-secondary btn-sm nowrap" onClick={onRetry}>Retry</button> : null}
    </div>
  );
}

export function Modal({ title, children, footer, onClose, size = '' }) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${size === 'lg' ? 'modal-lg' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({ title, message, confirmLabel = 'Confirm', danger, busy, onConfirm, onCancel }) {
  return (
    <Modal
      title={title}
      onClose={busy ? () => {} : onCancel}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner /> : null}
            {confirmLabel}
          </button>
        </>
      )}
    >
      <p style={{ margin: 0 }}>{message}</p>
    </Modal>
  );
}

export function Alert({ variant = 'info', title, children, action }) {
  return (
    <div className={`alert alert-${variant}`}>
      <div className="grow">
        {title ? <strong>{title}</strong> : null}
        {title ? <div>{children}</div> : children}
      </div>
      {action}
    </div>
  );
}
