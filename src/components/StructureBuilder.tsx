import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Page, StructureConfig, StructureItem, StructureKind, StructureReveal, StudioObject } from '../core/types';
import {
  STRUCTURE_LIBRARY_KEY,
  STRUCTURE_META,
  STRUCTURE_PALETTE,
  cloneStructure,
  defaultStructure,
  exportStructureLibrary,
  mergeSavedStructures,
  normalizeSavedStructures,
  normalizeStructure,
  parseStructureLibrary,
  rekeyStructure,
  structureItemId,
  type SavedStructure,
} from '../core/structures';
import { StructureView } from './StructureView';
import { inferStructureConfig } from '../core/structureConvert';
import {
  MAX_STAGGER_MS,
  revealOf,
  revealUnitCount,
  sampleClickReveal,
  sampleStaggerReveal,
  staggerTotalMs,
} from '../core/structureReveal';

interface Props {
  /** Config to start editing (existing object / insert), or null = gallery. */
  initial: StructureConfig | null;
  /** True when editing an object already on the page. */
  editing: boolean;
  /**
   * Implode mode: objects being converted. Picking a kind re-infers the
   * draft from them (labels/colors, reading order) instead of defaults.
   */
  implodeObjects?: StudioObject[] | null;
  pages: Page[];
  onDone: (config: StructureConfig) => void;
  onClose: () => void;
  notify: (message: string) => void;
}

type Tab = 'gallery' | 'editor' | 'saved';

/** Mini gallery previews: vertical flow/timeline and trimmed radial
 *  children read better at card size than the full-size defaults. */
function galleryPreviewConfig(kind: StructureKind): StructureConfig {
  const config = defaultStructure(kind);
  if (kind === 'flow' || kind === 'timeline') {
    config.options = { ...config.options, direction: 'vertical' };
  }
  if (kind === 'radial') {
    config.items = config.items.map((it) => ({
      ...it,
      children: it.children?.slice(0, 2),
    }));
  }
  return config;
}

function loadSaved(): SavedStructure[] {
  try {
    const raw = localStorage.getItem(STRUCTURE_LIBRARY_KEY);
    return raw ? normalizeSavedStructures(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

/**
 * 🎨 Customization — Structure Builder. A small movable floating window:
 * pick a structure from the gallery, edit title/items/options with a live
 * preview, then Done puts it on the page as ONE object (or Save keeps it
 * in the reusable library for another page/project).
 */
export function StructureBuilder({ initial, editing, implodeObjects, pages, onDone, onClose, notify }: Props) {
  const [tab, setTab] = useState<Tab>(initial ? 'editor' : 'gallery');
  const [draft, setDraft] = useState<StructureConfig>(
    () => initial ?? defaultStructure('cycle'),
  );
  const [saved, setSaved] = useState<SavedStructure[]>(loadSaved);
  const [pos, setPos] = useState(() => ({
    x: Math.max(12, Math.min(window.innerWidth - 720, window.innerWidth / 2 - 340)),
    y: 64,
  }));
  const [size, setSize] = useState({ width: 680, height: 560 });
  const [minimized, setMinimized] = useState(false);
  const dragRef = useRef<{ dx: number; dy: number; mode: 'move' | 'resize' } | null>(null);
  /** Reveal preview clock (stagger playback / click-step simulation). */
  const [previewAt, setPreviewAt] = useState<number | null>(null);
  const [previewNow, setPreviewNow] = useState(0);
  const [previewCount, setPreviewCount] = useState(1);
  const [previewCountAt, setPreviewCountAt] = useState(0);
  const importRef = useRef<HTMLInputElement>(null);

  const pageNameById = useMemo(
    () => new Map(pages.map((p) => [p.id, p.name])),
    [pages],
  );
  const meta = STRUCTURE_META[draft.kind];
  const normalized = useMemo(() => normalizeStructure(draft), [draft]);

  useEffect(() => {
    try {
      localStorage.setItem(STRUCTURE_LIBRARY_KEY, JSON.stringify(saved));
    } catch {
      /* storage full/blocked: library just won't persist */
    }
  }, [saved]);

  /* Reveal preview clock: rAF while a stagger/click entrance plays. */
  useEffect(() => {
    if (previewAt === null) return;
    let raf = 0;
    const tick = () => {
      setPreviewNow(performance.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const stop = window.setTimeout(
      () => setPreviewAt(null),
      Math.max(600, staggerTotalMs(normalized ?? draft) + 300),
    );
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewAt]);

  /* Movable + resizable window (mouse + touch via pointer events). */
  const startDrag = (mode: 'move' | 'resize') => (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragRef.current = {
      mode,
      dx: mode === 'move' ? e.clientX - pos.x : e.clientX - size.width,
      dy: mode === 'move' ? e.clientY - pos.y : e.clientY - size.height,
    };
    const move = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.mode === 'move') {
        setPos({
          x: Math.min(window.innerWidth - 120, Math.max(-size.width + 160, ev.clientX - drag.dx)),
          y: Math.min(window.innerHeight - 60, Math.max(0, ev.clientY - drag.dy)),
        });
      } else {
        setSize({
          width: Math.min(window.innerWidth - 16, Math.max(420, ev.clientX - drag.dx)),
          height: Math.min(window.innerHeight - 16, Math.max(360, ev.clientY - drag.dy)),
        });
      }
    };
    const up = () => {
      dragRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const pickKind = (kind: StructureKind) => {
    setDraft(
      implodeObjects && implodeObjects.length > 0
        ? inferStructureConfig(implodeObjects, kind, draft.title)
        : defaultStructure(kind),
    );
    setTab('editor');
  };

  const patchDraft = (patch: Partial<StructureConfig>) =>
    setDraft((cur) => ({ ...cur, ...patch }));
  const patchOptions = (patch: NonNullable<StructureConfig['options']>) =>
    setDraft((cur) => ({ ...cur, options: { ...cur.options, ...patch } }));
  const patchReveal = (patch: Partial<StructureReveal>) => {
    setPreviewAt(null);
    setPreviewCount(1);
    setDraft((cur) => ({
      ...cur,
      reveal: { ...revealOf(cur), ...patch },
    }));
  };
  const previewReveal = () => {
    const config = normalized ?? draft;
    if (revealOf(config).mode === 'click-steps') {
      const total = revealUnitCount(config);
      setPreviewCount((cur) => (cur >= total ? 1 : cur + 1));
      setPreviewCountAt(performance.now());
      setPreviewNow(performance.now());
      setPreviewAt(performance.now());
    } else {
      setPreviewAt(performance.now());
      setPreviewNow(performance.now());
    }
  };
  const previewProgress = (() => {
    if (previewAt === null) return undefined;
    const config = normalized ?? draft;
    return revealOf(config).mode === 'click-steps'
      ? sampleClickReveal(config, previewCount, previewNow - previewCountAt)
      : sampleStaggerReveal(config, previewNow - previewAt);
  })();
  const patchItem = (id: string, patch: Partial<StructureItem>) =>
    setDraft((cur) => ({
      ...cur,
      items: cur.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));

  const addItem = () => {
    if (draft.items.length >= meta.maxItems) return;
    const n = draft.items.length;
    const base: StructureItem = {
      id: structureItemId(),
      label: draft.kind === 'toggles' ? `Toggle ${n + 1}` : `Item ${n + 1}`,
      color: STRUCTURE_PALETTE[n % STRUCTURE_PALETTE.length],
      ...(draft.kind === 'toggles'
        ? { contentType: 'explanation' as const, content: 'Write the explanation here.' }
        : {}),
      ...(meta.childrenLabel ? { children: [] } : {}),
    };
    patchDraft({ items: [...draft.items, base] });
  };

  const moveItem = (index: number, delta: number) => {
    const items = [...draft.items];
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    patchDraft({ items });
  };

  const done = () => {
    if (!normalized) {
      notify(`⚠️ ${meta.label} needs at least ${meta.minItems} labeled items.`);
      return;
    }
    onDone(cloneStructure(normalized));
  };

  const saveReusable = () => {
    if (!normalized) {
      notify(`⚠️ ${meta.label} needs at least ${meta.minItems} labeled items.`);
      return;
    }
    const name = window.prompt('Save structure as:', normalized.title)?.trim();
    if (!name) return;
    setSaved((cur) => {
      const { merged, added } = mergeSavedStructures(cur, [
        {
          id: structureItemId(),
          name,
          config: cloneStructure(normalized),
          savedAt: new Date().toISOString(),
        },
      ]);
      if (added === 0) notify('⚠️ Structure library is full (100). Delete one first.');
      else notify(`💾 Saved “${name}” to your structure library.`);
      return merged;
    });
  };

  const exportLibrary = () => {
    const blob = new Blob([JSON.stringify(exportStructureLibrary(saved), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'structure-library.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const importLibrary = async (file: File) => {
    try {
      const parsed = parseStructureLibrary(JSON.parse(await file.text()));
      if (!parsed) {
        notify('⚠️ That file is not a structure library export.');
        return;
      }
      setSaved((cur) => {
        const { merged, added } = mergeSavedStructures(cur, parsed);
        notify(`📚 Imported ${added} saved structure${added === 1 ? '' : 's'}.`);
        return merged;
      });
    } catch {
      notify('⚠️ Could not read that library file.');
    }
  };

  const galleryKinds = Object.values(STRUCTURE_META);

  return (
    <div
      className="structure-builder"
      role="dialog"
      aria-label="Customization — Structure Builder"
      style={{
        left: pos.x,
        top: pos.y,
        width: size.width,
        height: minimized ? undefined : size.height,
      }}
    >
      <div className="structure-builder-head" onPointerDown={startDrag('move')}>
        <span className="structure-builder-grip" aria-hidden>⠿</span>
        <strong>🎨 Customization</strong>
        <span className="structure-builder-subtitle">
          {implodeObjects?.length ? `Convert ${implodeObjects.length} object(s) to ${meta.label}` : editing ? `Editing ${meta.label}` : 'Structure Builder'}
        </span>
        <span className="structure-builder-head-actions">
          <button type="button" onClick={() => setMinimized((m) => !m)} title={minimized ? 'Expand' : 'Minimize'}>
            {minimized ? '▢' : '—'}
          </button>
          <button type="button" onClick={onClose} title="Close builder" aria-label="Close builder">
            ✕
          </button>
        </span>
      </div>

      {!minimized && (
        <>
          <div className="structure-builder-tabs" role="tablist">
            <button type="button" className={tab === 'gallery' ? 'is-active' : ''} onClick={() => setTab('gallery')}>
              Structures
            </button>
            <button type="button" className={tab === 'editor' ? 'is-active' : ''} onClick={() => setTab('editor')}>
              ✏️ Editor · {meta.icon} {meta.label}
            </button>
            <button type="button" className={tab === 'saved' ? 'is-active' : ''} onClick={() => setTab('saved')}>
              📚 Saved ({saved.length})
            </button>
          </div>

          <div className="structure-builder-body">
            {tab === 'gallery' && (
              <div className="structure-gallery">
                {(['requested', 'creative'] as const).map((group) => (
                  <div key={group}>
                    <div className="structure-gallery-group">
                      {group === 'requested' ? 'Structures' : '✨ Creative additions'}
                    </div>
                    <div className="structure-gallery-grid">
                      {galleryKinds
                        .filter((m) => m.group === group)
                        .map((m) => (
                          <button
                            key={m.kind}
                            type="button"
                            className="structure-gallery-card"
                            onClick={() => pickKind(m.kind)}
                            title={m.description}
                          >
                            <span className="structure-gallery-preview" aria-hidden>
                              <StructureView config={galleryPreviewConfig(m.kind)} preview />
                            </span>
                            <span className="structure-gallery-label">
                              {m.icon} {m.label}
                            </span>
                            <span className="structure-gallery-desc">{m.description}</span>
                          </button>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tab === 'saved' && (
              <div className="structure-saved">
                <div className="structure-saved-actions">
                  <button type="button" onClick={exportLibrary} disabled={saved.length === 0}>
                    ⬇ Export library
                  </button>
                  <button type="button" onClick={() => importRef.current?.click()}>
                    ⬆ Import library
                  </button>
                  <input
                    ref={importRef}
                    type="file"
                    accept="application/json,.json"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void importLibrary(file);
                      e.target.value = '';
                    }}
                  />
                </div>
                {saved.length === 0 ? (
                  <p className="structure-saved-empty">
                    Nothing saved yet. Build a structure, then “Save as reusable” —
                    it will wait here for any page or project.
                  </p>
                ) : (
                  <div className="structure-gallery-grid">
                    {saved.map((entry) => (
                      <div key={entry.id} className="structure-saved-card">
                        <span className="structure-gallery-preview" aria-hidden>
                          <StructureView config={entry.config} preview />
                        </span>
                        <span className="structure-gallery-label">
                          {STRUCTURE_META[entry.config.kind].icon} {entry.name}
                        </span>
                        <span className="structure-saved-buttons">
                          <button
                            type="button"
                            onClick={() => onDone(rekeyStructure(entry.config))}
                            title="Insert an independent copy on this page"
                          >
                            ➕ Insert
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDraft(cloneStructure(entry.config));
                              setTab('editor');
                            }}
                          >
                            ✏️ Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const name = window.prompt('Rename saved structure:', entry.name)?.trim();
                              if (name) {
                                setSaved((cur) =>
                                  cur.map((s) => (s.id === entry.id ? { ...s, name } : s)),
                                );
                              }
                            }}
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Delete saved structure “${entry.name}”?`)) {
                                setSaved((cur) => cur.filter((s) => s.id !== entry.id));
                              }
                            }}
                          >
                            🗑
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'editor' && (
              <div className="structure-editor">
                <div className="structure-editor-preview">
                  <StructureView
                    config={normalized ?? draft}
                    pageNameById={pageNameById}
                    interactiveToggles
                    preview
                    revealProgress={previewProgress}
                    onOpenPage={(pageId) =>
                      notify(`⤵ In the page, this opens “${pageNameById.get(pageId) ?? 'the linked page'}”.`)
                    }
                  />
                </div>
                <div className="structure-editor-form">
                  <label>
                    Title
                    <input
                      value={draft.title}
                      maxLength={120}
                      onChange={(e) => patchDraft({ title: e.target.value })}
                    />
                  </label>
                  {(draft.kind === 'cycle' || draft.kind === 'radial') && (
                    <label>
                      Center label
                      <input
                        value={draft.options?.centerLabel ?? ''}
                        maxLength={80}
                        placeholder={draft.title}
                        onChange={(e) => patchOptions({ centerLabel: e.target.value })}
                      />
                    </label>
                  )}
                  <div className="structure-editor-options">
                    {meta.hasDirection && (
                      <label>
                        Direction
                        <select
                          value={draft.options?.direction ?? 'horizontal'}
                          onChange={(e) =>
                            patchOptions({
                              direction: e.target.value as 'horizontal' | 'vertical',
                            })
                          }
                        >
                          <option value="horizontal">Horizontal</option>
                          <option value="vertical">Vertical</option>
                        </select>
                      </label>
                    )}
                    {meta.variants && (
                      <label>
                        Style
                        <select
                          value={draft.options?.variant ?? meta.variants[0].value}
                          onChange={(e) => patchOptions({ variant: e.target.value })}
                        >
                          {meta.variants.map((v) => (
                            <option key={v.value} value={v.value}>{v.label}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      Accent
                      <input
                        type="color"
                        value={draft.options?.accent ?? '#7c5cff'}
                        onChange={(e) => patchOptions({ accent: e.target.value })}
                      />
                    </label>
                    <label className="structure-check">
                      <input
                        type="checkbox"
                        checked={draft.options?.showTitle !== false}
                        onChange={(e) => patchOptions({ showTitle: e.target.checked })}
                      />
                      Show title
                    </label>
                  </div>

                  <fieldset className="structure-reveal-controls">
                    <legend>🎬 Reveal in presentation</legend>
                    <div className="structure-editor-options">
                      <label>
                        Mode
                        <select
                          value={revealOf(draft).mode}
                          onChange={(e) =>
                            patchReveal({
                              mode: e.target.value as StructureReveal['mode'],
                            })
                          }
                          title="All at once, items stagger in, or each advance reveals the next item"
                        >
                          <option value="all">All at once</option>
                          <option value="stagger">Stagger in</option>
                          <option value="click-steps">Click-steps (advance per item)</option>
                        </select>
                      </label>
                      {revealOf(draft).mode !== 'all' && (
                        <>
                          <label>
                            Effect
                            <select
                              value={revealOf(draft).effect}
                              onChange={(e) =>
                                patchReveal({
                                  effect: e.target.value as StructureReveal['effect'],
                                })
                              }
                            >
                              <option value="fade">Fade</option>
                              <option value="pop">Pop</option>
                              <option value="slide">Slide up</option>
                              <option value="draw">Draw / wipe</option>
                            </select>
                          </label>
                          {revealOf(draft).mode === 'stagger' && (
                            <label>
                              Stagger (ms)
                              <input
                                type="number"
                                min={0}
                                max={MAX_STAGGER_MS}
                                step={50}
                                value={revealOf(draft).staggerMs}
                                onChange={(e) =>
                                  patchReveal({ staggerMs: Number(e.target.value) })
                                }
                              />
                            </label>
                          )}
                          <label>
                            Order
                            <select
                              value={revealOf(draft).order}
                              onChange={(e) =>
                                patchReveal({
                                  order: e.target.value as StructureReveal['order'],
                                })
                              }
                              title="Natural reading order (pyramid: bottom→top) or reversed"
                            >
                              <option value="forward">Natural</option>
                              <option value="reverse">Reversed</option>
                            </select>
                          </label>
                        </>
                      )}
                      <button type="button" className="btn" onClick={previewReveal}>
                        {revealOf(draft).mode === 'click-steps'
                          ? `▶ Reveal next (${Math.min(previewCount, revealUnitCount(normalized ?? draft))}/${revealUnitCount(normalized ?? draft)})`
                          : '▶ Preview reveal'}
                      </button>
                    </div>
                    <p className="muted small">
                      {revealOf(draft).mode === 'click-steps'
                        ? 'Each Next / → / stage click reveals one more item before the story advances.'
                        : revealOf(draft).mode === 'stagger'
                          ? 'Items animate in one by one when the structure is revealed.'
                          : 'The whole diagram appears at once.'}
                    </p>
                  </fieldset>

                  <div className="structure-items-head">
                    <strong>
                      Items ({draft.items.length}/{meta.maxItems})
                    </strong>
                    <button
                      type="button"
                      onClick={addItem}
                      disabled={draft.items.length >= meta.maxItems}
                    >
                      ＋ Add item
                    </button>
                  </div>
                  {draft.items.map((it, index) => (
                    <div key={it.id} className="structure-item-editor">
                      <div className="structure-item-row">
                        <input
                          className="structure-item-icon-input"
                          value={it.icon ?? ''}
                          maxLength={8}
                          placeholder="✦"
                          title="Icon (emoji)"
                          onChange={(e) => patchItem(it.id, { icon: e.target.value })}
                        />
                        <input
                          className="structure-item-label-input"
                          value={it.label}
                          maxLength={80}
                          placeholder="Label"
                          onChange={(e) => patchItem(it.id, { label: e.target.value })}
                        />
                        <input
                          type="color"
                          value={it.color ?? '#4f6df5'}
                          title="Item color"
                          onChange={(e) => patchItem(it.id, { color: e.target.value })}
                        />
                        <button type="button" onClick={() => moveItem(index, -1)} disabled={index === 0} title="Move up">↑</button>
                        <button
                          type="button"
                          onClick={() => moveItem(index, 1)}
                          disabled={index === draft.items.length - 1}
                          title="Move down"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchDraft({ items: draft.items.filter((x) => x.id !== it.id) })
                          }
                          disabled={draft.items.length <= meta.minItems}
                          title="Remove item"
                        >
                          🗑
                        </button>
                      </div>
                      {draft.kind !== 'toggles' && (
                        <input
                          className="structure-item-desc-input"
                          value={it.description ?? ''}
                          maxLength={240}
                          placeholder="Description (optional)"
                          onChange={(e) => patchItem(it.id, { description: e.target.value })}
                        />
                      )}
                      {meta.childrenLabel && (
                        <textarea
                          className="structure-item-children-input"
                          value={(it.children ?? []).join('\n')}
                          placeholder={meta.childrenLabel}
                          rows={Math.min(5, Math.max(2, (it.children?.length ?? 0) + 1))}
                          onChange={(e) =>
                            patchItem(it.id, {
                              children: e.target.value
                                .split('\n')
                                .map((s) => s.trim())
                                .filter(Boolean)
                                .slice(0, 8),
                            })
                          }
                        />
                      )}
                      {draft.kind === 'toggles' && (
                        <div className="structure-toggle-editor">
                          <select
                            value={it.contentType ?? 'explanation'}
                            onChange={(e) =>
                              patchItem(it.id, {
                                contentType: e.target.value as StructureItem['contentType'],
                              })
                            }
                            aria-label="Toggle content type"
                          >
                            <option value="explanation">💡 Explanation block</option>
                            <option value="markdown">📝 Markdown block</option>
                            <option value="page">⤵ Link to a page</option>
                            <option value="workflow">➡️ Workflow steps</option>
                          </select>
                          {it.contentType === 'page' ? (
                            <>
                              <select
                                value={it.pageId ?? ''}
                                onChange={(e) => patchItem(it.id, { pageId: e.target.value })}
                                aria-label="Linked page"
                              >
                                <option value="">Choose a page…</option>
                                {pages.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.kind === 'document' ? '📝 ' : ''}{p.name}
                                  </option>
                                ))}
                              </select>
                              <textarea
                                value={it.content ?? ''}
                                maxLength={4000}
                                rows={2}
                                placeholder="Intro text shown above the Open button (optional)"
                                onChange={(e) => patchItem(it.id, { content: e.target.value })}
                              />
                            </>
                          ) : it.contentType === 'workflow' ? (
                            <textarea
                              value={(it.steps ?? []).join('\n')}
                              rows={4}
                              placeholder={'Workflow steps, one per line\nFirst\nSecond\nThird'}
                              onChange={(e) =>
                                patchItem(it.id, {
                                  steps: e.target.value
                                    .split('\n')
                                    .map((s) => s.trim())
                                    .filter(Boolean)
                                    .slice(0, 10),
                                })
                              }
                            />
                          ) : (
                            <textarea
                              value={it.content ?? ''}
                              maxLength={4000}
                              rows={4}
                              placeholder={
                                it.contentType === 'markdown'
                                  ? '## Markdown\n\nWrite **markdown** here…'
                                  : 'Write the explanation that appears in the big block…'
                              }
                              onChange={(e) => patchItem(it.id, { content: e.target.value })}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="structure-builder-foot">
            <button type="button" onClick={onClose}>Cancel</button>
            <span className="structure-builder-foot-spacer" />
            <button type="button" onClick={saveReusable} disabled={tab !== 'editor'}>
              💾 Save as reusable
            </button>
            <button
              type="button"
              className="structure-builder-done"
              onClick={done}
              disabled={tab !== 'editor' || !normalized}
            >
              ✓ Done — {implodeObjects?.length ? 'replace selection' : editing ? 'update object' : 'add to page'}
            </button>
          </div>
          <div
            className="structure-builder-resize"
            onPointerDown={startDrag('resize')}
            title="Drag to resize"
            aria-hidden
          />
        </>
      )}
    </div>
  );
}
