import { useState } from 'react';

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

async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(String(text));
    return true;
  } catch {
    return false;
  }
}

export function RootCausePanel({ analysis, rca, error }) {
  const [copyNotice, setCopyNotice] = useState('');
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
  const relatedErrors = Array.isArray(data.relatedErrors) ? data.relatedErrors.filter(Boolean) : [];
  const verificationSteps = Array.isArray(data.verificationSteps) ? data.verificationSteps.filter(Boolean) : [];
  const sourceLocation = data.file
    || data.filePath
    || (typeof data.source === 'string' ? data.source : (data.source && (data.source.file || data.source.path || data.source.name)))
    || null;
  const lineNumber = data.line ?? data.lineNumber ?? data.sourceLine ?? (data.source && typeof data.source === 'object' ? (data.source.line ?? data.source.lineNumber) : null) ?? null;

  const onCopy = async (label, text) => {
    const ok = await copyText(text);
    setCopyNotice(ok ? `${label} copied.` : `Could not copy ${label.toLowerCase()}.`);
  };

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

      {(data.errorTitle || data.category || sourceLocation || lineNumber != null || data.component || data.phase || !sourceLocation) ? (
        <div className="rca-section">
          {data.errorTitle ? <p><strong>{data.errorTitle}</strong></p> : null}
          <ul className="rca-evidence">
            {data.category ? <li>Category: {data.category}</li> : null}
            {sourceLocation ? <li>Source: {sourceLocation}{lineNumber != null ? `:${lineNumber}` : ''}</li> : null}
            {!sourceLocation && lineNumber == null ? <li>Exact source line unavailable from the captured evidence.</li> : null}
            {data.component ? <li>Service: {data.component}</li> : null}
            {data.phase ? <li>Deployment phase: {data.phase}</li> : null}
          </ul>
        </div>
      ) : null}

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

      {relatedErrors.length ? (
        <div className="rca-section">
          <span className="rca-label">Related errors</span>
          <ul className="rca-evidence">
            {relatedErrors.map((item, index) => <li key={index}>{typeof item === 'string' ? item : (item.message || item.title || JSON.stringify(item))}</li>)}
          </ul>
        </div>
      ) : null}

      {verificationSteps.length ? (
        <div className="rca-section">
          <span className="rca-label">Verification</span>
          <ol>
            {verificationSteps.map((step, index) => <li key={index}>{step}</li>)}
          </ol>
        </div>
      ) : null}

      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onCopy('Error', error?.message || data.rootCause || data.evidence?.join('\n'))}>Copy error</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onCopy('Fix', data.suggestedFix)} disabled={!data.suggestedFix}>Copy fix</button>
      </div>
      {copyNotice ? <p className="rca-note" role="status">{copyNotice}</p> : null}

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
