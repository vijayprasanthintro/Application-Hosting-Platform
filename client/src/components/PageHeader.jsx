export function PageHeader({ title, subtitle, actions, breadcrumb }) {
  return (
    <div className="page-header-block">
      <div className="page-header-text">
        {breadcrumb ? <div className="page-breadcrumb">{breadcrumb}</div> : null}
        <h2 className="page-header-title">{title}</h2>
        {subtitle ? <p className="page-header-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </div>
  );
}

export default PageHeader;
