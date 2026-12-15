import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type {
  EasingName,
  Keyframe,
  KeyframeTrackName,
  ObjectKeyframes,
  StudioObject,
} from '../core/types';
import {
  EASING_NAMES,
  KEYFRAME_TRACKS,
  defaultKeyframes,
  keyframeCount,
  normalizeKeyframes,
  presetToKeyframes,
  sampleTrackValue,
} from '../core/animation';
import {
  flipKeyframesHorizontal,
  flipKeyframesVertical,
  reverseKeyframes,
  type AnimationLibraryEntry,
} from '../core/animationLibrary';
import type { AnimationClipboardApi } from '../core/useAnimationLibrary';
import { AnimationLibraryMenu } from './AnimationLibraryMenu';
import {
  GRAPH_PAD,
  MAX_TIMELINE_ROWS,
  TIMELINE_EXPAND_LIMIT,
  alignStartDelays,
  applyDelays,
  curvePolyline,
  easingPolyline,
  graphRange,
  graphTFromX,
  graphValueFromY,
  graphX,
  graphY,
  keyframeAbsMs,
  keyframesEndMs,
  keyframesStartMs,
  localTFromAbsMs,
  roundTrackValue,
  type GraphRange,
  staggerDelays,
  timelineLengthMs,
  timelineRowObjects,
} from '../core/timeline';

interface Props {
  pageId: string;
  /** All objects on the current page. */
  objects: StudioObject[];
  selectedIds: string[];
  isLocked: (object: StudioObject) => boolean;
  /** Canvas selection (additive = shift-click toggle, group-expanded). */
  onSelect: (ids: string[], additive: boolean) => void;
  onChange: (object: StudioObject, coalesceKey?: string) => void;
  /** Several object edits as one undo step (stagger / align). */
  onChangeMany: (objects: StudioObject[], coalesceKey?: string) => void;
  /**
   * Live scrub poses: every timeline object sampled at one shared absolute
   * playhead (ms from reveal). Null clears back to resting poses.
   */
  onScrub: (objectIds: string[] | null, elapsedMs: number | null) => void;
  /** Animation clipboard + named library (App-level shared state). */
  animLib: AnimationClipboardApi;
  onPasteAnimation: (targets: StudioObject[], staggerStepMs: number) => void;
  onApplyLibraryAnimation: (
    entry: AnimationLibraryEntry,
    targets: StudioObject[],
    staggerStepMs: number,
  ) => void;
  onClose: () => void;
}

interface SelectedKeyframe {
  objectId: string;
  track: KeyframeTrackName;
  /** Normalized local time identifies the keyframe (indices shift on sort). */
  t: number;
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const GRAPH_HEIGHT = 164;

function objectLabel(object: StudioObject): string {
  const text = (object.properties.text ?? '').split('\n')[0].slice(0, 36);
  return text || object.type;
}

function trackMeta(track: KeyframeTrackName) {
  return KEYFRAME_TRACKS.find((m) => m.name === track)!;
}

/**
 * Multi-object keyframe timeline editor (bottom drawer).
 *
 * Rows: every keyframed object on the page, plus the canvas selection and
 * anything pinned via the add picker — grouped per object with collapsible
 * track lanes (opacity/x/y/scale/rotation). One shared absolute playhead
 * (ms from reveal) scrubs/plays all poses at once, honoring each object's
 * delay/repeat; lane spans are offset by delay so stagger is visible.
 * Graph mode plots the active object's selected track as a value curve
 * with draggable points. Scrubbing never mutates the model; edits commit
 * through the store (undoable, drags coalesced).
 */
export function Timeline({
  pageId,
  objects,
  selectedIds,
  isLocked,
  onSelect,
  onChange,
  onChangeMany,
  onScrub,
  animLib,
  onPasteAnimation,
  onApplyLibraryAnimation,
  onClose,
}: Props) {
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [collapsedIds, setCollapsedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  /** Stagger checkbox set; null = every keyframed row. */
  const [checkedIds, setCheckedIds] = useState<string[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [selected, setSelected] = useState<SelectedKeyframe | null>(null);
  const [graphMode, setGraphMode] = useState(false);
  const [graphTrack, setGraphTrack] = useState<KeyframeTrackName>('y');
  const [staggerStep, setStaggerStep] = useState(150);
  const [pasteStagger, setPasteStagger] = useState(150);
  const [graphWidth, setGraphWidth] = useState(720);
  /** Value range frozen during a graph point drag (auto-range would
   *  otherwise expand under the cursor and dampen the drag). */
  const [frozenRange, setFrozenRange] = useState<GraphRange | null>(null);

  const lanesRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const playRef = useRef<{ startedAt: number; fromMs: number } | null>(null);
  const lanePress = useRef<{ objectId: string; track: KeyframeTrackName; startX: number; absMs: number } | null>(null);
  /* Drags run on window listeners: keyframe elements are keyed by t, so a
     retime remounts them and element pointer-capture would be lost. The
     handlers read the live model through this ref instead of closures. */
  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const lengthRef = useRef(1000);

  /* Page switch: pins/collapse/transport belong to the old page. */
  useEffect(() => {
    setPinnedIds([]);
    setCollapsedIds([]);
    setExpandedIds([]);
    setCheckedIds(null);
    setSelected(null);
    setPlayheadMs(0);
    setPlaying(false);
    playRef.current = null;
  }, [pageId]);

  const allRows = useMemo(
    () => timelineRowObjects(objects, selectedIds, pinnedIds),
    [objects, selectedIds, pinnedIds],
  );
  const rows = allRows.slice(0, MAX_TIMELINE_ROWS);
  const rowsTruncated = allRows.length - rows.length;
  const kfRows = useMemo(
    () => rows.filter((o) => keyframeCount(o.properties.keyframes) > 0),
    [rows],
  );
  const active =
    rows.find((o) => o.id === activeId) ??
    rows.find((o) => selectedIds.includes(o.id)) ??
    rows[0] ??
    null;
  const activeKf = active?.properties.keyframes;
  const activePreset = active?.properties.animation;
  const activeLocked = active ? isLocked(active) : false;
  const activeDuration = activeKf?.durationMs ?? defaultKeyframes().durationMs;

  const lengthMs = Math.max(
    timelineLengthMs(rows),
    active ? keyframesEndMs(activeKf ?? defaultKeyframes()) : 0,
  );
  lengthRef.current = lengthMs;

  /* Canvas selection drives the active row + scrolls it into view. */
  const firstSelectedId = selectedIds[0] ?? null;
  useEffect(() => {
    if (!firstSelectedId) return;
    if (rows.some((o) => o.id === firstSelectedId)) {
      setActiveId(firstSelectedId);
      rowRefs.current
        .get(firstSelectedId)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    // rows identity changes on every edit; only react to selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSelectedId]);

  /* Report scrub poses for every keyframed row; clear on unmount. */
  const scrubIdsKey = kfRows.map((o) => o.id).join(',');
  useEffect(() => {
    const ids = scrubIdsKey ? scrubIdsKey.split(',') : [];
    if (ids.length > 0) onScrub(ids, playheadMs);
    else onScrub(null, null);
  }, [scrubIdsKey, playheadMs, onScrub]);
  useEffect(() => () => onScrub(null, null), [onScrub]);

  /* Keep the playhead inside the (possibly shrinking) timeline. */
  useEffect(() => {
    setPlayheadMs((cur) => Math.min(cur, lengthMs));
  }, [lengthMs]);

  /* Playback clock over the shared length; loop toggle wraps. */
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const play = playRef.current;
      if (!play) return;
      const elapsed = play.fromMs + (performance.now() - play.startedAt);
      if (elapsed >= lengthMs) {
        if (loop) {
          playRef.current = { startedAt: performance.now(), fromMs: 0 };
          setPlayheadMs(0);
        } else {
          setPlayheadMs(lengthMs);
          setPlaying(false);
          playRef.current = null;
          return;
        }
      } else {
        setPlayheadMs(elapsed);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, lengthMs, loop]);

  const togglePlay = useCallback(() => {
    if (kfRows.length === 0) return;
    if (playing) {
      setPlaying(false);
      playRef.current = null;
      return;
    }
    const fromMs = playheadMs >= lengthMs ? 0 : playheadMs;
    if (fromMs === 0) setPlayheadMs(0);
    playRef.current = { startedAt: performance.now(), fromMs };
    setPlaying(true);
  }, [kfRows.length, playing, playheadMs, lengthMs]);

  const stop = useCallback(() => {
    setPlaying(false);
    playRef.current = null;
    setPlayheadMs(0);
  }, []);

  const activate = useCallback(
    (object: StudioObject, additive = false) => {
      setActiveId(object.id);
      onSelect([object.id], additive);
    },
    [onSelect],
  );

  const isExpanded = useCallback(
    (object: StudioObject): boolean => {
      if (collapsedIds.includes(object.id)) return false;
      if (expandedIds.includes(object.id)) return true;
      if (object.id === active?.id) return true;
      return rows.length <= TIMELINE_EXPAND_LIMIT;
    },
    [collapsedIds, expandedIds, active?.id, rows.length],
  );

  const toggleExpanded = useCallback(
    (object: StudioObject) => {
      if (isExpanded(object)) {
        setCollapsedIds((cur) => [...new Set([...cur, object.id])]);
        setExpandedIds((cur) => cur.filter((id) => id !== object.id));
      } else {
        setExpandedIds((cur) => [...new Set([...cur, object.id])]);
        setCollapsedIds((cur) => cur.filter((id) => id !== object.id));
      }
    },
    [isExpanded],
  );

  /* ---------- model edits (commit through the store: undoable) ---------- */

  const commitKeyframes = useCallback(
    (object: StudioObject, next: ObjectKeyframes | null, coalesceKey?: string) => {
      const normalized = next ? normalizeKeyframes(next) : undefined;
      onChange(
        {
          ...object,
          properties: {
            ...object.properties,
            keyframes: normalized,
            // Mutually exclusive in the UI: authoring keyframes replaces
            // the preset (keyframes win at playback either way).
            ...(normalized ? { animation: undefined } : {}),
          },
        },
        coalesceKey ?? `keyframes-${object.id}`,
      );
    },
    [onChange],
  );

  const baseOf = (object: StudioObject): ObjectKeyframes =>
    object.properties.keyframes ?? defaultKeyframes();

  const upsertKeyframe = useCallback(
    (
      object: StudioObject,
      track: KeyframeTrackName,
      t: number,
      value: number,
      easing?: EasingName,
    ) => {
      const cur = baseOf(object);
      const existing = cur.tracks[track] ?? [];
      const at = round4(clamp01(t));
      const prior = existing.find((k) => k.t === at);
      const next: Keyframe = {
        t: at,
        value,
        easing: easing ?? prior?.easing ?? 'ease-in-out',
      };
      commitKeyframes(object, {
        ...cur,
        tracks: {
          ...cur.tracks,
          [track]: [...existing.filter((k) => k.t !== at), next],
        },
      });
      setSelected({ objectId: object.id, track, t: at });
      setGraphTrack(track);
    },
    [commitKeyframes],
  );

  /** Add a keyframe at the shared playhead (local t from absolute ms). */
  const addAtPlayhead = useCallback(
    (object: StudioObject, track: KeyframeTrackName) => {
      const cur = baseOf(object);
      const t = localTFromAbsMs(cur, playheadMs);
      const value = sampleTrackValue(cur.tracks[track], t, trackMeta(track).defaultValue);
      upsertKeyframe(object, track, t, Math.round(value * 1000) / 1000);
    },
    [playheadMs, upsertKeyframe],
  );

  /** ◆ Pose: keyframe every track of the active object at the playhead. */
  const recordPose = useCallback(() => {
    if (!active) return;
    const cur = baseOf(active);
    const t = round4(localTFromAbsMs(cur, playheadMs));
    const tracks = { ...cur.tracks };
    for (const meta of KEYFRAME_TRACKS) {
      const value = sampleTrackValue(cur.tracks[meta.name], t, meta.defaultValue);
      const existing = (tracks[meta.name] ?? []).filter((k) => k.t !== t);
      tracks[meta.name] = [
        ...existing,
        { t, value: Math.round(value * 1000) / 1000, easing: 'ease-in-out' as EasingName },
      ];
    }
    commitKeyframes(active, { ...cur, tracks });
  }, [active, playheadMs, commitKeyframes]);

  const selectedKeyframe = useMemo(() => {
    if (!selected) return null;
    const object = rows.find((o) => o.id === selected.objectId);
    const kf = object?.properties.keyframes;
    if (!object || !kf) return null;
    const track = kf.tracks[selected.track] ?? [];
    const index = track.findIndex((k) => k.t === selected.t);
    return index >= 0
      ? { ...selected, object, kf, index, keyframe: track[index] }
      : null;
  }, [selected, rows]);

  const patchSelected = useCallback(
    (patch: Partial<Keyframe>, coalesceKey?: string) => {
      if (!selectedKeyframe) return;
      const { object, kf, track, index } = selectedKeyframe;
      const nextTrack = (kf.tracks[track] ?? []).map((k, i) =>
        i === index ? { ...k, ...patch } : k,
      );
      commitKeyframes(
        object,
        { ...kf, tracks: { ...kf.tracks, [track]: nextTrack } },
        coalesceKey,
      );
      if (patch.t !== undefined) {
        setSelected({ objectId: object.id, track, t: round4(clamp01(patch.t)) });
      }
    },
    [selectedKeyframe, commitKeyframes],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedKeyframe) return;
    const { object, kf, track, index } = selectedKeyframe;
    const nextTrack = (kf.tracks[track] ?? []).filter((_, i) => i !== index);
    const tracks = { ...kf.tracks };
    if (nextTrack.length > 0) tracks[track] = nextTrack;
    else delete tracks[track];
    commitKeyframes(object, { ...kf, tracks });
    setSelected(null);
  }, [selectedKeyframe, commitKeyframes]);

  /* ---------- stagger / align ---------- */

  const isChecked = (object: StudioObject) =>
    checkedIds === null || checkedIds.includes(object.id);
  const checkedKfRows = kfRows.filter(isChecked);

  const toggleChecked = (object: StudioObject) => {
    setCheckedIds((cur) => {
      const base = cur ?? kfRows.map((o) => o.id);
      return base.includes(object.id)
        ? base.filter((id) => id !== object.id)
        : [...base, object.id];
    });
  };

  const applyStagger = () => {
    const changed = applyDelays(checkedKfRows, staggerDelays(checkedKfRows, staggerStep));
    if (changed.length > 0) onChangeMany(changed, 'timeline-stagger');
  };
  const applyAlign = () => {
    const changed = applyDelays(checkedKfRows, alignStartDelays(checkedKfRows));
    if (changed.length > 0) onChangeMany(changed, 'timeline-align');
  };

  /* ---------- pointer geometry (lanes) ---------- */

  const absMsFromClientX = useCallback(
    (clientX: number): number => {
      const rect = lanesRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 20) return 0;
      // Lanes carry 10px horizontal padding; time lives in the content box.
      return clamp01((clientX - rect.left - 10) / (rect.width - 20)) * lengthMs;
    },
    [lengthMs],
  );

  const scrubTo = useCallback(
    (clientX: number) => {
      setPlaying(false);
      playRef.current = null;
      setPlayheadMs(absMsFromClientX(clientX));
    },
    [absMsFromClientX],
  );

  const onRulerPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrubTo(e.clientX);
  };
  const onRulerPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons & 1) scrubTo(e.clientX);
  };

  const onLanePointerDown = (
    e: PointerEvent<HTMLDivElement>,
    object: StudioObject,
    track: KeyframeTrackName,
  ) => {
    if (isLocked(object)) return;
    lanePress.current = {
      objectId: object.id,
      track,
      startX: e.clientX,
      absMs: absMsFromClientX(e.clientX),
    };
  };
  const onLanePointerUp = (
    e: PointerEvent<HTMLDivElement>,
    object: StudioObject,
    track: KeyframeTrackName,
  ) => {
    const press = lanePress.current;
    lanePress.current = null;
    if (!press || press.objectId !== object.id || press.track !== track) return;
    if (isLocked(object) || Math.abs(e.clientX - press.startX) > 4) return;
    // A click (not a drag) on empty lane adds a keyframe there.
    activate(object);
    const cur = baseOf(object);
    const t = localTFromAbsMs(cur, press.absMs);
    const value = sampleTrackValue(cur.tracks[track], t, trackMeta(track).defaultValue);
    upsertKeyframe(object, track, t, Math.round(value * 1000) / 1000);
    setPlayheadMs(press.absMs);
  };

  const onDiamondPointerDown = (
    e: PointerEvent<HTMLButtonElement>,
    object: StudioObject,
    track: KeyframeTrackName,
    keyframe: Keyframe,
  ) => {
    e.stopPropagation();
    activate(object);
    setSelected({ objectId: object.id, track, t: keyframe.t });
    setGraphTrack(track);
    setPlaying(false);
    playRef.current = null;
    setPlayheadMs(keyframeAbsMs(baseOf(object), keyframe.t));
    if (isLocked(object)) return;
    let currentT = keyframe.t;
    const move = (ev: globalThis.PointerEvent) => {
      const live = objectsRef.current.find((o) => o.id === object.id);
      if (!live) return;
      const rect = lanesRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 20) return;
      const absMs =
        clamp01((ev.clientX - rect.left - 10) / (rect.width - 20)) * lengthRef.current;
      const cur = baseOf(live);
      const t = round4(localTFromAbsMs(cur, absMs));
      if (t === currentT) return;
      const nextTrack = (cur.tracks[track] ?? []).map((k) =>
        k.t === currentT ? { ...k, t } : k,
      );
      commitKeyframes(
        live,
        { ...cur, tracks: { ...cur.tracks, [track]: nextTrack } },
        `kf-drag-${object.id}-${track}`,
      );
      currentT = t;
      setSelected({ objectId: object.id, track, t });
      setPlayheadMs(keyframeAbsMs(cur, t));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ---------- graph editor geometry ---------- */

  useEffect(() => {
    if (!graphMode || !graphRef.current) return;
    const el = graphRef.current;
    const measure = () => setGraphWidth(Math.max(320, el.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [graphMode]);

  const graphBox = { width: graphWidth, height: GRAPH_HEIGHT };
  const graphTrackKeyframes = activeKf?.tracks[graphTrack];
  const range = frozenRange ?? graphRange(graphTrack, graphTrackKeyframes);
  const graphMeta = trackMeta(graphTrack);

  const graphPointFromEvent = (e: PointerEvent<SVGElement>) => {
    const rect = (e.currentTarget.ownerSVGElement ?? (e.currentTarget as SVGSVGElement))
      .getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * graphBox.width;
    const y = ((e.clientY - rect.top) / rect.height) * graphBox.height;
    return {
      t: round4(graphTFromX(x, graphBox)),
      value: roundTrackValue(graphTrack, graphValueFromY(y, range, graphBox, graphTrack)),
    };
  };

  const onGraphBackgroundPointerDown = (e: PointerEvent<SVGRectElement>) => {
    if (!active || activeLocked) return;
    const { t, value } = graphPointFromEvent(e);
    upsertKeyframe(active, graphTrack, t, value);
    setPlayheadMs(keyframeAbsMs(baseOf(active), t));
  };

  const onGraphPointPointerDown = (
    e: PointerEvent<SVGCircleElement>,
    keyframe: Keyframe,
  ) => {
    e.stopPropagation();
    if (!active) return;
    const object = active;
    const track = graphTrack;
    setSelected({ objectId: object.id, track, t: keyframe.t });
    setPlaying(false);
    playRef.current = null;
    setPlayheadMs(keyframeAbsMs(baseOf(object), keyframe.t));
    if (activeLocked) return;
    // Freeze the auto-range for the drag so it can't expand under the cursor.
    const frozen = range;
    setFrozenRange(frozen);
    let currentT = keyframe.t;
    let currentValue = keyframe.value;
    const move = (ev: globalThis.PointerEvent) => {
      const live = objectsRef.current.find((o) => o.id === object.id);
      const svg = graphRef.current?.querySelector('svg');
      if (!live || !svg) return;
      const rect = svg.getBoundingClientRect();
      const x = ((ev.clientX - rect.left) / rect.width) * graphBox.width;
      const y = ((ev.clientY - rect.top) / rect.height) * graphBox.height;
      const t = round4(graphTFromX(x, graphBox));
      const value = roundTrackValue(track, graphValueFromY(y, frozen, graphBox, track));
      if (t === currentT && value === currentValue) return;
      const cur = baseOf(live);
      const nextTrack = (cur.tracks[track] ?? []).map((k) =>
        k.t === currentT ? { ...k, t, value } : k,
      );
      commitKeyframes(
        live,
        { ...cur, tracks: { ...cur.tracks, [track]: nextTrack } },
        `kf-graph-${object.id}-${track}`,
      );
      currentT = t;
      currentValue = value;
      setSelected({ objectId: object.id, track, t });
      setPlayheadMs(keyframeAbsMs(cur, t));
    };
    const up = () => {
      setFrozenRange(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('input, select, textarea')) return;
    if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const step = (e.shiftKey ? 100 : 10) * (e.key === 'ArrowLeft' ? -1 : 1);
      setPlaying(false);
      playRef.current = null;
      setPlayheadMs((cur) => Math.min(lengthMs, Math.max(0, cur + step)));
    } else if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      selectedKeyframe &&
      !isLocked(selectedKeyframe.object)
    ) {
      e.preventDefault();
      deleteSelected();
    }
  };

  /* Ruler ticks: pick a step that yields at most ~12 labels. */
  const tickStep =
    [100, 200, 250, 500, 1000, 2000, 5000, 10000].find((step) => lengthMs / step <= 12) ??
    10000;
  const ticks: number[] = [];
  for (let ms = 0; ms <= lengthMs; ms += tickStep) ticks.push(ms);
  if (ticks[ticks.length - 1] !== lengthMs) ticks.push(lengthMs);

  const playheadPct = lengthMs > 0 ? (playheadMs / lengthMs) * 100 : 0;
  const converted = activePreset ? presetToKeyframes(activePreset) : null;
  const addable = objects.filter((o) => !rows.some((r) => r.id === o.id));
  /** Paste/apply targets: the canvas selection, else the active row. */
  const pasteTargets = (() => {
    const selected = objects.filter((o) => selectedIds.includes(o.id));
    return selected.length > 0 ? selected : active ? [active] : [];
  })();

  const graphPlayheadT = active
    ? (() => {
        const cur = baseOf(active);
        const local = playheadMs - (cur.delayMs ?? 0);
        if (local < 0) return null;
        const repeat = cur.repeat ?? 1;
        if (repeat !== 'infinite' && local >= cur.durationMs * repeat) return 1;
        return (local % cur.durationMs) / cur.durationMs;
      })()
    : null;

  return (
    <section
      className="timeline"
      aria-label="Keyframe timeline editor"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div className="timeline-head">
        <strong>🎬 Timeline</strong>
        <span className="muted small">
          {kfRows.length} keyframed · {rows.length} rows
          {rowsTruncated > 0 ? ` (+${rowsTruncated} more, capped)` : ''}
        </span>
        <select
          className="text-input timeline-add"
          aria-label="Add object to timeline"
          value=""
          disabled={addable.length === 0}
          onChange={(e) => {
            const object = objects.find((o) => o.id === e.target.value);
            if (!object) return;
            setPinnedIds((cur) => [...new Set([...cur, object.id])]);
            setExpandedIds((cur) => [...new Set([...cur, object.id])]);
            activate(object);
          }}
        >
          <option value="">＋ Add object…</option>
          {addable.map((o) => (
            <option key={o.id} value={o.id}>
              {objectLabel(o)} ({o.type})
            </option>
          ))}
        </select>
        <span className="code-studio-spacer" />
        <button
          className="btn"
          onClick={togglePlay}
          disabled={kfRows.length === 0}
          title="Play/pause all objects (Space when the timeline is focused)"
        >
          {playing ? '⏸ Pause' : '▶ Play'}
        </button>
        <button className="btn" onClick={stop} disabled={kfRows.length === 0} title="Stop and return to 0">
          ⏹ Stop
        </button>
        <label className="timeline-loop" title="Loop the shared preview">
          <input
            type="checkbox"
            checked={loop}
            onChange={(e) => setLoop(e.target.checked)}
          />{' '}
          Loop
        </label>
        <span className="timeline-time" aria-label="Playhead time">
          {(playheadMs / 1000).toFixed(2)}s / {(lengthMs / 1000).toFixed(2)}s
        </span>
        <button
          className={`btn${graphMode ? ' is-active' : ''}`}
          onClick={() => setGraphMode((cur) => !cur)}
          disabled={!active}
          title="Curve (graph) editor for the active object's selected track"
        >
          📈 Graph
        </button>
        <button className="btn" onClick={onClose} title="Close timeline">
          ✕ Close
        </button>
      </div>

      <div className="timeline-body">
        {active ? (
          <div className="timeline-controls">
            <strong className="timeline-active-name" title={objectLabel(active)}>
              {objectLabel(active)}
              {activeLocked ? ' 🔒' : ''}
            </strong>
            <label className="timeline-control">
              Duration ms
              <input
                type="number"
                className="text-input"
                min={100}
                max={60000}
                step={50}
                value={activeDuration}
                disabled={!activeKf || activeLocked}
                onChange={(e) => {
                  if (!activeKf) return;
                  const next = Math.min(60000, Math.max(100, Number(e.target.value) || 1000));
                  commitKeyframes(active, { ...activeKf, durationMs: next }, `kf-duration-${active.id}`);
                }}
              />
            </label>
            <label className="timeline-control">
              Delay ms
              <input
                type="number"
                className="text-input"
                min={0}
                max={60000}
                step={50}
                value={activeKf?.delayMs ?? 0}
                disabled={!activeKf || activeLocked}
                title="Wait after reveal before starting; shown as the lane's offset on the shared ruler"
                onChange={(e) => {
                  if (!activeKf) return;
                  commitKeyframes(
                    active,
                    { ...activeKf, delayMs: Math.min(60000, Math.max(0, Number(e.target.value) || 0)) },
                    `kf-delay-${active.id}`,
                  );
                }}
              />
            </label>
            <label className="timeline-control">
              Repeat
              <select
                className="text-input"
                value={String(activeKf?.repeat ?? 1)}
                disabled={!activeKf || activeLocked}
                onChange={(e) => {
                  if (!activeKf) return;
                  commitKeyframes(active, {
                    ...activeKf,
                    repeat: e.target.value === 'infinite' ? 'infinite' : Number(e.target.value),
                  });
                }}
              >
                <option value="1">Once</option>
                <option value="2">2 times</option>
                <option value="3">3 times</option>
                <option value="infinite">Infinite (ambient)</option>
              </select>
            </label>
            <button
              className="btn"
              disabled={activeLocked}
              onClick={recordPose}
              title="Add a keyframe on every track of the active object at the playhead"
            >
              ◆ Keyframe pose
            </button>
            {activePreset && !activeKf && (
              <button
                className="btn"
                disabled={!converted || activeLocked}
                onClick={() => converted && commitKeyframes(active, converted)}
                title={
                  converted
                    ? `Convert the ${activePreset.preset} preset into editable keyframes`
                    : 'Draw-on has no keyframe equivalent and stays a preset'
                }
              >
                Convert preset to keyframes
              </button>
            )}
            {activeKf && (
              <button
                className="btn danger"
                disabled={activeLocked}
                onClick={() => {
                  if (
                    !window.confirm(
                      `Remove all keyframes from “${objectLabel(active)}”? This is one undo step.`,
                    )
                  ) {
                    return;
                  }
                  commitKeyframes(active, null);
                  setSelected(null);
                }}
                title="Clear this object's keyframes (row stays while selected/pinned; collapse with ▾ instead to just hide lanes)"
              >
                Clear keyframes
              </button>
            )}
            {pinnedIds.includes(active.id) && !activeKf && (
              <button
                className="btn"
                onClick={() => setPinnedIds((cur) => cur.filter((id) => id !== active.id))}
                title="Remove this pinned row (no keyframes to clear)"
              >
                Unpin row
              </button>
            )}
            <span className="timeline-stagger" title="Choreography: offset checked objects' delays">
              <label className="timeline-control">
                Stagger ms
                <input
                  type="number"
                  className="text-input timeline-stagger-input"
                  min={0}
                  max={10000}
                  step={25}
                  value={staggerStep}
                  onChange={(e) => setStaggerStep(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
              <button
                className="btn"
                disabled={checkedKfRows.length < 2}
                onClick={applyStagger}
                title={`Set delays of ${checkedKfRows.length} checked objects to base, +${staggerStep}ms, +${staggerStep * 2}ms… in row order`}
              >
                Apply stagger
              </button>
              <button
                className="btn"
                disabled={checkedKfRows.length < 2}
                onClick={applyAlign}
                title="Set every checked object's delay to 0"
              >
                Align starts
              </button>
            </span>
            <span className="timeline-clipboard" title="Copy/paste keyframed animations between objects, projects, and tabs">
              <button
                className="btn"
                disabled={keyframeCount(activeKf) === 0 && !activePreset}
                onClick={() => void animLib.copyAnimation(active)}
                title="Copy this object's animation (Ctrl/Cmd+Shift+C). Presets convert to keyframes. Also written to the system clipboard as JSON."
              >
                ⧉ Copy animation
              </button>
              <button
                className="btn"
                disabled={pasteTargets.length === 0}
                onClick={() => onPasteAnimation(pasteTargets, pasteTargets.length > 1 ? pasteStagger : 0)}
                title={
                  animLib.clipboard
                    ? `Paste ${animLib.clipboard.track ? `${animLib.clipboard.track} track (merges)` : 'animation (replaces)'}${animLib.clipboard.sourceLabel ? ` from “${animLib.clipboard.sourceLabel}”` : ''} onto ${pasteTargets.length} selected object(s) (Ctrl/Cmd+Shift+V)`
                    : 'Paste an animation copied here or in another tab/project (Ctrl/Cmd+Shift+V)'
                }
              >
                ⎘ Paste{pasteTargets.length > 1 ? ` ×${pasteTargets.length}` : ''}
              </button>
              <label className="timeline-control" title="Extra delay per object when pasting/applying to several objects">
                Paste stagger ms
                <input
                  type="number"
                  className="text-input timeline-stagger-input"
                  min={0}
                  max={10000}
                  step={25}
                  value={pasteStagger}
                  onChange={(e) => setPasteStagger(Math.max(0, Number(e.target.value) || 0))}
                />
              </label>
              <button
                className="btn"
                disabled={keyframeCount(activeKf) === 0}
                onClick={() => {
                  if (!activeKf) return;
                  const name = window.prompt(
                    'Save animation to library as',
                    `${objectLabel(active)} animation`,
                  );
                  if (name) animLib.saveToLibrary(name, activeKf);
                }}
                title="Save this object's keyframes as a named library animation"
              >
                💾 Save to library
              </button>
              <AnimationLibraryMenu
                library={animLib.library}
                applyDisabled={pasteTargets.length === 0}
                applyHint={`Apply replaces the animation of ${pasteTargets.length} selected object(s)${pasteTargets.length > 1 ? `, staggered +${pasteStagger}ms each` : ''}.`}
                onApply={(entry) =>
                  onApplyLibraryAnimation(entry, pasteTargets, pasteTargets.length > 1 ? pasteStagger : 0)
                }
                onRename={animLib.renameLibraryEntry}
                onDelete={animLib.deleteLibraryEntry}
                onExport={animLib.exportLibrary}
                onImport={(file) => void animLib.importLibraryFile(file)}
              />
              <button
                className="btn"
                disabled={!activeKf || activeLocked}
                onClick={() => activeKf && commitKeyframes(active, flipKeyframesHorizontal(activeKf))}
                title="Mirror horizontally: negate X offsets and rotation"
              >
                ⇋ Flip X
              </button>
              <button
                className="btn"
                disabled={!activeKf || activeLocked}
                onClick={() => activeKf && commitKeyframes(active, flipKeyframesVertical(activeKf))}
                title="Mirror vertically: negate Y offsets and rotation"
              >
                ⇵ Flip Y
              </button>
              <button
                className="btn"
                disabled={!activeKf || activeLocked}
                onClick={() => activeKf && commitKeyframes(active, reverseKeyframes(activeKf))}
                title="Reverse time: play the animation backwards (easings invert)"
              >
                ◀ Reverse
              </button>
            </span>
            {activePreset && activeKf && (
              <span className="muted small">Keyframes override the {activePreset.preset} preset.</span>
            )}
            {!activeKf && !activePreset && (
              <span className="muted small">Click a track lane (or ＋) to add the first keyframe.</span>
            )}
          </div>
        ) : (
          <div className="timeline-controls">
            <span className="muted small">
              No keyframed objects on this page yet — select an object, or use ＋ Add object…
              to start authoring.
            </span>
          </div>
        )}

        {graphMode && active ? (
          <div className="timeline-graph-wrap">
            <div className="timeline-graph-head">
              <strong>📈 {objectLabel(active)}</strong>
              <div className="timeline-graph-tracks" role="tablist" aria-label="Graph track">
                {KEYFRAME_TRACKS.map((meta) => (
                  <button
                    key={meta.name}
                    role="tab"
                    aria-selected={graphTrack === meta.name}
                    className={`btn timeline-graph-track${graphTrack === meta.name ? ' is-active' : ''}`}
                    onClick={() => setGraphTrack(meta.name)}
                  >
                    {meta.label}
                    {(activeKf?.tracks[meta.name]?.length ?? 0) > 0
                      ? ` · ${activeKf!.tracks[meta.name]!.length}`
                      : ''}
                  </button>
                ))}
              </div>
              <span className="muted small">
                value {range.min.toFixed(2)}…{range.max.toFixed(2)}
                {graphMeta.unit} (clamp {graphMeta.min}…{graphMeta.max}
                {graphMeta.unit}) · local time 0…{activeDuration}ms · click curve to add ·
                drag points in time + value
              </span>
            </div>
            <div className="timeline-graph" ref={graphRef}>
              <svg
                width="100%"
                height={GRAPH_HEIGHT}
                viewBox={`0 0 ${graphBox.width} ${graphBox.height}`}
                role="img"
                aria-label={`${graphMeta.label} curve for ${objectLabel(active)}`}
              >
                <rect
                  x={0}
                  y={0}
                  width={graphBox.width}
                  height={graphBox.height}
                  className="timeline-graph-bg"
                  onPointerDown={onGraphBackgroundPointerDown}
                />
                {/* horizontal grid: min / default / max */}
                {[range.min, graphMeta.defaultValue, range.max].map((v, i) => (
                  <g key={i}>
                    <line
                      x1={GRAPH_PAD.left}
                      x2={graphBox.width - GRAPH_PAD.right}
                      y1={graphY(v, range, graphBox)}
                      y2={graphY(v, range, graphBox)}
                      className={v === graphMeta.defaultValue ? 'timeline-graph-zero' : 'timeline-graph-grid'}
                    />
                    <text
                      x={GRAPH_PAD.left - 6}
                      y={graphY(v, range, graphBox) + 3}
                      textAnchor="end"
                      className="timeline-graph-label"
                    >
                      {Math.abs(v) >= 100 ? Math.round(v) : v.toFixed(2)}
                    </text>
                  </g>
                ))}
                {/* vertical grid + time labels */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                  <g key={t}>
                    <line
                      x1={graphX(t, graphBox)}
                      x2={graphX(t, graphBox)}
                      y1={GRAPH_PAD.top}
                      y2={graphBox.height - GRAPH_PAD.bottom}
                      className="timeline-graph-grid"
                    />
                    <text
                      x={graphX(t, graphBox)}
                      y={graphBox.height - 6}
                      textAnchor="middle"
                      className="timeline-graph-label"
                    >
                      {Math.round(t * activeDuration)}ms
                    </text>
                  </g>
                ))}
                <polyline
                  points={curvePolyline(graphTrack, graphTrackKeyframes, range, graphBox)}
                  className="timeline-graph-curve"
                  fill="none"
                />
                {graphPlayheadT !== null && (
                  <line
                    x1={graphX(graphPlayheadT, graphBox)}
                    x2={graphX(graphPlayheadT, graphBox)}
                    y1={GRAPH_PAD.top}
                    y2={graphBox.height - GRAPH_PAD.bottom}
                    className="timeline-graph-playhead"
                  />
                )}
                {(graphTrackKeyframes ?? []).map((keyframe) => (
                  <circle
                    key={keyframe.t}
                    cx={graphX(keyframe.t, graphBox)}
                    cy={graphY(keyframe.value, range, graphBox)}
                    r={6}
                    className={`timeline-graph-point${
                      selected?.objectId === active.id &&
                      selected.track === graphTrack &&
                      selected.t === keyframe.t
                        ? ' is-selected'
                        : ''
                    }`}
                    onPointerDown={(e) => onGraphPointPointerDown(e, keyframe)}
                  >
                    <title>
                      {graphMeta.label} {keyframe.value}
                      {graphMeta.unit} at {Math.round(keyframe.t * activeDuration)}ms — drag in
                      time + value
                    </title>
                  </circle>
                ))}
              </svg>
            </div>
          </div>
        ) : (
          rows.length > 0 && (
            <div className="timeline-scroll">
              <div className="timeline-grid">
                <div className="timeline-labels">
                  <div className="timeline-ruler-label muted small">object / track</div>
                  {rows.map((object) => {
                    const kf = object.properties.keyframes;
                    const expanded = isExpanded(object);
                    return (
                      <div key={object.id}>
                        <div
                          ref={(el) => {
                            if (el) rowRefs.current.set(object.id, el);
                            else rowRefs.current.delete(object.id);
                          }}
                          className={`timeline-object-label${
                            object.id === active?.id ? ' is-active' : ''
                          }${selectedIds.includes(object.id) ? ' is-selected' : ''}`}
                        >
                          <button
                            className="icon-btn"
                            aria-label={expanded ? 'Collapse tracks' : 'Expand tracks'}
                            title={expanded ? 'Collapse track lanes' : 'Expand track lanes'}
                            onClick={() => toggleExpanded(object)}
                          >
                            {expanded ? '▾' : '▸'}
                          </button>
                          <input
                            type="checkbox"
                            checked={isChecked(object)}
                            disabled={keyframeCount(kf) === 0}
                            title="Include in stagger / align"
                            aria-label={`Include ${objectLabel(object)} in stagger`}
                            onChange={() => toggleChecked(object)}
                          />
                          <button
                            className="timeline-object-name"
                            title={`${objectLabel(object)} (${object.type}) — click to select on canvas, Shift+click to add`}
                            onClick={(e) => activate(object, e.shiftKey)}
                          >
                            {objectLabel(object)}
                          </button>
                          <span className="muted small">
                            {keyframeCount(kf) > 0
                              ? `◆${keyframeCount(kf)}`
                              : object.properties.animation
                                ? object.properties.animation.preset
                                : '—'}
                            {isLocked(object) ? ' 🔒' : ''}
                          </span>
                        </div>
                        {expanded &&
                          KEYFRAME_TRACKS.map((meta) => (
                            <div key={meta.name} className="timeline-track-label">
                              <button
                                className="timeline-track-name"
                                title={`Graph the ${meta.label} track`}
                                onClick={() => {
                                  activate(object);
                                  setGraphTrack(meta.name);
                                  setGraphMode(true);
                                }}
                              >
                                {meta.label}
                              </button>
                              <button
                                className="icon-btn"
                                title={`Copy the ${meta.label} track (paste merges it into the target, keeping its other tracks and timing)`}
                                disabled={(kf?.tracks[meta.name]?.length ?? 0) === 0}
                                aria-label={`Copy ${meta.label} track of ${objectLabel(object)}`}
                                onClick={() => void animLib.copyAnimation(object, meta.name)}
                              >
                                ⧉
                              </button>
                              <button
                                className="icon-btn"
                                title={`Add ${meta.label} keyframe at the playhead`}
                                disabled={isLocked(object)}
                                onClick={() => {
                                  activate(object);
                                  addAtPlayhead(object, meta.name);
                                }}
                              >
                                ＋
                              </button>
                            </div>
                          ))}
                      </div>
                    );
                  })}
                </div>
                <div className="timeline-lanes" ref={lanesRef}>
                  <div
                    className="timeline-ruler"
                    role="slider"
                    aria-label="Playhead"
                    aria-valuemin={0}
                    aria-valuemax={lengthMs}
                    aria-valuenow={Math.round(playheadMs)}
                    onPointerDown={onRulerPointerDown}
                    onPointerMove={onRulerPointerMove}
                  >
                    {ticks.map((ms) => (
                      <span
                        key={ms}
                        className="timeline-tick"
                        style={{ left: `${(ms / lengthMs) * 100}%` }}
                      >
                        {ms >= 1000 ? `${ms / 1000}s` : `${ms}`}
                      </span>
                    ))}
                  </div>
                  {rows.map((object) => {
                    const kf = object.properties.keyframes;
                    const expanded = isExpanded(object);
                    const start = kf ? keyframesStartMs(kf) : 0;
                    const end = kf ? keyframesEndMs(kf) : 0;
                    return (
                      <div key={object.id}>
                        <div
                          className={`timeline-object-lane${
                            object.id === active?.id ? ' is-active' : ''
                          }`}
                          title={
                            kf
                              ? `${objectLabel(object)}: ${start}ms delay + ${kf.durationMs}ms${
                                  kf.repeat === 'infinite'
                                    ? ' looping'
                                    : (kf.repeat ?? 1) > 1
                                      ? ` × ${kf.repeat}`
                                      : ''
                                } — click to scrub`
                              : `${objectLabel(object)}: no keyframes yet — expand and click a lane`
                          }
                          onPointerDown={(e) => {
                            activate(object, e.shiftKey);
                            scrubTo(e.clientX);
                          }}
                        >
                          {kf && (
                            <div
                              className="timeline-span"
                              style={{
                                left: `${(start / lengthMs) * 100}%`,
                                width: `${Math.max(0.5, ((end - start) / lengthMs) * 100)}%`,
                              }}
                            >
                              {KEYFRAME_TRACKS.flatMap((meta) =>
                                (kf.tracks[meta.name] ?? []).map((keyframe) => (
                                  <span
                                    key={`${meta.name}-${keyframe.t}`}
                                    className="timeline-span-dot"
                                    style={{
                                      left: `${
                                        ((keyframeAbsMs(kf, keyframe.t) - start) /
                                          Math.max(1, end - start)) *
                                        100
                                      }%`,
                                    }}
                                  />
                                )),
                              )}
                            </div>
                          )}
                        </div>
                        {expanded &&
                          KEYFRAME_TRACKS.map((meta) => (
                            <div
                              key={meta.name}
                              className="timeline-lane"
                              data-object-id={object.id}
                              data-track={meta.name}
                              title={`Click to add a ${meta.label} keyframe for ${objectLabel(object)}`}
                              onPointerDown={(e) => onLanePointerDown(e, object, meta.name)}
                              onPointerUp={(e) => onLanePointerUp(e, object, meta.name)}
                            >
                              {kf && (
                                <div
                                  className="timeline-lane-span"
                                  style={{
                                    left: `${(start / lengthMs) * 100}%`,
                                    width: `${Math.max(0.5, ((end - start) / lengthMs) * 100)}%`,
                                  }}
                                />
                              )}
                              {(kf?.tracks[meta.name] ?? []).map((keyframe) => (
                                <button
                                  key={keyframe.t}
                                  className={`timeline-keyframe${
                                    selected?.objectId === object.id &&
                                    selected.track === meta.name &&
                                    selected.t === keyframe.t
                                      ? ' is-selected'
                                      : ''
                                  }`}
                                  style={{
                                    left: `${(keyframeAbsMs(kf!, keyframe.t) / lengthMs) * 100}%`,
                                  }}
                                  title={`${objectLabel(object)} · ${meta.label} ${keyframe.value}${meta.unit} at ${Math.round(keyframe.t * kf!.durationMs)}ms local (${Math.round(keyframeAbsMs(kf!, keyframe.t))}ms on ruler) — drag to retime`}
                                  aria-label={`${objectLabel(object)} ${meta.label} keyframe at ${Math.round(keyframe.t * kf!.durationMs)} milliseconds, value ${keyframe.value}`}
                                  onPointerDown={(e) =>
                                    onDiamondPointerDown(e, object, meta.name, keyframe)
                                  }
                                >
                                  ◆
                                </button>
                              ))}
                            </div>
                          ))}
                      </div>
                    );
                  })}
                  <div
                    className="timeline-playhead"
                    style={{ left: `calc(10px + ${playheadPct / 100} * (100% - 20px))` }}
                    aria-hidden
                  />
                </div>
              </div>
            </div>
          )
        )}

        <div className="timeline-keyframe-editor">
          {selectedKeyframe ? (
            <>
              <strong>
                ◆ {objectLabel(selectedKeyframe.object)} ·{' '}
                {trackMeta(selectedKeyframe.track).label}
              </strong>
              <label className="timeline-control">
                Time ms (local)
                <input
                  type="number"
                  className="text-input"
                  min={0}
                  max={selectedKeyframe.kf.durationMs}
                  step={10}
                  value={Math.round(selectedKeyframe.keyframe.t * selectedKeyframe.kf.durationMs)}
                  disabled={isLocked(selectedKeyframe.object)}
                  onChange={(e) =>
                    patchSelected(
                      {
                        t: clamp01(
                          (Number(e.target.value) || 0) / selectedKeyframe.kf.durationMs,
                        ),
                      },
                      `kf-time-${selectedKeyframe.object.id}`,
                    )
                  }
                />
              </label>
              <label className="timeline-control">
                Value
                <input
                  type="number"
                  className="text-input"
                  step={trackMeta(selectedKeyframe.track).step}
                  value={selectedKeyframe.keyframe.value}
                  disabled={isLocked(selectedKeyframe.object)}
                  onChange={(e) =>
                    patchSelected(
                      { value: Number(e.target.value) || 0 },
                      `kf-value-${selectedKeyframe.object.id}`,
                    )
                  }
                />
              </label>
              <label className="timeline-control">
                Easing to next
                <span className="timeline-easing-row">
                  <select
                    className="text-input"
                    value={selectedKeyframe.keyframe.easing ?? 'linear'}
                    disabled={isLocked(selectedKeyframe.object)}
                    onChange={(e) => patchSelected({ easing: e.target.value as EasingName })}
                  >
                    {EASING_NAMES.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <svg
                    width={36}
                    height={22}
                    className="timeline-easing-preview"
                    aria-hidden
                  >
                    <polyline
                      points={easingPolyline(selectedKeyframe.keyframe.easing ?? 'linear')}
                      fill="none"
                    />
                  </svg>
                </span>
              </label>
              <button
                className="btn danger"
                disabled={isLocked(selectedKeyframe.object)}
                onClick={deleteSelected}
                title="Delete keyframe (Del)"
              >
                Delete keyframe
              </button>
            </>
          ) : (
            <span className="muted small">
              Shared playhead previews every object (delay = lane offset) · click a lane to
              add · drag ◆ to retime · 📈 Graph edits values as curves · check rows, then
              stagger/align · Space plays · ←/→ nudge. X/Y are offsets from the resting
              position; rotation adds to the static rotation.
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
