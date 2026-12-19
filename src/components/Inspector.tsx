import { useState } from 'react';
import type {
  AnimationDirection,
  AnimationPreset,
  AnimationTrigger,
  TriggerEvent,
  Connection,
  EasingName,
  Page,
  PageBackground,
  QuizConfig,
  QuizKind,
  StudioObject,
} from '../core/types';
import { normalizeQuiz } from '../core/quiz';
import { ANIMATION_PRESETS, EASING_NAMES, defaultAnimation, keyframeCount, presetToKeyframes } from '../core/animation';
import {
  MAX_TRIGGERS_PER_OBJECT,
  TRIGGER_EVENTS,
  describeTrigger,
  makeTriggerId,
  resolveTriggerMotion,
  triggersOf,
} from '../core/triggers';
import { ancestorsOf, depthFirstPages, pageDepth, pagePathLabel } from '../core/pages';
import type { Project } from '../core/types';
import { IMAGE_FILE_ACCEPT, parseAssetRef } from '../core/assets';
import { markdownPreview } from '../core/markdown';
import { CodeEditor } from './CodeEditor';
import {
  flipKeyframesHorizontal,
  flipKeyframesVertical,
  reverseKeyframes,
  type AnimationLibraryEntry,
} from '../core/animationLibrary';
import type { AnimationClipboardApi } from '../core/useAnimationLibrary';
import { AnimationLibraryMenu } from './AnimationLibraryMenu';
import { CollapsibleSection } from './CollapsibleSection';
import { PageSettings } from './PageSettings';
import { STRUCTURE_META, normalizeStructure } from '../core/structures';
import { MAX_STAGGER_MS, revealOf } from '../core/structureReveal';
import {
  CHART_KINDS,
  MAX_CHART_ROWS,
  chartRowsToCsv,
  collectVariables,
  evaluateExpression,
  formatNumber,
  normalizeChart,
  normalizeSlider,
  parseChartCsv,
  sliderConfigError,
  substituteBindings,
} from '../core/liveData';
import type { ChartConfig, ChartRow, EquationConfig, SliderConfig } from '../core/types';
import {
  EQUATION_ALIGNS,
  EQUATION_SYMBOLS,
  MAX_EQUATION_LATEX,
  MAX_EQUATION_STATES,
  dangerousLatexCommands,
  equationConfigError,
  normalizeEquation,
  quadraticEquation,
} from '../core/equation';
import { EquationView } from './EquationView';
import type { StructureReveal } from '../core/types';

interface Props {
  /** Currently selected objects (0, 1, or many). */
  objects: StudioObject[];
  page: Page;
  /** Whole project, for the portal link selector (nested pages). */
  project: Project;
  /** Link/unlink a container portal to a page (null = unlink). */
  onLinkPortal: (object: StudioObject, targetPageId: string | null) => void;
  /** Create a nested page inside the current page and link this container. */
  onCreateNestedPortal: (object: StudioObject) => void;
  /** Navigate into a page (portal Open button). */
  onOpenPage: (pageId: string) => void;
  connecting: boolean;
  onChange: (object: StudioObject, coalesceKey?: string) => void;
  onDelete: (ids: string[]) => void;
  onDuplicate: (ids: string[]) => void;
  onReorder: (id: string, dir: 1 | -1) => void;
  onStartConnect: (id: string) => void;
  onDeleteConnection: (id: string) => void;
  onRenameConnection: (id: string, label: string) => void;
  onGroup: () => void;
  onUngroup: () => void;
  onAlign: (axis: 'left' | 'top') => void;
  onDistributeHorizontal: () => void;
  onToggleVisible: (id: string) => void;
  onToggleLocked: (id: string) => void;
  /** Play this object's animation on the canvas (editor preview). */
  onPreviewAnimation: (object: StudioObject) => void;
  /** Open the keyframe timeline drawer on this object. */
  onOpenTimeline: (object: StudioObject) => void;
  /** Test-fire one ⚡ animation trigger on the canvas. */
  onTestTrigger: (object: StudioObject, trigger: AnimationTrigger) => void;
  /** Open the Code Studio on this object. */
  onEditCode: (object: StudioObject) => void;
  /** Open the 🎨 Customization builder on this structure object. */
  onEditStructure: (object: StudioObject) => void;
  /** Preview this structure's item step-reveal on the canvas. */
  onPreviewStructureReveal: (object: StudioObject) => void;
  /** 💥 Explode this structure into native editable objects. */
  onExplodeStructure: (object: StudioObject) => void;
  /** 🎨 Implode: open the builder to convert these objects to a structure. */
  onConvertToStructure: (ids: string[]) => void;
  /** ↩ Exact restore of an exploded structure. */
  onRestoreStructure: (ids: string[]) => void;
  /** Selection carries an exploded-structure snapshot. */
  hasExplodedSnapshot: boolean;
  /** Run this object's script in the sandbox now. */
  onRunCode: (object: StudioObject) => void;
  codeRunning: boolean;
  /** Replace this image by uploading a file (becomes an asset: reference). */
  onReplaceImageUpload: (object: StudioObject, file: File) => void;
  /** Replace this image by picking from the asset library. */
  onPickAssetForImage: (object: StudioObject) => void;
  /** Animation clipboard + named library (App-level shared state). */
  animLib: AnimationClipboardApi;
  onPasteAnimation: (targets: StudioObject[], staggerStepMs: number) => void;
  onApplyLibraryAnimation: (
    entry: AnimationLibraryEntry,
    targets: StudioObject[],
    staggerStepMs: number,
  ) => void;
  /** Several object edits as one undo step. */
  onChangeMany: (objects: StudioObject[], coalesceKey?: string) => void;
  /** Page settings (nothing selected): rename, background, folder. */
  onRenamePage: (pageId: string, name: string) => void;
  onBackgroundChange: (background: PageBackground | undefined, coalesceKey?: string) => void;
  onMovePageToGroup: (pageId: string, groupId: string | null) => void;
}

function labelFor(page: Page, id: string): string {
  const o = page.objects.find((x) => x.id === id);
  if (!o) return '(deleted)';
  if (o.type === 'drawing') return 'Drawing';
  if (o.type === 'plugin') {
    const raw = (o.properties.text ?? '').split('\n')[0].slice(0, 24);
    return raw || o.properties.pluginTitle || 'Plugin card';
  }
  const raw = o.properties.text || (o.type === 'image' ? o.properties.alt ?? '' : '');
  const text = o.type === 'note' ? markdownPreview(raw, 24) : raw.split('\n')[0].slice(0, 24);
  return text || o.type;
}

export function Inspector(p: Props) {
  const [pasteStagger, setPasteStagger] = useState(150);
  /** CSV paste draft for the chart editor, keyed by object id. */
  const [csvDraft, setCsvDraft] = useState<{ id: string; text: string } | null>(null);
  const [csvNote, setCsvNote] = useState<string | null>(null);
  const o = p.objects.length === 1 ? p.objects[0] : null;
  if (p.objects.length > 1) {
    const ids = p.objects.map((x) => x.id);
    const groupIds = new Set(p.objects.map((x) => x.groupId).filter(Boolean));
    const allSameGroup = groupIds.size === 1 && p.objects.every((x) => x.groupId);
    return (
      <aside className="inspector">
        <CollapsibleSection id="inspector.selection" title={`${p.objects.length} objects selected`}>
        <p className="muted small">
          {p.objects.map((x) => labelFor(p.page, x.id)).join(' · ')}
        </p>
        <div className="btn-row">
          {allSameGroup ? (
            <button className="btn" onClick={p.onUngroup} title="Ungroup (Ctrl+Shift+G)">Ungroup</button>
          ) : (
            <button className="btn" onClick={p.onGroup} title="Group (Ctrl+G)">⧉ Group</button>
          )}
          {groupIds.size > 0 && !allSameGroup && (
            <button className="btn" onClick={p.onUngroup} title="Ungroup (Ctrl+Shift+G)">Ungroup</button>
          )}
          <button className="btn" onClick={() => p.onDuplicate(ids)}>Duplicate all</button>
          <button className="btn danger" onClick={() => p.onDelete(ids)}>Delete all</button>
        </div>
        <div className="btn-row">
          <button
            className="btn"
            onClick={() => p.onConvertToStructure(ids)}
            title="Open the Structure Builder prefilled from this selection; Done replaces it with one structure object"
          >
            🎨 Convert to structure…
          </button>
          {p.hasExplodedSnapshot && (
            <button
              className="btn"
              onClick={() => p.onRestoreStructure(ids)}
              title="This group came from exploding a structure — restore the exact original config and bounds"
            >
              ↩ Restore original structure
            </button>
          )}
        </div>
        </CollapsibleSection>
        <CollapsibleSection id="inspector.align" title="Align">
        <div className="btn-row">
          <button className="btn" onClick={() => p.onAlign('left')}>Align left</button>
          <button className="btn" onClick={() => p.onAlign('top')}>Align top</button>
          <button
            className="btn"
            disabled={p.objects.length < 3}
            onClick={p.onDistributeHorizontal}
            title="Evenly space 3+ objects horizontally"
          >
            Distribute ↔
          </button>
        </div>
        </CollapsibleSection>
        <CollapsibleSection id="inspector.animation" title="🎬 Animation">
        <div className="btn-row">
          <button
            className="btn"
            onClick={() => p.onPasteAnimation(p.objects, pasteStagger)}
            title="Paste the copied animation onto all selected objects, each delayed a stagger step more than the previous (Ctrl/Cmd+Shift+V pastes without stagger)"
          >
            ⎘ Paste animation ×{p.objects.length}
          </button>
          <AnimationLibraryMenu
            library={p.animLib.library}
            applyHint={`Apply replaces the animation of all ${p.objects.length} selected objects, staggered +${pasteStagger}ms each.`}
            onApply={(entry) => p.onApplyLibraryAnimation(entry, p.objects, pasteStagger)}
            onRename={p.animLib.renameLibraryEntry}
            onDelete={p.animLib.deleteLibraryEntry}
            onExport={p.animLib.exportLibrary}
            onImport={(file) => void p.animLib.importLibraryFile(file)}
          />
        </div>
        <label className="field-label">Paste stagger · {pasteStagger}ms per object</label>
        <input
          type="range" className="anim-range" min={0} max={1000} step={25}
          value={pasteStagger}
          onChange={(e) => setPasteStagger(Number(e.target.value))}
        />
        <p className="muted small">
          Drag any selected object to move them together. Shift/Ctrl/Cmd+click
          toggles selection; Shift+drag on empty canvas marquees.
        </p>
        </CollapsibleSection>
      </aside>
    );
  }
  if (!o) {
    // Nothing selected: page settings (name, folder, designed background).
    return (
      <aside className="inspector">
        <PageSettings
          page={p.page}
          project={p.project}
          onRenamePage={p.onRenamePage}
          onBackgroundChange={p.onBackgroundChange}
          onMoveToGroup={p.onMovePageToGroup}
        />
      </aside>
    );
  }

  const set = (patch: Partial<StudioObject>, key?: string) =>
    p.onChange({ ...o, ...patch }, key ?? `obj-${o.id}`);
  const setProp = (patch: Record<string, unknown>, key?: string) =>
    set({ properties: { ...o.properties, ...patch } }, key);

  const myConnections: Connection[] = p.page.connections.filter(
    (c) => c.fromId === o.id || c.toId === o.id,
  );

  return (
    <aside className="inspector">
      <div className="inspector-object-head">
        <span>{o.type}{o.groupId ? ' · grouped' : ''}{o.locked ? ' · 🔒 locked' : ''}</span>
        <span className="muted small inspector-object-id">{o.id}</span>
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => p.onToggleVisible(o.id)}>
          {o.visible === false ? '👁 Show' : '🚫 Hide'}
        </button>
        <button className="btn" onClick={() => p.onToggleLocked(o.id)}>
          {o.locked ? '🔓 Unlock' : '🔒 Lock'}
        </button>
        {o.groupId && (
          <button className="btn" onClick={p.onUngroup} title="Ungroup (Ctrl+Shift+G)">Ungroup</button>
        )}
      </div>
      <CollapsibleSection id="inspector.properties" title="Properties">
      <fieldset className="inspector-fields" disabled={o.locked === true}>
      {o.type !== 'image' && o.type !== 'drawing' && o.type !== 'chart' && o.type !== 'slider' && (
        <>
          <label className="field-label">{o.type === 'note' ? 'Markdown' : o.type === 'structure' ? 'Structure title' : o.type === 'equation' ? 'Label' : 'Text'}</label>
          {o.type === 'note' ? (
            <CodeEditor
              id={`inspector-text-${o.id}`}
              className="md-editor"
              language="markdown"
              ariaLabel="Markdown note"
              value={o.properties.text ?? ''}
              onChange={(next) => setProp({ text: next }, `text-${o.id}`)}
            />
          ) : (
            <textarea
              id={`inspector-text-${o.id}`}
              className="text-input"
              rows={3}
              value={o.properties.text ?? ''}
              onChange={(e) => {
                const value = e.target.value;
                if (o.type === 'structure') {
                  const config = normalizeStructure(o.properties.structure);
                  setProp(
                    {
                      text: value,
                      ...(config ? { structure: { ...config, title: value } } : {}),
                    },
                    `text-${o.id}`,
                  );
                } else {
                  setProp({ text: value }, `text-${o.id}`);
                }
              }}
            />
          )}
          {(o.type === 'text' || o.type === 'shape' || o.type === 'container' || o.type === 'note') && (() => {
            const scope = collectVariables(p.project);
            const names = Object.keys(scope.values);
            const result = substituteBindings(o.properties.text ?? '', scope.values);
            if (result.warnings.length > 0) {
              return (
                <p className="muted small binding-warning">
                  ⚠ {result.warnings.join(' ')} The placeholder shows until a slider defines it.
                </p>
              );
            }
            return (
              <p className="muted small">
                📊 Live bindings: write {'{{name}}'} or {'{{round(name * 0.4)}}'} and a
                slider variable fills it in
                {names.length > 0
                  ? <> — variables now: {names.map((n) => `{{${n}}}`).join(', ')}.</>
                  : ' — add a 🎚️ Slider from the palette to define one.'}
              </p>
            );
          })()}
          {o.type === 'note' && (
            <p className="muted small">
              Supports # headings, **bold**, *italic*, `code`, lists, - [ ] tasks,
              &gt; quotes, links. Rendered live on the canvas; task checkboxes
              toggle there too.
            </p>
          )}
        </>
      )}
      {o.type === 'plugin' && (
        <p className="muted small">
          🧩 Plugin card “{o.properties.pluginTitle ?? o.properties.pluginType ?? 'card'}” from{' '}
          <code>{o.properties.pluginId ?? 'unknown'}</code>. The host renders this card from data;
          the plugin supplies no DOM. It stays readable and editable even if the plugin is
          disabled or uninstalled — manage plugins via 🧩 Plugins in the toolbar.
        </p>
      )}
      {o.type === 'structure' && (() => {
        const config = normalizeStructure(o.properties.structure);
        const meta = config ? STRUCTURE_META[config.kind] : null;
        return (
          <div>
            <p className="muted small">
              🎨 {meta ? `${meta.icon} ${meta.label}` : 'Structure'} ·{' '}
              {config ? `${config.items.length} items` : 'invalid config'} — one object,
              built in Customization. Double-click it on the canvas to edit.
            </p>
            <div className="btn-row">
              <button
                className="btn"
                onClick={() => p.onEditStructure(o)}
                title="Open the Structure Builder on this object"
              >
                🎨 Edit structure…
              </button>
              <button
                className="btn"
                onClick={() => p.onExplodeStructure(o)}
                title="Replace this structure with native editable objects (grouped, one undo step). Convert back to restore it exactly."
              >
                💥 Explode into objects
              </button>
            </div>
            <p className="muted small">
              Exploding keeps the layout, colors, and arrows as ordinary
              shapes/notes/containers you can edit freely.
            </p>
            {config && (
              <div className="structure-reveal-quick">
                <label className="field-label">🎬 Reveal in presentation</label>
                <div className="btn-row">
                  <select
                    value={revealOf(config).mode}
                    title="All at once, stagger in, or one item per advance"
                    onChange={(e) =>
                      p.onChange({
                        ...o,
                        properties: {
                          ...o.properties,
                          structure: {
                            ...config,
                            reveal: {
                              ...revealOf(config),
                              mode: e.target.value as StructureReveal['mode'],
                            },
                          },
                        },
                      })
                    }
                  >
                    <option value="all">All at once</option>
                    <option value="stagger">Stagger in</option>
                    <option value="click-steps">Click-steps</option>
                  </select>
                  {revealOf(config).mode !== 'all' && (
                    <select
                      value={revealOf(config).effect}
                      title="Per-item entrance effect"
                      onChange={(e) =>
                        p.onChange({
                          ...o,
                          properties: {
                            ...o.properties,
                            structure: {
                              ...config,
                              reveal: {
                                ...revealOf(config),
                                effect: e.target.value as StructureReveal['effect'],
                              },
                            },
                          },
                        })
                      }
                    >
                      <option value="fade">Fade</option>
                      <option value="pop">Pop</option>
                      <option value="slide">Slide up</option>
                      <option value="draw">Draw / wipe</option>
                    </select>
                  )}
                  {revealOf(config).mode === 'stagger' && (
                    <input
                      type="number"
                      min={0}
                      max={MAX_STAGGER_MS}
                      step={50}
                      value={revealOf(config).staggerMs}
                      title="Stagger between items (ms)"
                      style={{ width: 76 }}
                      onChange={(e) =>
                        p.onChange(
                          {
                            ...o,
                            properties: {
                              ...o.properties,
                              structure: {
                                ...config,
                                reveal: {
                                  ...revealOf(config),
                                  staggerMs: Number(e.target.value),
                                },
                              },
                            },
                          },
                          `structure-reveal-stagger-${o.id}`,
                        )
                      }
                    />
                  )}
                  <button
                    className="btn"
                    onClick={() => p.onPreviewStructureReveal(o)}
                    title="Preview the item reveal on the canvas (click-steps: press again for the next item)"
                  >
                    ▶ Preview
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {o.type === 'chart' && (() => {
        const config = normalizeChart(o.properties.chart) ?? {
          kind: 'bar' as const, title: 'Chart', rows: [{ label: 'A', value: 1 }],
        };
        const scope = collectVariables(p.project);
        const setChart = (next: ChartConfig, key?: string) =>
          setProp({ chart: next, text: next.title }, key ?? `chart-${o.id}`);
        const setRow = (index: number, row: ChartRow, key?: string) =>
          setChart(
            { ...config, rows: config.rows.map((r, i) => (i === index ? row : r)) },
            key,
          );
        const applyCsv = (text: string) => {
          const parsed = parseChartCsv(text);
          if (parsed.rows.length > 0) {
            setChart({ ...config, rows: parsed.rows });
            setCsvNote(
              `✓ Imported ${parsed.rows.length} row${parsed.rows.length === 1 ? '' : 's'}.` +
                (parsed.errors.length > 0 ? ` ${parsed.errors.join(' ')}` : ''),
            );
          } else {
            setCsvNote(`⚠ ${parsed.errors.join(' ')}`);
          }
        };
        return (
          <div>
            <p className="muted small">
              📊 Chart data — values may be numbers or expressions over slider
              variables (e.g. <code>users * 0.4</code>), so the chart follows
              sliders live, including while presenting.
            </p>
            <div className="grid-2">
              <div>
                <label className="field-label">Kind</label>
                <select
                  className="text-input"
                  value={config.kind}
                  onChange={(e) => setChart({ ...config, kind: e.target.value as ChartConfig['kind'] })}
                >
                  {CHART_KINDS.map((k) => (
                    <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label">Title</label>
                <input
                  className="text-input"
                  value={config.title}
                  onChange={(e) => setChart({ ...config, title: e.target.value }, `chart-title-${o.id}`)}
                />
              </div>
              <div>
                <label className="field-label">X axis label</label>
                <input
                  className="text-input"
                  value={config.xLabel ?? ''}
                  placeholder="Segment"
                  onChange={(e) =>
                    setChart(
                      { ...config, xLabel: e.target.value || undefined },
                      `chart-x-${o.id}`,
                    )
                  }
                />
              </div>
              <div>
                <label className="field-label">Y axis label</label>
                <input
                  className="text-input"
                  value={config.yLabel ?? ''}
                  placeholder="People"
                  onChange={(e) =>
                    setChart(
                      { ...config, yLabel: e.target.value || undefined },
                      `chart-y-${o.id}`,
                    )
                  }
                />
              </div>
            </div>
            <label className="field-label">
              <input
                type="checkbox"
                checked={config.showValues !== false}
                onChange={(e) =>
                  setChart({ ...config, showValues: e.target.checked ? undefined : false })
                }
              />{' '}
              Show value labels
            </label>
            <label className="field-label">Rows (label · value or expression · color)</label>
            <div className="chart-rows">
              {config.rows.map((row, i) => {
                const exprResult = row.valueExpr
                  ? evaluateExpression(row.valueExpr, scope.values)
                  : null;
                return (
                  <div key={i}>
                    <div className="chart-row">
                      <input
                        className="text-input"
                        aria-label={`Row ${i + 1} label`}
                        value={row.label}
                        onChange={(e) => setRow(i, { ...row, label: e.target.value }, `chart-row-label-${o.id}-${i}`)}
                      />
                      <input
                        className="text-input"
                        aria-label={`Row ${i + 1} value or expression`}
                        value={row.valueExpr ?? String(row.value)}
                        title="A number, or an expression over slider variables like users * 0.4"
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          const numeric = Number(raw);
                          if (raw !== '' && Number.isFinite(numeric)) {
                            const { valueExpr: _drop, ...rest } = row;
                            setRow(i, { ...rest, value: numeric }, `chart-row-value-${o.id}-${i}`);
                          } else {
                            setRow(i, { ...row, valueExpr: raw || undefined }, `chart-row-value-${o.id}-${i}`);
                          }
                        }}
                      />
                      <input
                        type="color"
                        aria-label={`Row ${i + 1} color`}
                        value={/^#[0-9a-f]{6}$/i.test(row.color ?? '') ? row.color : '#4f6df5'}
                        onChange={(e) => setRow(i, { ...row, color: e.target.value }, `chart-row-color-${o.id}-${i}`)}
                      />
                      <button
                        className="btn"
                        title="Remove row"
                        disabled={config.rows.length <= 1}
                        onClick={() =>
                          setChart({ ...config, rows: config.rows.filter((_, j) => j !== i) })
                        }
                      >
                        ✕
                      </button>
                    </div>
                    {exprResult && !exprResult.ok && (
                      <p className="muted small binding-warning">
                        ⚠ {exprResult.error} Showing fallback {formatNumber(row.value)}.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="btn-row">
              <button
                className="btn"
                disabled={config.rows.length >= MAX_CHART_ROWS}
                onClick={() =>
                  setChart({
                    ...config,
                    rows: [...config.rows, { label: `Row ${config.rows.length + 1}`, value: 10 }],
                  })
                }
              >
                ＋ Add row
              </button>
              <label className="btn" title="Import a .csv/.tsv file (label,value[,color] per line)">
                ⬆ Import CSV file
                <input
                  type="file"
                  accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void file.text().then(applyCsv);
                  }}
                />
              </label>
            </div>
            <label className="field-label">Paste CSV / TSV</label>
            <textarea
              className="text-input"
              rows={4}
              placeholder={'Jan, 10\nFeb, =users * 0.5\nMar, 30, #0ea47a'}
              value={csvDraft?.id === o.id ? csvDraft.text : chartRowsToCsv(config.rows)}
              onChange={(e) => setCsvDraft({ id: o.id, text: e.target.value })}
            />
            <div className="btn-row">
              <button
                className="btn"
                onClick={() => applyCsv(csvDraft?.id === o.id ? csvDraft.text : chartRowsToCsv(config.rows))}
              >
                Apply pasted data
              </button>
            </div>
            {csvNote && <p className="muted small">{csvNote}</p>}
          </div>
        );
      })()}
      {o.type === 'slider' && (() => {
        const config: SliderConfig = normalizeSlider(o.properties.slider) ?? {
          name: 'value', label: 'Value', value: 50, min: 0, max: 100, step: 1,
        };
        const scope = collectVariables(p.project);
        const duplicate = scope.sliders.some(
          (r) => r.objectId !== o.id && r.config.name === config.name &&
            scope.sliders.find((x) => x.config.name === config.name)?.objectId !== o.id,
        );
        const setSlider = (next: SliderConfig, key?: string) =>
          setProp({ slider: next, text: next.label }, key ?? `slider-${o.id}`);
        const numField = (
          label: string,
          field: 'value' | 'min' | 'max' | 'step',
        ) => (
          <div>
            <label className="field-label">{label}</label>
            <input
              type="number"
              className="text-input"
              value={config[field]}
              step={field === 'step' ? 'any' : config.step}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) {
                  setSlider({ ...config, [field]: value }, `slider-${field}-${o.id}`);
                }
              }}
              onBlur={() => {
                const repaired = normalizeSlider(config);
                if (repaired && JSON.stringify(repaired) !== JSON.stringify(config)) {
                  setSlider(repaired);
                }
              }}
            />
          </div>
        );
        const error = sliderConfigError(config);
        return (
          <div>
            <p className="muted small">
              🎚️ Slider variable — text and chart rows reference it as{' '}
              <code>{`{{${config.name}}}`}</code>. Drag it on the canvas or while
              presenting; dragging never advances the story.
            </p>
            <div className="grid-2">
              <div>
                <label className="field-label">Variable name</label>
                <input
                  className="text-input"
                  value={config.name}
                  onChange={(e) => setSlider({ ...config, name: e.target.value }, `slider-name-${o.id}`)}
                  onBlur={() => {
                    const repaired = normalizeSlider(config);
                    if (repaired && repaired.name !== config.name) setSlider(repaired);
                  }}
                />
              </div>
              <div>
                <label className="field-label">Label</label>
                <input
                  className="text-input"
                  value={config.label}
                  onChange={(e) => setSlider({ ...config, label: e.target.value }, `slider-label-${o.id}`)}
                />
              </div>
              {numField('Value', 'value')}
              <div>
                <label className="field-label">Unit</label>
                <input
                  className="text-input"
                  value={config.unit ?? ''}
                  placeholder=" users, %, €…"
                  onChange={(e) =>
                    setSlider({ ...config, unit: e.target.value || undefined }, `slider-unit-${o.id}`)
                  }
                />
              </div>
              {numField('Min', 'min')}
              {numField('Max', 'max')}
              {numField('Step', 'step')}
            </div>
            <input
              type="range"
              className="anim-range"
              min={config.min}
              max={config.max}
              step={config.step}
              value={config.value}
              aria-label={`${config.label} value`}
              onChange={(e) => setSlider({ ...config, value: Number(e.target.value) }, `slider-drag-${o.id}`)}
            />
            {duplicate && (
              <p className="muted small binding-warning">
                ⚠ Another slider earlier in page order already defines{' '}
                <code>{`{{${config.name}}}`}</code> — bindings use that one. Rename
                this variable to make it live.
              </p>
            )}
            {error && !duplicate && (
              <p className="muted small binding-warning">⚠ {error}</p>
            )}
            {scope.duplicateNames.length > 0 && (
              <p className="muted small">
                Duplicate variable names in this project: {scope.duplicateNames.join(', ')}.
              </p>
            )}
          </div>
        );
      })()}

      {o.type === 'equation' && (() => {
        const config: EquationConfig = normalizeEquation(o.properties.equation) ?? {
          states: ['E = mc^2'],
        };
        const scope = collectVariables(p.project);
        const current = Math.min(
          config.states.length - 1,
          Math.max(0, config.stateIndex ?? 0),
        );
        const setEquation = (next: EquationConfig, key?: string) =>
          setProp(
            {
              equation: next,
              ...(next.color ? { color: next.color } : {}),
              ...(next.fontSize ? { fontSize: next.fontSize } : {}),
            },
            key ?? `equation-${o.id}`,
          );
        const setState = (index: number, latex: string) =>
          setEquation(
            {
              ...config,
              states: config.states.map((st, i) => (i === index ? latex : st)),
              stateIndex: index,
            },
            `equation-state-${o.id}-${index}`,
          );
        const moveState = (index: number, dir: 1 | -1) => {
          const target = index + dir;
          if (target < 0 || target >= config.states.length) return;
          const states = [...config.states];
          [states[index], states[target]] = [states[target], states[index]];
          setEquation({ ...config, states, stateIndex: target });
        };
        const insertSymbol = (insert: string) => {
          const el = document.getElementById(
            `equation-state-${o.id}-${current}`,
          ) as HTMLTextAreaElement | null;
          const latex = config.states[current];
          const at = el?.selectionStart ?? latex.length;
          const next = latex.slice(0, at) + insert + latex.slice(el?.selectionEnd ?? at);
          setState(current, next.slice(0, MAX_EQUATION_LATEX));
          requestAnimationFrame(() => {
            const again = document.getElementById(
              `equation-state-${o.id}-${current}`,
            ) as HTMLTextAreaElement | null;
            again?.focus();
            again?.setSelectionRange(at + insert.length, at + insert.length);
          });
        };
        const error = equationConfigError(config);
        return (
          <div>
            <p className="muted small">
              ∑ Equation — LaTeX states form a derivation: while presenting,
              clicking the equation (or advancing) transforms it to the next
              state before the story moves on; Prev steps back. Wrap a term in{' '}
              <code>{'\\highlight{...}'}</code> to accent it — terms that change
              between states are accented automatically. Slider bindings like{' '}
              <code>{'{{a}}'}</code> substitute before rendering.
            </p>
            <div className="equation-preview" aria-label="Equation preview">
              <EquationView
                config={config}
                stateIndex={current}
                variables={scope.values}
                color={o.properties.color}
              />
            </div>
            <label className="field-label">
              States ({config.states.length}/{MAX_EQUATION_STATES}) — click a state
              number to preview it
            </label>
            <div className="equation-states">
              {config.states.map((latex, i) => {
                const dangerous = dangerousLatexCommands(latex);
                return (
                  <div
                    key={i}
                    className={`equation-state-row ${i === current ? 'is-current' : ''}`}
                  >
                    <div className="equation-state-head">
                      <button
                        className="btn"
                        aria-pressed={i === current}
                        title={`Preview state ${i + 1} on the canvas`}
                        onClick={() => setEquation({ ...config, stateIndex: i })}
                      >
                        {i + 1}
                      </button>
                      <span className="muted">
                        {latex.length}/{MAX_EQUATION_LATEX}
                      </span>
                      <span className="spacer" />
                      <button
                        className="btn"
                        title="Move state up"
                        disabled={i === 0}
                        onClick={() => moveState(i, -1)}
                      >
                        ↑
                      </button>
                      <button
                        className="btn"
                        title="Move state down"
                        disabled={i === config.states.length - 1}
                        onClick={() => moveState(i, 1)}
                      >
                        ↓
                      </button>
                      <button
                        className="btn"
                        title="Duplicate state"
                        disabled={config.states.length >= MAX_EQUATION_STATES}
                        onClick={() =>
                          setEquation({
                            ...config,
                            states: [
                              ...config.states.slice(0, i + 1),
                              latex,
                              ...config.states.slice(i + 1),
                            ],
                            stateIndex: i + 1,
                          })
                        }
                      >
                        ⧉
                      </button>
                      <button
                        className="btn danger"
                        title="Remove state"
                        disabled={config.states.length <= 1}
                        onClick={() =>
                          setEquation({
                            ...config,
                            states: config.states.filter((_, j) => j !== i),
                            stateIndex: Math.max(0, Math.min(current, config.states.length - 2)),
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>
                    <textarea
                      id={`equation-state-${o.id}-${i}`}
                      className="text-input equation-latex-input"
                      rows={2}
                      aria-label={`Equation state ${i + 1} LaTeX`}
                      value={latex}
                      maxLength={MAX_EQUATION_LATEX}
                      spellCheck={false}
                      onFocus={() => {
                        if (i !== current) setEquation({ ...config, stateIndex: i });
                      }}
                      onChange={(e) => setState(i, e.target.value)}
                    />
                    {dangerous.length > 0 && (
                      <p className="muted small binding-warning">
                        ⚠ Blocked command(s) {dangerous.join(', ')} — equations
                        cannot link, embed, or define macros; they are stripped
                        on import and never render.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="btn-row">
              <button
                className="btn"
                disabled={config.states.length >= MAX_EQUATION_STATES}
                onClick={() =>
                  setEquation({
                    ...config,
                    states: [...config.states, config.states[config.states.length - 1]],
                    stateIndex: config.states.length,
                  })
                }
              >
                ＋ Add state
              </button>
              <button
                className="btn"
                title="Replace states with the 4-state quadratic-formula derivation"
                onClick={() =>
                  setProp(
                    {
                      equation: { ...quadraticEquation(), fontSize: config.fontSize ?? 30 },
                      text: 'Quadratic formula derivation',
                    },
                    `equation-example-${o.id}`,
                  )
                }
              >
                ∑ Quadratic derivation
              </button>
            </div>
            <label className="field-label">
              Symbols (insert into state {current + 1} at the cursor)
            </label>
            <div className="equation-symbols">
              {EQUATION_SYMBOLS.map((symbol) => (
                <button
                  key={symbol.title}
                  className="btn"
                  title={`${symbol.title}: ${symbol.insert}`}
                  onClick={() => insertSymbol(symbol.insert)}
                >
                  {symbol.label}
                </button>
              ))}
            </div>
            <div className="grid-2">
              <div>
                <label className="field-label">Align</label>
                <select
                  className="text-input"
                  value={config.align ?? 'center'}
                  onChange={(e) =>
                    setEquation({ ...config, align: e.target.value as EquationConfig['align'] })
                  }
                >
                  {EQUATION_ALIGNS.map((align) => (
                    <option key={align} value={align}>
                      {align[0].toUpperCase() + align.slice(1)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label">Style</label>
                <select
                  className="text-input"
                  value={config.display === false ? 'inline' : 'display'}
                  onChange={(e) =>
                    setEquation({ ...config, display: e.target.value === 'display' })
                  }
                >
                  <option value="display">Display (block)</option>
                  <option value="inline">Inline</option>
                </select>
              </div>
            </div>
            {scope.sliders.length > 0 && (
              <p className="muted small">
                Available variables:{' '}
                {[...new Set(scope.sliders.map((r) => r.config.name))]
                  .map((name) => `{{${name}}}`)
                  .join(' ')}
              </p>
            )}
            {error && (
              <p className="muted small binding-warning">⚠ {error}</p>
            )}
          </div>
        );
      })()}
      {o.type === 'drawing' && (
        <p className="muted small">
          Freehand stroke · {Array.isArray(o.properties.points) ? o.properties.points.length : 0} points.
          Resizing the object scales the stroke.
        </p>
      )}
      {o.type === 'image' && (
        <>
          <label className="field-label">Image source</label>
          <input
            className="text-input"
            placeholder="asset:asset-… or https://…"
            value={o.properties.src ?? ''}
            onChange={(e) => setProp({ src: e.target.value }, `src-${o.id}`)}
          />
          <p className="muted small">
            {parseAssetRef(o.properties.src)
              ? 'Uploaded asset from the backend library (🖼 Assets). It travels inside library backups.'
              : 'An asset: reference, an http(s) URL, a relative path, or a data:image/ URL.'}
          </p>
          <label className="field-label">Alt text</label>
          <input
            className="text-input"
            placeholder="Describe the image"
            value={o.properties.alt ?? ''}
            onChange={(e) => setProp({ alt: e.target.value }, `alt-${o.id}`)}
          />
          <div className="btn-row">
            <label className="btn" title="Upload a replacement image (PNG/JPEG/GIF/WebP, max 10 MiB)">
              ⬆ Replace by upload
              <input
                type="file"
                accept={IMAGE_FILE_ACCEPT}
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) p.onReplaceImageUpload(o, f);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              className="btn"
              onClick={() => p.onPickAssetForImage(o)}
              title="Choose a replacement from the uploaded asset library"
            >
              🖼 Choose from assets
            </button>
          </div>
        </>
      )}

      <div className="grid-2">
        {o.type === 'drawing' ? (
          <>
            <div>
              <label className="field-label">Stroke color</label>
              <input
                type="color"
                className="color-input"
                value={toHex(o.properties.stroke, '#ffb020')}
                onChange={(e) => setProp({ stroke: e.target.value }, `stroke-${o.id}`)}
              />
            </div>
            <div>
              <label className="field-label">Stroke width</label>
              <input
                type="number"
                className="text-input"
                min={1}
                max={40}
                step={0.5}
                value={o.properties.strokeWidth ?? 3}
                onChange={(e) =>
                  setProp(
                    { strokeWidth: Math.min(40, Math.max(0.5, Number(e.target.value) || 3)) },
                    `sw-${o.id}`,
                  )
                }
              />
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="field-label">Fill</label>
              <input
                type="color"
                className="color-input"
                value={toHex(o.properties.fill)}
                onChange={(e) => setProp({ fill: e.target.value }, `fill-${o.id}`)}
              />
            </div>
            <div>
              <label className="field-label">Text color</label>
              <input
                type="color"
                className="color-input"
                value={toHex(o.properties.color, '#ffffff')}
                onChange={(e) => {
                  const value = e.target.value;
                  if (o.type === 'equation') {
                    const config = normalizeEquation(o.properties.equation);
                    setProp(
                      { color: value, ...(config ? { equation: { ...config, color: value } } : {}) },
                      `color-${o.id}`,
                    );
                  } else setProp({ color: value }, `color-${o.id}`);
                }}
              />
            </div>
            <div>
              <label className="field-label">Font size</label>
              <input
                type="number"
                className="text-input"
                min={8}
                max={96}
                value={o.properties.fontSize ?? 16}
                onChange={(e) => {
                  const value = Number(e.target.value) || 16;
                  if (o.type === 'equation') {
                    const config = normalizeEquation(o.properties.equation);
                    setProp(
                      { fontSize: value, ...(config ? { equation: { ...config, fontSize: value } } : {}) },
                      `fs-${o.id}`,
                    );
                  } else setProp({ fontSize: value }, `fs-${o.id}`);
                }}
              />
            </div>
          </>
        )}
        {o.type === 'shape' && (
          <div>
            <label className="field-label">Shape</label>
            <select
              className="text-input"
              value={o.properties.shape ?? 'rect'}
              onChange={(e) => setProp({ shape: e.target.value })}
            >
              <option value="rect">Rectangle</option>
              <option value="circle">Circle</option>
            </select>
          </div>
        )}
        <div>
          <label className="field-label">X</label>
          <input
            type="number"
            className="text-input"
            value={Math.round(o.position.x)}
            onChange={(e) => set({ position: { ...o.position, x: Number(e.target.value) || 0 } }, `x-${o.id}`)}
          />
        </div>
        <div>
          <label className="field-label">Y</label>
          <input
            type="number"
            className="text-input"
            value={Math.round(o.position.y)}
            onChange={(e) => set({ position: { ...o.position, y: Number(e.target.value) || 0 } }, `y-${o.id}`)}
          />
        </div>
        <div>
          <label className="field-label">Width</label>
          <input
            type="number"
            className="text-input"
            min={o.type === 'drawing' ? 8 : 24}
            value={Math.round(o.size.width)}
            onChange={(e) => set({ size: { ...o.size, width: Math.max(o.type === 'drawing' ? 8 : 24, Number(e.target.value) || 24) } }, `w-${o.id}`)}
          />
        </div>
        <div>
          <label className="field-label">Rotation °</label>
          <input
            type="number"
            className="text-input"
            step={1}
            value={Math.round(o.properties.rotation ?? 0)}
            title="Static rotation around the center; keyframe rotation adds on top"
            onChange={(e) =>
              setProp(
                { rotation: Math.min(3600, Math.max(-3600, Number(e.target.value) || 0)) || undefined },
                `rotation-${o.id}`,
              )
            }
          />
        </div>
        <div>
          <label className="field-label">Height</label>
          <input
            type="number"
            className="text-input"
            min={o.type === 'drawing' ? 8 : 24}
            value={Math.round(o.size.height)}
            onChange={(e) => set({ size: { ...o.size, height: Math.max(o.type === 'drawing' ? 8 : 24, Number(e.target.value) || 24) } }, `h-${o.id}`)}
          />
        </div>
      </div>

      <div className="btn-row">
        {o.type !== 'structure' && o.type !== 'chart' && o.type !== 'slider' && o.type !== 'equation' && (
          <button
            className="btn"
            onClick={() => p.onConvertToStructure([o.id])}
            title="Convert this object into a structure (builder opens prefilled)"
          >
            🎨 Convert to structure…
          </button>
        )}
        {p.hasExplodedSnapshot && (
          <button
            className="btn"
            onClick={() => p.onRestoreStructure([o.id])}
            title="Restore the exact structure this group was exploded from"
          >
            ↩ Restore original structure
          </button>
        )}
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => p.onDuplicate([o.id])}>Duplicate</button>
        <button className="btn" onClick={() => p.onReorder(o.id, 1)} title="Bring forward">↑ Layer</button>
        <button className="btn" onClick={() => p.onReorder(o.id, -1)} title="Send backward">↓ Layer</button>
        <button className="btn danger" onClick={() => p.onDelete([o.id])}>Delete</button>
      </div>

      </fieldset>
      </CollapsibleSection>
      <CollapsibleSection
        id="inspector.animation"
        title="🎬 Animation"
        badge={keyframeCount(o.properties.keyframes) > 0 ? `◆ ${keyframeCount(o.properties.keyframes)}` : o.properties.animation?.preset}
      >
      <fieldset className="inspector-fields" disabled={o.locked === true}>
      {keyframeCount(o.properties.keyframes) > 0 ? (
        <>
          <p className="muted small">
            ◆ Keyframed timeline: {keyframeCount(o.properties.keyframes)} keyframes ·{' '}
            {o.properties.keyframes!.durationMs}ms
            {(o.properties.keyframes!.delayMs ?? 0) > 0
              ? ` · delay ${o.properties.keyframes!.delayMs}ms`
              : ''}
            {' · repeat '}
            {o.properties.keyframes!.repeat ?? 1}.
            {o.properties.animation
              ? ` Keyframes override the ${o.properties.animation.preset} preset.`
              : ''}
          </p>
          <div className="btn-row">
            <button className="btn" onClick={() => p.onOpenTimeline(o)} title="Edit keyframes in the timeline drawer">
              🎬 Open timeline
            </button>
            <button className="btn" onClick={() => p.onPreviewAnimation(o)}>
              ▶ Preview
            </button>
            <button
              className="btn danger"
              onClick={() => setProp({ keyframes: undefined })}
              title="Remove keyframes (a preset, if one also exists, becomes active again)"
            >
              Remove keyframes
            </button>
          </div>
        </>
      ) : (
        <>
      <label className="field-label">Preset</label>
      <select
        className="text-input"
        value={o.properties.animation?.preset ?? ''}
        onChange={(e) => {
          const v = e.target.value;
          setProp(
            { animation: v === '' ? undefined : defaultAnimation(v as AnimationPreset) },
            `anim-preset-${o.id}`,
          );
        }}
      >
        <option value="">None</option>
        {ANIMATION_PRESETS.map((preset) => (
          <option key={preset.value} value={preset.value}>
            {preset.label}
            {preset.value === 'draw-on' && o.type !== 'drawing' ? ' (fades on non-drawings)' : ''}
          </option>
        ))}
      </select>
      {o.properties.animation && (
        <>
          <div className="grid-2">
            <div>
              <label className="field-label">Delay · {o.properties.animation.delayMs}ms</label>
              <input
                type="range" className="anim-range" min={0} max={3000} step={50}
                value={o.properties.animation.delayMs}
                onChange={(e) => setProp({ animation: { ...o.properties.animation!, delayMs: Number(e.target.value) } }, `anim-delay-${o.id}`)}
              />
            </div>
            <div>
              <label className="field-label">Duration · {o.properties.animation.durationMs}ms</label>
              <input
                type="range" className="anim-range" min={100} max={5000} step={50}
                value={o.properties.animation.durationMs}
                onChange={(e) => setProp({ animation: { ...o.properties.animation!, durationMs: Number(e.target.value) } }, `anim-dur-${o.id}`)}
              />
            </div>
            <div>
              <label className="field-label">Easing</label>
              <select
                className="text-input"
                value={o.properties.animation.easing}
                onChange={(e) => setProp({ animation: { ...o.properties.animation!, easing: e.target.value as EasingName } }, `anim-ease-${o.id}`)}
              >
                {EASING_NAMES.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Repeat</label>
              <select
                className="text-input"
                value={String(o.properties.animation.repeat)}
                onChange={(e) =>
                  setProp(
                    { animation: { ...o.properties.animation!, repeat: e.target.value === 'infinite' ? 'infinite' : Number(e.target.value) } },
                    `anim-repeat-${o.id}`,
                  )
                }
              >
                <option value="1">Once</option>
                <option value="2">2 times</option>
                <option value="3">3 times</option>
                <option value="infinite">Infinite (ambient)</option>
              </select>
            </div>
            {o.properties.animation.preset === 'slide-in' && (
              <div>
                <label className="field-label">Slides in from</label>
                <select
                  className="text-input"
                  value={o.properties.animation.direction ?? 'left'}
                  onChange={(e) => setProp({ animation: { ...o.properties.animation!, direction: e.target.value as AnimationDirection } }, `anim-dir-${o.id}`)}
                >
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                  <option value="up">Top</option>
                  <option value="down">Bottom</option>
                </select>
              </div>
            )}
          </div>
          <button className="btn wide" onClick={() => p.onPreviewAnimation(o)}>
            ▶ Preview animation
          </button>
          <p className="muted small">
            Plays when the object is revealed in presentation mode
            (▶ Present in the toolbar), staggered by its delay.
          </p>
        </>
      )}

      <div className="btn-row">
        <button className="btn" onClick={() => p.onOpenTimeline(o)} title="Author keyframed animation in the timeline drawer">
          🎬 Keyframe timeline
        </button>
        {o.properties.animation && (
          <button
            className="btn"
            disabled={!presetToKeyframes(o.properties.animation)}
            title={
              presetToKeyframes(o.properties.animation)
                ? 'Convert this preset into editable keyframes (replaces the preset)'
                : 'Draw-on has no keyframe equivalent and stays a preset'
            }
            onClick={() => {
              const converted = presetToKeyframes(o.properties.animation!);
              if (converted) {
                setProp({ keyframes: converted, animation: undefined });
                p.onOpenTimeline(o);
              }
            }}
          >
            Convert to keyframes
          </button>
        )}
      </div>
        </>
      )}


      <div className="btn-row">
        <button
          className="btn"
          disabled={keyframeCount(o.properties.keyframes) === 0 && !o.properties.animation}
          onClick={() => void p.animLib.copyAnimation(o)}
          title="Copy this object's animation (Ctrl/Cmd+Shift+C). Presets convert to keyframes; also written to the system clipboard as JSON, so it pastes across projects/tabs."
        >
          ⧉ Copy animation
        </button>
        <button
          className="btn"
          onClick={() => p.onPasteAnimation([o], 0)}
          title={
            p.animLib.clipboard
              ? `Paste ${p.animLib.clipboard.track ? `${p.animLib.clipboard.track} track (merges, keeps other tracks + timing)` : 'animation (replaces current)'}${p.animLib.clipboard.sourceLabel ? ` from “${p.animLib.clipboard.sourceLabel}”` : ''} (Ctrl/Cmd+Shift+V)`
              : 'Paste an animation copied here or in another tab/project (Ctrl/Cmd+Shift+V). A copied single track merges instead of replacing.'
          }
        >
          ⎘ Paste animation
        </button>
        <button
          className="btn"
          disabled={keyframeCount(o.properties.keyframes) === 0}
          onClick={() => {
            const name = window.prompt(
              'Save animation to library as',
              `${labelFor(p.page, o.id)} animation`,
            );
            if (name && o.properties.keyframes) p.animLib.saveToLibrary(name, o.properties.keyframes);
          }}
          title="Save this object's keyframes as a named library animation"
        >
          💾 Save to library
        </button>
        <AnimationLibraryMenu
          library={p.animLib.library}
          onApply={(entry) => p.onApplyLibraryAnimation(entry, [o], 0)}
          onRename={p.animLib.renameLibraryEntry}
          onDelete={p.animLib.deleteLibraryEntry}
          onExport={p.animLib.exportLibrary}
          onImport={(file) => void p.animLib.importLibraryFile(file)}
        />
      </div>
      {keyframeCount(o.properties.keyframes) > 0 && (
        <div className="btn-row">
          <button
            className="btn"
            onClick={() => setProp({ keyframes: flipKeyframesHorizontal(o.properties.keyframes!) })}
            title="Mirror horizontally: negate X offsets and rotation"
          >
            ⇋ Flip X
          </button>
          <button
            className="btn"
            onClick={() => setProp({ keyframes: flipKeyframesVertical(o.properties.keyframes!) })}
            title="Mirror vertically: negate Y offsets and rotation"
          >
            ⇵ Flip Y
          </button>
          <button
            className="btn"
            onClick={() => setProp({ keyframes: reverseKeyframes(o.properties.keyframes!) })}
            title="Reverse time: play the animation backwards (easings invert)"
          >
            ◀ Reverse
          </button>
        </div>
      )}

      </fieldset>
      </CollapsibleSection>
      <CollapsibleSection
        id="inspector.triggers"
        title="⚡ Triggers"
        badge={triggersOf(o).length > 0 ? `${triggersOf(o).length} trigger${triggersOf(o).length === 1 ? '' : 's'}` : undefined}
        defaultOpen={triggersOf(o).length > 0}
      >
      <fieldset className="inspector-fields" disabled={o.locked === true}>
      <p className="muted small">
        Play an animation on this object or another when an event fires in
        presentation mode. Click precedence: code script &gt; portal &gt;
        ⚡ trigger &gt; advance. Hover never fires while editing.
      </p>
      {triggersOf(o).map((trigger) => {
        const updateTrigger = (next: AnimationTrigger) =>
          setProp({
            triggers: triggersOf(o).map((t) => (t.id === trigger.id ? next : t)),
          });
        const motionValue = trigger.action.keyframes
          ? 'custom-keyframes'
          : (trigger.action.preset ?? 'target-motion');
        const playable = resolveTriggerMotion(trigger, o, p.page) !== null;
        return (
          <div className="trigger-row" key={trigger.id}>
            <div className="trigger-row-head">
              <span>⚡ {describeTrigger(trigger, o, p.page)}</span>
              <span className="btn-row">
                <button
                  className="btn"
                  disabled={!playable}
                  title={playable ? 'Test-fire this trigger on the canvas' : "Cannot play: target missing or target has no motion to replay"}
                  onClick={() => p.onTestTrigger(o, trigger)}
                >
                  ▶ Test
                </button>
                <button
                  className="icon-btn danger"
                  title="Delete trigger"
                  onClick={() =>
                    setProp({
                      triggers:
                        triggersOf(o).filter((t) => t.id !== trigger.id).length > 0
                          ? triggersOf(o).filter((t) => t.id !== trigger.id)
                          : undefined,
                    })
                  }
                >
                  ×
                </button>
              </span>
            </div>
            <div className="grid-2">
              <div>
                <label className="field-label">Event</label>
                <select
                  className="text-input"
                  value={trigger.event}
                  onChange={(e) => {
                    const event = e.target.value as TriggerEvent;
                    updateTrigger({
                      ...trigger,
                      event,
                      ...(event === 'after-delay' && !trigger.delayMs
                        ? { delayMs: 800 }
                        : {}),
                    });
                  }}
                >
                  {TRIGGER_EVENTS.map((ev) => (
                    <option key={ev.value} value={ev.value} title={ev.hint}>
                      {ev.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label">Delay · ms</label>
                <input
                  type="number"
                  className="text-input"
                  min={0}
                  max={60000}
                  step={100}
                  value={trigger.delayMs ?? 0}
                  onChange={(e) => {
                    const delayMs = Math.min(60000, Math.max(0, Number(e.target.value) || 0));
                    updateTrigger({
                      ...trigger,
                      delayMs: delayMs > 0 ? delayMs : undefined,
                    });
                  }}
                />
              </div>
              <div>
                <label className="field-label">Animate target</label>
                <select
                  className="text-input"
                  value={trigger.action.targetId ?? ''}
                  onChange={(e) =>
                    updateTrigger({
                      ...trigger,
                      action: {
                        ...trigger.action,
                        targetId: e.target.value || undefined,
                      },
                    })
                  }
                >
                  <option value="">Itself</option>
                  {p.page.objects
                    .filter((other) => other.id !== o.id)
                    .map((other) => (
                      <option key={other.id} value={other.id}>
                        {labelFor(p.page, other.id)}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="field-label">Motion</label>
                <select
                  className="text-input"
                  value={motionValue}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'custom-keyframes') return;
                    updateTrigger({
                      ...trigger,
                      action:
                        v === 'target-motion'
                          ? { type: 'animate', targetId: trigger.action.targetId }
                          : {
                              type: 'animate',
                              targetId: trigger.action.targetId,
                              preset: v as AnimationPreset,
                            },
                    });
                  }}
                >
                  <option value="target-motion">Use target's keyframes / animation</option>
                  {trigger.action.keyframes && (
                    <option value="custom-keyframes">Custom keyframes (set via code/agents)</option>
                  )}
                  {ANIMATION_PRESETS.map((preset) => (
                    <option key={preset.value} value={preset.value}>
                      {preset.label} preset
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {!playable && (
              <p className="muted small">
                ⚠ Cannot play yet: the target is missing, or this replays the
                target's own motion and it has no animation/keyframes.
              </p>
            )}
          </div>
        );
      })}
      <button
        className="btn wide"
        disabled={triggersOf(o).length >= MAX_TRIGGERS_PER_OBJECT}
        title={
          triggersOf(o).length >= MAX_TRIGGERS_PER_OBJECT
            ? `At most ${MAX_TRIGGERS_PER_OBJECT} triggers per object`
            : 'Add an event-triggered animation'
        }
        onClick={() =>
          setProp({
            triggers: [
              ...triggersOf(o),
              {
                id: makeTriggerId(),
                event: 'click' as TriggerEvent,
                action: { type: 'animate' as const, preset: 'pulse' as AnimationPreset },
              },
            ],
          })
        }
      >
        ＋ Add trigger
      </button>
      </fieldset>
      </CollapsibleSection>


      <CollapsibleSection
        id="inspector.quiz"
        title="🎓 Quiz"
        badge={o.properties.quiz ? (normalizeQuiz(o.properties.quiz) ? o.properties.quiz.kind : 'incomplete') : undefined}
        defaultOpen={Boolean(o.properties.quiz)}
      >
      <fieldset className="inspector-fields" disabled={o.locked === true}>
      {(() => {
        /* Draft fields come from the raw stored config (not the
           normalized one) so a half-written question stays editable;
           normalizeQuiz only decides the ✓ ready / ⚠ hints below. */
        const raw = (o.properties.quiz ?? null) as Partial<QuizConfig> | null;
        const enabled = raw !== null && typeof raw === 'object';
        const kind: QuizKind =
          raw?.kind === 'choice' || raw?.kind === 'fill-blank' ? raw.kind : 'flashcard';
        const question = typeof raw?.question === 'string' ? raw.question : '';
        const answer = typeof raw?.answer === 'string' ? raw.answer : '';
        const choices = Array.isArray(raw?.choices)
          ? raw.choices.filter((c): c is string => typeof c === 'string')
          : [];
        const cleanChoices = choices.map((c) => c.trim()).filter(Boolean);
        const hint = typeof raw?.hint === 'string' ? raw.hint : '';
        const explanation = typeof raw?.explanation === 'string' ? raw.explanation : '';
        const setQuiz = (patch: Partial<QuizConfig>, key?: string) =>
          setProp(
            {
              quiz: {
                question,
                kind,
                ...(choices.length > 0 ? { choices } : {}),
                answer,
                ...(hint ? { hint } : {}),
                ...(explanation ? { explanation } : {}),
                ...patch,
              } satisfies QuizConfig,
            },
            key,
          );
        const problems: string[] = [];
        if (enabled) {
          if (!question.trim()) problems.push('Write a question.');
          if (!answer.trim()) problems.push('Write the answer.');
          if (kind === 'choice') {
            if (cleanChoices.length < 2) problems.push('Multiple choice needs at least 2 choices (one per line).');
            if (cleanChoices.length > 6) problems.push('At most 6 choices.');
            if (new Set(cleanChoices).size !== cleanChoices.length) problems.push('Choices should be distinct.');
            if (answer.trim() && cleanChoices.length >= 2 && !cleanChoices.includes(answer.trim())) {
              problems.push('The answer must be one of the choices.');
            }
          }
        }
        const ready = enabled && normalizeQuiz(o.properties.quiz) !== undefined;
        return (
          <>
            <label className="quiz-inspector-toggle">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => {
                  if (e.target.checked) {
                    setProp({
                      quiz: {
                        question: '',
                        kind: 'flashcard',
                        answer: '',
                      } satisfies QuizConfig,
                    });
                  } else {
                    setProp({ quiz: undefined });
                  }
                }}
              />
              Quiz card on this object
            </label>
            {!enabled && (
              <p className="muted small">
                Attach a flashcard, multiple-choice, or fill-in-the-blank
                question to this object; it joins the 🎓 Quiz deck (toolbar)
                with spaced-repetition review.
              </p>
            )}
            {enabled && (
              <>
                <label className="field-label">Kind</label>
                <select
                  className="text-input"
                  value={kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as QuizKind;
                    setQuiz({
                      kind: nextKind,
                      ...(nextKind === 'choice' && choices.length === 0
                        ? { choices: ['', ''] }
                        : {}),
                    });
                  }}
                >
                  <option value="flashcard">🃏 Flashcard (flip to reveal)</option>
                  <option value="choice">🔘 Multiple choice</option>
                  <option value="fill-blank">✏️ Fill in the blank</option>
                </select>
                <label className="field-label">Question</label>
                <textarea
                  className="text-input"
                  rows={2}
                  dir="auto"
                  placeholder={
                    kind === 'fill-blank'
                      ? 'Ich ___ müde. (sein)'
                      : 'Was heißt „der Apfel“?'
                  }
                  value={question}
                  onChange={(e) => setQuiz({ question: e.target.value }, `quiz-question-${o.id}`)}
                />
                {kind === 'choice' && (
                  <>
                    <label className="field-label">Choices · one per line (2–6)</label>
                    <textarea
                      className="text-input"
                      rows={4}
                      dir="auto"
                      placeholder={'der Apfel\ndie Birne\ndas Brot'}
                      value={choices.join('\n')}
                      onChange={(e) =>
                        setQuiz({ choices: e.target.value.split('\n') }, `quiz-choices-${o.id}`)
                      }
                      onBlur={() => setQuiz({ choices: cleanChoices })}
                    />
                  </>
                )}
                <label className="field-label">Answer</label>
                {kind === 'choice' && cleanChoices.length > 0 ? (
                  <select
                    className="text-input"
                    dir="auto"
                    value={cleanChoices.includes(answer) ? answer : ''}
                    onChange={(e) => setQuiz({ answer: e.target.value })}
                  >
                    <option value="" disabled>
                      {answer && !cleanChoices.includes(answer)
                        ? `“${answer}” is not among the choices — pick one`
                        : 'Pick the correct choice…'}
                    </option>
                    {cleanChoices.map((choice, i) => (
                      <option key={`${i}-${choice}`} value={choice}>{choice}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="text-input"
                    dir="auto"
                    placeholder={
                      kind === 'fill-blank'
                        ? 'bin (alternatives: bin|ist)'
                        : 'the apple'
                    }
                    value={answer}
                    onChange={(e) => setQuiz({ answer: e.target.value }, `quiz-answer-${o.id}`)}
                  />
                )}
                {kind === 'fill-blank' && (
                  <p className="muted small">
                    Matching forgives case and umlauts; separate accepted
                    alternatives with <code>|</code> or <code>/</code>.
                  </p>
                )}
                <label className="field-label">Hint (optional, shown on demand)</label>
                <input
                  className="text-input"
                  dir="auto"
                  placeholder="تلميح… / a nudge, not the answer"
                  value={hint}
                  onChange={(e) =>
                    setQuiz({ hint: e.target.value || undefined }, `quiz-hint-${o.id}`)
                  }
                />
                <label className="field-label">Explanation (optional, after answering)</label>
                <textarea
                  className="text-input"
                  rows={2}
                  dir="auto"
                  placeholder="Why this answer is right…"
                  value={explanation}
                  onChange={(e) =>
                    setQuiz(
                      { explanation: e.target.value || undefined },
                      `quiz-explanation-${o.id}`,
                    )
                  }
                />
                {problems.length > 0 ? (
                  <ul className="quiz-validation" role="status">
                    {problems.map((problem) => (
                      <li key={problem}>⚠ {problem}</li>
                    ))}
                  </ul>
                ) : ready ? (
                  <p className="quiz-ready" role="status">
                    ✓ Ready — this card is in the 🎓 Quiz deck.
                  </p>
                ) : (
                  <p className="quiz-validation" role="status">
                    ⚠ Not in the deck yet — check the fields above.
                  </p>
                )}
              </>
            )}
          </>
        );
      })()}
      </fieldset>
      </CollapsibleSection>

      <CollapsibleSection
        id="inspector.code"
        title="</> Code"
        badge={typeof o.properties.code === 'string' && o.properties.code.trim() ? `Has code · ${o.properties.codeTrigger ?? 'manual'}` : undefined}
        defaultOpen={typeof o.properties.code === 'string' && o.properties.code.trim().length > 0}
      >
      <div className="btn-row">
        <button className="btn" onClick={() => p.onEditCode(o)} title="Open this object's script in the Code Studio">
          {typeof o.properties.code === 'string' && o.properties.code.trim()
            ? 'Edit code'
            : 'Add code'}
        </button>
        <button
          className="btn"
          disabled={
            p.codeRunning ||
            !(typeof o.properties.code === 'string' && o.properties.code.trim())
          }
          onClick={() => p.onRunCode(o)}
          title="Run this object's script in the sandbox"
        >
          ▶ Run code
        </button>
      </div>
      <p className="muted small">
        Scripts run only in a sandboxed iframe and touch the project through the
        validated <code>studio</code> API. Trigger (manual / click / step reveal)
        is set in the Code Studio.
      </p>
      </CollapsibleSection>

      {o.type === 'container' && (
        <>
          <CollapsibleSection
            id="inspector.portal"
            title="⤵ Portal — nested page"
            badge={o.properties.linkedPageId ? 'linked' : undefined}
            defaultOpen={Boolean(o.properties.linkedPageId)}
          >
          {(() => {
            const linkedId = o.properties.linkedPageId;
            const linked = linkedId
              ? p.project.pages.find((pg) => pg.id === linkedId)
              : undefined;
            const ancestorIds = new Set(ancestorsOf(p.project.pages, p.page.id).map((a) => a.id));
            const options = depthFirstPages(p.project.pages).filter(
              (pg) => pg.id !== p.page.id && !ancestorIds.has(pg.id),
            );
            return (
              <>
                <label className="field-label">Link to page</label>
                <select
                  className="text-input"
                  value={linked?.id ?? ''}
                  onChange={(e) => p.onLinkPortal(o, e.target.value || null)}
                >
                  <option value="">Not linked</option>
                  {options.map((pg) => (
                    <option key={pg.id} value={pg.id}>
                      {'  '.repeat(Math.max(0, pageDepth(p.project.pages, pg.id) - 1))}
                      {pagePathLabel(p.project.pages, pg.id)}
                    </option>
                  ))}
                </select>
                <div className="btn-row">
                  <button
                    className="btn"
                    onClick={() => p.onCreateNestedPortal(o)}
                    title="Create a new page nested inside this page and link this container to it"
                  >
                    ＋ Create nested page inside
                  </button>
                  {linked && (
                    <>
                      <button className="btn" onClick={() => p.onOpenPage(linked.id)}>
                        ⤵ Open “{linked.name}”
                      </button>
                      <button className="btn" onClick={() => p.onLinkPortal(o, null)}>
                        Unlink
                      </button>
                    </>
                  )}
                </div>
                <p className="muted small">
                  A linked container is a doorway: double-click it on the canvas
                  (or click it while presenting) to dive into the nested page.
                  Portals cannot link to their own page or an ancestor — use the
                  breadcrumbs to climb back out.
                </p>
              </>
            );
          })()}
          </CollapsibleSection>
        </>
      )}

      <CollapsibleSection
        id="inspector.connections"
        title="Connections"
        badge={myConnections.length > 0 ? myConnections.length : undefined}
        defaultOpen={myConnections.length > 0}
      >
      <button
        className={`btn wide ${p.connecting ? 'is-active' : ''}`}
        onClick={() => p.onStartConnect(o.id)}
      >
        {p.connecting ? 'Click a target object…' : '➜ Connect to another object'}
      </button>
      {myConnections.length === 0 && <p className="muted small">No connections yet.</p>}
      {myConnections.map((c) => (
        <div key={c.id} className="conn-row">
          <div className="conn-route">
            {labelFor(p.page, c.fromId)} → {labelFor(p.page, c.toId)}
          </div>
          <input
            className="text-input"
            placeholder="Label (optional)"
            value={c.label ?? ''}
            onChange={(e) => p.onRenameConnection(c.id, e.target.value)}
          />
          <button className="icon-btn danger" title="Delete connection" onClick={() => p.onDeleteConnection(c.id)}>
            ×
          </button>
        </div>
      ))}
      </CollapsibleSection>
    </aside>
  );
}

function toHex(value: unknown, fallback = '#4f6df5'): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
