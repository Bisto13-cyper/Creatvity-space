import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import type { Group, Page, StudioObject } from '../core/types';
import { markdownPreview } from '../core/markdown';

interface Props {
  page: Page;
  selectedIds: string[];
  /** Select a set of object ids; additive = Shift/Ctrl/Cmd toggle. */
  onSelect: (ids: string[], additive: boolean) => void;
  onToggleObjectVisible: (id: string) => void;
  onToggleObjectLocked: (id: string) => void;
  onToggleGroupVisible: (id: string) => void;
  onToggleGroupLocked: (id: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  /** Move the dragged layer block (object id or `group:<id>`) to the target row. */
  onReorderLayer: (dragKey: string, targetKey: string) => void;
  onNudgeLayer: (key: string, dir: 1 | -1) => void;
  /** 🎨 Convert this group's members into one structure (builder). */
  onConvertGroupToStructure: (memberIds: string[]) => void;
  /** ↩ Exact restore for a group exploded from a structure. */
  onRestoreGroupStructure: (memberIds: string[]) => void;
}

const TYPE_ICON: Record<StudioObject['type'], string> = {
  text: 'T',
  shape: '▭',
  note: '🗒',
  image: '🖼',
  container: '▦',
  drawing: '✏️',
  plugin: '🧩',
  structure: '🎨',
  chart: '📊',
  slider: '🎚️',
  equation: '∑',
};

/** Fixed row geometry (mirrored in styles.css) — windowing math needs it. */
const ROW_HEIGHT = 34;
const ROW_GAP = 2;
const ROW_PITCH = ROW_HEIGHT + ROW_GAP;
/** Lists at or below this many rows render in full (legacy behavior). */
const VIRTUALIZE_THRESHOLD = 100;
/** Extra rows mounted above/below the visible window. */
const OVERSCAN = 8;

export function objectLabel(o: StudioObject): string {
  if (o.type === 'drawing') return 'Drawing';
  if (o.type === 'plugin') {
    const raw = (o.properties.text ?? '').split('\n')[0].trim().slice(0, 28);
    return raw || o.properties.pluginTitle || 'Plugin card';
  }
  const raw = o.properties.text || (o.type === 'image' ? o.properties.alt ?? '' : '');
  const text = o.type === 'note'
    ? markdownPreview(raw)
    : raw.split('\n')[0].trim().slice(0, 28);
  return text || o.type;
}

type LayerRow =
  | { key: string; kind: 'object'; object: StudioObject; indented: boolean }
  | { key: string; kind: 'group'; group: Group; members: StudioObject[] };

/**
 * Layers for the active page, topmost first (reverse of objects array order).
 * Groups render as one collapsible row with members indented; members are
 * kept contiguous in z-order by the grouping actions, so a group row maps to
 * one contiguous block when reordering.
 *
 * Large lists are windowed (hand-rolled, fixed row height): only rows near
 * the scroll position mount, inside a spacer of the full list height.
 * Drag-to-reorder keeps working on mounted rows, auto-scrolls near the
 * container edges, and dropping on the spacer targets the row under the
 * pointer. Memoized so canvas pan/zoom doesn't re-render the panel.
 */
export const LayersPanel = memo(function LayersPanel(p: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTopState] = useState(0);
  const scrollTopRef = useRef(0);
  const setScrollTop = (value: number) => {
    scrollTopRef.current = value;
    setScrollTopState(value);
  };
  const [listHeight, setListHeight] = useState(0);
  /** Pointer Y during an HTML5 drag, for edge auto-scroll. */
  const dragPointerY = useRef<number | null>(null);
  /** Mirror of dragKey for handlers that may fire before a re-render. */
  const dragKeyRef = useRef<string | null>(null);
  const setDrag = (key: string | null) => {
    dragKeyRef.current = key;
    setDragKey(key);
  };

  const selected = useMemo(() => new Set(p.selectedIds), [p.selectedIds]);
  const groupById = useMemo(
    () => new Map(p.page.groups.map((g) => [g.id, g])),
    [p.page.groups],
  );
  const membersByGroup = useMemo(() => {
    const map = new Map<string, StudioObject[]>();
    for (const o of p.page.objects) {
      if (!o.groupId) continue;
      const list = map.get(o.groupId);
      if (list) list.push(o);
      else map.set(o.groupId, [o]);
    }
    return map;
  }, [p.page.objects]);

  // Flatten to rows: topmost first; each group emitted once (at its topmost
  // member) with members indented below it unless collapsed.
  const rows = useMemo<LayerRow[]>(() => {
    const out: LayerRow[] = [];
    const emittedGroups = new Set<string>();
    for (const o of [...p.page.objects].reverse()) {
      if (o.groupId && groupById.has(o.groupId)) {
        if (emittedGroups.has(o.groupId)) continue;
        emittedGroups.add(o.groupId);
        const g = groupById.get(o.groupId)!;
        const members = membersByGroup.get(g.id) ?? [];
        out.push({ key: `group:${g.id}`, kind: 'group', group: g, members });
        if (!collapsed.has(g.id)) {
          for (const m of [...members].reverse()) {
            out.push({ key: m.id, kind: 'object', object: m, indented: true });
          }
        }
      } else {
        out.push({ key: o.id, kind: 'object', object: o, indented: false });
      }
    }
    return out;
  }, [p.page.objects, groupById, membersByGroup, collapsed]);

  const virtualized = rows.length > VIRTUALIZE_THRESHOLD;

  /* Measure the scroll container (height changes with the right panel). */
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => {
      setListHeight(el.clientHeight);
      // Collapsing the section CSS-hides (keepMounted) this list, which
      // can reset the DOM scroll offset; restore the windowed position.
      if (el.clientHeight > 0 && Math.abs(el.scrollTop - scrollTopRef.current) > 1) {
        el.scrollTop = scrollTopRef.current;
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  /*
   * Keep the selection visible: when selection changes (canvas click,
   * search jump, …) and its first row is outside the list viewport, scroll
   * it into view. Clicking a layer row itself is already visible, so this
   * is a no-op then. Select-all-scale selections don't yank the list.
   */
  const lastSelectionKey = useRef('');
  useEffect(() => {
    const key = `${p.page.id}:${p.selectedIds.join(',')}`;
    if (key === lastSelectionKey.current) return;
    lastSelectionKey.current = key;
    const el = listRef.current;
    if (!el || p.selectedIds.length === 0 || p.selectedIds.length > 50) return;
    const index = rows.findIndex((row) =>
      row.kind === 'object'
        ? selected.has(row.object.id)
        : row.members.some((m) => selected.has(m.id)),
    );
    if (index < 0) return;
    const top = index * ROW_PITCH;
    const bottom = top + ROW_HEIGHT;
    if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 2 + ROW_HEIGHT / 2);
      setScrollTop(el.scrollTop);
    }
    // rows identity changes on reorder/collapse; only selection should scroll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.selectedIds, p.page.id]);

  /* Edge auto-scroll while dragging a row over the list. */
  useEffect(() => {
    if (!dragKey) return;
    const timer = window.setInterval(() => {
      const el = listRef.current;
      const y = dragPointerY.current;
      if (!el || y === null) return;
      const rect = el.getBoundingClientRect();
      const EDGE = 42;
      const STEP = 14;
      if (y < rect.top + EDGE) el.scrollTop -= STEP;
      else if (y > rect.bottom - EDGE) el.scrollTop += STEP;
      else return;
      setScrollTop(el.scrollTop);
    }, 50);
    return () => window.clearInterval(timer);
  }, [dragKey]);

  const toggleCollapsed = (gid: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      return next;
    });

  const finishDrop = (targetKey: string, e: DragEvent) => {
    e.preventDefault();
    const dragged = dragKeyRef.current ?? e.dataTransfer.getData('text/plain');
    setDrag(null);
    setDropKey(null);
    dragPointerY.current = null;
    if (dragged && dragged !== targetKey) p.onReorderLayer(dragged, targetKey);
  };

  const rowHandlers = (key: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      setDrag(key);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', key);
    },
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      dragPointerY.current = e.clientY;
      setDropKey(key);
    },
    onDragLeave: () => setDropKey((k) => (k === key ? null : k)),
    onDrop: (e: DragEvent) => finishDrop(key, e),
    onDragEnd: () => {
      setDrag(null);
      setDropKey(null);
      dragPointerY.current = null;
    },
  });

  /** Row under a pointer position in the (possibly virtual) list. */
  const rowKeyAtPointer = (clientY: number): string | null => {
    const el = listRef.current;
    if (!el || rows.length === 0) return null;
    const rect = el.getBoundingClientRect();
    const offset = clientY - rect.top + el.scrollTop;
    const index = Math.min(rows.length - 1, Math.max(0, Math.floor(offset / ROW_PITCH)));
    return rows[index].key;
  };

  const eyeLock = (
    visible: boolean,
    locked: boolean,
    onEye: () => void,
    onLock: () => void,
    label: string,
  ) => (
    <span className="layer-toggles">
      <button
        className={`layer-toggle ${visible ? '' : 'is-off'}`}
        title={visible ? `Hide ${label}` : `Show ${label}`}
        onClick={(e) => {
          e.stopPropagation();
          onEye();
        }}
      >
        {visible ? '👁' : '🚫'}
      </button>
      <button
        className={`layer-toggle ${locked ? 'is-on' : ''}`}
        title={locked ? `Unlock ${label}` : `Lock ${label}`}
        onClick={(e) => {
          e.stopPropagation();
          onLock();
        }}
      >
        {locked ? '🔒' : '🔓'}
      </button>
    </span>
  );

  const nudge = (key: string) => (
    <span className="layer-nudge">
      <button
        className="layer-toggle"
        title="Bring forward"
        onClick={(e) => {
          e.stopPropagation();
          p.onNudgeLayer(key, 1);
        }}
      >
        ↑
      </button>
      <button
        className="layer-toggle"
        title="Send backward"
        onClick={(e) => {
          e.stopPropagation();
          p.onNudgeLayer(key, -1);
        }}
      >
        ↓
      </button>
    </span>
  );

  const renderRow = (row: LayerRow, index: number) => {
    const style = virtualized
      ? { top: index * ROW_PITCH, height: ROW_HEIGHT }
      : undefined;
    const virtualClass = virtualized ? ' is-virtual-row' : '';
    if (row.kind === 'object') {
      const o = row.object;
      const group = o.groupId ? groupById.get(o.groupId) : undefined;
      const effVisible = o.visible !== false && group?.visible !== false;
      const effLocked = o.locked === true || group?.locked === true;
      return (
        <div
          key={o.id}
          {...rowHandlers(o.id)}
          style={style}
          className={[
            'layer-row',
            row.indented ? 'is-indented' : '',
            selected.has(o.id) ? 'is-selected' : '',
            effVisible ? '' : 'is-hidden-layer',
            dropKey === o.id ? 'is-drop-target' : '',
          ].join(' ') + virtualClass}
          onClick={(e: MouseEvent) =>
            p.onSelect([o.id], e.shiftKey || e.ctrlKey || e.metaKey)
          }
          title={`${o.type} · ${o.id}${effLocked ? ' · locked' : ''}`}
        >
          <span className="layer-icon">{o.type === 'plugin' ? (o.properties.pluginIcon ?? TYPE_ICON.plugin) : TYPE_ICON[o.type]}</span>
          <span className="layer-name">{objectLabel(o)}</span>
          {nudge(o.id)}
          {eyeLock(
            o.visible !== false,
            o.locked === true,
            () => p.onToggleObjectVisible(o.id),
            () => p.onToggleObjectLocked(o.id),
            objectLabel(o),
          )}
        </div>
      );
    }
    const g = row.group;
    const members = row.members;
    const allSelected = members.length > 0 && members.every((m) => selected.has(m.id));
    const key = row.key;
    return (
      <div
        key={key}
        {...rowHandlers(key)}
        style={style}
        className={[
          'layer-row is-group',
          allSelected ? 'is-selected' : '',
          g.visible === false ? 'is-hidden-layer' : '',
          dropKey === key ? 'is-drop-target' : '',
        ].join(' ') + virtualClass}
        onClick={(e: MouseEvent) =>
          p.onSelect(
            members.map((m) => m.id),
            e.shiftKey || e.ctrlKey || e.metaKey,
          )
        }
        onDoubleClick={() => {
          const name = window.prompt('Group name:', g.name);
          if (name !== null && name.trim()) p.onRenameGroup(g.id, name.trim());
        }}
        title={`Group · ${members.length} objects · double-click to rename`}
      >
        <button
          className="layer-toggle"
          title={collapsed.has(g.id) ? 'Expand group' : 'Collapse group'}
          onClick={(e) => {
            e.stopPropagation();
            toggleCollapsed(g.id);
          }}
        >
          {collapsed.has(g.id) ? '▸' : '▾'}
        </button>
        <span className="layer-icon">⧉</span>
        <span className="layer-name">
          {g.name} <span className="muted">({members.length})</span>
        </span>
        {g.explodedFrom ? (
          <button
            className="layer-toggle"
            title="Restore the exact structure this group was exploded from"
            onClick={(e) => {
              e.stopPropagation();
              p.onRestoreGroupStructure(members.map((m) => m.id));
            }}
          >
            ↩
          </button>
        ) : (
          <button
            className="layer-toggle"
            title="Convert this group into a structure (Customization builder)"
            onClick={(e) => {
              e.stopPropagation();
              p.onConvertGroupToStructure(members.map((m) => m.id));
            }}
          >
            🎨
          </button>
        )}
        {nudge(key)}
        {eyeLock(
          g.visible !== false,
          g.locked === true,
          () => p.onToggleGroupVisible(g.id),
          () => p.onToggleGroupLocked(g.id),
          `group ${g.name}`,
        )}
      </div>
    );
  };

  // Window: rows intersecting the scroll viewport plus overscan. The
  // dragged row and drop target stay mounted so HTML5 drag never loses
  // its source/target mid-gesture during auto-scroll.
  let windowStart = 0;
  let windowEnd = rows.length;
  if (virtualized) {
    const height = listHeight || ROW_PITCH * 12;
    windowStart = Math.max(0, Math.floor(scrollTop / ROW_PITCH) - OVERSCAN);
    windowEnd = Math.min(
      rows.length,
      Math.ceil((scrollTop + height) / ROW_PITCH) + OVERSCAN,
    );
  }
  const visibleRows = rows
    .map((row, index) => ({ row, index }))
    .filter(
      ({ row, index }) =>
        !virtualized ||
        (index >= windowStart && index < windowEnd) ||
        row.key === dragKey ||
        row.key === dropKey,
    );

  return (
    <section className="layers-panel">
      <div
        ref={listRef}
        className="layer-list"
        onScroll={(e) => {
          // Ignore the scroll-to-0 fired when the section collapses
          // (keepMounted CSS-hide); scrollTopRef must keep the position
          // to restore on expand.
          if (e.currentTarget.clientHeight === 0) return;
          if (virtualized) setScrollTop(e.currentTarget.scrollTop);
          else scrollTopRef.current = e.currentTarget.scrollTop;
        }}
        onDragOver={(e) => {
          if (!dragKeyRef.current) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          dragPointerY.current = e.clientY;
          // Over the spacer/gaps: target the row under the pointer.
          if (!(e.target as HTMLElement).closest('.layer-row')) {
            setDropKey(rowKeyAtPointer(e.clientY));
          }
        }}
        onDrop={(e) => {
          if ((e.target as HTMLElement).closest('.layer-row')) return;
          const target = rowKeyAtPointer(e.clientY);
          if (target) finishDrop(target, e);
        }}
      >
        {rows.length === 0 && <p className="muted small">No objects on this page yet.</p>}
        {virtualized ? (
          <div
            className="layer-list-spacer"
            style={{ height: rows.length * ROW_PITCH - ROW_GAP }}
          >
            {visibleRows.map(({ row, index }) => renderRow(row, index))}
          </div>
        ) : (
          visibleRows.map(({ row, index }) => renderRow(row, index))
        )}
      </div>
    </section>
  );
});
