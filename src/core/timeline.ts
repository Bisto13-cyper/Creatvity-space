/**
 * Multi-object timeline + curve-editor logic (pure, unit-testable).
 *
 * The timeline drawer edits every keyframed object on the page against one
 * shared, absolute playhead (milliseconds from reveal). Each object's lane
 * span starts at its delayMs and runs durationMs × repeat (an infinite
 * repeat counts as one iteration for span/length purposes — it loops in
 * preview, but the ruler needs a finite end). Scrubbing samples each
 * object with sampleKeyframes(kf, playheadMs), so delay, repeat, waiting
 * and done poses all behave exactly as in presentation.
 *
 * The curve (graph) editor plots one track in *local* time: x is the
 * normalized keyframe t (0..1 within one iteration), y is the track value.
 * Delay is a lane offset, not part of the curve, so it is not plotted.
 */

import {
  KEYFRAME_TRACKS,
  ease,
  keyframeCount,
  sampleTrackValue,
} from './animation';
import type {
  EasingName,
  Keyframe,
  KeyframeTrackName,
  ObjectKeyframes,
  StudioObject,
} from './types';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Rows rendered at most; beyond this the drawer asks you to collapse/search. */
export const MAX_TIMELINE_ROWS = 60;
/** Above this many rows, objects start collapsed (except the active one). */
export const TIMELINE_EXPAND_LIMIT = 8;

/* ---------------- row selection ---------------- */

/**
 * Objects shown in the timeline: every object with keyframes, plus the
 * current canvas selection (so you can start authoring), plus objects the
 * user pinned via the add picker. Page (z) order is preserved.
 */
export function timelineRowObjects(
  objects: StudioObject[],
  selectedIds: Iterable<string>,
  pinnedIds: Iterable<string>,
): StudioObject[] {
  const selected = new Set(selectedIds);
  const pinned = new Set(pinnedIds);
  return objects.filter(
    (o) =>
      keyframeCount(o.properties.keyframes) > 0 || selected.has(o.id) || pinned.has(o.id),
  );
}

/* ---------------- spans / length ---------------- */

/** Absolute ms where an object's motion starts (its delay). */
export function keyframesStartMs(kf: ObjectKeyframes): number {
  return kf.delayMs ?? 0;
}

/**
 * Absolute ms where an object's motion ends on the shared ruler. Finite
 * repeats multiply the duration; infinite counts one iteration.
 */
export function keyframesEndMs(kf: ObjectKeyframes): number {
  const repeat = kf.repeat === 'infinite' ? 1 : (kf.repeat ?? 1);
  return (kf.delayMs ?? 0) + kf.durationMs * repeat;
}

/** Shared timeline length: the latest object end, with a sane floor. */
export function timelineLengthMs(objects: StudioObject[]): number {
  let end = 0;
  for (const o of objects) {
    const kf = o.properties.keyframes;
    if (keyframeCount(kf) > 0) end = Math.max(end, keyframesEndMs(kf!));
  }
  return Math.max(1000, end);
}

/** Absolute ms of a keyframe (first iteration) on the shared ruler. */
export function keyframeAbsMs(kf: ObjectKeyframes, t: number): number {
  return (kf.delayMs ?? 0) + clamp01(t) * kf.durationMs;
}

/**
 * Inverse: local normalized t for an absolute ruler position, clamped to
 * the object's first iteration (clicks in the delay gap land at t=0,
 * clicks past the end at t=1).
 */
export function localTFromAbsMs(kf: ObjectKeyframes, absMs: number): number {
  return clamp01((absMs - (kf.delayMs ?? 0)) / Math.max(1, kf.durationMs));
}

/* ---------------- stagger / align ---------------- */

/**
 * Delay stagger: objects (already in row order) get delays base, base+step,
 * base+2·step, … where base is the first object's current delay, so the
 * choreography keeps its starting offset. Returns id → new delayMs.
 * Objects without keyframes are skipped (nothing to delay yet).
 */
export function staggerDelays(
  objects: StudioObject[],
  stepMs: number,
): Map<string, number> {
  const withKf = objects.filter((o) => keyframeCount(o.properties.keyframes) > 0);
  const out = new Map<string, number>();
  if (withKf.length === 0) return out;
  const base = withKf[0].properties.keyframes!.delayMs ?? 0;
  const step = Math.max(0, Math.round(stepMs) || 0);
  withKf.forEach((o, i) => {
    out.set(o.id, Math.min(60_000, base + i * step));
  });
  return out;
}

/** Align starts: every keyframed object gets delay 0. id → 0. */
export function alignStartDelays(objects: StudioObject[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of objects) {
    if (keyframeCount(o.properties.keyframes) > 0) out.set(o.id, 0);
  }
  return out;
}

/** Apply a delay map, returning updated object copies (unchanged skipped). */
export function applyDelays(
  objects: StudioObject[],
  delays: Map<string, number>,
): StudioObject[] {
  const changed: StudioObject[] = [];
  for (const o of objects) {
    const delay = delays.get(o.id);
    const kf = o.properties.keyframes;
    if (delay === undefined || !kf) continue;
    if ((kf.delayMs ?? 0) === delay) continue;
    changed.push({
      ...o,
      properties: {
        ...o.properties,
        keyframes: { ...kf, ...(delay > 0 ? { delayMs: delay } : { delayMs: undefined }) },
      },
    });
  }
  return changed;
}

/* ---------------- curve (graph) geometry ---------------- */

export interface GraphRange {
  min: number;
  max: number;
}

/**
 * Value range for plotting a track: covers the track default (so the
 * resting pose line is visible), all keyframe values, and padding.
 * Opacity always plots the full 0..1; scale always includes 0..1.25.
 */
export function graphRange(
  track: KeyframeTrackName,
  keyframes: Keyframe[] | undefined,
): GraphRange {
  const meta = KEYFRAME_TRACKS.find((m) => m.name === track)!;
  if (track === 'opacity') return { min: 0, max: 1 };
  let min = Math.min(meta.defaultValue, 0);
  let max = Math.max(meta.defaultValue, track === 'scale' ? 1.25 : 0);
  for (const k of keyframes ?? []) {
    min = Math.min(min, k.value);
    max = Math.max(max, k.value);
  }
  if (max - min < 1e-9) {
    min -= 0.5;
    max += 0.5;
  }
  const pad = (max - min) * 0.12;
  return {
    min: Math.max(meta.min, min - pad),
    max: Math.min(meta.max, max + pad),
  };
}

/** Plot area insets (px) inside the graph box: room for axis labels. */
export const GRAPH_PAD = { left: 44, right: 14, top: 12, bottom: 22 };

export interface GraphBox {
  width: number;
  height: number;
}

/** Local t (0..1) → x px. */
export function graphX(t: number, box: GraphBox): number {
  const w = Math.max(1, box.width - GRAPH_PAD.left - GRAPH_PAD.right);
  return GRAPH_PAD.left + clamp01(t) * w;
}

/** Value → y px (SVG y grows downward). */
export function graphY(value: number, range: GraphRange, box: GraphBox): number {
  const h = Math.max(1, box.height - GRAPH_PAD.top - GRAPH_PAD.bottom);
  const frac = (value - range.min) / Math.max(1e-9, range.max - range.min);
  return GRAPH_PAD.top + (1 - frac) * h;
}

/** Inverse of graphX. */
export function graphTFromX(x: number, box: GraphBox): number {
  const w = Math.max(1, box.width - GRAPH_PAD.left - GRAPH_PAD.right);
  return clamp01((x - GRAPH_PAD.left) / w);
}

/** Inverse of graphY, clamped to the track's hard min/max. */
export function graphValueFromY(
  y: number,
  range: GraphRange,
  box: GraphBox,
  track: KeyframeTrackName,
): number {
  const meta = KEYFRAME_TRACKS.find((m) => m.name === track)!;
  const h = Math.max(1, box.height - GRAPH_PAD.top - GRAPH_PAD.bottom);
  const frac = 1 - (y - GRAPH_PAD.top) / h;
  const value = range.min + frac * (range.max - range.min);
  return Math.min(meta.max, Math.max(meta.min, value));
}

/**
 * Sampled curve points for rendering: the track's true shape, including
 * hold segments before the first / after the last keyframe and each
 * segment's easing. Keyframe t positions are always sampled exactly.
 */
export function curvePoints(
  track: Keyframe[] | undefined,
  defaultValue: number,
  samples = 96,
): Array<{ t: number; value: number }> {
  const ts = new Set<number>();
  for (let i = 0; i <= samples; i++) ts.add(i / samples);
  for (const k of track ?? []) ts.add(clamp01(k.t));
  return [...ts]
    .sort((a, b) => a - b)
    .map((t) => ({ t, value: sampleTrackValue(track, t, defaultValue) }));
}

/** SVG polyline `points` string for a track curve in a graph box. */
export function curvePolyline(
  trackName: KeyframeTrackName,
  track: Keyframe[] | undefined,
  range: GraphRange,
  box: GraphBox,
): string {
  const meta = KEYFRAME_TRACKS.find((m) => m.name === trackName)!;
  return curvePoints(track, meta.defaultValue)
    .map((p) => `${graphX(p.t, box).toFixed(1)},${graphY(p.value, range, box).toFixed(1)}`)
    .join(' ');
}

/** Mini easing preview polyline in a small box (no padding). */
export function easingPolyline(name: EasingName, width = 36, height = 22): string {
  const pts: string[] = [];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(`${(t * width).toFixed(1)},${((1 - ease(name, t)) * height).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** Round a graph-dragged value to a track-sensible precision. */
export function roundTrackValue(track: KeyframeTrackName, value: number): number {
  const meta = KEYFRAME_TRACKS.find((m) => m.name === track)!;
  const decimals = meta.step < 1 ? 3 : 1;
  const f = 10 ** decimals;
  return Math.min(meta.max, Math.max(meta.min, Math.round(value * f) / f));
}
