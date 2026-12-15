import { useEffect, useMemo, useRef, useState } from 'react';
import type { CodeTrigger, Project, StudioObject } from '../core/types';
import { CODE_EXAMPLES, CODE_TRIGGERS, MAX_CODE_LENGTH } from '../core/code';
import type { CodeConsoleEntry } from '../core/useCodeRunner';

export type CodeTarget = { kind: 'project' } | { kind: 'object'; id: string };

interface Props {
  project: Project;
  target: CodeTarget;
  /** Object the target points at (null for project target / deleted object). */
  targetObject: StudioObject | null;
  /** Single selected object on the current page, offered as a target. */
  selectedObject: StudioObject | null;
  onTargetChange: (target: CodeTarget) => void;
  onCodeChange: (target: CodeTarget, code: string) => void;
  onTriggerChange: (objectId: string, trigger: CodeTrigger) => void;
  onRun: () => void;
  onStop: () => void;
  running: boolean;
  runningLabel: string | null;
  consoleEntries: CodeConsoleEntry[];
  onClearConsole: () => void;
  onClose: () => void;
}

function objectLabel(object: StudioObject): string {
  const text = (object.properties.text ?? '').split('\n')[0].slice(0, 28);
  return text || object.type;
}

/**
 * Code Studio drawer (Phase 6). The editor is a deliberately dependency-free
 * textarea with a line-number gutter, isolated in this component so
 * CodeMirror 6 can replace it later without touching the runner/model.
 * Scripts typed here are data: they only run in the sandboxed iframe
 * (core/useCodeRunner.ts), never in this page.
 */
export function CodeStudio(p: Props) {
  const isProject = p.target.kind === 'project';
  const code = isProject
    ? (p.project.code ?? '')
    : (p.targetObject?.properties.code ?? '');
  const trigger: CodeTrigger = p.targetObject?.properties.codeTrigger ?? 'manual';
  const [exampleId, setExampleId] = useState('');
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const consoleRef = useRef<HTMLDivElement>(null);

  const lineCount = useMemo(() => Math.max(1, code.split('\n').length), [code]);
  const examples = CODE_EXAMPLES.filter(
    (ex) => ex.target === 'any' || (isProject ? ex.target === 'project' : true),
  );

  // Keep the console pinned to the latest entry.
  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [p.consoleEntries.length]);

  const insertExample = (id: string) => {
    setExampleId(id);
    const example = CODE_EXAMPLES.find((ex) => ex.id === id);
    if (!example) return;
    if (
      code.trim() &&
      !window.confirm(`Replace the current script with the example “${example.title}”?`)
    ) {
      return;
    }
    p.onCodeChange(p.target, example.code);
    editorRef.current?.focus();
  };

  const onEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!p.running) p.onRun();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const { selectionStart: start, selectionEnd: end } = el;
      const next = `${code.slice(0, start)}  ${code.slice(end)}`;
      p.onCodeChange(p.target, next);
      window.requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  return (
    <section className="code-studio" aria-label="Code Studio">
      <div className="code-studio-head">
        <strong>{'</>'} Code Studio</strong>
        <select
          className="text-input code-target-select"
          value={isProject ? 'project' : `object:${(p.target as { id: string }).id}`}
          onChange={(e) => {
            const v = e.target.value;
            p.onTargetChange(
              v === 'project' ? { kind: 'project' } : { kind: 'object', id: v.slice(7) },
            );
          }}
          title="What this script is attached to"
        >
          <option value="project">Project script</option>
          {p.targetObject && (
            <option value={`object:${p.targetObject.id}`}>
              Object: {objectLabel(p.targetObject)}
            </option>
          )}
          {p.selectedObject && p.selectedObject.id !== p.targetObject?.id && (
            <option value={`object:${p.selectedObject.id}`}>
              Object: {objectLabel(p.selectedObject)} (selected)
            </option>
          )}
        </select>
        {!isProject && p.targetObject && (
          <select
            className="text-input code-trigger-select"
            value={trigger}
            onChange={(e) =>
              p.onTriggerChange(p.targetObject!.id, e.target.value as CodeTrigger)
            }
            title="When this object's script runs"
          >
            {CODE_TRIGGERS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        )}
        <select
          className="text-input code-example-select"
          value={exampleId}
          onChange={(e) => insertExample(e.target.value)}
          title="Insert an example script"
        >
          <option value="">Examples…</option>
          {examples.map((ex) => (
            <option key={ex.id} value={ex.id} title={ex.description}>
              {ex.title}
            </option>
          ))}
        </select>
        <span className="code-studio-spacer" />
        {p.running ? (
          <button className="btn danger" onClick={p.onStop} title="Destroy the sandbox now">
            ⏹ Stop{p.runningLabel ? ` (${p.runningLabel})` : ''}
          </button>
        ) : (
          <button
            className="btn present-btn"
            onClick={p.onRun}
            title="Run in the sandbox (Ctrl/Cmd+Enter)"
          >
            ▶ Run
          </button>
        )}
        <button className="btn" onClick={p.onClose} title="Close Code Studio">
          ✕
        </button>
      </div>

      <div className="code-studio-body">
        <div className="code-editor-wrap">
          <div className="code-gutter" ref={gutterRef} aria-hidden>
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i}>{i + 1}</div>
            ))}
          </div>
          <textarea
            ref={editorRef}
            className="code-editor"
            value={code}
            spellCheck={false}
            placeholder={
              isProject
                ? '// Project script — press Run, or pick an example above.\n// studio.log("hello");'
                : '// Object script — studio.self is this object.\n// studio.log(studio.self.text);'
            }
            onChange={(e) =>
              p.onCodeChange(p.target, e.target.value.slice(0, MAX_CODE_LENGTH))
            }
            onKeyDown={onEditorKeyDown}
            onScroll={(e) => {
              if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }}
            aria-label={isProject ? 'Project script' : 'Object script'}
          />
        </div>

        <div className="code-console-wrap">
          <div className="code-console-head">
            <span>Console</span>
            <button className="btn code-clear-btn" onClick={p.onClearConsole}>
              Clear
            </button>
          </div>
          <div className="code-console" ref={consoleRef} role="log" aria-live="polite">
            {p.consoleEntries.length === 0 && (
              <div className="code-console-empty">
                Output, errors, and a change summary appear here. Scripts run in a
                sandboxed iframe (2s limit) and can only touch the project through
                the <code>studio</code> API.
              </div>
            )}
            {p.consoleEntries.map((entry) => (
              <div key={entry.id} className={`code-console-line is-${entry.level}`}>
                {entry.text}
              </div>
            ))}
          </div>
          <details className="code-api-help">
            <summary>studio API (v1)</summary>
            <pre>{`studio.log(...args)              // also console.log
studio.self                      // this object (object scripts)
await studio.objects.list()      // current page; {pageId} or {all:true}
await studio.objects.get(id)
await studio.objects.create({type, text, x, y, width, height, fill, ...})
await studio.objects.update(id, {text, x, y, fill, ...})
await studio.objects.remove(id)
await studio.page.current()      // {id, name, objectCount, ...}
await studio.pages.list()
await studio.pages.rename(pageId, name)
await studio.selection()         // selected object ids
await studio.animate(id, 'pulse', {durationMs: 800})
await studio.sleep(300)
Top-level await works. Max 100 changes + 2s per run;
changes commit as one undo step, only on success.`}</pre>
          </details>
        </div>
      </div>
    </section>
  );
}
