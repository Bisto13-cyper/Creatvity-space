import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  applyPanelDrop,
  clampPanelPosition,
  clampPanelWidth,
  dropTargetForX,
  type PanelId,
  type PanelState,
} from '../core/panelLayout';

interface Props {
  id: PanelId;
  title: string;
  state: PanelState;
  /** Narrow/tablet: render as an overlay drawer over the canvas. */
  overlay: boolean;
  onChange: (next: PanelState) => void;
  onHide: () => void;
  children: ReactNode;
}

/**
 * Chrome around the left/right panels: a header with a drag grip
 * (drag to a screen edge to dock there, drop elsewhere to float),
 * dock/float/hide buttons, and a width resize handle. Pointer events
 * throughout, so mouse, touch, and pen all work the same. In overlay
 * (tablet) mode the panel is a drawer anchored to its dock side; the
 * header drag is disabled there (edge tabs + hide are the controls).
 */
export function PanelShell(p: Props) {
  const { state } = p;
  const [dropHint, setDropHint] = useState<'left' | 'right' | 'float' | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    /** Offset from panel top-left to the grab point (floating), or the
     *  grab point itself when starting docked. */
    grabDX: number;
    grabDY: number;
    moved: boolean;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    /** +1 when dragging right widens (handle on right edge), -1 otherwise. */
    dir: 1 | -1;
  } | null>(null);

  const floating = state.mode === 'floating' && !p.overlay;
  // Resize handle sits on the canvas-facing edge: docked-left/floating ->
  // right edge; docked-right (or right overlay drawer) -> left edge.
  const handleOnRight = floating || state.dock === 'left';

  const onHeaderPointerDown = (e: PointerEvent) => {
    if (p.overlay) return;
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      grabDX: floating ? e.clientX - state.x : Math.min(e.clientX, state.width / 2),
      grabDY: floating ? e.clientY - state.y : 18,
      moved: false,
    };
  };

  const onHeaderPointerMove = (e: PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
    d.moved = true;
    const target = dropTargetForX(e.clientX, window.innerWidth);
    setDropHint(target.mode === 'docked' ? target.dock : 'float');
    if (floating || target.mode === 'floating') {
      // Live-follow as a floating window once away from the dock zones
      // (or immediately when already floating).
      const pos = clampPanelPosition(
        { x: e.clientX - d.grabDX, y: e.clientY - d.grabDY },
        state.width,
        { width: window.innerWidth, height: window.innerHeight },
      );
      if (state.mode !== 'floating' || pos.x !== state.x || pos.y !== state.y) {
        p.onChange({ ...state, mode: 'floating', ...pos });
      }
    }
  };

  const onHeaderPointerUp = (e: PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDropHint(null);
    if (!d || d.pointerId !== e.pointerId || !d.moved) return;
    p.onChange(
      applyPanelDrop(
        state,
        e.clientX,
        { x: e.clientX - d.grabDX, y: e.clientY - d.grabDY },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  };

  const onResizePointerDown = (e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    resizeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: state.width,
      dir: handleOnRight ? 1 : -1,
    };
  };

  const onResizePointerMove = (e: PointerEvent) => {
    const r = resizeRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    const width = clampPanelWidth(r.startWidth + (e.clientX - r.startX) * r.dir);
    if (width !== state.width) p.onChange({ ...state, width });
  };

  const onResizePointerUp = (e: PointerEvent) => {
    if (resizeRef.current?.pointerId === e.pointerId) resizeRef.current = null;
  };

  const toggleFloat = () => {
    if (state.mode === 'floating') {
      p.onChange({ ...state, mode: 'docked' });
    } else {
      const pos = clampPanelPosition(
        {
          x: state.dock === 'left' ? 28 : window.innerWidth - state.width - 28,
          y: 76,
        },
        state.width,
        { width: window.innerWidth, height: window.innerHeight },
      );
      p.onChange({ ...state, mode: 'floating', ...pos });
    }
  };

  const style: React.CSSProperties = p.overlay
    ? { width: state.width }
    : floating
      ? { width: state.width, left: state.x, top: state.y }
      : { width: state.width, flexBasis: state.width, order: state.dock === 'left' ? 1 : 3 };

  return (
    <>
      {dropHint && dropHint !== 'float' && (
        <div className={`panel-drop-zone is-${dropHint}`} aria-hidden>
          Dock {dropHint}
        </div>
      )}
      <section
        className={`panel-shell is-${p.id} ${floating ? 'is-floating' : 'is-docked'} ${
          p.overlay ? `is-overlay is-overlay-${state.dock}` : ''
        } ${dropHint ? 'is-dragging' : ''}`}
        style={style}
        data-panel={p.id}
        aria-label={`${p.title} panel`}
      >
        <div
          className="panel-header"
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={onHeaderPointerUp}
          onPointerCancel={onHeaderPointerUp}
          title={
            p.overlay
              ? undefined
              : 'Drag to a screen edge to dock, drop elsewhere to float'
          }
        >
          <span className="panel-grip" aria-hidden>⠿</span>
          <span className="panel-title">{p.title}</span>
          <span className="panel-header-actions">
            {!p.overlay && (
              <>
                <button
                  className="icon-btn"
                  title="Dock left"
                  aria-label={`Dock ${p.title} panel left`}
                  onClick={() => p.onChange({ ...state, mode: 'docked', dock: 'left', visible: true })}
                >
                  ⇤
                </button>
                <button
                  className="icon-btn"
                  title={state.mode === 'floating' ? 'Dock panel' : 'Float panel as a window'}
                  aria-label={state.mode === 'floating' ? `Dock ${p.title} panel` : `Float ${p.title} panel`}
                  onClick={toggleFloat}
                >
                  {state.mode === 'floating' ? '▣' : '⧉'}
                </button>
                <button
                  className="icon-btn"
                  title="Dock right"
                  aria-label={`Dock ${p.title} panel right`}
                  onClick={() => p.onChange({ ...state, mode: 'docked', dock: 'right', visible: true })}
                >
                  ⇥
                </button>
              </>
            )}
            <button
              className="icon-btn"
              title={`Hide ${p.title} panel (${p.id === 'left' ? '[' : ']'})`}
              aria-label={`Hide ${p.title} panel`}
              onClick={p.onHide}
            >
              ×
            </button>
          </span>
        </div>
        <div className="panel-body">{p.children}</div>
        <div
          className={`panel-resize-handle ${handleOnRight ? 'is-right' : 'is-left'}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${p.title} panel`}
          title="Drag to resize panel"
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerUp}
        />
      </section>
    </>
  );
}
