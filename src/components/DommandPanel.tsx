import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DOMMAND_EXAMPLES,
  parseDommand,
  type DommandIssue,
} from '../core/dommand';
import type { Project } from '../core/types';

export type DommandApplyMode = 'new' | 'add' | 'replace';

const DRAFT_KEY = 'ves.dommand.draft.v1';

const STARTER = `# ⌨️ Dommand — build a project by writing commands 😂
# One command per line. # is a comment. Omit x:/y: and auto-layout places things.
project "My First Dommand"
page "Intro" layout:flow bg:#0f172a pattern:dots
text "Hello, Dommand!" id:title size:44
circle "Start" id:start fill:#2563eb
rect "Idea" id:idea fill:#0ea47a right-of:start gap:60
connect start -> idea "becomes"
structure cycle "Plan" id:plan items:"Learn|Build|Present|Repeat"
step "The idea" objects:title,start,idea
step "The plan" objects:plan
`;

/**
 * ⌨️ Dommand panel: write commands, validate with line errors, build.
 * Also the export hub: project → command.txt, AGENTS.md for any AI.
 */
export function DommandPanel({
  initialScript,
  onClose,
  onBuild,
  onExportScript,
  onDownloadAgents,
  notify,
}: {
  initialScript?: string | null;
  onClose: () => void;
  onBuild: (project: Project, mode: DommandApplyMode) => void;
  onExportScript: () => string;
  onDownloadAgents: () => void;
  notify: (message: string) => void;
}) {
  const [script, setScript] = useState<string>(() => {
    if (initialScript) return initialScript;
    try {
      return localStorage.getItem(DRAFT_KEY) ?? STARTER;
    } catch {
      return STARTER;
    }
  });
  const [mode, setMode] = useState<DommandApplyMode>('new');
  const [checked, setChecked] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, script);
    } catch {
      /* draft persistence is best-effort */
    }
  }, [script]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [onClose]);

  const result = useMemo(() => parseDommand(script), [script]);
  const errors: DommandIssue[] = result.errors;
  const warnings = result.warnings;
  const stats = result.project
    ? {
        pages: result.project.pages.length,
        objects: result.project.pages.reduce((n, p) => n + p.objects.length, 0),
        connections: result.project.pages.reduce((n, p) => n + p.connections.length, 0),
      }
    : null;
  const lineCount = script.split('\n').length;
  const errorLines = new Set(errors.map((e) => e.line));

  const jumpToLine = (line: number) => {
    const el = textareaRef.current;
    if (!el) return;
    const lines = script.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    const lineHeight = 20;
    el.scrollTop = Math.max(0, (line - 4) * lineHeight);
  };

  const build = () => {
    setChecked(true);
    if (!result.project || errors.length > 0) {
      if (errors[0]) jumpToLine(errors[0].line);
      return;
    }
    if (
      mode === 'replace' &&
      !window.confirm(
        'Replace the current project with this Dommand build? A snapshot of the current state is taken first.',
      )
    ) {
      return;
    }
    onBuild(result.project, mode);
  };

  const download = (text: string, filename: string, type = 'text/plain') => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal dommand-modal"
        role="dialog"
        aria-label="Dommand — build by commands"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>⌨️ Dommand — build by commands 😂</h2>
          <button className="btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="dommand-blurb">
          Write commands like <code>circle "Start" x:100 y:120</code> — or skip coordinates and
          let <code>layout:flow</code> place things. Export any project back to{' '}
          <code>command.txt</code>, and send <code>AGENTS.md</code> to any AI so it can build for
          you without seeing the screen.
        </p>

        <div className="dommand-toolbar">
          <label>
            Example:{' '}
            <select
              aria-label="Load a Dommand example"
              defaultValue=""
              onChange={(e) => {
                const ex = DOMMAND_EXAMPLES.find((x) => x.id === e.target.value);
                if (ex) {
                  setScript(ex.script);
                  setChecked(false);
                }
                e.target.value = '';
              }}
            >
              <option value="">Load example…</option>
              {DOMMAND_EXAMPLES.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            ⬆ Import .dommand.txt
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.dommand,text/plain"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              void f.text().then((text) => {
                setScript(text);
                setChecked(false);
                notify(`⌨️ Loaded “${f.name}” into Dommand — Validate, then Build.`);
              });
            }}
          />
          <button
            className="btn"
            onClick={() => {
              setScript(onExportScript());
              setChecked(false);
              notify('⌨️ Current project written as Dommand below — edit and Build, or download it.');
            }}
          >
            ⬇ Project → Dommand
          </button>
          <button
            className="btn"
            onClick={() => download(onExportScript(), 'command.dommand.txt')}
          >
            ⬇ Export command.txt
          </button>
          <button
            className="btn"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(script)
                .then(() => notify('⌨️ Dommand script copied to clipboard.'))
                .catch(() => notify('Clipboard unavailable — select the script and copy manually.'));
            }}
          >
            ⧉ Copy script
          </button>
          <button className="btn" onClick={onDownloadAgents}>
            🤖 Download AGENTS.md for AI
          </button>
        </div>

        <div className="dommand-editor-wrap">
          <div className="dommand-gutter" ref={gutterRef} aria-hidden="true">
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i} className={errorLines.has(i + 1) ? 'is-error-line' : ''}>
                {i + 1}
              </div>
            ))}
          </div>
          <textarea
            ref={textareaRef}
            className="dommand-editor"
            aria-label="Dommand script"
            value={script}
            spellCheck={false}
            onChange={(e) => {
              setScript(e.target.value);
              setChecked(false);
            }}
            onScroll={(e) => {
              if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                build();
              } else if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const { selectionStart: s, selectionEnd: end } = el;
                const next = `${script.slice(0, s)}  ${script.slice(end)}`;
                setScript(next);
                window.requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = s + 2;
                });
              }
            }}
          />
        </div>

        {(checked || errors.length > 0) && (
          <div className="dommand-report" aria-live="polite">
            {errors.length === 0 && stats ? (
              <p className="dommand-ok">
                ✓ Valid — “{result.project?.name}”: {stats.pages} page(s), {stats.objects}{' '}
                object(s), {stats.connections} connection(s).
                {warnings.length > 0 ? ` ${warnings.length} warning(s) below.` : ''}
              </p>
            ) : (
              <p className="dommand-bad">
                ⛔ {errors.length} error(s) — click one to jump to its line. Nothing was built.
              </p>
            )}
            {errors.length > 0 && (
              <ul className="dommand-errors">
                {errors.slice(0, 20).map((err, i) => (
                  <li key={i}>
                    <button className="dommand-error-btn" onClick={() => jumpToLine(err.line)}>
                      Line {err.line}: {err.message}
                      {err.suggestion ? ` — ${err.suggestion}` : ''}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {warnings.length > 0 && (
              <ul className="dommand-warnings">
                {warnings.slice(0, 10).map((w, i) => (
                  <li key={i}>
                    ⚠ {typeof w === 'string' ? w : `Line ${w.line}: ${w.message}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="modal-footer dommand-footer">
          <fieldset className="dommand-modes">
            <legend>Build as</legend>
            {(
              [
                ['new', 'New project'],
                ['add', 'Add pages to current'],
                ['replace', 'Replace current'],
              ] as [DommandApplyMode, string][]
            ).map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="dommand-mode"
                  value={value}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />{' '}
                {label}
              </label>
            ))}
          </fieldset>
          <button className="btn" onClick={() => setChecked(true)}>
            ✓ Validate
          </button>
          <button className="btn is-active" onClick={build} title="Build (Ctrl/Cmd+Enter)">
            ▶ Build project
          </button>
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
