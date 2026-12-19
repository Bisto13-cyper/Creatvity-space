import { memo, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import type { StudioObject } from '../core/types';
import { API_BASE_URL } from '../core/api';
import { parseAssetRef, resolveImageSrc } from '../core/assets';
import { renderMarkdown } from '../core/markdown';
import { strokePath } from '../core/drawing';
import { triggersOf } from '../core/triggers';
import { normalizeQuiz } from '../core/quiz';
import { StructureView } from './StructureView';
import { EquationView } from './EquationView';
import { normalizeEquation } from '../core/equation';
import { normalizeStructure } from '../core/structures';
import type { RevealProgress } from '../core/structureReveal';
import {
  chartSvgInner,
  formatNumber,
  normalizeChart,
  normalizeSlider,
  sliderFraction,
  snapSliderValue,
  substituteBindings,
} from '../core/liveData';

interface Props {
  object: StudioObject;
  selected: boolean;
  connectSource: boolean;
  /** Show the resize handle (single, unlocked selection only). */
  showResize?: boolean;
  locked?: boolean;
  onPointerDown: (e: PointerEvent, object: StudioObject) => void;
  onResizePointerDown: (e: PointerEvent, object: StudioObject) => void;
  onDoubleClick?: (object: StudioObject) => void;
  /** Toggle a Markdown task checkbox in a note (source line index). */
  onToggleTask?: (object: StudioObject, lineIndex: number) => void;
  /** Live animation transform/opacity (editor preview / presentation). */
  animationStyle?: React.CSSProperties;
  /** 0..1 stroke reveal for draw-on animations (drawing objects). */
  drawProgress?: number;
  /** Extra opacity multiplier (e.g. dimmed in step preview). */
  dimmed?: boolean;
  /** Brief pulse after a search jump. */
  highlighted?: boolean;
  /** Name of the nested page this container portals into, if linked. */
  portalLabel?: string;
  /** For plugin cards: whether its plugin is installed+enabled right now.
   *  Inactive cards stay readable, labeled as such. Default true. */
  pluginActive?: boolean;
  /** Extra click handler (presentation code-trigger objects). */
  onClick?: (e: MouseEvent, object: StudioObject) => void;
  /** Pointer enter/leave (presentation hover animation triggers). */
  onPointerEnter?: (object: StudioObject) => void;
  onPointerLeave?: (object: StudioObject) => void;
  /** Bumped when assets are uploaded/deleted so asset images refetch
   *  (bypassing the immutable HTTP cache) and placeholders appear/clear
   *  immediately instead of on reload. */
  imageEpoch?: number;
  /** Page names by id (structure toggle page-link labels). */
  pageNameById?: Map<string, string>;
  /** Structure toggles expand on title click (presentation). */
  interactiveToggles?: boolean;
  /** Structure toggle page-link Open button. */
  onOpenPage?: (pageId: string) => void;
  /** Structure item step-reveal progress (presentation / editor preview). */
  structureReveal?: RevealProgress;
  /** Project slider variables for {{bindings}} (core/liveData.ts). */
  variables?: Record<string, number>;
  /** Slider drag/keyboard changed its value (editor + presentation).
   *  The slider track captures its own pointer/keyboard events, so
   *  dragging never moves the object or advances the story. */
  onSliderValue?: (object: StudioObject, value: number) => void;
  /** Another slider earlier in page order already defines this name. */
  duplicateSlider?: boolean;
  /** Equation state override (presentation step transform). Absent =
   *  the authored equation.stateIndex (editor). */
  equationStateIndex?: number;
}

/**
 * DOM renderer for one object. Rendering is isolated behind this component so
 * a Konva/canvas renderer can replace it later without touching the model.
 * Memoized: pan/zoom re-renders App every frame, and with hundreds of
 * objects re-rendering each one per frame is the DOM renderer's main cost
 * (see docs/KONVA-EVALUATION.md). Callers must pass stable callbacks.
 */
export const ObjectView = memo(function ObjectView({ object, selected, connectSource, showResize, locked, onPointerDown, onResizePointerDown, onDoubleClick, onToggleTask, animationStyle, drawProgress, dimmed, highlighted, onClick, onPointerEnter, onPointerLeave, portalLabel, pluginActive, imageEpoch = 0, pageNameById, interactiveToggles, onOpenPage, structureReveal, variables, onSliderValue, duplicateSlider, equationStateIndex }: Props) {
  const p = object.properties;
  // Broken-image state, keyed by src so replacing the image retries.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const style: React.CSSProperties = {
    left: object.position.x,
    top: object.position.y,
    width: object.size.width,
    height: object.size.height,
    fontSize: p.fontSize ?? 16,
    color: p.color ?? '#f4f4f8',
    transformOrigin: 'center center',
    // Static rotation at rest; animationStyle (when present) already
    // includes it via sampleToStyle(sample, rotation).
    ...(typeof p.rotation === 'number' && p.rotation !== 0
      ? { transform: `rotate(${p.rotation}deg)` }
      : {}),
    ...animationStyle,
    ...(dimmed ? { opacity: 0.16 } : {}),
  };

  const vars = variables ?? {};
  // {{bindings}} resolve at render; the stored text keeps the template.
  const boundText = substituteBindings(p.text ?? '', vars).text;
  const chartConfig = useMemo(
    () => (object.type === 'chart' ? normalizeChart(p.chart) : null),
    [object.type, p.chart],
  );
  const sliderConfig = useMemo(
    () => (object.type === 'slider' ? normalizeSlider(p.slider) : null),
    [object.type, p.slider],
  );
  const equationConfig = useMemo(
    () => (object.type === 'equation' ? normalizeEquation(p.equation) : null),
    [object.type, p.equation],
  );
  const structureConfig = useMemo(() => {
    if (object.type !== 'structure') return null;
    const config = normalizeStructure(p.structure);
    if (!config) return null;
    // Structure labels/descriptions may carry {{bindings}} too.
    const sub = (t: string | undefined) =>
      t === undefined ? undefined : substituteBindings(t, vars).text;
    return {
      ...config,
      title: sub(config.title) ?? config.title,
      items: config.items.map((item) => ({
        ...item,
        label: sub(item.label) ?? item.label,
        description: sub(item.description),
        children: item.children?.map((c) => sub(c) ?? c),
      })),
      options: config.options
        ? { ...config.options, centerLabel: sub(config.options.centerLabel) }
        : config.options,
    };
    // vars identity is memoized by callers (collectVariables useMemo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [object.type, p.structure, variables]);
  const sliderDrag = useRef<{ pointerId: number } | null>(null);

  let body: React.ReactNode = null;
  if (object.type === 'image') {
    const src = typeof p.src === 'string' ? p.src.trim() : '';
    const alt = (typeof p.alt === 'string' && p.alt) || p.text || '';
    const assetId = parseAssetRef(src);
    if (!src) {
      body = (
        <div className="obj-image-empty">
          🖼️ No image yet — drop one here, paste, or pick from 🖼 Assets
        </div>
      );
    } else if (failedSrc === `${src}@${imageEpoch}`) {
      // Backend offline / asset deleted / URL dead: graceful placeholder
      // that still says what belongs here (alt text + asset id).
      body = (
        <div className="obj-image-empty is-broken" title={src}>
          🖼️ {alt || 'Image unavailable'}
          <span className="obj-image-broken-detail">
            {assetId
              ? `asset ${assetId} — backend offline or asset deleted`
              : 'image failed to load'}
          </span>
        </div>
      );
    } else {
      body = (
        <img
          src={
            resolveImageSrc(src, API_BASE_URL) +
            (assetId && imageEpoch > 0 ? `?v=${imageEpoch}` : '')
          }
          alt={alt}
          draggable={false}
          onError={() => setFailedSrc(`${src}@${imageEpoch}`)}
        />
      );
    }
  } else if (object.type === 'shape') {
    body = (
      <div
        className={`obj-shape ${p.shape === 'circle' ? 'is-circle' : ''}`}
        style={{ background: p.fill ?? '#4f6df5' }}
      >
        <span>{boundText}</span>
      </div>
    );
  } else if (object.type === 'note') {
    // renderMarkdown escapes all source HTML first; only its own generated
    // tags reach the DOM, so dangerouslySetInnerHTML is safe here.
    body = (
      <div
        className="obj-note md"
        style={{ background: p.fill ?? '#f7d774' }}
        dangerouslySetInnerHTML={{ __html: renderMarkdown(boundText) }}
      />
    );
  } else if (object.type === 'drawing') {
    const points = Array.isArray(p.points) ? p.points : [];
    body = (
      <svg
        className="obj-drawing"
        viewBox={`0 0 ${object.size.width} ${object.size.height}`}
        preserveAspectRatio="none"
        width="100%"
        height="100%"
      >
        {/* Fat invisible hit-stroke so thin drawings are easy to click. */}
        <path
          d={strokePath(points)}
          fill="none"
          stroke="transparent"
          strokeWidth={Math.max(14, (p.strokeWidth ?? 3) * 4)}
          strokeLinecap="round"
          strokeLinejoin="round"
          pointerEvents="stroke"
        />
        <path
          d={strokePath(points)}
          fill="none"
          stroke={p.stroke ?? '#ffb020'}
          strokeWidth={p.strokeWidth ?? 3}
          strokeLinecap="round"
          strokeLinejoin="round"
          {...(drawProgress !== undefined
            ? {
                pathLength: 100,
                strokeDasharray: 100,
                strokeDashoffset: 100 * (1 - Math.min(1, Math.max(0, drawProgress))),
              }
            : {})}
        />
      </svg>
    );
  } else if (object.type === 'plugin') {
    // Host-rendered card from data only — plugins never supply DOM/HTML.
    body = (
      <div
        className={`obj-plugin ${pluginActive === false ? 'is-inactive' : ''}`}
        style={{ background: p.fill ?? '#2a2e45' }}
      >
        <div className="obj-plugin-head">
          <span className="obj-plugin-icon">{p.pluginIcon ?? '🧩'}</span>
          <span className="obj-plugin-title">{p.pluginTitle ?? p.pluginType ?? 'Plugin card'}</span>
        </div>
        <div className="obj-plugin-text">{boundText}</div>
        <div className="obj-plugin-foot">
          🧩 {p.pluginId ?? 'unknown'}
          {pluginActive === false ? ' · plugin not enabled' : ''}
        </div>
      </div>
    );
  } else if (object.type === 'chart') {
    body = chartConfig ? (
      <svg
        className="obj-chart"
        viewBox={`0 0 ${object.size.width} ${object.size.height}`}
        preserveAspectRatio="none"
        width="100%"
        height="100%"
        role="img"
        aria-label={`Chart: ${chartConfig.title}`}
        // chartSvgInner escapes every label; colors are validated.
        dangerouslySetInnerHTML={{
          __html: chartSvgInner(chartConfig, vars, object.size.width, object.size.height, {
            color: p.color,
            fill: p.fill,
          }),
        }}
      />
    ) : (
      <div className="obj-image-empty">📊 Chart (invalid config — edit its data in the inspector)</div>
    );
  } else if (object.type === 'slider') {
    const config = sliderConfig;
    if (!config) {
      body = <div className="obj-image-empty">🎚️ Slider (invalid config — edit it in the inspector)</div>;
    } else {
      const fraction = sliderFraction(config);
      const interactive = !!onSliderValue && !locked;
      const valueFromClientX = (track: HTMLElement, clientX: number) => {
        const rect = track.getBoundingClientRect();
        const ratio = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
        return snapSliderValue(
          config,
          config.min + Math.min(1, Math.max(0, ratio)) * (config.max - config.min),
        );
      };
      body = (
        <div
          className={`obj-slider ${duplicateSlider ? 'is-duplicate' : ''}`}
          style={{ background: p.fill ?? 'rgba(255,255,255,0.04)' }}
        >
          <div className="obj-slider-head">
            <span className="obj-slider-label">{config.label}</span>
            <span className="obj-slider-value">
              {formatNumber(config.value)}{config.unit ?? ''}
            </span>
          </div>
          <div
            className="obj-slider-track"
            role="slider"
            tabIndex={interactive ? 0 : -1}
            aria-label={`${config.label} (variable ${config.name})`}
            aria-valuemin={config.min}
            aria-valuemax={config.max}
            aria-valuenow={config.value}
            aria-valuetext={`${formatNumber(config.value)}${config.unit ?? ''}`}
            title={
              duplicateSlider
                ? `⚠ Another slider already defines {{${config.name}}} — bindings use the first one. Rename this variable in the inspector.`
                : `Drag, or focus and use ←/→. Bindings reference {{${config.name}}}.`
            }
            onPointerDown={(e) => {
              // The track owns its pointer: never drag the object
              // (editor) and never advance the story (presentation).
              e.stopPropagation();
              if (!interactive) return;
              e.preventDefault();
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              sliderDrag.current = { pointerId: e.pointerId };
              onSliderValue(object, valueFromClientX(e.currentTarget as HTMLElement, e.clientX));
            }}
            onPointerMove={(e) => {
              if (!interactive || sliderDrag.current?.pointerId !== e.pointerId) return;
              e.stopPropagation();
              onSliderValue(object, valueFromClientX(e.currentTarget as HTMLElement, e.clientX));
            }}
            onPointerUp={(e) => {
              if (sliderDrag.current?.pointerId === e.pointerId) sliderDrag.current = null;
              e.stopPropagation();
            }}
            onPointerCancel={() => { sliderDrag.current = null; }}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e: KeyboardEvent) => {
              if (!interactive) return;
              const page = Math.max(config.step, (config.max - config.min) / 10);
              let next: number | null = null;
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = config.value + config.step;
              else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = config.value - config.step;
              else if (e.key === 'PageUp') next = config.value + page;
              else if (e.key === 'PageDown') next = config.value - page;
              else if (e.key === 'Home') next = config.min;
              else if (e.key === 'End') next = config.max;
              if (next !== null) {
                // Focused slider owns arrows/Home/End: no story advance,
                // no object nudge.
                e.preventDefault();
                e.stopPropagation();
                onSliderValue(object, snapSliderValue(config, next));
              }
            }}
          >
            <div className="obj-slider-fill" style={{ width: `${fraction * 100}%` }} />
            <div className="obj-slider-thumb" style={{ left: `${fraction * 100}%` }} />
          </div>
          <div className="obj-slider-foot">
            <span>{formatNumber(config.min)}</span>
            <span className="obj-slider-var">
              {duplicateSlider ? '⚠ ' : ''}{`{{${config.name}}}`}
            </span>
            <span>{formatNumber(config.max)}</span>
          </div>
        </div>
      );
    }
  } else if (object.type === 'equation') {
    body = equationConfig ? (
      <EquationView
        config={equationConfig}
        stateIndex={equationStateIndex}
        variables={vars}
        color={p.color}
        fill={p.fill}
        label={
          p.text && p.text !== equationConfig.states[0] ? p.text : undefined
        }
      />
    ) : (
      <div className="obj-image-empty">∑ Equation (invalid config — edit its LaTeX in the inspector)</div>
    );
  } else if (object.type === 'structure') {
    const config = structureConfig;
    body = config ? (
      <StructureView
        config={config}
        pageNameById={pageNameById}
        interactiveToggles={interactiveToggles}
        onOpenPage={onOpenPage}
        revealProgress={structureReveal}
      />
    ) : (
      <div className="obj-image-empty">🎨 Structure (invalid config — double-click to rebuild)</div>
    );
  } else if (object.type === 'container') {
    body = (
      <div className={`obj-container ${portalLabel ? 'is-portal' : ''}`} style={{ background: p.fill }}>
        <div className="obj-container-title">{boundText}</div>
        {portalLabel && (
          <div className="obj-portal-label" title={`Portal into “${portalLabel}” — double-click to dive in`}>
            ⤵ {portalLabel}
          </div>
        )}
      </div>
    );
  } else {
    body = <div className="obj-text">{boundText}</div>;
  }

  const isTaskCheckbox = (target: EventTarget | null): HTMLInputElement | null =>
    target instanceof HTMLInputElement && target.dataset.mdLine !== undefined ? target : null;

  const handlePointerDown = (e: PointerEvent) => {
    // Let task checkboxes receive their click instead of starting a drag.
    if (isTaskCheckbox(e.target)) {
      e.stopPropagation();
      return;
    }
    onPointerDown(e, object);
  };

  const handleClick = (e: MouseEvent) => {
    const box = isTaskCheckbox(e.target);
    if (box && onToggleTask && !locked) {
      e.stopPropagation();
      onToggleTask(object, Number(box.dataset.mdLine));
      return;
    }
    onClick?.(e, object);
  };

  const hasCode = typeof p.code === 'string' && p.code.trim().length > 0;
  const quiz = normalizeQuiz(p.quiz);
  const clickTrigger = hasCode && p.codeTrigger === 'click';
  const animTriggers = triggersOf(object);
  const hasAnimTrigger = animTriggers.length > 0;
  const triggerEvents = [...new Set(animTriggers.map((t) => t.event))];
  const triggerTitle = hasAnimTrigger
    ? `⚡ ${animTriggers.length} animation trigger${animTriggers.length === 1 ? '' : 's'} (${triggerEvents.join(', ')}) — fires in presentation; edit in the inspector`
    : undefined;

  return (
    <div
      className={`obj obj-${object.type} ${selected ? 'is-selected' : ''} ${connectSource ? 'is-connect-source' : ''} ${locked ? 'is-locked' : ''} ${highlighted ? 'is-search-highlight' : ''} ${clickTrigger ? 'has-code-trigger' : ''} ${hasAnimTrigger ? 'has-anim-trigger' : ''} ${triggerEvents.includes('click') ? 'has-click-anim-trigger' : ''} ${triggerEvents.includes('hover') ? 'has-hover-anim-trigger' : ''}`}
      style={style}
      onPointerDown={handlePointerDown}
      onPointerEnter={onPointerEnter ? () => onPointerEnter(object) : undefined}
      onPointerLeave={onPointerLeave ? () => onPointerLeave(object) : undefined}
      title={triggerTitle}
      onClick={handleClick}
      onDoubleClick={() => onDoubleClick?.(object)}
      data-object-id={object.id}
    >
      {body}
      {hasAnimTrigger && (
        <span className="obj-trigger-badge" title={triggerTitle}>
          ⚡{animTriggers.length}
        </span>
      )}
      {quiz && (
        <span
          className="obj-quiz-badge"
          title={`🎓 Quiz card (${quiz.kind}) — study it via 🎓 Quiz in the toolbar; edit in the inspector`}
        >
          🎓
        </span>
      )}
      {hasCode && (
        <span
          className="obj-code-badge"
          title={`Has a script (${p.codeTrigger ?? 'manual'} trigger) — open </> Code to edit`}
        >
          {'</>'}
        </span>
      )}
      {(showResize ?? selected) && (
        <div
          className="obj-resize-handle"
          title="Drag to resize"
          onPointerDown={(e) => onResizePointerDown(e, object)}
        />
      )}
    </div>
  );
});
