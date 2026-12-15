/**
 * Animation runtime + presentation/story logic (Phase 5).
 *
 * Dependency-light by design: a small requestAnimationFrame-driven sampler
 * with named easing functions, instead of GSAP. The *model*
 * (ObjectAnimation / PresentationStep in core/types.ts) is the contract —
 * GSAP (or any timeline engine) can replace this runtime later behind the
 * same model without changing saved projects.
 *
 * Everything here is pure and unit-testable: easing, progress/sampling,
 * step reveal sets, camera fitting/interpolation, and import sanitization.
 * React components own the clocks (rAF) and feed elapsed milliseconds in.
 */

import type {
  AnimationDirection,
  AnimationPreset,
  EasingName,
  Keyframe,
  KeyframeTrackName,
  ObjectAnimation,
  ObjectKeyframes,
  ObjectProperties,
  ObjectType,
  Page,
  PresentationStep,
  Project,
  StudioObject,
} from './types';
import { depthFirstPages, pagePathLabel } from './pages';

/* ---------------- easing ---------------- */

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

function bounceOut(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

/** Named easing functions. All map [0,1] -> [0,1] with exact endpoints. */
export const EASINGS: Record<EasingName, (t: number) => number> = {
  linear: (t) => clamp01(t),
  // Smoothstep: gentle at both ends, like CSS `ease`.
  ease: (t) => {
    const x = clamp01(t);
    return x * x * (3 - 2 * x);
  },
  'ease-in': (t) => Math.pow(clamp01(t), 3),
  'ease-out': (t) => 1 - Math.pow(1 - clamp01(t), 3),
  'ease-in-out': (t) => {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  },
  bounce: (t) => bounceOut(clamp01(t)),
};

export function ease(name: EasingName, t: number): number {
  return (EASINGS[name] ?? EASINGS.ease)(clamp01(t));
}

export const ANIMATION_PRESETS: Array<{ value: AnimationPreset; label: string }> = [
  { value: 'fade-in', label: 'Fade in' },
  { value: 'slide-in', label: 'Slide in' },
  { value: 'pop', label: 'Pop' },
  { value: 'pulse', label: 'Pulse (ambient)' },
  { value: 'float', label: 'Float (ambient)' },
  { value: 'spin', label: 'Spin' },
  { value: 'draw-on', label: 'Draw on (drawings)' },
];

export const EASING_NAMES: EasingName[] = [
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'bounce',
];

export function defaultAnimation(preset: AnimationPreset): ObjectAnimation {
  const ambient = preset === 'pulse' || preset === 'float';
  return {
    preset,
    delayMs: 0,
    durationMs: preset === 'draw-on' ? 1200 : ambient ? 2400 : 700,
    easing: preset === 'pop' ? 'bounce' : 'ease-out',
    repeat: ambient ? 'infinite' : 1,
    ...(preset === 'slide-in' ? { direction: 'left' as AnimationDirection } : {}),
  };
}

/* ---------------- sanitization (import) ---------------- */

const PRESETS = new Set<string>(ANIMATION_PRESETS.map((p) => p.value));
const EASINGS_SET = new Set<string>(EASING_NAMES);
const DIRECTIONS = new Set<string>(['left', 'right', 'up', 'down']);

const clampNum = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Sanitize untrusted animation data; returns undefined when unusable. */
export function normalizeAnimation(raw: unknown): ObjectAnimation | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const a = raw as Partial<ObjectAnimation>;
  if (typeof a.preset !== 'string' || !PRESETS.has(a.preset)) return undefined;
  const repeat =
    a.repeat === 'infinite'
      ? 'infinite'
      : Math.round(clampNum(a.repeat, 1, 99, 1));
  return {
    preset: a.preset,
    delayMs: Math.round(clampNum(a.delayMs, 0, 60_000, 0)),
    durationMs: Math.round(clampNum(a.durationMs, 50, 60_000, 700)),
    easing:
      typeof a.easing === 'string' && EASINGS_SET.has(a.easing)
        ? (a.easing as EasingName)
        : 'ease-out',
    repeat,
    ...(typeof a.direction === 'string' && DIRECTIONS.has(a.direction)
      ? { direction: a.direction as AnimationDirection }
      : a.preset === 'slide-in'
        ? { direction: 'left' as AnimationDirection }
        : {}),
  };
}

/* ---------------- keyframes: model, normalization, sampling ---------------- */

/**
 * Keyframe timeline model (properties.keyframes). Coordinate semantics:
 * `t` is normalized 0..1 within one iteration; x/y track values are
 * offsets in world units from the resting position; scale is a multiplier;
 * rotation is degrees added to the static `rotation` property; opacity is
 * 0..1. A keyframe's `easing` shapes the segment starting at that
 * keyframe. Tracks hold their nearest value outside their keyframed range,
 * and a finished finite animation holds its final pose.
 */
export const KEYFRAME_TRACKS: Array<{
  name: KeyframeTrackName;
  label: string;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  unit: string;
}> = [
  { name: 'opacity', label: 'Opacity', defaultValue: 1, min: 0, max: 1, step: 0.05, unit: '' },
  { name: 'x', label: 'X offset', defaultValue: 0, min: -5000, max: 5000, step: 1, unit: 'px' },
  { name: 'y', label: 'Y offset', defaultValue: 0, min: -5000, max: 5000, step: 1, unit: 'px' },
  { name: 'scale', label: 'Scale', defaultValue: 1, min: 0, max: 10, step: 0.05, unit: '×' },
  { name: 'rotation', label: 'Rotation', defaultValue: 0, min: -3600, max: 3600, step: 1, unit: '°' },
];

export const KEYFRAME_TRACK_NAMES = KEYFRAME_TRACKS.map((t) => t.name);
const TRACK_SET = new Set<string>(KEYFRAME_TRACK_NAMES);
const TRACK_RANGE = new Map(KEYFRAME_TRACKS.map((t) => [t.name, t]));

/** Caps: per track, and across all tracks of one object. */
export const MAX_KEYFRAMES_PER_TRACK = 64;
export const MAX_KEYFRAMES_TOTAL = 160;

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * Sanitize untrusted keyframe data; returns undefined when there is no
 * usable track. Keyframes are clamped (t 0..1, values per-track), sorted
 * by t, and deduped at equal t (the later entry wins, matching how the
 * timeline editor replaces a keyframe dropped onto another).
 */
export function normalizeKeyframes(raw: unknown): ObjectKeyframes | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const k = raw as Partial<ObjectKeyframes>;
  if (!k.tracks || typeof k.tracks !== 'object' || Array.isArray(k.tracks)) return undefined;
  const tracks: Partial<Record<KeyframeTrackName, Keyframe[]>> = {};
  let total = 0;
  for (const name of KEYFRAME_TRACK_NAMES) {
    const rawTrack = (k.tracks as Record<string, unknown>)[name];
    if (!Array.isArray(rawTrack)) continue;
    const range = TRACK_RANGE.get(name)!;
    const byT = new Map<number, Keyframe>();
    for (const entry of rawTrack) {
      if (!entry || typeof entry !== 'object') continue;
      const kf = entry as Partial<Keyframe>;
      const t = Number(kf.t);
      const value = Number(kf.value);
      if (!Number.isFinite(t) || !Number.isFinite(value)) continue;
      const clampedT = round4(clamp01(t));
      byT.set(clampedT, {
        t: clampedT,
        value: round4(Math.min(range.max, Math.max(range.min, value))),
        ...(typeof kf.easing === 'string' && EASINGS_SET.has(kf.easing)
          ? { easing: kf.easing as EasingName }
          : {}),
      });
    }
    const sorted = [...byT.values()]
      .sort((a, b) => a.t - b.t)
      .slice(0, MAX_KEYFRAMES_PER_TRACK);
    if (sorted.length === 0) continue;
    if (total + sorted.length > MAX_KEYFRAMES_TOTAL) {
      sorted.length = Math.max(0, MAX_KEYFRAMES_TOTAL - total);
      if (sorted.length === 0) break;
    }
    total += sorted.length;
    tracks[name] = sorted;
  }
  if (total === 0) return undefined;
  const repeat =
    k.repeat === 'infinite'
      ? 'infinite'
      : Math.round(clampNum(k.repeat, 1, 99, 1));
  const delayMs = Math.round(clampNum(k.delayMs, 0, 60_000, 0));
  return {
    durationMs: Math.round(clampNum(k.durationMs, 50, 60_000, 1000)),
    ...(delayMs > 0 ? { delayMs } : {}),
    ...(repeat !== 1 ? { repeat } : {}),
    tracks,
  };
}

export function isKeyframeTrackName(value: unknown): value is KeyframeTrackName {
  return typeof value === 'string' && TRACK_SET.has(value);
}

export function keyframeCount(kf: ObjectKeyframes | undefined): number {
  if (!kf) return 0;
  return KEYFRAME_TRACK_NAMES.reduce((n, name) => n + (kf.tracks[name]?.length ?? 0), 0);
}

/** A fresh, empty timeline the editor can start adding keyframes to. */
export function defaultKeyframes(): ObjectKeyframes {
  return { durationMs: 1200, tracks: {} };
}

/**
 * Sample one track at normalized time t (0..1). Holds the nearest value
 * outside the keyframed range; interpolates with the starting keyframe's
 * easing (default linear).
 */
export function sampleTrackValue(
  track: Keyframe[] | undefined,
  t: number,
  defaultValue: number,
): number {
  if (!track || track.length === 0) return defaultValue;
  const x = clamp01(t);
  if (x <= track[0].t) return track[0].value;
  const last = track[track.length - 1];
  if (x >= last.t) return last.value;
  for (let i = 0; i < track.length - 1; i++) {
    const a = track[i];
    const b = track[i + 1];
    if (x >= a.t && x <= b.t) {
      const span = b.t - a.t;
      const local = span <= 0 ? 1 : (x - a.t) / span;
      return a.value + (b.value - a.value) * ease(a.easing ?? 'linear', local);
    }
  }
  return last.value;
}

/** Pose at normalized progress 0..1, ignoring delay/repeat (scrubbing). */
export function sampleKeyframesPose(kf: ObjectKeyframes, progress: number): AnimationSample {
  const t = clamp01(progress);
  return {
    opacity: sampleTrackValue(kf.tracks.opacity, t, 1),
    translateX: sampleTrackValue(kf.tracks.x, t, 0),
    translateY: sampleTrackValue(kf.tracks.y, t, 0),
    scale: sampleTrackValue(kf.tracks.scale, t, 1),
    rotateDeg: sampleTrackValue(kf.tracks.rotation, t, 0),
  };
}

/**
 * Sample a keyframed animation at an elapsed time (delay + repeat aware).
 * Waiting holds the first pose; done holds the final pose.
 */
export function sampleKeyframes(kf: ObjectKeyframes, elapsedMs: number): AnimationSample {
  const delayMs = kf.delayMs ?? 0;
  if (elapsedMs < delayMs) return sampleKeyframesPose(kf, 0);
  const duration = Math.max(1, kf.durationMs);
  const t = elapsedMs - delayMs;
  const iteration = Math.floor(t / duration);
  const repeat = kf.repeat ?? 1;
  if (repeat !== 'infinite' && iteration >= repeat) return sampleKeyframesPose(kf, 1);
  return sampleKeyframesPose(kf, (t % duration) / duration);
}

export function keyframesTotalMs(kf: ObjectKeyframes): number {
  const repeat = kf.repeat ?? 1;
  return repeat === 'infinite'
    ? Infinity
    : (kf.delayMs ?? 0) + kf.durationMs * repeat;
}

/**
 * Convert a preset animation to equivalent keyframes so it can be edited
 * in the timeline. Returns null for draw-on (stroke reveal has no track
 * equivalent; it stays preset-only). Approximations: pop's opacity ramp
 * and pulse/float's sinusoids are matched with intermediate keyframes.
 */
export function presetToKeyframes(anim: ObjectAnimation): ObjectKeyframes | null {
  if (anim.preset === 'draw-on') return null;
  const e = anim.easing;
  const kf = (t: number, value: number, easing?: EasingName): Keyframe => ({
    t,
    value,
    ...(easing ? { easing } : {}),
  });
  // Sinusoid/bounce presets convert by sampling the preset itself into
  // linear segments — tracks the original curve closely at any easing.
  const sampled = (pick: (s: AnimationSample) => number): Keyframe[] => {
    const steps = 8;
    return Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      // Sample just inside the end so a finished preset's identity rest
      // pose doesn't yank the last keyframe back.
      const at = t === 1 ? anim.durationMs - 0.001 : t * anim.durationMs;
      return kf(t, Math.round(pick(sampleAnimation(anim, at)) * 1000) / 1000, 'linear');
    });
  };
  let tracks: ObjectKeyframes['tracks'];
  switch (anim.preset) {
    case 'fade-in':
      tracks = { opacity: [kf(0, 0, e), kf(1, 1)] };
      break;
    case 'slide-in': {
      const dir = anim.direction ?? 'left';
      const offset = [
        kf(0, dir === 'left' || dir === 'up' ? -SLIDE_DISTANCE : SLIDE_DISTANCE, e),
        kf(1, 0),
      ];
      tracks = {
        opacity: [kf(0, 0, e), kf(1, 1)],
        ...(dir === 'left' || dir === 'right' ? { x: offset } : { y: offset }),
      };
      break;
    }
    case 'pop':
      tracks = {
        opacity: sampled((s) => s.opacity),
        scale: sampled((s) => s.scale),
      };
      break;
    case 'pulse':
      tracks = { scale: sampled((s) => s.scale) };
      break;
    case 'float':
      tracks = { y: sampled((s) => s.translateY) };
      break;
    case 'spin':
      tracks = { rotation: [kf(0, 0, e), kf(1, 360)] };
      break;
    default:
      return null;
  }
  return normalizeKeyframes({
    durationMs: anim.durationMs,
    delayMs: anim.delayMs,
    repeat: anim.repeat,
    tracks,
  }) ?? null;
}

/** True when the object carries any playable motion (preset or keyframes). */
export function hasObjectMotion(props: ObjectProperties): boolean {
  return !!props.animation || keyframeCount(props.keyframes) > 0;
}

/** Total finite runtime of an object's motion, or null when unanimated. */
export function objectMotionTotalMs(props: ObjectProperties): number | null {
  if (keyframeCount(props.keyframes) > 0) return keyframesTotalMs(props.keyframes!);
  if (props.animation) return animationTotalMs(props.animation);
  return null;
}

/**
 * Sample an object's motion at an elapsed time. Keyframes take precedence
 * over the preset when both are present.
 */
export function sampleObjectMotion(
  props: ObjectProperties,
  elapsedMs: number,
  objectType?: ObjectType,
): AnimationSample | undefined {
  if (keyframeCount(props.keyframes) > 0) return sampleKeyframes(props.keyframes!, elapsedMs);
  if (props.animation) return sampleAnimation(props.animation, elapsedMs, objectType);
  return undefined;
}

/** Sample a one-off override (studio.animate: preset or keyframes). */
export function sampleMotionOverride(
  motion: ObjectAnimation | ObjectKeyframes,
  elapsedMs: number,
  objectType?: ObjectType,
): AnimationSample {
  return 'preset' in motion
    ? sampleAnimation(motion, elapsedMs, objectType)
    : sampleKeyframes(motion, elapsedMs);
}

export function motionOverrideTotalMs(motion: ObjectAnimation | ObjectKeyframes): number {
  return 'preset' in motion ? animationTotalMs(motion) : keyframesTotalMs(motion);
}

/** Sanitize untrusted steps; drops dangling/duplicate object ids. */
export function normalizeSteps(raw: unknown, validObjectIds: Set<string>): PresentationStep[] {
  if (!Array.isArray(raw)) return [];
  const seenStepIds = new Set<string>();
  const steps: PresentationStep[] = [];
  raw.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object') return;
    const s = entry as Partial<PresentationStep>;
    let id = typeof s.id === 'string' && s.id ? s.id : `step-${i + 1}`;
    while (seenStepIds.has(id)) id = `${id}-x`;
    seenStepIds.add(id);
    const objectIds: string[] = [];
    if (Array.isArray(s.objectIds)) {
      for (const oid of s.objectIds) {
        if (typeof oid === 'string' && validObjectIds.has(oid) && !objectIds.includes(oid)) {
          objectIds.push(oid);
        }
      }
    }
    const cam = s.camera;
    const camera =
      cam &&
      typeof cam === 'object' &&
      Number.isFinite(Number(cam.x)) &&
      Number.isFinite(Number(cam.y)) &&
      Number.isFinite(Number(cam.zoom))
        ? {
            x: Number(cam.x),
            y: Number(cam.y),
            zoom: Math.min(3, Math.max(0.15, Number(cam.zoom))),
          }
        : undefined;
    steps.push({
      id,
      title: typeof s.title === 'string' && s.title ? s.title : `Step ${steps.length + 1}`,
      objectIds,
      ...(camera ? { camera } : {}),
      ...(typeof s.note === 'string' && s.note ? { note: s.note } : {}),
    });
  });
  return steps;
}

/* ---------------- sampling ---------------- */

export interface AnimationSample {
  opacity: number;
  translateX: number;
  translateY: number;
  scale: number;
  rotateDeg: number;
  /** 0..1 stroke reveal for draw-on; undefined for other presets. */
  drawProgress?: number;
}

export const IDENTITY_SAMPLE: AnimationSample = {
  opacity: 1,
  translateX: 0,
  translateY: 0,
  scale: 1,
  rotateDeg: 0,
};

export type AnimationPhase = 'waiting' | 'running' | 'done';

export interface AnimationProgress {
  phase: AnimationPhase;
  /** Raw (uneased) progress within the current iteration, 0..1. */
  progress: number;
  iteration: number;
}

export function animationProgress(anim: ObjectAnimation, elapsedMs: number): AnimationProgress {
  if (elapsedMs < anim.delayMs) return { phase: 'waiting', progress: 0, iteration: 0 };
  const t = elapsedMs - anim.delayMs;
  const duration = Math.max(1, anim.durationMs);
  const iteration = Math.floor(t / duration);
  if (anim.repeat !== 'infinite' && iteration >= anim.repeat) {
    return { phase: 'done', progress: 1, iteration: anim.repeat - 1 };
  }
  return { phase: 'running', progress: (t % duration) / duration, iteration };
}

/** Total finite runtime in ms, or Infinity for ambient repeats. */
export function animationTotalMs(anim: ObjectAnimation): number {
  return anim.repeat === 'infinite'
    ? Infinity
    : anim.delayMs + anim.durationMs * anim.repeat;
}

const SLIDE_DISTANCE = 72;

/**
 * Sample an animation at an elapsed time. Entrance presets start hidden-ish
 * (waiting = first frame), ambient presets rest at identity between cycles,
 * and a finished animation rests at identity (fully revealed).
 */
export function sampleAnimation(
  anim: ObjectAnimation,
  elapsedMs: number,
  objectType?: ObjectType,
): AnimationSample {
  const { phase, progress } = animationProgress(anim, elapsedMs);
  if (phase === 'done') {
    return anim.preset === 'draw-on' && objectType === 'drawing'
      ? { ...IDENTITY_SAMPLE, drawProgress: 1 }
      : { ...IDENTITY_SAMPLE };
  }
  const e = ease(anim.easing, progress);
  switch (anim.preset) {
    case 'fade-in':
      return { ...IDENTITY_SAMPLE, opacity: e };
    case 'slide-in': {
      const d = (1 - e) * SLIDE_DISTANCE;
      const dir = anim.direction ?? 'left';
      return {
        ...IDENTITY_SAMPLE,
        opacity: e,
        translateX: dir === 'left' ? -d : dir === 'right' ? d : 0,
        translateY: dir === 'up' ? -d : dir === 'down' ? d : 0,
      };
    }
    case 'pop':
      return { ...IDENTITY_SAMPLE, opacity: Math.min(1, e * 1.6), scale: 0.55 + 0.45 * e };
    case 'pulse':
      // Ambient: swell and settle once per cycle; easing shapes the swell.
      return { ...IDENTITY_SAMPLE, scale: 1 + 0.09 * Math.sin(Math.PI * e) };
    case 'float':
      return { ...IDENTITY_SAMPLE, translateY: -11 * Math.sin(2 * Math.PI * progress) };
    case 'spin':
      return { ...IDENTITY_SAMPLE, rotateDeg: 360 * e };
    case 'draw-on':
      return objectType === 'drawing'
        ? { ...IDENTITY_SAMPLE, drawProgress: e }
        : { ...IDENTITY_SAMPLE, opacity: e }; // degrades to fade-in
    default:
      return { ...IDENTITY_SAMPLE };
  }
}

export function sampleToStyle(
  sample: AnimationSample,
  /** Static object rotation (properties.rotation); motion adds on top. */
  baseRotationDeg = 0,
): {
  opacity: number;
  transform: string;
} {
  return {
    opacity: sample.opacity,
    transform:
      `translate(${sample.translateX}px, ${sample.translateY}px) ` +
      `scale(${sample.scale}) rotate(${baseRotationDeg + sample.rotateDeg}deg)`,
  };
}

/* ---------------- story / reveal logic ---------------- */

/** Ids of objects assigned to at least one step on the page. */
export function steppedObjectIds(page: Page): Set<string> {
  const ids = new Set<string>();
  for (const step of page.steps ?? []) for (const id of step.objectIds) ids.add(id);
  return ids;
}

/**
 * Objects visible at a step: everything in no step (visible from the start)
 * plus objects revealed by steps 0..stepIndex. stepIndex < 0 = before the
 * story starts (only unstepped objects). Pages without steps reveal all.
 */
export function revealedAtStep(page: Page, stepIndex: number): Set<string> {
  const steps = page.steps ?? [];
  const stepped = steppedObjectIds(page);
  const revealed = new Set<string>();
  for (const o of page.objects) if (!stepped.has(o.id)) revealed.add(o.id);
  for (let i = 0; i <= Math.min(stepIndex, steps.length - 1); i++) {
    for (const id of steps[i].objectIds) revealed.add(id);
  }
  return revealed;
}

/** Objects whose entrance animation should (re)play when a step arrives. */
export function enteringAtStep(page: Page, stepIndex: number): string[] {
  const steps = page.steps ?? [];
  if (steps.length === 0) return page.objects.map((o) => o.id);
  if (stepIndex <= 0) {
    // First frame: unstepped objects (visible from start) + first step.
    const stepped = steppedObjectIds(page);
    const unstepped = page.objects.filter((o) => !stepped.has(o.id)).map((o) => o.id);
    return [...new Set([...unstepped, ...steps[0].objectIds])];
  }
  return [...steps[Math.min(stepIndex, steps.length - 1)].objectIds];
}

export interface PresentationFrame {
  pageId: string;
  pageIndex: number;
  pageName: string;
  /** Breadcrumb path for nested pages. */
  pagePath: string;
  /** Index into page.steps, or null for a page's implicit single step. */
  stepIndex: number | null;
  title: string;
  note?: string;
  camera?: { x: number; y: number; zoom: number };
  revealedIds: Set<string>;
  enteringIds: string[];
}

/** Flatten a project into presentation frames, page by page, step by step. */
export function buildPresentation(project: Project): PresentationFrame[] {
  const frames: PresentationFrame[] = [];
  // Depth-first tree order: a page's story, then its nested pages, then
  // its next sibling — presenting dives in where the portals point.
  depthFirstPages(project.pages).forEach((page, pageIndex) => {
    const pagePath = pagePathLabel(project.pages, page.id);
    const steps = page.steps ?? [];
    if (steps.length === 0) {
      frames.push({
        pageId: page.id,
        pageIndex,
        pageName: page.name,
        pagePath,
        stepIndex: null,
        title: page.name,
        revealedIds: new Set(page.objects.map((o) => o.id)),
        enteringIds: page.objects.map((o) => o.id),
      });
      return;
    }
    steps.forEach((step, stepIndex) => {
      frames.push({
        pageId: page.id,
        pageIndex,
        pageName: page.name,
        pagePath,
        stepIndex,
        title: step.title,
        note: step.note,
        camera: step.camera,
        revealedIds: revealedAtStep(page, stepIndex),
        enteringIds: enteringAtStep(page, stepIndex),
      });
    });
  });
  return frames;
}

/* ---------------- camera ---------------- */

export interface Camera {
  /** Screen-space translate in px (matches the editor viewport). */
  x: number;
  y: number;
  scale: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(objects: StudioObject[]): Bounds | null {
  if (objects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const o of objects) {
    minX = Math.min(minX, o.position.x);
    minY = Math.min(minY, o.position.y);
    maxX = Math.max(maxX, o.position.x + o.size.width);
    maxY = Math.max(maxY, o.position.y + o.size.height);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Camera that frames bounds inside a viewport (px), centered, with padding.
 * Scale is clamped so tiny steps don't zoom absurdly and huge pages stay
 * readable.
 */
export function fitCamera(
  bounds: Bounds | null,
  viewport: { width: number; height: number },
  padding = 72,
  maxScale = 1.35,
  minScale = 0.15,
): Camera {
  if (!bounds || viewport.width <= 0 || viewport.height <= 0) {
    return { x: 40, y: 30, scale: 1 };
  }
  const w = Math.max(1, bounds.maxX - bounds.minX);
  const h = Math.max(1, bounds.maxY - bounds.minY);
  const availW = Math.max(50, viewport.width - padding * 2);
  const availH = Math.max(50, viewport.height - padding * 2);
  const scale = Math.min(maxScale, Math.max(minScale, Math.min(availW / w, availH / h)));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return {
    x: viewport.width / 2 - cx * scale,
    y: viewport.height / 2 - cy * scale,
    scale,
  };
}

export function interpolateCamera(a: Camera, b: Camera, t: number, easing: EasingName = 'ease-in-out'): Camera {
  const e = ease(easing, t);
  return {
    x: a.x + (b.x - a.x) * e,
    y: a.y + (b.y - a.y) * e,
    scale: a.scale + (b.scale - a.scale) * e,
  };
}
