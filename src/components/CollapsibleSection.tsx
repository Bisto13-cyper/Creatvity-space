import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Collapsible panel section with a keyboard-accessible header
 * (button + aria-expanded) and open/closed state persisted per section
 * id in localStorage (`ves.ui.sections.v1`). A stored choice always
 * wins over `defaultOpen`; until the user toggles a section, the
 * default follows context (e.g. Story steps open when steps exist,
 * Triggers open when the object has triggers).
 *
 * `openSignal`: when this value changes to a new non-empty value, the
 * section opens (and persists open). The Inspector uses it so selecting
 * a different object re-opens a collapsed Inspector — collapsing it and
 * clicking the same object again does not fight the user.
 *
 * `keepMounted`: keep children mounted while collapsed (CSS-hidden) so
 * stateful children survive — the virtualized Layers list keeps its
 * scroll position and windowing state across collapse/expand.
 */

const STORAGE_KEY = 'ves.ui.sections.v1';

type SectionState = Record<string, boolean>;

function loadState(): SectionState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: SectionState = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveState(state: SectionState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable/full: sections just won't persist.
  }
}

/** Shared in-memory copy so sibling sections don't clobber each other. */
let sharedState: SectionState | null = null;
function readShared(): SectionState {
  if (sharedState === null) sharedState = loadState();
  return sharedState;
}
function writeShared(id: string, open: boolean) {
  sharedState = { ...readShared(), [id]: open };
  saveState(sharedState);
}

interface Props {
  /** Stable id for persistence, e.g. "right.layers", "inspector.animation". */
  id: string;
  title: ReactNode;
  /** Small muted text/badge shown after the title (counts, hints). */
  badge?: ReactNode;
  /** Header actions rendered beside the toggle (not nested in the button). */
  actions?: ReactNode;
  defaultOpen?: boolean;
  keepMounted?: boolean;
  openSignal?: string;
  className?: string;
  children: ReactNode;
}

export function CollapsibleSection(p: Props) {
  const stored = readShared()[p.id];
  const [open, setOpenState] = useState<boolean>(stored ?? p.defaultOpen ?? true);
  const touched = useRef(stored !== undefined);
  const lastSignal = useRef(p.openSignal);

  const setOpen = (next: boolean) => {
    touched.current = true;
    setOpenState(next);
    writeShared(p.id, next);
  };

  // Untouched sections follow their contextual default (steps appear,
  // object gains triggers, …). Once toggled, the user's choice sticks.
  const defaultOpen = p.defaultOpen ?? true;
  useEffect(() => {
    if (!touched.current) setOpenState(defaultOpen);
  }, [defaultOpen]);

  // Selection-driven auto-open (Inspector): a *new* signal value opens.
  useEffect(() => {
    if (p.openSignal && p.openSignal !== lastSignal.current) {
      lastSignal.current = p.openSignal;
      setOpen(true);
    } else {
      lastSignal.current = p.openSignal;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.openSignal]);

  const bodyId = `section-${p.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  return (
    <section className={`collapsible ${p.className ?? ''} ${open ? 'is-open' : 'is-closed'}`}>
      <div className="collapsible-head">
        <button
          type="button"
          className="collapsible-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          title={open ? 'Collapse section' : 'Expand section'}
          onClick={() => setOpen(!open)}
        >
          <span className="collapsible-chevron" aria-hidden="true">▾</span>
          <span className="collapsible-title">{p.title}</span>
          {p.badge != null && p.badge !== '' && (
            <span className="collapsible-badge">{p.badge}</span>
          )}
        </button>
        {p.actions && <span className="collapsible-actions">{p.actions}</span>}
      </div>
      {(open || p.keepMounted) && (
        <div
          id={bodyId}
          className="collapsible-body"
          hidden={!open}
          aria-hidden={!open || undefined}
        >
          <div className="collapsible-body-inner">{p.children}</div>
        </div>
      )}
    </section>
  );
}
