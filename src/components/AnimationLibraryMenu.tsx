import { useRef, useState } from 'react';
import { keyframeCount } from '../core/animation';
import type { AnimationLibraryEntry } from '../core/animationLibrary';
import { useDismiss } from './useDismiss';

interface Props {
  library: AnimationLibraryEntry[];
  /** Apply an entry to the current selection (caller commits + toasts). */
  onApply: (entry: AnimationLibraryEntry) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onExport: () => void;
  onImport: (file: File) => void;
  /** Disable applying (e.g. nothing selected / locked). */
  applyDisabled?: boolean;
  applyHint?: string;
}

/**
 * 📚 Animation library dropdown: built-in + user-saved named keyframe
 * animations. Apply replaces the selection's animation (caller decides
 * stagger); user entries can be renamed/deleted; the whole user
 * library exports/imports as one JSON file.
 */
export function AnimationLibraryMenu(p: Props) {
  const [open, setOpen] = useState(false);
  /** Fixed panel position (escapes overflow clipping in the timeline). */
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dismissRef = useDismiss<HTMLSpanElement>(open, () => setOpen(false));
  const fileRef = useRef<HTMLInputElement>(null);
  const userCount = p.library.filter((e) => !e.builtin).length;

  return (
    <span className="anim-library" ref={dismissRef}>
      <button
        ref={buttonRef}
        data-dismiss-toggle
        className={`btn${open ? ' is-active' : ''}`}
        onClick={() => {
          const rect = buttonRef.current?.getBoundingClientRect();
          if (rect) {
            setPos({
              left: Math.max(8, Math.min(rect.left, window.innerWidth - 328)),
              // Open upward when there's room (timeline drawer), else below.
              top: rect.top > 440 ? rect.top - 434 : rect.bottom + 6,
            });
          }
          setOpen((cur) => !cur);
        }}
        title="Named animations: built-ins plus your saved keyframe animations"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        📚 Library
      </button>
      {open && (
        <div
          className="anim-library-panel"
          role="menu"
          aria-label="Animation library"
          style={pos ? { left: pos.left, top: pos.top } : undefined}
        >
          <div className="anim-library-head">
            <strong>Animation library</strong>
            <span className="muted small">
              {p.applyHint ?? 'Apply replaces the selected object’s animation.'}
            </span>
          </div>
          <div className="anim-library-list">
            {p.library.map((entry) => (
              <div key={entry.id} className="anim-library-row">
                <button
                  className="anim-library-apply"
                  disabled={p.applyDisabled}
                  title={`Apply “${entry.name}” (${keyframeCount(entry.keyframes)} keyframes, ${entry.keyframes.durationMs}ms)`}
                  onClick={() => {
                    p.onApply(entry);
                    setOpen(false);
                  }}
                >
                  <span className="anim-library-name">
                    {entry.builtin ? '✦ ' : ''}
                    {entry.name}
                  </span>
                  <span className="muted small">
                    ◆{keyframeCount(entry.keyframes)} · {entry.keyframes.durationMs}ms
                    {entry.keyframes.repeat === 'infinite' ? ' · ∞' : ''}
                  </span>
                </button>
                {!entry.builtin && (
                  <>
                    <button
                      className="icon-btn"
                      title={`Rename “${entry.name}”`}
                      aria-label={`Rename ${entry.name}`}
                      onClick={() => {
                        const name = window.prompt('Animation name', entry.name);
                        if (name) p.onRename(entry.id, name);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      className="icon-btn danger"
                      title={`Delete “${entry.name}” from the library`}
                      aria-label={`Delete ${entry.name}`}
                      onClick={() => {
                        if (window.confirm(`Delete “${entry.name}” from the animation library?`)) {
                          p.onDelete(entry.id);
                        }
                      }}
                    >
                      ✕
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="anim-library-foot">
            <button
              className="btn"
              disabled={userCount === 0}
              onClick={p.onExport}
              title="Download your saved animations as JSON (built-ins excluded)"
            >
              ⬇ Export
            </button>
            <button
              className="btn"
              onClick={() => fileRef.current?.click()}
              title="Import a ves-animation-library JSON file"
            >
              ⬆ Import
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) p.onImport(file);
              }}
            />
          </div>
        </div>
      )}
    </span>
  );
}
