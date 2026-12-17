import { useEffect, useRef, useState } from 'react';
import type { PdfQuality } from '../core/pdfImport';

export interface PdfImportChoices {
  mode: 'grid' | 'page-per-page' | 'text-only';
  includeText: boolean;
  quality: PdfQuality;
  maxPages: number;
  asNewProject: boolean;
}

export interface HtmlImportChoices {
  includeImages: boolean;
  asNewProject: boolean;
}

/**
 * Import dialog for PDF / HTML files. Collects options, shows progress,
 * and supports cancelling a long PDF render. The actual conversion lives
 * in App (assets upload / page building) via the callbacks.
 */
export function FileImportModal({
  file,
  kind,
  onClose,
  onImportPdf,
  onImportHtml,
}: {
  file: File;
  kind: 'pdf' | 'html';
  onClose: () => void;
  onImportPdf: (
    choices: PdfImportChoices,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
  ) => Promise<void>;
  onImportHtml: (choices: HtmlImportChoices) => Promise<void>;
}) {
  const [pdfMode, setPdfMode] = useState<PdfImportChoices['mode']>('grid');
  const [includeText, setIncludeText] = useState(true);
  const [quality, setQuality] = useState<PdfQuality>('medium');
  const [maxPages, setMaxPages] = useState(50);
  const [includeImages, setIncludeImages] = useState(true);
  const [asNewProject, setAsNewProject] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [busy, onClose]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (kind === 'pdf') {
        const controller = new AbortController();
        abortRef.current = controller;
        await onImportPdf(
          { mode: pdfMode, includeText, quality, maxPages, asNewProject },
          (done, total) => setProgress({ done, total }),
          controller.signal,
        );
      } else {
        await onImportHtml({ includeImages, asNewProject });
      }
      onClose();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Import cancelled — nothing was changed.');
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div
        className="modal import-modal"
        role="dialog"
        aria-label={kind === 'pdf' ? 'Import PDF' : 'Import HTML'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>{kind === 'pdf' ? '📕 Import PDF' : '🌐 Import HTML'}</h2>
          <button className="btn" onClick={onClose} disabled={busy} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="import-line">
          “{file.name}” ({Math.max(1, Math.round(file.size / 1024))} KB)
        </p>

        {kind === 'pdf' ? (
          <>
            <fieldset className="dommand-modes file-import-options">
              <legend>Pages become</legend>
              {(
                [
                  ['grid', 'Images on one canvas page (grid)'],
                  ['page-per-page', 'One studio page per PDF page'],
                  ['text-only', 'Text only (note page, no images)'],
                ] as [PdfImportChoices['mode'], string][]
              ).map(([value, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="pdf-mode"
                    checked={pdfMode === value}
                    onChange={() => setPdfMode(value)}
                  />{' '}
                  {label}
                </label>
              ))}
            </fieldset>
            <label className="file-import-check">
              <input
                type="checkbox"
                checked={includeText}
                disabled={pdfMode === 'text-only'}
                onChange={(e) => setIncludeText(e.target.checked)}
              />{' '}
              Also extract the text layer into a Markdown note page
            </label>
            <div className="file-import-row">
              <label>
                Render quality:{' '}
                <select
                  value={quality}
                  disabled={pdfMode === 'text-only'}
                  onChange={(e) => setQuality(e.target.value as PdfQuality)}
                >
                  <option value="low">Low (smaller)</option>
                  <option value="medium">Medium</option>
                  <option value="high">High (sharper, larger)</option>
                </select>
              </label>
              <label>
                Max pages:{' '}
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={maxPages}
                  onChange={(e) =>
                    setMaxPages(Math.max(1, Math.min(200, Number(e.target.value) || 50)))
                  }
                />
              </label>
            </div>
            <p className="import-line file-import-note">
              Page images go to the asset library when the backend is running; offline they embed
              as data URLs (watch project size on long PDFs). Scanned PDFs have no text layer —
              they import as images only. Embedded PDF scripts never run.
            </p>
          </>
        ) : (
          <>
            <label className="file-import-check">
              <input
                type="checkbox"
                checked={includeImages}
                onChange={(e) => setIncludeImages(e.target.checked)}
              />{' '}
              Also place the page images as image objects on a canvas page
            </label>
            <p className="import-line file-import-note">
              Headings, paragraphs, lists, links, code, quotes, and tables convert to a Markdown
              note page. Scripts, styles, forms, and event handlers are stripped — imported HTML
              never executes. Layout/CSS fidelity is intentionally not preserved.
            </p>
          </>
        )}

        <label className="file-import-check">
          <input
            type="checkbox"
            checked={asNewProject}
            onChange={(e) => setAsNewProject(e.target.checked)}
          />{' '}
          Open as a new project instead of adding pages to the current one
        </label>

        {progress && (
          <p className="import-line" aria-live="polite">
            Rendering page {progress.done} / {progress.total}…
          </p>
        )}
        {error && (
          <div className="import-errors">
            <strong>⛔ {error}</strong>
          </div>
        )}

        <div className="modal-footer import-actions">
          {busy && kind === 'pdf' ? (
            <button className="btn danger" onClick={() => abortRef.current?.abort()}>
              Cancel import
            </button>
          ) : (
            <button className="btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
          )}
          <button className="btn is-active" onClick={() => void run()} disabled={busy}>
            {busy ? 'Importing…' : kind === 'pdf' ? '📕 Import PDF' : '🌐 Import HTML'}
          </button>
        </div>
      </div>
    </div>
  );
}
