const STATUS_META = {
  completed: { label: 'Analysis complete', badge: 'badge-violet' },
  insufficient_evidence: { label: 'Insufficient evidence', badge: 'badge-building' },
  unknown: { label: 'Cause not identified', badge: 'badge-neutral' },
};

function confidenceTier(value) {
  if (value >= 75) return { key: 'high', label: 'high confidence' };
  if (value >= 45) return { key: 'medium', label: 'medium confidence' };
  return { key: 'low', label: 'low confidence' };
}

export function RootCausePanel({ analysis, rca, error }) {
  const data = analysis || rca;
  if (!data || !data.analysisStatus) {
    if (!error || !error.message) return null;
    return (
      <section className="card rca-card rca-low" aria-labelledby="rca-title">
        <div className="card-head rca-head">
          <div>
            <h3 id="rca-title">Root cause analysis</h3>
            <span className="card-sub">Analysis is not available for this failure yet. The reported error is shown below.</span>
          </div>
          <span className="badge badge-neutral">Unavailable</span>
        </div>
        <div className="rca-original">
          <span className="rca-label">Reported error</span>
          <p>{error.message}</p>
        </div>
        <div className="rca-section">
          <span className="rca-label">Suggested fix</span>
          <p>Review the full deployment logs and confirm the worker/service configuration. If this deployment failed before analysis ran, retry after fixing the reported error.</p>
        </div>
      </section>
    );
  }

  const status = STATUS_META[data.analysisStatus] || STATUS_META.unknown;
  const confidence = Math.max(0, Math.min(100, Number(data.confidence) || 0));
  const tier = confidenceTier(confidence);
  const evidence = Array.isArray(data.evidence) ? data.evidence.filter(Boolean) : [];
  const inconclusive = data.analysisStatus !== 'completed';

  return (
    <section className={`card rca-card rca-${tier.key}`} aria-labelledby="rca-title">
      <div className="card-head rca-head">
        <div>
          <h3 id="rca-title">Root cause analysis</h3>
          <span className="card-sub">
            Rule-based diagnosis inferred from the reported error and captured logs. Always confirm against the full log.
          </span>
        </div>
        <span className={`badge ${status.badge}`}>{status.label}</span>
      </div>

      {error && error.message ? (
        <div className="rca-original">
          <span className="rca-label">Reported error</span>
          <p>{error.message}</p>
        </div>
      ) : null}

      <div className="rca-confidence" aria-label={`Confidence ${confidence} out of 100`}>
        <span className="rca-label">Confidence</span>
        <div className={`rca-meter rca-meter-${tier.key}`} role="presentation">
          <span style={{ width: `${confidence}%` }} />
        </div>
        <strong>{confidence}%</strong>
        <span className="rca-confidence-label">{tier.label}</span>
      </div>

      <div className="rca-section">
        <span className="rca-label">Root cause</span>
        <p>{data.rootCause || 'No root cause could be determined from the available evidence.'}</p>
      </div>

      {evidence.length ? (
        <div className="rca-section">
          <span className="rca-label">Evidence</span>
          <ul className="rca-evidence">
            {evidence.map((line, index) => <li key={`${index}-${line.slice(0, 24)}`}>{line}</li>)}
          </ul>
        </div>
      ) : null}

      <div className="rca-section">
        <span className="rca-label">Suggested fix</span>
        <p>{data.suggestedFix || 'Review the full deployment logs to identify the cause.'}</p>
      </div>

      {inconclusive ? (
        <p className="rca-note">
          {data.analysisStatus === 'insufficient_evidence'
            ? 'The captured output was not specific enough to confirm a root cause. Treat this analysis as inconclusive and review the full logs.'
            : 'No known diagnosis rule matched this failure. The evidence above is shown without attributing a specific cause.'}
        </p>
      ) : null}
    </section>
  );
}

export default RootCausePanel;
