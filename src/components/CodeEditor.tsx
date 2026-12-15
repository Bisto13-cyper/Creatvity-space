import { useEffect, useState, type ComponentType } from 'react';

export interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  language: 'javascript' | 'markdown';
  /**
   * Which API autocomplete/hover docs to offer (JavaScript only):
   * 'studio' for Code Studio scripts, 'plugin' for plugin entry code
   * (adds the plugin API; read-only viewers get hover docs), 'none' to
   * disable. Defaults to 'studio'.
   */
  apiMode?: 'studio' | 'plugin' | 'none';
  readOnly?: boolean;
  placeholder?: string;
  ariaLabel: string;
  /** Ctrl/Cmd+Enter handler (Code Studio run). */
  onRun?: () => void;
  maxLength?: number;
  className?: string;
  id?: string;
}

type CmComponent = ComponentType<CodeEditorProps>;

/**
 * Lazy CodeMirror 6 wrapper. The CM implementation (./CmEditor) is a
 * separate chunk loaded on first use, so the main bundle stays lean and
 * the editor cost is paid only when a code/markdown editor actually
 * opens. Until it loads — or if loading fails (offline chunk, old
 * browser) — a plain textarea with the same value/onChange contract
 * renders instead, so editing never hard-depends on CodeMirror.
 */
export function CodeEditor(props: CodeEditorProps) {
  const [Cm, setCm] = useState<CmComponent | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    import('./CmEditor')
      .then((mod) => {
        if (alive) setCm(() => mod.CmEditor);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (Cm && !failed) return <Cm {...props} />;

  return (
    <textarea
      id={props.id}
      className={`code-editor-fallback ${props.className ?? ''}`}
      value={props.value}
      readOnly={props.readOnly}
      spellCheck={false}
      placeholder={props.placeholder}
      aria-label={props.ariaLabel}
      onChange={(e) =>
        props.onChange?.(
          props.maxLength ? e.target.value.slice(0, props.maxLength) : e.target.value,
        )
      }
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          props.onRun?.();
        } else if (e.key === 'Tab' && !props.readOnly) {
          e.preventDefault();
          const el = e.currentTarget;
          const { selectionStart: start, selectionEnd: end } = el;
          const next = `${props.value.slice(0, start)}  ${props.value.slice(end)}`;
          props.onChange?.(props.maxLength ? next.slice(0, props.maxLength) : next);
          window.requestAnimationFrame(() => {
            el.selectionStart = el.selectionEnd = start + 2;
          });
        }
      }}
    />
  );
}
