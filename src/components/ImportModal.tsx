import { useEffect } from 'react';

export interface ImportReportAction {
  label: string;
  primary?: boolean;
  danger?: boolean;
  onClick: () => void;
}

export interface ImportReport {
  title: string;
  /** Summary lines (name, counts, outcome). */
  lines: string[];
  warnings: string[];
  errors: string[];
  actions: ImportReportAction[];
}

/**
 * Import validation report / result summary. Hard errors change nothing;
 * warnings explain every repair that was made; actions (import as copy,
 * replace, restore bundle, open first project…) are explicit choices —
 * importing never silently overwrites.
 */
export function ImportModal({
  report,
  busy,
  onClose,
}: {
  report: ImportReport;
  busy?: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [busy, onClose]);

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div
        className="modal import-modal"
        role="dialog"
        aria-label={report.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>{report.title}</h2>
          <button className="btn" onClick={onClose} disabled={busy} aria-label="Close">
            ✕
          </button>
        </div>

        {report.lines.map((line, i) => (
          <p key={i} className="import-line">
            {line}
          </p>
        ))}

        {report.errors.length > 0 && (
          <div className="import-errors">
            <strong>⛔ Problems</strong>
            <ul>
              {report.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}
        {report.warnings.length > 0 && (
          <div className="import-warnings">
            <strong>⚠ Repaired while importing ({report.warnings.length})</strong>
            <ul>
              {report.warnings.slice(0, 30).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
              {report.warnings.length > 30 && (
                <li>…and {report.warnings.length - 30} more.</li>
              )}
            </ul>
          </div>
        )}

        <div className="modal-footer import-actions">
          {report.actions.map((action) => (
            <button
              key={action.label}
              className={`btn ${action.primary ? 'is-active' : ''} ${action.danger ? 'danger' : ''}`}
              disabled={busy}
              onClick={action.onClick}
            >
              {busy && action.primary ? 'Working…' : action.label}
            </button>
          ))}
          <button className="btn" disabled={busy} onClick={onClose}>
            {report.actions.length > 0 ? 'Cancel' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}
