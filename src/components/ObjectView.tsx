import { memo, useMemo, useState, type MouseEvent, type PointerEvent } from 'react';
import type { StudioObject } from '../core/types';
import { API_BASE_URL } from '../core/api';
import { parseAssetRef, resolveImageSrc } from '../core/assets';
import { renderMarkdown } from '../core/markdown';
import { strokePath } from '../core/drawing';
import { triggersOf } from '../core/triggers';
import { normalizeQuiz } from '../core/quiz';
import { StructureView } from './StructureView';
import { normalizeStructure } from '../core/structures';
import type { RevealProgress } from '../core/structureReveal';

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
}

/**
 * DOM renderer for one object. Rendering is isolated behind this component so
 * a Konva/canvas renderer can replace it later without touching the model.
 * Memoized: pan/zoom re-renders App every frame, and with hundreds of
 * objects re-rendering each one per frame is the DOM renderer's main cost
 * (see docs/KONVA-EVALUATION.md). Callers must pass stable callbacks.
 */
export const ObjectView = memo(function ObjectView({ object, selected, connectSource, showResize, locked, onPointerDown, onResizePointerDown, onDoubleClick, onToggleTask, animationStyle, drawProgress, dimmed, highlighted, onClick, onPointerEnter, onPointerLeave, portalLabel, pluginActive, imageEpoch = 0, pageNameById, interactiveToggles, onOpenPage, structureReveal }: Props) {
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
        <span>{p.text}</span>
      </div>
    );
  } else if (object.type === 'note') {
    // renderMarkdown escapes all source HTML first; only its own generated
    // tags reach the DOM, so dangerouslySetInnerHTML is safe here.
    body = (
      <div
        className="obj-note md"
        style={{ background: p.fill ?? '#f7d774' }}
        dangerouslySetInnerHTML={{ __html: renderMarkdown(p.text ?? '') }}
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
        <div className="obj-plugin-text">{p.text}</div>
        <div className="obj-plugin-foot">
          🧩 {p.pluginId ?? 'unknown'}
          {pluginActive === false ? ' · plugin not enabled' : ''}
        </div>
      </div>
    );
  } else if (object.type === 'structure') {
    const config = useMemo(() => normalizeStructure(p.structure), [p.structure]);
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
        <div className="obj-container-title">{p.text}</div>
        {portalLabel && (
          <div className="obj-portal-label" title={`Portal into “${portalLabel}” — double-click to dive in`}>
            ⤵ {portalLabel}
          </div>
        )}
      </div>
    );
  } else {
    body = <div className="obj-text">{p.text}</div>;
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
