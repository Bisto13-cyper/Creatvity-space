import { useState, type MouseEvent, type PointerEvent } from 'react';
import type { StructureConfig, StructureItem } from '../core/types';
import {
  STRUCTURE_META,
  cyclePositions,
  funnelWidths,
  pyramidWidths,
  vennCircles,
} from '../core/structures';
import { renderMarkdown } from '../core/markdown';
import {
  arrowUnit,
  childUnit,
  itemUnit,
  labelUnit,
  revealOf,
  type RevealProgress,
} from '../core/structureReveal';

interface Props {
  config: StructureConfig;
  /** Page names by id, for toggle page-link labels. */
  pageNameById?: Map<string, string>;
  /**
   * Toggles expand on title click (presentation + builder preview).
   * In the editor only the chevron button expands, so title bars still
   * select/drag the object.
   */
  interactiveToggles?: boolean;
  /** Toggle page-link Open button. */
  onOpenPage?: (pageId: string) => void;
  /** Builder preview: no pointer interaction with the canvas beneath. */
  preview?: boolean;
  /**
   * Item step-reveal progress by unit key (core/structureReveal.ts).
   * Absent = everything fully shown (editor/export). Whole-object
   * animation transforms compose on the wrapper, outside this view.
   */
  revealProgress?: RevealProgress;
}

const colorOf = (it: StructureItem, fallback = '#4f6df5') => it.color ?? fallback;

function ItemText({ item, small }: { item: StructureItem; small?: boolean }) {
  return (
    <>
      <div className="structure-item-label">
        {item.icon ? <span className="structure-item-icon">{item.icon}</span> : null}
        {item.label}
      </div>
      {item.description && !small ? (
        <div className="structure-item-desc">{item.description}</div>
      ) : null}
    </>
  );
}

function ChildrenList({
  item,
  revealStyle,
}: {
  item: StructureItem;
  revealStyle?: (unit: string) => React.CSSProperties;
}) {
  if (!item.children?.length) return null;
  return (
    <ul className="structure-children">
      {item.children.map((c, i) => (
        <li key={i} data-reveal-unit={childUnit(item.id, i)} style={revealStyle?.(childUnit(item.id, i))}>
          {c}
        </li>
      ))}
    </ul>
  );
}

/**
 * Host renderer for structure objects (Customization builder). One object,
 * one composite diagram — data only, no user DOM. Sizing is container-
 * relative (cqw units in CSS) so the diagram scales with the object box.
 */
export function StructureView({
  config,
  pageNameById,
  interactiveToggles,
  onOpenPage,
  preview,
  revealProgress,
}: Props) {
  const [openToggles, setOpenToggles] = useState<Set<string>>(
    () => new Set(config.items[0] ? [config.items[0].id] : []),
  );
  const { kind, items, options } = config;
  const accent = options?.accent ?? '#7c5cff';
  const showTitle = options?.showTitle !== false && config.title.trim().length > 0;
  const revealEffect = revealOf(config).effect;
  /**
   * Style for one reveal unit. Uses the standalone `scale`/`translate`
   * CSS properties so it composes with the transform-based centering
   * several kinds rely on (nodes, milestones, VS badge…).
   */
  const revealStyle = (unit: string): React.CSSProperties => {
    if (!revealProgress) return {};
    const p = revealProgress.get(unit) ?? 1;
    if (p >= 1) return {};
    const base: React.CSSProperties = {
      opacity: p,
      visibility: p <= 0 ? 'hidden' : 'visible',
      pointerEvents: 'none',
    };
    if (revealEffect === 'pop') {
      return { ...base, scale: `${0.55 + 0.45 * p}` };
    }
    if (revealEffect === 'slide') {
      return { ...base, translate: `0 ${(1 - p) * 16}px` };
    }
    if (revealEffect === 'draw') {
      return { ...base, clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` };
    }
    return base;
  };
  const revealAttrs = (unit: string) => ({ 'data-reveal-unit': unit });

  const toggleOpen = (id: string) =>
    setOpenToggles((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  let body: React.ReactNode = null;

  if (kind === 'cycle' || kind === 'radial') {
    const positions = cyclePositions(items.length, 50, 50, kind === 'cycle' ? 36 : 37);
    body = (
      <div className={`structure-stage structure-${kind}`}>
        <svg className="structure-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <marker id={`arr-${kind}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={accent} />
            </marker>
          </defs>
          {kind === 'cycle' &&
            positions.map((pos, i) => {
              const next = positions[(i + 1) % positions.length];
              const r = 36;
              const a0 = pos.angle + 0.42;
              const a1 = next.angle - 0.42 + (i === positions.length - 1 ? Math.PI * 2 : 0);
              const x0 = 50 + Math.cos(a0) * r;
              const y0 = 50 + Math.sin(a0) * r;
              const x1 = 50 + Math.cos(a1) * r;
              const y1 = 50 + Math.sin(a1) * r;
              return (
                <path
                  key={i}
                  {...revealAttrs(arrowUnit(i))}
                  d={`M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`}
                  fill="none"
                  stroke={accent}
                  strokeWidth={0.9}
                  markerEnd={`url(#arr-${kind})`}
                  opacity={0.85 * (revealProgress?.get(arrowUnit(i)) ?? 1)}
                  pathLength={100}
                  strokeDasharray={
                    revealEffect === 'draw' && revealProgress
                      ? `${(revealProgress.get(arrowUnit(i)) ?? 1) * 100} 100`
                      : undefined
                  }
                />
              );
            })}
          {kind === 'radial' &&
            positions.map((pos, i) => (
              <line
                key={i}
                {...revealAttrs(arrowUnit(i))}
                x1={50}
                y1={50}
                x2={pos.x}
                y2={pos.y}
                stroke={colorOf(items[i], accent)}
                strokeWidth={0.8}
                opacity={0.75 * (revealProgress?.get(arrowUnit(i)) ?? 1)}
                pathLength={100}
                strokeDasharray={
                  revealEffect === 'draw' && revealProgress
                    ? `${(revealProgress.get(arrowUnit(i)) ?? 1) * 100} 100`
                    : undefined
                }
              />
            ))}
        </svg>
        <div
          className="structure-center"
          {...revealAttrs('center')}
          style={{ background: accent, ...revealStyle('center') }}
          title={options?.centerLabel ?? config.title}
        >
          {options?.centerLabel ?? config.title}
        </div>
        {items.map((it, i) => (
          <div
            key={it.id}
            className="structure-node"
            {...revealAttrs(itemUnit(it.id))}
            style={{
              left: `${positions[i].x}%`,
              top: `${positions[i].y}%`,
              background: colorOf(it),
              ...revealStyle(itemUnit(it.id)),
            }}
          >
            <ItemText item={it} small={kind === 'cycle'} />
            {kind === 'radial' && it.children?.length ? (
              <div className="structure-node-children">
                {it.children.map((c, j) => (
                  <span
                    key={j}
                    {...revealAttrs(childUnit(it.id, j))}
                    style={revealStyle(childUnit(it.id, j))}
                  >
                    {c}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    );
  } else if (kind === 'flow') {
    const vertical = options?.direction === 'vertical';
    const chevron = options?.variant === 'chevron';
    body = (
      <div className={`structure-flow ${vertical ? 'is-vertical' : ''} ${chevron ? 'is-chevron' : ''}`}>
        {items.map((it, i) => (
          <div key={it.id} className="structure-flow-step-wrap">
            <div
              className="structure-flow-step"
              {...revealAttrs(itemUnit(it.id))}
              style={{ background: colorOf(it), ...revealStyle(itemUnit(it.id)) }}
            >
              <span className="structure-step-num">{i + 1}</span>
              <ItemText item={it} />
            </div>
            {i < items.length - 1 && !chevron ? (
              <div
                className="structure-flow-arrow"
                {...revealAttrs(arrowUnit(i))}
                style={{ color: accent, ...revealStyle(arrowUnit(i)) }}
                aria-hidden
              >
                {vertical ? '↓' : '→'}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    );
  } else if (kind === 'pyramid' || kind === 'funnel') {
    const widths =
      kind === 'pyramid'
        ? pyramidWidths(items.length, 100, options?.variant === 'inverted')
        : funnelWidths(items.length, 100);
    body = (
      <div className={`structure-stack structure-${kind}`}>
        {items.map((it, i) => {
          const w = widths[i];
          const nextW = widths[i + 1] ?? w * 0.92;
          const inset = kind === 'funnel' ? (100 - nextW) / 2 : Math.max(0, (w - (widths[i - 1] ?? w * 0.8)) / 2);
          const left = (100 - w) / 2;
          const clip =
            kind === 'funnel'
              ? `polygon(0 0, 100% 0, calc(100% - ${((100 - nextW) / 2 / w) * 100}%) 100%, ${(((100 - nextW) / 2) / w) * 100}% 100%)`
              : `polygon(${Math.min(46, (inset / w) * 100)}% 0, ${100 - Math.min(46, (inset / w) * 100)}% 0, 100% 100%, 0 100%)`;
          void left;
          return (
            <div
              key={it.id}
              className="structure-layer"
              {...revealAttrs(itemUnit(it.id))}
              style={{
                width: `${w}%`,
                background: colorOf(it),
                clipPath: clip,
                ...revealStyle(itemUnit(it.id)),
                // Draw effect clips left→right; keep the layer's own
                // trapezoid clip when fully revealed or another effect.
                ...(revealEffect === 'draw' &&
                revealProgress &&
                (revealProgress.get(itemUnit(it.id)) ?? 1) < 1
                  ? { clipPath: `inset(0 ${(1 - (revealProgress.get(itemUnit(it.id)) ?? 1)) * 100}% 0 0)` }
                  : {}),
              }}
            >
              <ItemText item={it} />
            </div>
          );
        })}
      </div>
    );
  } else if (kind === 'nested') {
    const renderLayer = (index: number): React.ReactNode => {
      const it = items[index];
      if (!it) return null;
      return (
        <div
          className="structure-nested-layer"
          {...revealAttrs(itemUnit(it.id))}
          style={{
            background: `${colorOf(it)}2e`,
            borderColor: colorOf(it),
            ...revealStyle(itemUnit(it.id)),
          }}
        >
          <div className="structure-nested-label" style={{ color: colorOf(it) }}>
            {it.icon ? `${it.icon} ` : ''}
            {it.label}
            {it.description ? <span> — {it.description}</span> : null}
          </div>
          {renderLayer(index + 1)}
        </div>
      );
    };
    body = <div className="structure-nested">{renderLayer(0)}</div>;
  } else if (kind === 'comparison' || kind === 'kanban' || kind === 'matrix') {
    body = (
      <div className={`structure-columns structure-${kind}`}>
        {items.map((it) => (
          <div
            key={it.id}
            className="structure-column"
            {...revealAttrs(itemUnit(it.id))}
            style={revealStyle(itemUnit(it.id))}
          >
            <div className="structure-column-head" style={{ background: colorOf(it) }}>
              {it.icon ? `${it.icon} ` : ''}
              {it.label}
              {kind === 'kanban' && it.children ? (
                <span className="structure-count">{it.children.length}</span>
              ) : null}
            </div>
            <div className="structure-column-body">
              {it.description ? <div className="structure-item-desc">{it.description}</div> : null}
              {kind === 'kanban' ? (
                (it.children ?? []).map((c, j) => (
                  <div
                    key={j}
                    className="structure-card"
                    {...revealAttrs(childUnit(it.id, j))}
                    style={revealStyle(childUnit(it.id, j))}
                  >
                    {c}
                  </div>
                ))
              ) : (
                <ChildrenList item={it} revealStyle={revealStyle} />
              )}
            </div>
          </div>
        ))}
        {kind === 'comparison' && items.length === 2 ? (
          <div
            className="structure-vs"
            {...revealAttrs('vs')}
            style={{ background: accent, ...revealStyle('vs') }}
          >
            VS
          </div>
        ) : null}
      </div>
    );
  } else if (kind === 'toggles') {
    body = (
      <div className="structure-toggles">
        {items.map((it) => {
          const open = openToggles.has(it.id);
          const pageName = it.pageId ? pageNameById?.get(it.pageId) : undefined;
          const onTitleClick = (e: MouseEvent) => {
            if (!interactiveToggles && !preview) return;
            e.stopPropagation();
            toggleOpen(it.id);
          };
          const onChevron = (e: MouseEvent | PointerEvent) => {
            e.stopPropagation();
            toggleOpen(it.id);
          };
          return (
            <div
              key={it.id}
              className={`structure-toggle ${open ? 'is-open' : ''}`}
              {...revealAttrs(itemUnit(it.id))}
              style={revealStyle(itemUnit(it.id))}
            >
              <div
                className="structure-toggle-head"
                style={{ borderLeftColor: colorOf(it) }}
                onClick={onTitleClick}
                role={interactiveToggles || preview ? 'button' : undefined}
                aria-expanded={open}
                title={
                  interactiveToggles || preview
                    ? `${open ? 'Collapse' : 'Expand'} “${it.label}”`
                    : 'Click the chevron to expand; double-click the object to edit'
                }
              >
                <span className="structure-toggle-label">
                  {it.icon ? `${it.icon} ` : ''}
                  {it.label}
                </span>
                <span className="structure-toggle-kind">
                  {it.contentType === 'page'
                    ? '⤵ page'
                    : it.contentType === 'workflow'
                      ? '➡️ workflow'
                      : it.contentType === 'markdown'
                        ? '📝 markdown'
                        : '💡 explanation'}
                </span>
                <button
                  type="button"
                  className="structure-toggle-chevron"
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${it.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={onChevron}
                >
                  {open ? '▾' : '▸'}
                </button>
              </div>
              <div className="structure-toggle-body-wrap">
                <div className="structure-toggle-body">
                  {it.contentType === 'markdown' ? (
                    <div
                      className="md structure-toggle-md"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(it.content ?? '') }}
                    />
                  ) : it.contentType === 'workflow' ? (
                    <div className="structure-workflow">
                      {(it.steps ?? []).map((s, j) => (
                        <span key={j} className="structure-workflow-step-wrap">
                          <span className="structure-workflow-step" style={{ background: colorOf(it) }}>
                            {j + 1}. {s}
                          </span>
                          {j < (it.steps?.length ?? 0) - 1 ? (
                            <span className="structure-flow-arrow" style={{ color: accent }}>→</span>
                          ) : null}
                        </span>
                      ))}
                      {it.content ? <p>{it.content}</p> : null}
                    </div>
                  ) : it.contentType === 'page' ? (
                    <div className="structure-toggle-page">
                      {it.content ? <p>{it.content}</p> : null}
                      <button
                        type="button"
                        className="structure-open-page"
                        style={{ background: colorOf(it) }}
                        disabled={!it.pageId || !pageName}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (it.pageId) onOpenPage?.(it.pageId);
                        }}
                      >
                        ⤵ Open {pageName ?? 'linked page'}
                      </button>
                      {!pageName ? (
                        <span className="structure-toggle-missing">
                          (page link missing — edit the structure to relink)
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <p className="structure-toggle-text">{it.content || it.description || ''}</p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
  } else if (kind === 'timeline') {
    const vertical = options?.direction === 'vertical';
    body = (
      <div className={`structure-timeline ${vertical ? 'is-vertical' : ''}`}>
        <div
          className="structure-timeline-line"
          {...revealAttrs('line')}
          style={{ background: accent, ...revealStyle('line') }}
        />
        {items.map((it, i) => (
          <div
            key={it.id}
            className={`structure-milestone ${i % 2 ? 'is-alt' : ''}`}
            {...revealAttrs(itemUnit(it.id))}
            style={{
              ...(vertical
                ? { top: `${((i + 0.5) / items.length) * 100}%` }
                : { left: `${((i + 0.5) / items.length) * 100}%` }),
              ...revealStyle(itemUnit(it.id)),
            }}
          >
            <div className="structure-milestone-dot" style={{ background: colorOf(it) }} />
            <div className="structure-milestone-card" style={{ borderTopColor: colorOf(it) }}>
              <ItemText item={it} />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (kind === 'venn') {
    const circles = vennCircles(items.length, 100, 100);
    body = (
      <div className="structure-stage structure-venn">
        <svg className="structure-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {circles.map((c, i) => (
            <circle
              key={i}
              {...revealAttrs(itemUnit(items[i].id))}
              cx={c.cx}
              cy={c.cy}
              r={c.r}
              fill={colorOf(items[i])}
              fillOpacity={0.38 * (revealProgress?.get(itemUnit(items[i].id)) ?? 1)}
              stroke={colorOf(items[i])}
              strokeOpacity={revealProgress?.get(itemUnit(items[i].id)) ?? 1}
              strokeWidth={0.7}
            />
          ))}
        </svg>
        {items.map((it, i) => (
          <div
            key={it.id}
            className="structure-venn-label"
            {...revealAttrs(labelUnit(it.id))}
            style={{
              left: `${circles[i].cx}%`,
              top: `${circles[i].cy}%`,
              ...revealStyle(labelUnit(it.id)),
            }}
          >
            <div className="structure-item-label">
              {it.icon ? `${it.icon} ` : ''}
              {it.label}
            </div>
            {(it.children ?? []).map((c, j) => (
              <div
                key={j}
                className="structure-venn-trait"
                {...revealAttrs(childUnit(it.id, j))}
                style={revealStyle(childUnit(it.id, j))}
              >
                {c}
              </div>
            ))}
          </div>
        ))}
        <div
          className="structure-venn-overlap"
          {...revealAttrs('overlap')}
          style={{ color: accent, ...revealStyle('overlap') }}
        >
          ∩ shared
        </div>
      </div>
    );
  } else if (kind === 'staircase') {
    const descending = options?.variant === 'down';
    body = (
      <div className="structure-staircase">
        {items.map((it, i) => {
          const level = descending ? items.length - i : i + 1;
          const h = 34 + (level / items.length) * 66;
          return (
            <div key={it.id} className="structure-stair-wrap">
              <div
                className="structure-stair"
                {...revealAttrs(itemUnit(it.id))}
                style={{
                  height: `${h}%`,
                  background: colorOf(it),
                  ...revealStyle(itemUnit(it.id)),
                }}
              >
                <ItemText item={it} />
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={`obj-structure structure-kind-${kind} ${preview ? 'is-preview' : ''}`}
      data-structure-kind={kind}
      title={`${STRUCTURE_META[kind].label} structure — double-click to edit in Customization`}
    >
      {showTitle ? (
        <div className="structure-title" {...revealAttrs('title')} style={revealStyle('title')}>
          {config.title}
        </div>
      ) : null}
      <div className="structure-body">{body}</div>
    </div>
  );
}
