/**
 * Copy/paste keyframes + named animation library.
 *
 * Pure logic only: clipboard payload shape/validation, paste semantics
 * (replace / merge-one-track / stagger across a selection), mirror &
 * reverse transforms, and the localStorage-backed library of named
 * animations (plus built-in entries). React components own the actual
 * clipboard / localStorage IO (see useAnimationLibrary).
 *
 * Clipboard payloads are untrusted input — they may come from another
 * tab, another project, or anything the user copied — so parsing always
 * runs through normalizeKeyframes and rejects anything that is not a
 * well-formed `ves-keyframes` document.
 */

import { isKeyframeTrackName, keyframeCount, normalizeKeyframes } from './animation';
import type {
  EasingName,
  Keyframe,
  KeyframeTrackName,
  ObjectKeyframes,
  StudioObject,
} from './types';

/* ---------------- clipboard payload ---------------- */

export const KEYFRAMES_CLIPBOARD_KIND = 'ves-keyframes';
export const ANIMATION_LIBRARY_KIND = 'ves-animation-library';
export const MAX_LIBRARY_ENTRIES = 100;
export const MAX_LIBRARY_NAME = 80;

export interface KeyframesClipboardPayload {
  kind: typeof KEYFRAMES_CLIPBOARD_KIND;
  version: 1;
  keyframes: ObjectKeyframes;
  /** Set when only one track was copied (paste merges that track). */
  track?: KeyframeTrackName;
  /** Human label of the source object, for toasts. */
  sourceLabel?: string;
}

const cloneKeyframes = (kf: ObjectKeyframes): ObjectKeyframes =>
  normalizeKeyframes(JSON.parse(JSON.stringify(kf))) ?? kf;

/**
 * Build a copy payload from an object's keyframes. With `track`, only
 * that track travels (duration/delay/repeat of the source ride along so
 * pasting onto an unanimated object still gets sensible timing; merging
 * onto an animated object keeps the target's timing). Returns null when
 * there is nothing to copy.
 */
export function makeCopyPayload(
  keyframes: ObjectKeyframes | undefined,
  track?: KeyframeTrackName,
  sourceLabel?: string,
): KeyframesClipboardPayload | null {
  if (!keyframes || keyframeCount(keyframes) === 0) return null;
  if (track) {
    const trackKeyframes = keyframes.tracks[track];
    if (!trackKeyframes || trackKeyframes.length === 0) return null;
    const only: ObjectKeyframes = {
      durationMs: keyframes.durationMs,
      ...(keyframes.delayMs ? { delayMs: keyframes.delayMs } : {}),
      ...(keyframes.repeat && keyframes.repeat !== 1 ? { repeat: keyframes.repeat } : {}),
      tracks: { [track]: trackKeyframes },
    };
    const normalized = normalizeKeyframes(only);
    if (!normalized) return null;
    return {
      kind: KEYFRAMES_CLIPBOARD_KIND,
      version: 1,
      keyframes: normalized,
      track,
      ...(sourceLabel ? { sourceLabel } : {}),
    };
  }
  return {
    kind: KEYFRAMES_CLIPBOARD_KIND,
    version: 1,
    keyframes: cloneKeyframes(keyframes),
    ...(sourceLabel ? { sourceLabel } : {}),
  };
}

export function serializeCopyPayload(payload: KeyframesClipboardPayload): string {
  return JSON.stringify(payload);
}

/**
 * Parse + validate clipboard text (or an already-parsed value). Returns
 * null for anything that is not a valid ves-keyframes payload — plain
 * text, other JSON, future versions, empty/invalid keyframes, or a
 * track claim that doesn't match the tracks actually present.
 */
export function parseCopyPayload(raw: unknown): KeyframesClipboardPayload | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text.startsWith('{')) return null;
    try {
      value = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as Partial<KeyframesClipboardPayload>;
  if (p.kind !== KEYFRAMES_CLIPBOARD_KIND || p.version !== 1) return null;
  const keyframes = normalizeKeyframes(p.keyframes);
  if (!keyframes) return null;
  let track: KeyframeTrackName | undefined;
  if (p.track !== undefined) {
    if (!isKeyframeTrackName(p.track)) return null;
    if (!keyframes.tracks[p.track]?.length) return null;
    // A track payload carries exactly that one track.
    const present = Object.keys(keyframes.tracks);
    if (present.length !== 1 || present[0] !== p.track) return null;
    track = p.track;
  }
  return {
    kind: KEYFRAMES_CLIPBOARD_KIND,
    version: 1,
    keyframes,
    ...(track ? { track } : {}),
    ...(typeof p.sourceLabel === 'string' && p.sourceLabel
      ? { sourceLabel: p.sourceLabel.slice(0, 80) }
      : {}),
  };
}

/* ---------------- paste semantics ---------------- */

export interface PasteOptions {
  /**
   * 'replace' (default for full animations): target gets the copied
   * animation wholesale. 'merge-track' (track payloads): only that
   * track is replaced; the target's other tracks and its
   * duration/delay/repeat are kept. Merge with a full payload behaves
   * as replace.
   */
  mode?: 'replace' | 'merge-track';
  /** Extra delay added on top (stagger-paste across a selection). */
  delayOffsetMs?: number;
}

const clampDelay = (ms: number) => Math.min(60_000, Math.max(0, Math.round(ms)));

/** Compute the keyframes a target ends up with after a paste. */
export function pasteKeyframes(
  target: ObjectKeyframes | undefined,
  payload: KeyframesClipboardPayload,
  options: PasteOptions = {},
): ObjectKeyframes {
  const offset = clampDelay(options.delayOffsetMs ?? 0);
  const mode = options.mode ?? (payload.track ? 'merge-track' : 'replace');
  if (mode === 'merge-track' && payload.track && target && keyframeCount(target) > 0) {
    const merged: ObjectKeyframes = {
      ...target,
      delayMs: clampDelay((target.delayMs ?? 0) + offset) || undefined,
      tracks: { ...target.tracks, [payload.track]: payload.keyframes.tracks[payload.track] },
    };
    return normalizeKeyframes(merged) ?? merged;
  }
  const pasted: ObjectKeyframes = {
    ...payload.keyframes,
    delayMs: clampDelay((payload.keyframes.delayMs ?? 0) + offset) || undefined,
  };
  return normalizeKeyframes(pasted) ?? pasted;
}

/**
 * Paste onto several objects at once (one undo step in the caller).
 * With `staggerStepMs`, each successive target's delay grows by that
 * step, in the order given. Pasting clears any preset (keyframes and
 * presets are mutually exclusive in the UI; keyframes win at playback).
 * Locked objects are the caller's responsibility to filter out.
 */
export function pasteOntoObjects(
  objects: StudioObject[],
  payload: KeyframesClipboardPayload,
  options: PasteOptions & { staggerStepMs?: number } = {},
): StudioObject[] {
  const step = Math.max(0, Math.round(options.staggerStepMs ?? 0));
  return objects.map((object, i) => ({
    ...object,
    properties: {
      ...object.properties,
      animation: undefined,
      keyframes: pasteKeyframes(object.properties.keyframes, payload, {
        mode: options.mode,
        delayOffsetMs: (options.delayOffsetMs ?? 0) + i * step,
      }),
    },
  }));
}

/* ---------------- mirror / reverse transforms ---------------- */

function mapTracks(
  kf: ObjectKeyframes,
  fn: (track: KeyframeTrackName, keyframes: Keyframe[]) => Keyframe[],
): ObjectKeyframes {
  const tracks: ObjectKeyframes['tracks'] = {};
  for (const [name, keyframes] of Object.entries(kf.tracks)) {
    if (keyframes?.length) tracks[name as KeyframeTrackName] = fn(name as KeyframeTrackName, keyframes);
  }
  return normalizeKeyframes({ ...kf, tracks }) ?? kf;
}

const negate = (keyframes: Keyframe[]): Keyframe[] =>
  keyframes.map((k) => ({ ...k, value: k.value === 0 ? 0 : -k.value }));

/**
 * Mirror horizontally: x offsets and rotation negate (a hop to the
 * right becomes a hop to the left, spinning the other way). Opacity,
 * y and scale are untouched.
 */
export function flipKeyframesHorizontal(kf: ObjectKeyframes): ObjectKeyframes {
  return mapTracks(kf, (track, keyframes) =>
    track === 'x' || track === 'rotation' ? negate(keyframes) : keyframes,
  );
}

/** Mirror vertically: y offsets and rotation negate. */
export function flipKeyframesVertical(kf: ObjectKeyframes): ObjectKeyframes {
  return mapTracks(kf, (track, keyframes) =>
    track === 'y' || track === 'rotation' ? negate(keyframes) : keyframes,
  );
}

const REVERSED_EASING: Record<EasingName, EasingName> = {
  linear: 'linear',
  ease: 'ease',
  'ease-in': 'ease-out',
  'ease-out': 'ease-in',
  'ease-in-out': 'ease-in-out',
  // A reversed bounce is not expressible with the named easings; keeping
  // 'bounce' is the closest available shape (documented approximation).
  bounce: 'bounce',
};

/**
 * Play the animation backwards: t -> 1 - t per keyframe. Segment
 * easings move with their segment and invert (ease-in <-> ease-out),
 * so the reversed motion retraces the original curve. Bounce segments
 * keep 'bounce' (approximation — no reversed-bounce easing exists).
 * Delay/repeat/duration are unchanged.
 */
export function reverseKeyframes(kf: ObjectKeyframes): ObjectKeyframes {
  return mapTracks(kf, (_track, keyframes) => {
    const n = keyframes.length;
    return keyframes
      .map((_k, i) => {
        const source = keyframes[n - 1 - i];
        // The segment starting at this reversed keyframe is the original
        // segment that ended at `source`, shaped by the previous
        // keyframe's easing.
        const segmentEasing =
          n - 2 - i >= 0 ? keyframes[n - 2 - i].easing : undefined;
        return {
          t: Math.round((1 - source.t) * 10_000) / 10_000,
          value: source.value,
          ...(segmentEasing ? { easing: REVERSED_EASING[segmentEasing] } : {}),
        } satisfies Keyframe;
      })
      .sort((a, b) => a.t - b.t);
  });
}

/* ---------------- named animation library ---------------- */

export interface AnimationLibraryEntry {
  id: string;
  name: string;
  keyframes: ObjectKeyframes;
  createdAt: number;
  builtin?: boolean;
}

const kf = (t: number, value: number, easing?: EasingName): Keyframe => ({
  t,
  value,
  ...(easing ? { easing } : {}),
});

/** Built-in library animations (keyframe definitions, not presets). */
export const BUILTIN_ANIMATIONS: AnimationLibraryEntry[] = [
  {
    id: 'builtin-bounce-in',
    name: 'Bounce in',
    createdAt: 0,
    builtin: true,
    keyframes: {
      durationMs: 900,
      tracks: {
        opacity: [kf(0, 0, 'ease-out'), kf(0.4, 1)],
        y: [kf(0, -90, 'bounce'), kf(1, 0)],
        scale: [kf(0, 0.7, 'bounce'), kf(1, 1)],
      },
    },
  },
  {
    id: 'builtin-wiggle',
    name: 'Wiggle',
    createdAt: 0,
    builtin: true,
    keyframes: {
      durationMs: 600,
      tracks: {
        rotation: [
          kf(0, 0, 'ease-in-out'),
          kf(0.2, -7, 'ease-in-out'),
          kf(0.4, 6, 'ease-in-out'),
          kf(0.6, -4, 'ease-in-out'),
          kf(0.8, 2, 'ease-in-out'),
          kf(1, 0),
        ],
      },
    },
  },
  {
    id: 'builtin-heartbeat',
    name: 'Heartbeat',
    createdAt: 0,
    builtin: true,
    keyframes: {
      durationMs: 1200,
      repeat: 'infinite',
      tracks: {
        scale: [
          kf(0, 1, 'ease-out'),
          kf(0.14, 1.18, 'ease-in-out'),
          kf(0.28, 1, 'ease-out'),
          kf(0.42, 1.12, 'ease-in-out'),
          kf(0.7, 1, 'linear'),
          kf(1, 1),
        ],
      },
    },
  },
  {
    id: 'builtin-float-up-fade',
    name: 'Float up + fade',
    createdAt: 0,
    builtin: true,
    keyframes: {
      durationMs: 1100,
      tracks: {
        opacity: [kf(0, 0, 'ease-out'), kf(0.7, 1), kf(1, 1)],
        y: [kf(0, 56, 'ease-out'), kf(1, 0)],
      },
    },
  },
  {
    id: 'builtin-shake',
    name: 'Shake (no!)',
    createdAt: 0,
    builtin: true,
    keyframes: {
      durationMs: 500,
      tracks: {
        x: [
          kf(0, 0, 'linear'),
          kf(0.15, -12, 'linear'),
          kf(0.3, 11, 'linear'),
          kf(0.45, -8, 'linear'),
          kf(0.6, 7, 'linear'),
          kf(0.75, -4, 'linear'),
          kf(0.9, 2, 'linear'),
          kf(1, 0),
        ],
      },
    },
  },
];

let entryCounter = 0;
export function makeLibraryEntryId(): string {
  entryCounter += 1;
  return `anim-${Date.now().toString(36)}-${entryCounter.toString(36)}-${Math.floor(
    Math.random() * 0xffffff,
  ).toString(36)}`;
}

/**
 * Sanitize untrusted library data (localStorage / imported file).
 * Built-in entries are never taken from storage — they ship with the
 * app — so stored/imported entries claiming `builtin` lose the flag.
 */
export function normalizeLibraryEntries(raw: unknown): AnimationLibraryEntry[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { entries?: unknown }).entries)
      ? ((raw as { entries: unknown[] }).entries)
      : null;
  if (!list) return [];
  const entries: AnimationLibraryEntry[] = [];
  const seenIds = new Set<string>();
  for (const item of list) {
    if (entries.length >= MAX_LIBRARY_ENTRIES) break;
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<AnimationLibraryEntry>;
    const name = typeof e.name === 'string' ? e.name.trim().slice(0, MAX_LIBRARY_NAME) : '';
    const keyframes = normalizeKeyframes(e.keyframes);
    if (!name || !keyframes) continue;
    let id = typeof e.id === 'string' && e.id ? e.id.slice(0, 80) : makeLibraryEntryId();
    while (seenIds.has(id) || BUILTIN_ANIMATIONS.some((b) => b.id === id)) {
      id = makeLibraryEntryId();
    }
    seenIds.add(id);
    entries.push({
      id,
      name,
      keyframes,
      createdAt: Number.isFinite(Number(e.createdAt)) ? Number(e.createdAt) : 0,
    });
  }
  return entries;
}

export function serializeLibrary(entries: AnimationLibraryEntry[]): string {
  return JSON.stringify(
    {
      kind: ANIMATION_LIBRARY_KIND,
      version: 1,
      entries: entries
        .filter((e) => !e.builtin)
        .map(({ id, name, keyframes, createdAt }) => ({ id, name, keyframes, createdAt })),
    },
    null,
    2,
  );
}

/** Parse an exported library file; null when it isn't one. */
export function parseLibraryImport(text: string): AnimationLibraryEntry[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const doc = value as { kind?: unknown; version?: unknown; entries?: unknown };
  if (doc.kind !== ANIMATION_LIBRARY_KIND || doc.version !== 1) return null;
  if (!Array.isArray(doc.entries)) return null;
  return normalizeLibraryEntries(doc.entries);
}

/**
 * Merge imported entries into the existing library: fresh ids for
 * everything imported, name collisions get a numeric suffix, result
 * capped at MAX_LIBRARY_ENTRIES (existing entries win the space).
 */
export function mergeLibraryEntries(
  existing: AnimationLibraryEntry[],
  imported: AnimationLibraryEntry[],
): { entries: AnimationLibraryEntry[]; added: number; skipped: number } {
  const entries = [...existing];
  const names = new Set(entries.map((e) => e.name.toLowerCase()));
  let added = 0;
  let skipped = 0;
  for (const entry of imported) {
    if (entries.length >= MAX_LIBRARY_ENTRIES) {
      skipped += 1;
      continue;
    }
    let name = entry.name;
    for (let n = 2; names.has(name.toLowerCase()); n += 1) {
      name = `${entry.name} (${n})`.slice(0, MAX_LIBRARY_NAME);
    }
    names.add(name.toLowerCase());
    entries.push({ ...entry, id: makeLibraryEntryId(), name, builtin: undefined });
    added += 1;
  }
  return { entries, added, skipped };
}

/** Apply a library entry to objects (replace semantics, optional stagger). */
export function applyLibraryEntry(
  objects: StudioObject[],
  entry: AnimationLibraryEntry,
  staggerStepMs = 0,
): StudioObject[] {
  return pasteOntoObjects(
    objects,
    {
      kind: KEYFRAMES_CLIPBOARD_KIND,
      version: 1,
      keyframes: entry.keyframes,
      sourceLabel: entry.name,
    },
    { mode: 'replace', staggerStepMs },
  );
}
