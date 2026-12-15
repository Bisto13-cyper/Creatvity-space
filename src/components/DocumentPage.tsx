import { useMemo, useState } from 'react';
import type { Page } from '../core/types';
import { MAX_MARKDOWN_LENGTH, markdownStats, pageBackgroundCss } from '../core/pageFeatures';
import { renderMarkdown, toggleMarkdownTask } from '../core/markdown';
import { CodeEditor } from './CodeEditor';

/**
 * Document (note) page editor: replaces the canvas with a Markdown editor
 * (CodeMirror, same as note objects) plus a rendered preview — edit /
 * split / preview toggle. Title edits the page name; body edits commit
 * through App's store with coalescing, so autosave + undo behave exactly
 * like canvas edits. The page background paints behind the sheet.
 */

type Mode = 'edit' | 'split' | 'preview';

interface Props {
  page: Page;
  onRenamePage: (pageId: string, name: string) => void;
  onMarkdownChange: (pageId: string, markdown: string) => void;
}

export function DocumentPage(p: Props) {
  const [mode, setMode] = useState<Mode>('split');
  const markdown = p.page.markdown ?? '';
  const stats = useMemo(() => markdownStats(markdown), [markdown]);
  const html = useMemo(() => renderMarkdown(markdown), [markdown]);

  const onPreviewClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const line = target.getAttribute?.('data-md-line');
    if (line !== null && line !== undefined && target instanceof HTMLInputElement) {
      p.onMarkdownChange(p.page.id, toggleMarkdownTask(markdown, Number(line)));
    }
  };

  return (
    <div
      className="document-page"
      style={pageBackgroundCss(p.page.background, { variant: 'presentation' })}
    >
      <div className="document-sheet">
        <div className="document-head">
          <span className="document-icon" aria-hidden>📝</span>
          <input
            className="document-title"
            value={p.page.name}
            aria-label="Note page title"
            placeholder="Untitled note"
            onChange={(e) => p.onRenamePage(p.page.id, e.target.value)}
          />
          <div className="document-modes" role="group" aria-label="Editor mode">
            {(['edit', 'split', 'preview'] as Mode[]).map((m) => (
              <button
                key={m}
                className={`btn ${mode === m ? 'is-active' : ''}`}
                onClick={() => setMode(m)}
                title={`${m[0].toUpperCase()}${m.slice(1)} mode`}
              >
                {m === 'edit' ? '✏️ Edit' : m === 'split' ? '◧ Split' : '👁 Preview'}
              </button>
            ))}
          </div>
        </div>
        <div className={`document-body is-${mode}`}>
          {mode !== 'preview' && (
            <div className="document-editor">
              <CodeEditor
                id={`document-editor-${p.page.id}`}
                className="document-cm"
                language="markdown"
                apiMode="none"
                ariaLabel="Note page Markdown"
                placeholder={'# Start writing…\n\nMarkdown: **bold**, lists, - [ ] tasks, > quotes, `code`.'}
                value={markdown}
                maxLength={MAX_MARKDOWN_LENGTH}
                onChange={(next) => p.onMarkdownChange(p.page.id, next)}
              />
            </div>
          )}
          {mode !== 'edit' && (
            <div className="document-preview" onClick={onPreviewClick}>
              {markdown.trim() ? (
                // renderMarkdown escapes all source HTML first; only its
                // own generated tags reach the DOM (same as note objects).
                <div className="md document-md" dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="muted">Nothing here yet — write Markdown on the left and it renders here.</p>
              )}
            </div>
          )}
        </div>
        <div className="document-foot muted small">
          <span>{stats.words} words · {stats.chars} characters</span>
          <span>Autosaved with the project · Export → Download .md for the source</span>
        </div>
      </div>
    </div>
  );
}
