/**
 * Pure panel-layout state (usability slice): the left (pages/palette) and
 * right (layers/steps/inspector) panels can each be docked left, docked
 * right, floated as an overlay window, or hidden behind an edge tab.
 * No DOM/React here — App owns rendering + pointer handling, this module
 * owns the state shape, clamping, dock/float decisions, and persistence
 * (de)serialization so all of it is unit-testable in Node.
 */

export type PanelId = 'left' | 'right';
export type PanelMode = 'docked' | 'floating';
export type DockSide = 'left' | 'right';

export interface PanelState {
  visible: boolean;
  mode: PanelMode;
  /** Which edge a docked panel attaches to (also where its edge tab sits
   *  when hidden, and which side a floating panel's resize handle favors). */
  dock: DockSide;
  /** Panel width in px (docked and floating), clamped to [MIN, MAX]. */
  width: number;
  /** Floating window position (viewport px, top-left). Ignored when docked. */
  x: number;
  y: number;
}

export type PanelLayout = Record<PanelId, PanelState>;

export const PANEL_MIN_WIDTH = 200;
export const PANEL_MAX_WIDTH = 540;
/** Below this viewport width panels overlay the canvas instead of
 *  squeezing it (tablet portrait and narrower). */
export const PANEL_OVERLAY_BREAKPOINT = 1024;
/** Fraction of viewport width at each edge that counts as a dock drop zone
 *  when dragging a panel header. */
export const DOCK_ZONE_FRACTION = 0.16;

export const DEFAULT_PANEL_LAYOUT: PanelLayout = {
  left: { visible: true, mode: 'docked', dock: 'left', width: 248, x: 24, y: 72 },
  right: { visible: true, mode: 'docked', dock: 'right', width: 292, x: 900, y: 72 },
};

export const clampPanelWidth = (width: number): number =>
  Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, width || PANEL_MIN_WIDTH)));

/** Keep a floating panel reachable: header always inside the viewport. */
export function clampPanelPosition(
  pos: { x: number; y: number },
  width: number,
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const maxX = Math.max(0, viewport.width - Math.min(width, 160));
  const maxY = Math.max(0, viewport.height - 48);
  return {
    x: Math.round(Math.min(maxX, Math.max(0, pos.x))),
    y: Math.round(Math.min(maxY, Math.max(0, pos.y))),
  };
}

/**
 * Decide what dropping a dragged panel header at viewport x means:
 * near the left/right edge -> dock there; anywhere else -> float.
 */
export function dropTargetForX(
  clientX: number,
  viewportWidth: number,
): { mode: 'docked'; dock: DockSide } | { mode: 'floating' } {
  if (viewportWidth <= 0) return { mode: 'floating' };
  const zone = viewportWidth * DOCK_ZONE_FRACTION;
  if (clientX <= zone) return { mode: 'docked', dock: 'left' };
  if (clientX >= viewportWidth - zone) return { mode: 'docked', dock: 'right' };
  return { mode: 'floating' };
}

/** Apply a header-drop: dock to an edge, or float at the drop position. */
export function applyPanelDrop(
  state: PanelState,
  clientX: number,
  dropPos: { x: number; y: number },
  viewport: { width: number; height: number },
): PanelState {
  const target = dropTargetForX(clientX, viewport.width);
  if (target.mode === 'docked') {
    return { ...state, visible: true, mode: 'docked', dock: target.dock };
  }
  const pos = clampPanelPosition(dropPos, state.width, viewport);
  return { ...state, visible: true, mode: 'floating', ...pos };
}

export function resizePanel(state: PanelState, width: number): PanelState {
  return { ...state, width: clampPanelWidth(width) };
}

export function togglePanel(layout: PanelLayout, id: PanelId): PanelLayout {
  return { ...layout, [id]: { ...layout[id], visible: !layout[id].visible } };
}

export function resetPanelLayout(): PanelLayout {
  return {
    left: { ...DEFAULT_PANEL_LAYOUT.left },
    right: { ...DEFAULT_PANEL_LAYOUT.right },
  };
}

/** True when panels should overlay (tablet/narrow) rather than dock in flow. */
export const isOverlayViewport = (viewportWidth: number): boolean =>
  viewportWidth > 0 && viewportWidth <= PANEL_OVERLAY_BREAKPOINT;

/* ---------- persistence (localStorage JSON, defensive) ---------- */

export const PANEL_LAYOUT_STORAGE_KEY = 'ves.ui.panels.v1';

function sanitizePanel(raw: unknown, fallback: PanelState): PanelState {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const r = raw as Record<string, unknown>;
  return {
    visible: typeof r.visible === 'boolean' ? r.visible : fallback.visible,
    mode: r.mode === 'floating' ? 'floating' : 'docked',
    dock: r.dock === 'right' ? 'right' : r.dock === 'left' ? 'left' : fallback.dock,
    width: clampPanelWidth(typeof r.width === 'number' ? r.width : fallback.width),
    x: typeof r.x === 'number' && Number.isFinite(r.x) ? r.x : fallback.x,
    y: typeof r.y === 'number' && Number.isFinite(r.y) ? r.y : fallback.y,
  };
}

export function parsePanelLayout(json: string | null): PanelLayout {
  if (!json) return resetPanelLayout();
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    return {
      left: sanitizePanel(raw.left, DEFAULT_PANEL_LAYOUT.left),
      right: sanitizePanel(raw.right, DEFAULT_PANEL_LAYOUT.right),
    };
  } catch {
    return resetPanelLayout();
  }
}

export const serializePanelLayout = (layout: PanelLayout): string =>
  JSON.stringify(layout);
