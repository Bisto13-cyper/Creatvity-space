/**
 * Pure canvas-viewport math (usability slice): zoom-to-point (wheel,
 * double-click, buttons), wheel gesture interpretation, and two-finger
 * pinch zoom+pan. A view is {x, y, scale}: screen = world * scale + (x, y),
 * coordinates relative to the canvas element's top-left. No DOM here so
 * the anchoring invariants are unit-testable in Node.
 */

export interface ViewState {
  x: number;
  y: number;
  scale: number;
}

export const MIN_SCALE = 0.15;
export const MAX_SCALE = 3;

export const clampScale = (scale: number): number =>
  Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/**
 * Zoom by `factor` keeping the world point under `point` (canvas-relative
 * screen px) exactly under it — the zoom-to-cursor invariant.
 */
export function zoomAtPoint(view: ViewState, point: { x: number; y: number }, factor: number): ViewState {
  const scale = clampScale(view.scale * factor);
  const k = scale / view.scale;
  return {
    scale,
    x: point.x - (point.x - view.x) * k,
    y: point.y - (point.y - view.y) * k,
  };
}

/** Zoom to an absolute scale anchored at a canvas-relative point. */
export function zoomToScaleAtPoint(
  view: ViewState,
  point: { x: number; y: number },
  targetScale: number,
): ViewState {
  return zoomAtPoint(view, point, clampScale(targetScale) / view.scale);
}

export type WheelGesture =
  | { kind: 'zoom'; factor: number }
  | { kind: 'pan'; dx: number; dy: number };

/**
 * Interpret a wheel event:
 * - Ctrl/Cmd+wheel (trackpad pinch arrives as ctrl+wheel): zoom, faster gain.
 * - Shift+wheel: horizontal pan (deltaY drives it; deltaX if present).
 * - Plain wheel: zoom-to-cursor, gain proportional to delta so trackpad
 *   two-finger scrolls and notched mouse wheels both feel right.
 * - Dominant deltaX (trackpad sideways swipe): pan.
 * deltaMode 1 = lines, 2 = pages (Firefox) — normalized to px-ish.
 */
export function wheelGesture(e: {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): WheelGesture {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * unit;
  const dy = e.deltaY * unit;
  if (e.ctrlKey || e.metaKey) {
    return { kind: 'zoom', factor: Math.exp(-dy * 0.01) };
  }
  if (e.shiftKey) {
    return { kind: 'pan', dx: -(dx !== 0 ? dx : dy), dy: 0 };
  }
  if (Math.abs(dx) > Math.abs(dy) * 1.5 && dx !== 0) {
    return { kind: 'pan', dx: -dx, dy: -dy };
  }
  return { kind: 'zoom', factor: Math.exp(-dy * 0.0016) };
}

export interface PinchStart {
  /** View when the pinch began. */
  view: ViewState;
  /** Canvas-relative midpoint of the two touches at pinch start. */
  mid: { x: number; y: number };
  /** Distance between the two touches at pinch start (px). */
  distance: number;
}

export const pinchMidpoint = (
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number } => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export const pinchDistance = (
  a: { x: number; y: number },
  b: { x: number; y: number },
): number => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * Pinch transform: scale follows the finger-distance ratio (clamped to the
 * same limits as wheel zoom) and the world point that started under the
 * initial midpoint stays under the current midpoint — so spreading zooms
 * around the fingers and moving both fingers pans, in one gesture.
 */
export function pinchView(
  start: PinchStart,
  a: { x: number; y: number },
  b: { x: number; y: number },
): ViewState {
  const mid = pinchMidpoint(a, b);
  const distance = pinchDistance(a, b);
  const ratio = start.distance > 0 ? distance / start.distance : 1;
  const scale = clampScale(start.view.scale * ratio);
  // World point under the initial midpoint.
  const worldX = (start.mid.x - start.view.x) / start.view.scale;
  const worldY = (start.mid.y - start.view.y) / start.view.scale;
  return {
    scale,
    x: mid.x - worldX * scale,
    y: mid.y - worldY * scale,
  };
}
