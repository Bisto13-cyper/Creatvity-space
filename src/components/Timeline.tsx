import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { EasingName, Keyframe, KeyframeTrackName, ObjectKeyframes, StudioObject } from '../core/types';
import {
  EASING_NAMES,
  KEYFRAME_TRACKS,
  defaultKeyframes,
  keyframeCount,
  normalizeKeyframes,
  presetToKeyframes,
  sampleTrackValue,
} from '../core/animation';

interface Props {
  /** The single selected object, or null when 0/many are selected. */
  object: StudioObject | null;
  selectedCount: number;
  onChange: (object: StudioObject, coalesceKey?: string) => void;
  /** Live scrub pose for the canvas (progress 0..1), null = resting pose. */
  onScrub: (objectId: string | null, progress: number | null) => void;
  onClose: () => void;
}

interface SelectedKeyframe {
  track: KeyframeTrackName;
  /** Normalized time identifies the keyframe (indices shift on sort). */
  t: number;
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

function objectLabel(object: StudioObject): string {
  const text = (object.properties.text ?? '').split('\n')[0].slice(0, 36);
  return text || object.type;
}

/**
 * Keyframe timeline editor (bottom drawer). Edits one object's
 * properties.keyframes: click a lane to add a keyframe, drag diamonds to
 * retime, scrub/play to preview the pose live on the canvas (scrubbing
 * never mutates the model). Editing keyframes clears any preset animation
 * — the two are mutually exclusive in the UI; keyframes win if both exist.
 */
export function Timeline({ object, selectedCount, onChange, onScrub, onClose }: Props) {
  const kf = object?.properties.keyframes;
  const preset = object?.properties.animation;
  const durationMs = kf?.durationMs ?? defaultKeyframes().durationMs;
  const locked = object?.locked === true;

  const [playheadMs, setPlayheadMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<SelectedKeyframe | null>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<{ startedAt: number; fromMs: number; iteration: number } | null>(null);
  const lanePress = useRef<{ track: KeyframeTrackName; startX: number; t: number } | null>(null);

  const objectId = object?.id ?? null;

  /* Switching objects resets the transport; the drawer follows selection. */
  useEffect(() => {
    setPlayheadMs(0);
    setPlaying(false);
    setSelected(null);
    playRef.current = null;
  }, [objectId]);

  /* Report the scrub pose; clear it when the drawer unmounts. */
  const hasKf = keyframeCount(kf) > 0;
  useEffect(() => {
    if (objectId && hasKf) onScrub(objectId, clamp01(playheadMs / durationMs));
    else onScrub(null, null);
  }, [objectId, hasKf, playheadMs, durationMs, onScrub]);
  useEffect(() => () => onScrub(null, null), [onScrub]);

  /* Playback clock: advances the playhead, honoring repeat (delay is a
     presentation concern and is not played here). */
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const repeat = kf?.repeat ?? 1;
    const tick = () => {
      const play = playRef.current;
      if (!play) return;
      const elapsed = play.fromMs + (performance.now() - play.startedAt);
      if (elapsed >= durationMs) {
        const nextIteration = play.iteration + 1;
        if (repeat !== 'infinite' && nextIteration >= repeat) {
          setPlayheadMs(durationMs);
          setPlaying(false);
          playRef.current = null;
          return;
        }
        playRef.current = { startedAt: performance.now(), fromMs: 0, iteration: nextIteration };
        setPlayheadMs(0);
      } else {
        setPlayheadMs(elapsed);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs, kf?.repeat]);

  const togglePlay = useCallback(() => {
    if (!hasKf) return;
    if (playing) {
      setPlaying(false);
      playRef.current = null;
      return;
    }
    const fromMs = playheadMs >= durationMs ? 0 : playheadMs;
    if (fromMs === 0) setPlayheadMs(0);
    playRef.current = { startedAt: performance.now(), fromMs, iteration: 0 };
    setPlaying(true);
  }, [hasKf, playing, playheadMs, durationMs]);

  const stop = useCallback(() => {
    setPlaying(false);
    playRef.current = null;
    setPlayheadMs(0);
  }, []);

  /* ---------- model edits (all commit through the store: undoable) ---------- */

  const commitKeyframes = useCallback(
    (next: ObjectKeyframes | null, coalesceKey?: string) => {
      if (!object) return;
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
    [object, onChange],
  );

  const base = useCallback((): ObjectKeyframes => kf ?? defaultKeyframes(), [kf]);

  const upsertKeyframe = useCallback(
    (track: KeyframeTrackName, t: number, value: number, easing?: EasingName) => {
      const cur = base();
      const existing = cur.tracks[track] ?? [];
      const at = round4(clamp01(t));
      const prior = existing.find((k) => k.t === at);
      const next: Keyframe = {
        t: at,
        value,
        easing: easing ?? prior?.easing ?? 'ease-in-out',
      };
      commitKeyframes({
        ...cur,
        tracks: {
          ...cur.tracks,
          [track]: [...existing.filter((k) => k.t !== at), next],
        },
      });
      setSelected({ track, t: at });
      setPlayheadMs(at * (cur.durationMs ?? durationMs));
    },
    [base, commitKeyframes, durationMs],
  );

  const addAtPlayhead = useCallback(
    (track: KeyframeTrackName) => {
      const meta = KEYFRAME_TRACKS.find((m) => m.name === track)!;
      const t = clamp01(playheadMs / durationMs);
      const value = sampleTrackValue(kf?.tracks[track], t, meta.defaultValue);
      upsertKeyframe(track, t, Math.round(value * 1000) / 1000);
    },
    [playheadMs, durationMs, kf, upsertKeyframe],
  );

  /** ◆ Pose: keyframe every track at the playhead with its current value. */
  const recordPose = useCallback(() => {
    const cur = base();
    const t = round4(clamp01(playheadMs / durationMs));
    const tracks = { ...cur.tracks };
    for (const meta of KEYFRAME_TRACKS) {
      const value = sampleTrackValue(cur.tracks[meta.name], t, meta.defaultValue);
      const existing = (tracks[meta.name] ?? []).filter((k) => k.t !== t);
      tracks[meta.name] = [
        ...existing,
        { t, value: Math.round(value * 1000) / 1000, easing: 'ease-in-out' as EasingName },
      ];
    }
    commitKeyframes({ ...cur, tracks });
  }, [base, playheadMs, durationMs, commitKeyframes]);

  const selectedKeyframe = useMemo(() => {
    if (!selected || !kf) return null;
    const track = kf.tracks[selected.track] ?? [];
    const index = track.findIndex((k) => k.t === selected.t);
    return index >= 0 ? { ...selected, index, keyframe: track[index] } : null;
  }, [selected, kf]);

  const patchSelected = useCallback(
    (patch: Partial<Keyframe>, coalesceKey?: string) => {
      if (!selectedKeyframe || !kf) return;
      const { track, index } = selectedKeyframe;
      const nextTrack = (kf.tracks[track] ?? []).map((k, i) =>
        i === index ? { ...k, ...patch } : k,
      );
      commitKeyframes(
        { ...kf, tracks: { ...kf.tracks, [track]: nextTrack } },
        coalesceKey,
      );
      if (patch.t !== undefined) setSelected({ track, t: round4(clamp01(patch.t)) });
    },
    [selectedKeyframe, kf, commitKeyframes],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedKeyframe || !kf) return;
    const { track, index } = selectedKeyframe;
    const nextTrack = (kf.tracks[track] ?? []).filter((_, i) => i !== index);
    const tracks = { ...kf.tracks };
    if (nextTrack.length > 0) tracks[track] = nextTrack;
    else delete tracks[track];
    commitKeyframes({ ...kf, tracks });
    setSelected(null);
  }, [selectedKeyframe, kf, commitKeyframes]);

  /* ---------- pointer geometry ---------- */

  const tFromClientX = useCallback((clientX: number): number => {
    const rect = lanesRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 20) return 0;
    // Lanes carry 10px horizontal padding; tracks live in the content box.
    return clamp01((clientX - rect.left - 10) / (rect.width - 20));
  }, []);

  const scrubTo = useCallback(
    (clientX: number) => {
      setPlaying(false);
      playRef.current = null;
      setPlayheadMs(tFromClientX(clientX) * durationMs);
    },
    [tFromClientX, durationMs],
  );

  const onRulerPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrubTo(e.clientX);
  };
  const onRulerPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons & 1) scrubTo(e.clientX);
  };

  const onLanePointerDown = (e: PointerEvent<HTMLDivElement>, track: KeyframeTrackName) => {
    if (locked) return;
    lanePress.current = { track, startX: e.clientX, t: tFromClientX(e.clientX) };
  };
  const onLanePointerUp = (e: PointerEvent<HTMLDivElement>, track: KeyframeTrackName) => {
    const press = lanePress.current;
    lanePress.current = null;
    if (!press || press.track !== track || locked) return;
    // A click (not a drag) on empty lane adds a keyframe there.
    if (Math.abs(e.clientX - press.startX) > 4) return;
    const meta = KEYFRAME_TRACKS.find((m) => m.name === track)!;
    const value = sampleTrackValue(kf?.tracks[track], press.t, meta.defaultValue);
    upsertKeyframe(track, press.t, Math.round(value * 1000) / 1000);
  };

  const onDiamondPointerDown = (
    e: PointerEvent<HTMLButtonElement>,
    track: KeyframeTrackName,
    keyframe: Keyframe,
  ) => {
    e.stopPropagation();
    setSelected({ track, t: keyframe.t });
    setPlaying(false);
    playRef.current = null;
    setPlayheadMs(keyframe.t * durationMs);
    if (!locked) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onDiamondPointerMove = (
    e: PointerEvent<HTMLButtonElement>,
    track: KeyframeTrackName,
    keyframe: Keyframe,
  ) => {
    if (locked || !(e.buttons & 1)) return;
    const t = round4(tFromClientX(e.clientX));
    if (t === keyframe.t) return;
    // Retime live; coalesced into one undo step per drag.
    const cur = base();
    const nextTrack = (cur.tracks[track] ?? []).map((k) =>
      k.t === keyframe.t ? { ...k, t } : k,
    );
    commitKeyframes(
      { ...cur, tracks: { ...cur.tracks, [track]: nextTrack } },
      `kf-drag-${objectId}-${track}`,
    );
    setSelected({ track, t });
    setPlayheadMs(t * durationMs);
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
      setPlayheadMs((cur) => Math.min(durationMs, Math.max(0, cur + step)));
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedKeyframe && !locked) {
      e.preventDefault();
      deleteSelected();
    }
  };

  /* Ruler ticks: pick a step that yields at most ~12 labels. */
  const tickStep = [100, 200, 250, 500, 1000, 2000, 5000, 10000].find(
    (step) => durationMs / step <= 12,
  ) ?? 10000;
  const ticks: number[] = [];
  for (let ms = 0; ms <= durationMs; ms += tickStep) ticks.push(ms);
  if (ticks[ticks.length - 1] !== durationMs) ticks.push(durationMs);

  const playheadPct = durationMs > 0 ? (playheadMs / durationMs) * 100 : 0;
  const converted = preset ? presetToKeyframes(preset) : null;

  return (
    <section
      className="timeline"
      aria-label="Keyframe timeline editor"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div className="timeline-head">
        <strong>🎬 Timeline</strong>
        {object ? (
          <span className="muted small">
            {objectLabel(object)} · {object.type}
            {locked ? ' · 🔒 locked (preview only)' : ''}
          </span>
        ) : (
          <span className="muted small">
            {selectedCount > 1
              ? `${selectedCount} objects selected — the timeline edits one object at a time.`
              : 'Select an object to keyframe it.'}
          </span>
        )}
        <span className="code-studio-spacer" />
        {object && (
          <>
            <button
              className="btn"
              onClick={togglePlay}
              disabled={!hasKf}
              title="Play/pause (Space when the timeline is focused)"
            >
              {playing ? '⏸ Pause' : '▶ Play'}
            </button>
            <button className="btn" onClick={stop} disabled={!hasKf} title="Stop and return to 0">
              ⏹ Stop
            </button>
            <span className="timeline-time" aria-label="Playhead time">
              {(playheadMs / 1000).toFixed(2)}s / {(durationMs / 1000).toFixed(2)}s
            </span>
          </>
        )}
        <button className="btn" onClick={onClose} title="Close timeline">
          ✕ Close
        </button>
      </div>

      {object && (
        <fieldset className="timeline-body" disabled={locked}>
          <div className="timeline-controls">
            <label className="timeline-control">
              Duration ms
              <input
                type="number"
                className="text-input"
                min={100}
                max={60000}
                step={50}
                value={durationMs}
                disabled={!hasKf}
                onChange={(e) => {
                  if (!kf) return;
                  const next = Math.min(60000, Math.max(100, Number(e.target.value) || 1000));
                  commitKeyframes({ ...kf, durationMs: next }, `kf-duration-${object.id}`);
                  setPlayheadMs((cur) => Math.min(cur, next));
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
                value={kf?.delayMs ?? 0}
                disabled={!hasKf}
                title="Wait after reveal before starting (presentation/preview; not played in the timeline)"
                onChange={(e) => {
                  if (!kf) return;
                  commitKeyframes(
                    { ...kf, delayMs: Math.min(60000, Math.max(0, Number(e.target.value) || 0)) },
                    `kf-delay-${object.id}`,
                  );
                }}
              />
            </label>
            <label className="timeline-control">
              Repeat
              <select
                className="text-input"
                value={String(kf?.repeat ?? 1)}
                disabled={!hasKf}
                onChange={(e) => {
                  if (!kf) return;
                  commitKeyframes({
                    ...kf,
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
              onClick={recordPose}
              title="Add a keyframe on every track at the playhead, holding the current pose"
            >
              ◆ Keyframe pose
            </button>
            {preset && !hasKf && (
              <button
                className="btn"
                disabled={!converted}
                onClick={() => converted && commitKeyframes(converted)}
                title={
                  converted
                    ? `Convert the ${preset.preset} preset into editable keyframes`
                    : 'Draw-on has no keyframe equivalent and stays a preset'
                }
              >
                Convert preset to keyframes
              </button>
            )}
            {hasKf && (
              <button
                className="btn danger"
                onClick={() => {
                  commitKeyframes(null);
                  setSelected(null);
                  stop();
                }}
                title="Remove all keyframes (a preset, if one also exists, becomes active again)"
              >
                Remove keyframes
              </button>
            )}
            {preset && hasKf && (
              <span className="muted small">
                Keyframes override the {preset.preset} preset.
              </span>
            )}
            {!hasKf && !preset && (
              <span className="muted small">
                Click a track lane (or ＋) to add your first keyframe.
              </span>
            )}
          </div>

          <div className="timeline-grid">
            <div className="timeline-labels" aria-hidden>
              <div className="timeline-ruler-label" />
              {KEYFRAME_TRACKS.map((meta) => (
                <div key={meta.name} className="timeline-track-label">
                  <span>{meta.label}</span>
                  <button
                    className="icon-btn"
                    title={`Add ${meta.label} keyframe at the playhead`}
                    onClick={() => addAtPlayhead(meta.name)}
                  >
                    ＋
                  </button>
                </div>
              ))}
            </div>
            <div className="timeline-lanes" ref={lanesRef}>
              <div
                className="timeline-ruler"
                role="slider"
                aria-label="Playhead"
                aria-valuemin={0}
                aria-valuemax={durationMs}
                aria-valuenow={Math.round(playheadMs)}
                onPointerDown={onRulerPointerDown}
                onPointerMove={onRulerPointerMove}
              >
                {ticks.map((ms) => (
                  <span
                    key={ms}
                    className="timeline-tick"
                    style={{ left: `${(ms / durationMs) * 100}%` }}
                  >
                    {ms >= 1000 ? `${ms / 1000}s` : `${ms}`}
                  </span>
                ))}
              </div>
              {KEYFRAME_TRACKS.map((meta) => (
                <div
                  key={meta.name}
                  className="timeline-lane"
                  data-track={meta.name}
                  title={`Click to add a ${meta.label} keyframe`}
                  onPointerDown={(e) => onLanePointerDown(e, meta.name)}
                  onPointerUp={(e) => onLanePointerUp(e, meta.name)}
                >
                  {(kf?.tracks[meta.name] ?? []).map((keyframe) => (
                    <button
                      key={keyframe.t}
                      className={`timeline-keyframe${
                        selected?.track === meta.name && selected.t === keyframe.t
                          ? ' is-selected'
                          : ''
                      }`}
                      style={{ left: `${keyframe.t * 100}%` }}
                      title={`${meta.label} ${keyframe.value}${meta.unit} at ${Math.round(keyframe.t * durationMs)}ms — drag to retime`}
                      aria-label={`${meta.label} keyframe at ${Math.round(keyframe.t * durationMs)} milliseconds, value ${keyframe.value}`}
                      onPointerDown={(e) => onDiamondPointerDown(e, meta.name, keyframe)}
                      onPointerMove={(e) => onDiamondPointerMove(e, meta.name, keyframe)}
                    >
                      ◆
                    </button>
                  ))}
                </div>
              ))}
              <div
                className="timeline-playhead"
                style={{ left: `calc(10px + ${playheadPct / 100} * (100% - 20px))` }}
                aria-hidden
              />
            </div>
          </div>

          <div className="timeline-keyframe-editor">
            {selectedKeyframe ? (
              <>
                <strong>
                  ◆ {KEYFRAME_TRACKS.find((m) => m.name === selectedKeyframe.track)?.label}
                </strong>
                <label className="timeline-control">
                  Time ms
                  <input
                    type="number"
                    className="text-input"
                    min={0}
                    max={durationMs}
                    step={10}
                    value={Math.round(selectedKeyframe.keyframe.t * durationMs)}
                    onChange={(e) =>
                      patchSelected(
                        { t: clamp01((Number(e.target.value) || 0) / durationMs) },
                        `kf-time-${object.id}`,
                      )
                    }
                  />
                </label>
                <label className="timeline-control">
                  Value
                  <input
                    type="number"
                    className="text-input"
                    step={KEYFRAME_TRACKS.find((m) => m.name === selectedKeyframe.track)?.step}
                    value={selectedKeyframe.keyframe.value}
                    onChange={(e) =>
                      patchSelected(
                        { value: Number(e.target.value) || 0 },
                        `kf-value-${object.id}`,
                      )
                    }
                  />
                </label>
                <label className="timeline-control">
                  Easing to next
                  <select
                    className="text-input"
                    value={selectedKeyframe.keyframe.easing ?? 'linear'}
                    onChange={(e) =>
                      patchSelected({ easing: e.target.value as EasingName })
                    }
                  >
                    {EASING_NAMES.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn danger" onClick={deleteSelected} title="Delete keyframe (Del)">
                  Delete keyframe
                </button>
              </>
            ) : (
              <span className="muted small">
                Click a lane to add a keyframe · drag ◆ to retime · scrub the ruler ·
                Space plays · ←/→ nudge the playhead. X/Y are offsets from the resting
                position; rotation adds to the static rotation.
              </span>
            )}
          </div>
        </fieldset>
      )}
    </section>
  );
}
