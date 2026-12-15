import { useState, type DragEvent, type MouseEvent } from 'react';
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
}

const TYPE_ICON: Record<StudioObject['type'], string> = {
  text: 'T',
  shape: '▭',
  note: '🗒',
  image: '🖼',
  container: '▦',
  drawing: '✏️',
  plugin: '🧩',
};

export function objectLabel(o: StudioObject): string {
  if (o.type === 'drawing') return 'Drawing';
  if (o.type === 'plugin') {
    const raw = (o.properties.text ?? '').split('\n')[0].trim().slice(0, 28);
    return raw || o.properties.pluginTitle || 'Plugin card';
  }
  const raw = o.properties.text ?? '';
  const text = o.type === 'note'
    ? markdownPreview(raw)
    : raw.split('\n')[0].trim().slice(0, 28);
  return text || o.type;
}

/**
 * Layers for the active page, topmost first (reverse of objects array order).
 * Groups render as one collapsible row with members indented; members are
 * kept contiguous in z-order by the grouping actions, so a group row maps to
 * one contiguous block when reordering.
 */
export function LayersPanel(p: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);

  const selected = new Set(p.selectedIds);
  const groupById = new Map(p.page.groups.map((g) => [g.id, g]));
  const membersOf = (gid: string) => p.page.objects.filter((o) => o.groupId === gid);

  const toggleCollapsed = (gid: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      return next;
    });

  const rowHandlers = (key: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      setDragKey(key);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', key);
    },
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropKey(key);
    },
    onDragLeave: () => setDropKey((k) => (k === key ? null : k)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const dragged = dragKey ?? e.dataTransfer.getData('text/plain');
      setDragKey(null);
      setDropKey(null);
      if (dragged && dragged !== key) p.onReorderLayer(dragged, key);
    },
    onDragEnd: () => {
      setDragKey(null);
      setDropKey(null);
    },
  });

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

  const objectRow = (o: StudioObject, indented: boolean) => {
    const group = o.groupId ? groupById.get(o.groupId) : undefined;
    const effVisible = o.visible !== false && group?.visible !== false;
    const effLocked = o.locked === true || group?.locked === true;
    return (
      <div
        key={o.id}
        {...rowHandlers(o.id)}
        className={[
          'layer-row',
          indented ? 'is-indented' : '',
          selected.has(o.id) ? 'is-selected' : '',
          effVisible ? '' : 'is-hidden-layer',
          dropKey === o.id ? 'is-drop-target' : '',
        ].join(' ')}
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
  };

  const groupRow = (g: Group) => {
    const members = membersOf(g.id);
    const allSelected = members.length > 0 && members.every((m) => selected.has(m.id));
    const key = `group:${g.id}`;
    return (
      <div
        key={key}
        {...rowHandlers(key)}
        className={[
          'layer-row is-group',
          allSelected ? 'is-selected' : '',
          g.visible === false ? 'is-hidden-layer' : '',
          dropKey === key ? 'is-drop-target' : '',
        ].join(' ')}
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

  // Topmost first; emit each group once (at its topmost member) with members.
  const rows: React.ReactNode[] = [];
  const emittedGroups = new Set<string>();
  for (const o of [...p.page.objects].reverse()) {
    if (o.groupId && groupById.has(o.groupId)) {
      if (emittedGroups.has(o.groupId)) continue;
      emittedGroups.add(o.groupId);
      const g = groupById.get(o.groupId)!;
      rows.push(groupRow(g));
      if (!collapsed.has(g.id)) {
        for (const m of [...membersOf(g.id)].reverse()) rows.push(objectRow(m, true));
      }
    } else {
      rows.push(objectRow(o, false));
    }
  }

  return (
    <section className="layers-panel">
      <div className="section-head">
        <span>Layers</span>
        <span className="muted small">top = front · drag to reorder</span>
      </div>
      <div className="layer-list">
        {rows.length === 0 && <p className="muted small">No objects on this page yet.</p>}
        {rows}
      </div>
    </section>
  );
}
