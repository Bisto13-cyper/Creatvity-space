import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ObjectAnimation, ObjectKeyframes, Project, StudioObject, TriggerEvent } from '../core/types';
import {
  boundsOf,
  buildPresentation,
  fitCamera,
  hasObjectMotion,
  interpolateCamera,
  sampleMotionOverride,
  sampleObjectMotion,
  sampleToStyle,
  type Camera,
} from '../core/animation';
import { ObjectView } from './ObjectView';
import { Logo3D } from './Logo3D';
import {
  DEFAULT_LOGO3D_SETTINGS,
  clampLogoPosition,
  logoCornerPosition,
  nextLogoCorner,
  resizedLogoSize,
  type Logo3dSettings,
} from '../core/logo3d';
import { connectionMounted, culledObjectIds } from '../core/culling';
import {
  resolveEventTriggers,
  resolvePresentationClick,
  triggersForEvent,
} from '../core/triggers';
import { isDocumentPage, pageBackgroundCss } from '../core/pageFeatures';
import { renderMarkdown } from '../core/markdown';
import { normalizeStructure } from '../core/structures';
import { normalizeEquation } from '../core/equation';
import {
  advanceSubStep,
  fullReveal,
  fullSubSteps,
  hasSubStepAdvance,
  hasSubStepRetreat,
  initialSubSteps,
  revealOf,
  revealUnitCount,
  retreatSubStep,
  sampleClickReveal,
  sampleStaggerReveal,
  subStepProgress,
  type ClickStepEntry,
  type RevealProgress,
  type SubStepState,
} from '../core/structureReveal';

export interface CodeAnimateSignal {
  id: string;
  animation: ObjectAnimation | ObjectKeyframes;
  nonce: number;
}

interface Props {
  project: Project;
  /** Page to start on (its first step). */
  initialPageId: string;
  onExit: () => void;
  /** Object with a click-trigger script was clicked (instead of advancing). */
  onRunClickCode?: (object: StudioObject, pageId: string) => void;
  /** A step was revealed; entering objects may carry present-step scripts. */
  onStepRevealed?: (enteringIds: string[], pageId: string) => void;
  /** One-off animation requested by a script via studio.animate(). */
  codeAnimateSignal?: CodeAnimateSignal | null;
  /** Short script log/error message to show over the stage. */
  codeToast?: { text: string; level: 'log' | 'warn' | 'error' } | null;
  /** Installed+enabled plugin ids, for labeling inactive plugin cards. */
  enabledPluginIds?: ReadonlySet<string>;
  /** Asset upload/delete epoch for image refetch (see ObjectView). */
  imageEpoch?: number;
  /** Floating 3D logo badge settings (persisted by App). */
  logoSettings?: Logo3dSettings;
  onLogoSettingsChange?: (settings: Logo3dSettings) => void;
  /** 📊 Project slider variables for {{bindings}} (core/liveData.ts). */
  variables?: Record<string, number>;
  /** Slider ids shadowed by an earlier slider with the same name. */
  duplicateSliderIds?: ReadonlySet<string>;
  /** Slider dragged/keyboarded while presenting. The track captures its
   *  own events, so this never advances the story; the new value is
   *  written back to the project (one coalesced undo step per drag). */
  onSliderValue?: (pageId: string, object: StudioObject, value: number) => void;
}

const CAMERA_MS = 750;
const noop = () => {};

/**
 * Read-only story/presentation mode. Steps reveal objects with their
 * animations; the camera tweens between steps; pages flow into each other.
 * Editor state lives in App and is untouched, so exiting restores it exactly.
 */
export function Presentation({
  project,
  initialPageId,
  onExit,
  onRunClickCode,
  onStepRevealed,
  codeAnimateSignal,
  codeToast,
  enabledPluginIds,
  imageEpoch = 0,
  logoSettings: logoSettingsProp,
  onLogoSettingsChange,
  variables,
  duplicateSliderIds,
  onSliderValue,
}: Props) {
  const [localLogoSettings, setLocalLogoSettings] = useState<Logo3dSettings>(
    DEFAULT_LOGO3D_SETTINGS,
  );
  const logoSettings = logoSettingsProp ?? localLogoSettings;
  const updateLogoSettings = useCallback(
    (next: Logo3dSettings) => {
      if (onLogoSettingsChange) onLogoSettingsChange(next);
      else setLocalLogoSettings(next);
    },
    [onLogoSettingsChange],
  );
  const logoSettingsRef = useRef(logoSettings);
  logoSettingsRef.current = logoSettings;
  /** Live drag position (fractions); committed to settings on release. */
  const [logoDragPos, setLogoDragPos] = useState<{ x: number; y: number } | null>(null);
  /** Manual double-tap detection: pointer capture + preventDefault on
   *  pointerdown suppresses the native dblclick in some browsers. */
  const logoLastTapAt = useRef(0);
  const logoDrag = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const frames = useMemo(() => buildPresentation(project), [project]);
  const pageNameById = useMemo(
    () => new Map(project.pages.map((pg) => [pg.id, pg.name])),
    [project.pages],
  );
  const startIndex = Math.max(
    0,
    frames.findIndex((f) => f.pageId === initialPageId),
  );
  const [frameIndex, setFrameIndex] = useState(startIndex);
  const frame = frames[Math.min(frameIndex, frames.length - 1)];
  const page = project.pages.find((p) => p.id === frame.pageId) ?? project.pages[0];

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ width: 1280, height: 800 });
  const [camera, setCamera] = useState<Camera>({ x: 40, y: 30, scale: 1 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const cameraTween = useRef<{ from: Camera; to: Camera; startedAt: number } | null>(null);
  /** When each object entered (for its animation clock). */
  const enteredAt = useRef(new Map<string, number>());
  /** Script-requested one-off animations (studio.animate), by object id. */
  const [codeAnimations, setCodeAnimations] = useState(
    () => new Map<string, { animation: ObjectAnimation | ObjectKeyframes; startedAt: number }>(),
  );
  /**
   * Event-triggered animation overrides by target id. A triggered motion
   * temporarily wins over the target's resting/ambient motion, then
   * releases when its (finite, capped) runtime ends. Script overrides
   * (studio.animate) still win over triggered ones. Cleared on every
   * frame change and on exit, so nothing leaks across steps.
   */
  const [triggerAnimations, setTriggerAnimations] = useState(
    () =>
      new Map<
        string,
        { animation: ObjectAnimation | ObjectKeyframes; startedAt: number; totalMs: number }
      >(),
  );
  /** Sources currently hovered, so re-enter after leave replays. */
  const hoveredIds = useRef(new Set<string>());
  /**
   * Structure click-steps: entering click-step structures queue in
   * reading order and consume plain advances (Next/stage click/→)
   * before the story moves on. Landing direction decides the start
   * state: forward = title/first unit only (reveal plays), backward or
   * jump (Home/End/portal) = fully revealed. Code/portal/trigger/toggle
   * clicks keep their precedence and never consume a sub-step.
   */
  const [subSteps, setSubSteps] = useState<SubStepState>({ queue: [], counts: {} });
  const [subRevealAt, setSubRevealAt] = useState<Record<string, number>>({});
  const [fullRevealLanding, setFullRevealLanding] = useState(false);
  const landingRef = useRef<'forward' | 'full'>('forward');
  const onStepRevealedRef = useRef(onStepRevealed);
  onStepRevealedRef.current = onStepRevealed;
  const [nowMs, setNowMs] = useState(() => performance.now());
  const enteredFullscreen = useRef(false);

  const groupById = useMemo(() => new Map(page.groups.map((g) => [g.id, g])), [page.groups]);
  const objectsById = useMemo(
    () => new Map(page.objects.map((o) => [o.id, o])),
    [page.objects],
  );
  const isVisible = useCallback(
    (o: StudioObject) =>
      o.visible !== false && (!o.groupId || groupById.get(o.groupId)?.visible !== false),
    [groupById],
  );

  /**
   * Fire every playable trigger of `event` on `source`. Targets must be
   * revealed + visible on this frame; delay is folded into the override
   * motion, so a step change (which clears overrides) also cancels a
   * pending after-delay playback. Multiple triggers on one target: the
   * last in list order wins.
   */
  const fireTriggers = useCallback(
    (source: StudioObject, event: TriggerEvent) => {
      const resolved = resolveEventTriggers(source, page, event).filter(
        (r) => frame.revealedIds.has(r.target.id) && isVisible(r.target),
      );
      if (resolved.length === 0) return;
      const startedAt = performance.now();
      setTriggerAnimations((cur) => {
        const next = new Map(cur);
        for (const r of resolved) {
          next.set(r.target.id, {
            animation: r.animation,
            startedAt,
            totalMs: r.totalMs,
          });
        }
        return next;
      });
    },
    [page, frame, isVisible],
  );
  const fireTriggersRef = useRef(fireTriggers);
  fireTriggersRef.current = fireTriggers;

  const targetCamera = useCallback((): Camera => {
    if (frame.camera) {
      return { x: frame.camera.x, y: frame.camera.y, scale: frame.camera.zoom };
    }
    // Frame everything revealed so far: the story grows in context.
    const revealed = page.objects.filter((o) => frame.revealedIds.has(o.id) && isVisible(o));
    return fitCamera(boundsOf(revealed), stageSize, 84, 1.3);
  }, [frame, page.objects, isVisible, stageSize]);

  /* Measure stage + fullscreen (graceful fallback when unavailable). */
  useEffect(() => {
    const measure = () => {
      const rect = stageRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0) setStageSize({ width: rect.width, height: rect.height });
    };
    measure();
    window.addEventListener('resize', measure);
    const root = rootRef.current;
    if (root && document.fullscreenEnabled && !document.fullscreenElement) {
      root
        .requestFullscreen()
        .then(() => {
          enteredFullscreen.current = true;
          measure();
        })
        .catch(() => {
          /* fallback: fixed overlay still covers the viewport */
        });
    }
    const onFullscreenChange = () => {
      measure();
      // User pressed Esc / exited fullscreen: leave presentation too.
      if (enteredFullscreen.current && !document.fullscreenElement) onExit();
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Sub-step queue entering this frame, reading order (y, then x):
   * click-step structures (reveal one item per advance) and multi-state
   * equations (transform to the next state per advance) share the one
   * queue, so a derivation and a diagram interleave naturally.
   */
  const clickQueueForFrame = useCallback((): ClickStepEntry[] => {
    return frame.enteringIds
      .map((id) => page.objects.find((o) => o.id === id))
      .filter((o): o is StudioObject => !!o && isVisible(o))
      .flatMap((o): Array<{
        objectId: string; title: string; total: number;
        kind: 'structure' | 'equation'; x: number; y: number;
      }> => {
        if (o.type === 'structure') {
          const config = normalizeStructure(o.properties.structure);
          if (!config || revealOf(config).mode !== 'click-steps') return [];
          const total = revealUnitCount(config);
          if (total <= 1) return [];
          return [{
            objectId: o.id, title: config.title, total,
            kind: 'structure' as const, x: o.position.x, y: o.position.y,
          }];
        }
        if (o.type === 'equation') {
          const config = normalizeEquation(o.properties.equation);
          if (!config || config.states.length <= 1) return [];
          return [{
            objectId: o.id,
            title: o.properties.text || 'Equation',
            total: config.states.length,
            kind: 'equation' as const, x: o.position.x, y: o.position.y,
          }];
        }
        return [];
      })
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map(({ objectId, title, total, kind }) => ({ objectId, title, total, kind }));
  }, [frame, page.objects, isVisible]);
  const clickQueueRef = useRef(clickQueueForFrame);
  clickQueueRef.current = clickQueueForFrame;

  /* On frame change: stamp entering objects, tween the camera. */
  const firstFrame = useRef(true);
  const lastFrameIndex = useRef(-1);
  useEffect(() => {
    const now = performance.now();
    // Only stamp entrances on an actual frame change; a resize/fullscreen
    // reframe must not restart animations already playing.
    if (lastFrameIndex.current !== frameIndex) {
      lastFrameIndex.current = frameIndex;
      for (const id of frame.enteringIds) enteredAt.current.set(id, now);
      // Trigger overrides never leak across steps (this also cancels a
      // pending after-delay whose delay has not elapsed yet).
      setTriggerAnimations((cur) => (cur.size === 0 ? cur : new Map()));
      hoveredIds.current.clear();
      // Structure step-reveal landing state (see subSteps above).
      const queue = clickQueueRef.current();
      const full = landingRef.current === 'full';
      setSubSteps(full ? fullSubSteps(queue) : initialSubSteps(queue));
      setSubRevealAt({});
      setFullRevealLanding(full);
      // step-enter / after-delay animation triggers on entering objects.
      for (const id of frame.enteringIds) {
        const obj = page.objects.find((o) => o.id === id);
        if (!obj) continue;
        fireTriggersRef.current(obj, 'step-enter');
        fireTriggersRef.current(obj, 'after-delay');
      }
      // present-step scripts fire on reveal (once per frame change; stepping
      // back and revealing again re-runs them, by design).
      if (frame.enteringIds.length > 0) {
        onStepRevealedRef.current?.(frame.enteringIds, frame.pageId);
      }
    }
    const to = targetCamera();
    if (firstFrame.current) {
      firstFrame.current = false;
      setCamera(to);
      cameraTween.current = null;
    } else {
      cameraTween.current = { from: cameraRef.current, to, startedAt: now };
    }
    // targetCamera identity changes with stageSize; only reframe on frame
    // change or resize-settle, not every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameIndex, stageSize.width, stageSize.height]);

  /* Script-requested animation (studio.animate) lands as an override. */
  useEffect(() => {
    if (!codeAnimateSignal) return;
    setCodeAnimations((cur) => {
      const next = new Map(cur);
      next.set(codeAnimateSignal.id, {
        animation: codeAnimateSignal.animation,
        startedAt: performance.now(),
      });
      return next;
    });
  }, [codeAnimateSignal]);

  /* Single rAF clock drives camera tween + object animations. */
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      const tween = cameraTween.current;
      if (tween) {
        const t = (now - tween.startedAt) / CAMERA_MS;
        if (t >= 1) {
          setCamera(tween.to);
          cameraTween.current = null;
        } else {
          setCamera(interpolateCamera(tween.from, tween.to, t));
        }
      }
      setNowMs(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  /** Jump (Home/End/portal/page-link): land fully revealed. */
  const go = useCallback(
    (index: number) => {
      landingRef.current = 'full';
      setFrameIndex(Math.min(frames.length - 1, Math.max(0, index)));
    },
    [frames.length],
  );
  const next = useCallback(() => {
    const { state, revealedId } = advanceSubStep(subSteps);
    if (revealedId) {
      setSubSteps(state);
      setSubRevealAt((cur) => ({ ...cur, [revealedId]: performance.now() }));
      return;
    }
    landingRef.current = 'forward';
    setFrameIndex(Math.min(frames.length - 1, frameIndex + 1));
  }, [subSteps, frameIndex, frames.length]);
  /** Click on a multi-state equation: advance THAT equation's state
   *  (not necessarily the queue head), before any story advance. */
  const advanceEquation = useCallback(
    (objectId: string) => {
      const entry = subSteps.queue.find(
        (e) => e.objectId === objectId && e.kind === 'equation',
      );
      if (!entry) return;
      const count = subSteps.counts[objectId] ?? 1;
      if (count >= entry.total) return;
      setSubSteps({
        queue: subSteps.queue,
        counts: { ...subSteps.counts, [objectId]: count + 1 },
      });
      setSubRevealAt((cur) => ({ ...cur, [objectId]: performance.now() }));
    },
    [subSteps],
  );
  const prev = useCallback(() => {
    const { state, hiddenId } = retreatSubStep(subSteps);
    if (hiddenId) {
      setSubSteps(state);
      return;
    }
    // Backward landing: previous frame fully revealed; Prev then
    // unreveals its click-step items one by one.
    landingRef.current = 'full';
    setFrameIndex(Math.max(0, frameIndex - 1));
  }, [subSteps, frameIndex]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
      else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        prev();
      } else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(frames.length - 1);
      else if (e.key === 'l' || e.key === 'L') {
        const cur = logoSettingsRef.current;
        updateLogoSettings({ ...cur, visible: !cur.visible });
      } else if ((e.key === '+' || e.key === '=') && logoSettingsRef.current.visible) {
        const cur = logoSettingsRef.current;
        updateLogoSettings({ ...cur, size: resizedLogoSize(cur.size, 12) });
      } else if ((e.key === '-' || e.key === '_') && logoSettingsRef.current.visible) {
        const cur = logoSettingsRef.current;
        updateLogoSettings({ ...cur, size: resizedLogoSize(cur.size, -12) });
      }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [next, prev, go, frames.length, onExit, updateLogoSettings]);

  const center = (o: StudioObject) => ({
    x: o.position.x + o.size.width / 2,
    y: o.position.y + o.size.height / 2,
  });

  // Viewport culling, same rules as the editor: on large pages mount only
  // revealed objects near the stage. Entering objects *with an entrance
  // animation* and script-animated objects are kept mounted (enteringIds
  // alone can be the whole page on frame 0 — unstepped objects "enter"
  // then, and keeping them all would defeat culling). Animation samples
  // derive from enteredAt, so an object mounting mid-tween still shows
  // the correct phase. Ambient infinite animations off-screen simply
  // don't render until framed.
  const revealedVisible = page.objects.filter(
    (o) => isVisible(o) && frame.revealedIds.has(o.id),
  );
  const enteringAnimated = frame.enteringIds.filter((id) => {
    const obj = objectsById.get(id);
    if (!obj) return false;
    if (hasObjectMotion(obj.properties)) return true;
    // Structures mid step-reveal (stagger playing / click-steps partial).
    if (obj.type === 'structure') {
      const config = normalizeStructure(obj.properties.structure);
      return !!config && revealOf(config).mode !== 'all';
    }
    return false;
  });
  const activeTriggerIds = [...triggerAnimations.entries()]
    .filter(([, t]) => nowMs - t.startedAt <= t.totalMs)
    .map(([id]) => id);
  const mountedIds = culledObjectIds(revealedVisible, camera, stageSize, {
    keepIds: new Set([...enteringAnimated, ...codeAnimations.keys(), ...activeTriggerIds]),
  });

  const documentPage = isDocumentPage(page);
  return (
    <div ref={rootRef} className="presentation" role="dialog" aria-label="Presentation mode">
      <div
        ref={stageRef}
        className="presentation-stage"
        style={pageBackgroundCss(page.background, { variant: 'presentation' })}
        onClick={(e) => {
          // Document slides: clicks on the text sheet select text / follow
          // links and never advance; click the margins (or use →/Space/
          // Next) to move on. Canvas pages advance on any stage click.
          if (
            documentPage &&
            (e.target as HTMLElement).closest('.presentation-document-sheet')
          ) {
            return;
          }
          next();
        }}
        title={
          documentPage
            ? 'Note page: scroll to read, select text freely. Click the margins or press → for the next page.'
            : 'Click or press → for the next step. Click precedence: 🎚️ slider track (drag/keyboard, never advances) > </> code script > ⤵ portal > ∑ equation next state > ⚡ animation trigger > advance. 🎛️ Toggle titles expand in place. Structures with click-steps reveal one item per advance; multi-state equations transform one state per advance. Hover ⚡ objects to fire hover triggers.'
        }
      >
        {documentPage ? (
          <div className="presentation-document">
            <div className="presentation-document-sheet">
              <h1 className="presentation-document-title">📝 {page.name}</h1>
              {(page.markdown ?? '').trim() ? (
                // renderMarkdown escapes source HTML first (see core/markdown).
                <div
                  className="md document-md"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(page.markdown ?? '') }}
                />
              ) : (
                <p className="muted">This note page is empty.</p>
              )}
            </div>
          </div>
        ) : (
        <div
          className="world presentation-world"
          style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})` }}
        >
          <svg className="connections" width="1" height="1">
            <defs>
              <marker id="present-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#9db4ff" />
              </marker>
            </defs>
            {page.connections.map((c) => {
              const from = objectsById.get(c.fromId);
              const to = objectsById.get(c.toId);
              if (
                !from ||
                !to ||
                !isVisible(from) ||
                !isVisible(to) ||
                !frame.revealedIds.has(from.id) ||
                !frame.revealedIds.has(to.id) ||
                !connectionMounted(c, from, to, mountedIds, camera, stageSize)
              ) {
                return null;
              }
              const a = center(from);
              const b = center(to);
              const mx = (a.x + b.x) / 2;
              const my = (a.y + b.y) / 2 - 40;
              return (
                <g key={c.id} className="connection">
                  <path
                    d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                    fill="none"
                    stroke="#9db4ff"
                    strokeWidth={2.5}
                    markerEnd="url(#present-arrow)"
                  />
                  {c.label && (
                    <text x={mx} y={my - 8} textAnchor="middle" className="connection-label">
                      {c.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {revealedVisible
            .filter((o) => mountedIds === null || mountedIds.has(o.id))
            .map((obj) => {
              const override = codeAnimations.get(obj.id);
              const triggerEntry = triggerAnimations.get(obj.id);
              const triggerOverride =
                triggerEntry && nowMs - triggerEntry.startedAt <= triggerEntry.totalMs
                  ? triggerEntry
                  : undefined;
              const started =
                override?.startedAt ??
                triggerOverride?.startedAt ??
                enteredAt.current.get(obj.id);
              // Script override wins, then triggered override, then the
              // object's own motion (keyframes over preset). Ambient loops
              // keep running across steps (enteredAt persists) and resume
              // when a triggered override releases.
              const sample =
                started === undefined
                  ? undefined
                  : override
                    ? sampleMotionOverride(override.animation, nowMs - started, obj.type)
                    : triggerOverride
                      ? sampleMotionOverride(triggerOverride.animation, nowMs - started, obj.type)
                      : sampleObjectMotion(obj.properties, nowMs - started, obj.type);
              let structureReveal: RevealProgress | undefined;
              if (obj.type === 'structure') {
                const config = normalizeStructure(obj.properties.structure);
                if (config) {
                  const mode = revealOf(config).mode;
                  if (mode === 'stagger') {
                    structureReveal = fullRevealLanding
                      ? fullReveal(config)
                      : sampleStaggerReveal(
                          config,
                          nowMs - (enteredAt.current.get(obj.id) ?? nowMs),
                        );
                  } else if (mode === 'click-steps') {
                    const count = subSteps.counts[obj.id];
                    structureReveal =
                      count === undefined
                        ? fullReveal(config)
                        : sampleClickReveal(
                            config,
                            count,
                            subRevealAt[obj.id] !== undefined
                              ? nowMs - subRevealAt[obj.id]
                              : Number.MAX_SAFE_INTEGER,
                          );
                  }
                }
              }
              const portalTarget =
                obj.type === 'container' && obj.properties.linkedPageId
                  ? project.pages.find((pg) => pg.id === obj.properties.linkedPageId)
                  : undefined;
              // Equation step transform: queued equations show
              // counts[id]-1; equations not entering this frame rest on
              // their last state (like fully-revealed structures).
              const equationConfig =
                obj.type === 'equation'
                  ? normalizeEquation(obj.properties.equation)
                  : null;
              const equationCount = subSteps.counts[obj.id];
              const equationStateIndex = equationConfig
                ? equationCount !== undefined
                  ? equationCount - 1
                  : equationConfig.states.length - 1
                : undefined;
              const equationCanAdvance =
                !!equationConfig &&
                equationCount !== undefined &&
                equationCount < equationConfig.states.length;
              // Click precedence: slider track > code script > portal >
              // ∑ equation state > ⚡ animation trigger > advance
              // (core/triggers.ts).
              const clickAction = resolvePresentationClick(
                obj, page, !!portalTarget, equationCanAdvance,
              );
              const hasHoverTrigger = triggersForEvent(obj, 'hover').length > 0;
              return (
                <ObjectView
                  key={obj.id}
                  object={obj}
                  selected={false}
                  showResize={false}
                  connectSource={false}
                  onPointerDown={noop}
                  onResizePointerDown={noop}
                  portalLabel={portalTarget?.name}
                  pluginActive={
                    obj.type !== 'plugin' ||
                    (enabledPluginIds?.has(obj.properties.pluginId ?? '') ?? false)
                  }
                  onClick={
                    clickAction === 'code'
                      ? (e) => {
                          e.stopPropagation();
                          onRunClickCode?.(obj, frame.pageId);
                        }
                      : clickAction === 'portal' && portalTarget
                        ? (e) => {
                            // Portal: dive into the nested page's first frame.
                            e.stopPropagation();
                            const idx = frames.findIndex((f) => f.pageId === portalTarget.id);
                            if (idx >= 0) go(idx);
                          }
                        : clickAction === 'equation'
                          ? (e) => {
                              // ∑ Next derivation state instead of advancing.
                              e.stopPropagation();
                              advanceEquation(obj.id);
                            }
                          : clickAction === 'trigger'
                          ? (e) => {
                              // ⚡ click trigger plays instead of advancing;
                              // clicking again replays it.
                              e.stopPropagation();
                              fireTriggers(obj, 'click');
                            }
                          : undefined
                  }
                  onPointerEnter={
                    hasHoverTrigger
                      ? (o) => {
                          if (hoveredIds.current.has(o.id)) return;
                          hoveredIds.current.add(o.id);
                          fireTriggers(o, 'hover');
                        }
                      : undefined
                  }
                  onPointerLeave={
                    hasHoverTrigger
                      ? (o) => {
                          hoveredIds.current.delete(o.id);
                        }
                      : undefined
                  }
                  animationStyle={sample ? sampleToStyle(sample, obj.properties.rotation ?? 0) : undefined}
                  drawProgress={sample?.drawProgress}
                  imageEpoch={imageEpoch}
                  pageNameById={pageNameById}
                  interactiveToggles
                  structureReveal={structureReveal}
                  equationStateIndex={equationStateIndex}
                  variables={variables}
                  duplicateSlider={duplicateSliderIds?.has(obj.id)}
                  onSliderValue={
                    onSliderValue
                      ? (o, value) => onSliderValue(frame.pageId, o, value)
                      : undefined
                  }
                  onOpenPage={(pageId) => {
                    const idx = frames.findIndex((f) => f.pageId === pageId);
                    if (idx >= 0) go(idx);
                  }}
                />
              );
            })}
        </div>
        )}
        {logoSettings.visible && (() => {
          const pos = clampLogoPosition(
            logoDragPos?.x ?? logoSettings.x,
            logoDragPos?.y ?? logoSettings.y,
            logoSettings.size,
            stageSize.width,
            stageSize.height,
          );
          return (
            <div
              className="presentation-logo3d"
              data-testid="presentation-logo3d"
              role="button"
              tabIndex={0}
              aria-label="Leklaro 3D logo. Drag to move, double-click to snap to the next corner, scroll or use plus and minus to resize, L to hide."
              title="Drag me anywhere · double-click snaps to a corner · scroll resizes · L hides"
              style={{
                left: `${pos.x * 100}%`,
                top: `${pos.y * 100}%`,
                width: logoSettings.size,
                height: logoSettings.size,
              }}
              onClick={(e) => e.stopPropagation()}
              onWheel={(e) => {
                e.stopPropagation();
                updateLogoSettings({
                  ...logoSettings,
                  size: resizedLogoSize(logoSettings.size, e.deltaY < 0 ? 10 : -10),
                });
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                logoDrag.current = {
                  pointerId: e.pointerId,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startX: pos.x,
                  startY: pos.y,
                  moved: false,
                };
                setLogoDragPos(pos);
              }}
              onPointerMove={(e) => {
                const drag = logoDrag.current;
                if (!drag || drag.pointerId !== e.pointerId) return;
                e.stopPropagation();
                const dx = e.clientX - drag.startClientX;
                const dy = e.clientY - drag.startClientY;
                if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
                setLogoDragPos(
                  clampLogoPosition(
                    drag.startX + dx / Math.max(1, stageSize.width),
                    drag.startY + dy / Math.max(1, stageSize.height),
                    logoSettings.size,
                    stageSize.width,
                    stageSize.height,
                  ),
                );
              }}
              onPointerUp={(e) => {
                const drag = logoDrag.current;
                if (!drag || drag.pointerId !== e.pointerId) return;
                e.stopPropagation();
                logoDrag.current = null;
                if (drag.moved && logoDragPos) {
                  updateLogoSettings({ ...logoSettings, ...logoDragPos });
                  logoLastTapAt.current = 0;
                } else if (!drag.moved) {
                  const now = performance.now();
                  if (now - logoLastTapAt.current < 500) {
                    logoLastTapAt.current = 0;
                    const corner = nextLogoCorner(logoSettings.x, logoSettings.y);
                    updateLogoSettings({
                      ...logoSettings,
                      ...logoCornerPosition(
                        corner,
                        logoSettings.size,
                        stageSize.width,
                        stageSize.height,
                      ),
                    });
                  } else {
                    logoLastTapAt.current = now;
                  }
                }
                setLogoDragPos(null);
              }}
              onPointerCancel={() => {
                logoDrag.current = null;
                setLogoDragPos(null);
              }}
            >
              <Logo3D size={logoSettings.size} spinSeconds={logoSettings.spinSeconds} />
            </div>
          );
        })()}
      </div>

      <div className="presentation-progress" aria-hidden>
        <div
          className="presentation-progress-fill"
          style={{ width: `${((frameIndex + 1) / frames.length) * 100}%` }}
        />
      </div>

      {codeToast && (
        <div
          className={`presentation-code-toast is-${codeToast.level}`}
          role="status"
          onClick={(e) => e.stopPropagation()}
        >
          {codeToast.text}
        </div>
      )}

      <div className="presentation-bar" onClick={(e) => e.stopPropagation()}>
        <div className="presentation-title">
          <span className="muted small">{frame.pagePath}</span>
          <strong>{frame.title}</strong>
          {frame.note && <span className="presentation-note">{frame.note}</span>}
        </div>
        <div className="presentation-controls">
          <button
            className="btn"
            disabled={frameIndex === 0 && !hasSubStepRetreat(subSteps)}
            onClick={prev}
            title="Previous step (←). Unreveals structure items / un-advances equation states first."
          >
            ← Prev
          </button>
          <span className="zoom-label">
            {frameIndex + 1} / {frames.length}
          </span>
          {subSteps.queue.length > 0 &&
            (() => {
              const progress = subStepProgress(subSteps);
              const active = progress.active;
              return (
                <span
                  className="presentation-substeps"
                  data-testid="substep-progress"
                  title="Sub-step progress in this step (structure items / equation states)"
                >
                  {active?.kind === 'equation' ? '∑' : '🎛️'} {active?.title}{' '}
                  {active?.kind === 'equation' ? 'state' : 'items'}{' '}
                  {active ? (subSteps.counts[active.objectId] ?? 0) : 0}/{active?.total}
                  {subSteps.queue.length > 1
                    ? ` · all ${progress.shown}/${progress.total}`
                    : ''}
                </span>
              );
            })()}
          <button
            className="btn"
            disabled={frameIndex >= frames.length - 1 && !hasSubStepAdvance(subSteps)}
            onClick={next}
            title="Next step (→ or Space). Reveals the next structure item / equation state first when one is pending."
          >
            {hasSubStepAdvance(subSteps)
              ? subSteps.queue.find(
                  (e) => (subSteps.counts[e.objectId] ?? 0) < e.total,
                )?.kind === 'equation'
                ? 'Next state →'
                : 'Reveal →'
              : 'Next →'}
          </button>
          <span className="presentation-logo-controls" aria-label="3D logo controls">
            <button
              className="btn"
              aria-pressed={logoSettings.visible}
              data-testid="presentation-logo-toggle"
              onClick={() =>
                updateLogoSettings({ ...logoSettings, visible: !logoSettings.visible })
              }
              title={`${logoSettings.visible ? 'Hide' : 'Show'} the floating 3D Leklaro logo (L). Drag it anywhere while presenting; double-click snaps it to a corner.`}
            >
              ◆ Logo
            </button>
            <button
              className="btn"
              disabled={!logoSettings.visible}
              onClick={() =>
                updateLogoSettings({
                  ...logoSettings,
                  size: resizedLogoSize(logoSettings.size, -12),
                })
              }
              title="Smaller 3D logo (−)"
              aria-label="Smaller 3D logo"
            >
              −
            </button>
            <button
              className="btn"
              disabled={!logoSettings.visible}
              onClick={() =>
                updateLogoSettings({
                  ...logoSettings,
                  size: resizedLogoSize(logoSettings.size, 12),
                })
              }
              title="Bigger 3D logo (+)"
              aria-label="Bigger 3D logo"
            >
              ＋
            </button>
          </span>
          <button className="btn danger" onClick={onExit} title="Exit presentation (Esc)">
            ✕ Exit
          </button>
        </div>
      </div>
    </div>
  );
}
