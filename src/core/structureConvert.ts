import type {
  Connection,
  ExplodedFrom,
  Group,
  Page,
  StructureConfig,
  StructureItem,
  StructureKind,
  StudioObject,
} from './types';
import { createObject, uid } from './project';
import {
  STRUCTURE_META,
  STRUCTURE_PALETTE,
  cloneStructure,
  columnBoxes,
  cyclePositions,
  funnelWidths,
  isValidStructureColor,
  matrixBoxes,
  nestedRects,
  normalizeStructure,
  pyramidWidths,
  staircaseBoxes,
  vennCircles,
} from './structures';

/**
 * 💥 Explode / 🎨 implode: structure object ⇄ native editable objects.
 *
 * Explode replaces one `structure` object with a GROUP of ordinary
 * objects (shapes/text/notes/containers + connections) laid out from the
 * same geometry the renderer uses, inside the structure's current bounds.
 * The group (and its representative title/center object) carries an
 * `explodedFrom` snapshot, so implode can restore the EXACT original
 * config + bounds. Without that metadata, implode infers items from the
 * selected objects' labels/colors in reading order and the user picks the
 * target kind in the builder.
 *
 * Pure module: App.tsx owns committing (one undo step), selection, and
 * remapping page-level references (connections/steps/triggers).
 */

export interface ExplodeResult {
  objects: StudioObject[];
  connections: Connection[];
  group: Group;
  /** Title/center object: external connections & triggers retarget here. */
  representativeId: string;
  config: StructureConfig;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const colorOf = (it: StructureItem, fallback = '#4f6df5') => it.color ?? fallback;
const labelOf = (it: StructureItem) => `${it.icon ? `${it.icon} ` : ''}${it.label}`;
const itemText = (it: StructureItem) =>
  it.description ? `${labelOf(it)}\n${it.description}` : labelOf(it);

/** Hex color + alpha suffix (for venn/nested translucency); passthrough else. */
function withAlpha(color: string, alphaHex: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `${color}${alphaHex}` : color;
}

interface Rect { x: number; y: number; width: number; height: number }

/**
 * Convert a structure object into native objects + connections + group.
 * Returns null when the object isn't a (valid) structure. All geometry is
 * inside the object's bounds (title strip included when shown).
 */
export function explodeStructure(obj: StudioObject): ExplodeResult | null {
  if (obj.type !== 'structure') return null;
  const config = normalizeStructure(obj.properties.structure);
  if (!config) return null;
  const { kind, items, options } = config;
  const accent = options?.accent ?? '#7c5cff';
  const bounds: Rect = { ...obj.position, ...obj.size };
  const showTitle = options?.showTitle !== false && config.title.trim().length > 0;
  const titleH = showTitle ? clamp(bounds.height * 0.1, 30, 44) : 0;
  const body: Rect = {
    x: bounds.x + 10,
    y: bounds.y + titleH + 6,
    width: Math.max(60, bounds.width - 20),
    height: Math.max(60, bounds.height - titleH - 16),
  };

  const objects: StudioObject[] = [];
  const connections: Connection[] = [];
  const groupId = uid('group');

  const mk = (
    type: StudioObject['type'],
    x: number,
    y: number,
    width: number,
    height: number,
    properties: StudioObject['properties'],
  ): StudioObject => {
    const o = createObject(type, { x: Math.round(x), y: Math.round(y) }, {
      size: { width: Math.max(24, Math.round(width)), height: Math.max(24, Math.round(height)) },
      properties,
      groupId,
      visible: obj.visible,
    });
    objects.push(o);
    return o;
  };
  const shape = (
    x: number, y: number, w: number, h: number,
    text: string, fill: string, shapeKind: 'rect' | 'circle' = 'rect', fontSize = 15,
  ) =>
    mk('shape', x, y, w, h, {
      text, shape: shapeKind, fill, color: '#ffffff', fontSize,
    });
  const textObj = (x: number, y: number, w: number, h: number, text: string, fontSize = 15, color = '#f4f4f8') =>
    mk('text', x, y, w, h, { text, fontSize, color });
  const note = (x: number, y: number, w: number, h: number, text: string, fill = '#f7d774') =>
    mk('note', x, y, w, h, { text, fill, color: '#3a2f10', fontSize: 14 });
  const container = (x: number, y: number, w: number, h: number, text: string, fill: string, extra: StudioObject['properties'] = {}) =>
    mk('container', x, y, w, h, { text, fill, color: '#f4f4f8', fontSize: 15, ...extra });
  const connect = (from: StudioObject, to: StudioObject, label?: string) => {
    if (from.id === to.id) return;
    connections.push({ id: uid('conn'), fromId: from.id, toId: to.id, ...(label ? { label } : {}) });
  };

  /* Title first (bottom of the group z-order is fine; representative). */
  let representative: StudioObject | null = null;
  if (showTitle) {
    representative = textObj(bounds.x + 10, bounds.y + 4, bounds.width - 20, titleH, config.title, 22);
  }

  const cx = body.x + body.width / 2;
  const cy = body.y + body.height / 2;

  if (kind === 'cycle' || kind === 'radial') {
    const radius = Math.min(body.width, body.height) * (kind === 'cycle' ? 0.36 : 0.37);
    const nodeW = clamp(body.width * 0.26, 84, 170);
    const nodeH = clamp(body.height * 0.2, 52, 96);
    const centerSize = clamp(Math.min(body.width, body.height) * 0.3, 76, 150);
    const center = shape(
      cx - centerSize / 2, cy - centerSize / 2, centerSize, centerSize,
      options?.centerLabel ?? config.title, accent, 'circle', 16,
    );
    representative = representative ?? center;
    const positions = cyclePositions(items.length, cx, cy, radius);
    const nodes = items.map((it, i) =>
      shape(
        positions[i].x - nodeW / 2, positions[i].y - nodeH / 2, nodeW, nodeH,
        kind === 'cycle' ? labelOf(it) : itemText(it), colorOf(it),
        kind === 'cycle' ? 'circle' : 'rect',
      ),
    );
    if (kind === 'cycle') {
      nodes.forEach((n, i) => connect(n, nodes[(i + 1) % nodes.length]));
    } else {
      nodes.forEach((n, i) => {
        connect(center, n);
        // Sub-branches become small notes fanned beyond the branch node.
        const kids = it_children(items[i]);
        kids.forEach((child, j) => {
          const spread = (j - (kids.length - 1) / 2) * 0.32;
          const angle = positions[i].angle + spread;
          const dist = radius + Math.min(body.width, body.height) * 0.16;
          const chipW = clamp(body.width * 0.2, 70, 130);
          const chip = note(
            cx + Math.cos(angle) * dist - chipW / 2,
            cy + Math.sin(angle) * dist - 20,
            chipW, 40, child, withAlpha(colorOf(items[i]), 'cc'),
          );
          connect(n, chip);
        });
      });
    }
  } else if (kind === 'flow' || kind === 'staircase') {
    if (kind === 'flow') {
      const vertical = options?.direction === 'vertical';
      const n = items.length;
      const gap = 34;
      const nodes = items.map((it, i) => {
        if (vertical) {
          const h = (body.height - gap * (n - 1)) / n;
          return shape(body.x + body.width * 0.18, body.y + i * (h + gap), body.width * 0.64, h,
            `${i + 1}. ${itemText(it)}`, colorOf(it));
        }
        const w = (body.width - gap * (n - 1)) / n;
        return shape(body.x + i * (w + gap), body.y + body.height * 0.22, w, body.height * 0.56,
          `${i + 1}. ${itemText(it)}`, colorOf(it));
      });
      nodes.forEach((node, i) => { if (i < nodes.length - 1) connect(node, nodes[i + 1]); });
      representative = representative ?? nodes[0];
    } else {
      const boxes = staircaseBoxes(items.length, body.width, body.height, options?.variant === 'down');
      const nodes = boxes.map((b, i) =>
        shape(body.x + b.x + 3, body.y + b.y, b.width - 6, b.height, itemText(items[i]), colorOf(items[i])),
      );
      nodes.forEach((node, i) => { if (i < nodes.length - 1) connect(node, nodes[i + 1]); });
      representative = representative ?? nodes[0];
    }
  } else if (kind === 'pyramid' || kind === 'funnel') {
    const widths =
      kind === 'pyramid'
        ? pyramidWidths(items.length, body.width, options?.variant === 'inverted')
        : funnelWidths(items.length, body.width);
    const layerH = body.height / items.length;
    const nodes = items.map((it, i) =>
      shape(cx - widths[i] / 2, body.y + i * layerH + 2, widths[i], layerH - 4, itemText(it), colorOf(it)),
    );
    representative = representative ?? nodes[0];
  } else if (kind === 'nested') {
    const stepX = body.width / (items.length * 2 + 1);
    const stepY = body.height / (items.length * 2 + 1);
    const rects = nestedRects(items.length, body.width, body.height, stepX, stepY);
    const nodes = rects.map((r, i) =>
      container(
        body.x + r.x, body.y + r.y, r.width, r.height,
        itemText(items[i]), withAlpha(colorOf(items[i]), '2e'),
      ),
    );
    representative = representative ?? nodes[nodes.length - 1];
  } else if (kind === 'comparison' || kind === 'kanban' || kind === 'matrix') {
    const boxes =
      kind === 'matrix'
        ? matrixBoxes(body.width, body.height)
        : columnBoxes(items.length, body.width, body.height);
    const columns = boxes.map((b, i) => {
      const it = items[i];
      const col = container(
        body.x + b.x, body.y + b.y, b.width, b.height,
        labelOf(it), withAlpha(colorOf(it), '26'),
      );
      // Header strip + children rows/cards inside the column.
      shape(body.x + b.x + 6, body.y + b.y + 6, b.width - 12, 34, labelOf(it), colorOf(it), 'rect', 15);
      let rowY = body.y + b.y + 48;
      if (it.description) {
        textObj(body.x + b.x + 10, rowY, b.width - 20, 30, it.description, 13, '#c9cbe0');
        rowY += 34;
      }
      const kids = it.children ?? [];
      const rowH = kids.length
        ? clamp((body.y + b.y + b.height - rowY - 8) / kids.length, 30, 64)
        : 0;
      kids.forEach((child) => {
        if (kind === 'kanban') {
          note(body.x + b.x + 10, rowY, b.width - 20, rowH - 6, child, '#2a2e45');
        } else {
          textObj(body.x + b.x + 12, rowY, b.width - 24, rowH - 4, `• ${child}`, 14);
        }
        rowY += rowH;
      });
      return col;
    });
    if (kind === 'comparison' && items.length === 2) {
      shape(cx - 24, cy - 24, 48, 48, 'VS', accent, 'circle', 16);
    }
    representative = representative ?? columns[0];
  } else if (kind === 'toggles') {
    // Stacked title bars + expanded content blocks (all visible: native
    // objects have no accordion, so explode shows everything).
    const weights = items.map((it) => (it.contentType === 'page' ? 1.4 : 2.2));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let y = body.y;
    const bars: StudioObject[] = [];
    items.forEach((it, i) => {
      const slotH = (body.height * weights[i]) / totalWeight;
      const barH = clamp(slotH * 0.34, 30, 46);
      const bar = shape(body.x, y, body.width, barH, `▾ ${labelOf(it)}`, colorOf(it), 'rect', 16);
      bars.push(bar);
      const contentY = y + barH + 4;
      const contentH = Math.max(30, slotH - barH - 10);
      if (it.contentType === 'page') {
        container(
          body.x + 14, contentY, body.width - 28, contentH,
          it.content ? `${it.label}\n${it.content}` : `⤵ ${it.label}`,
          withAlpha(colorOf(it), '26'),
          it.pageId ? { linkedPageId: it.pageId } : {},
        );
      } else if (it.contentType === 'workflow') {
        const steps = it.steps ?? [];
        if (steps.length > 0) {
          const gap = 26;
          const stepW = (body.width - 28 - gap * (steps.length - 1)) / steps.length;
          const nodes = steps.map((s, j) =>
            shape(body.x + 14 + j * (stepW + gap), contentY, stepW, contentH,
              `${j + 1}. ${s}`, colorOf(it), 'rect', 13),
          );
          nodes.forEach((node, j) => { if (j < nodes.length - 1) connect(node, nodes[j + 1]); });
        } else if (it.content) {
          note(body.x + 14, contentY, body.width - 28, contentH, it.content);
        }
      } else {
        // explanation + markdown both become notes (markdown renders).
        note(
          body.x + 14, contentY, body.width - 28, contentH,
          it.content || it.description || it.label,
        );
      }
      y += slotH;
    });
    representative = representative ?? bars[0];
  } else if (kind === 'timeline') {
    const vertical = options?.direction === 'vertical';
    // The spine as a drawing line.
    const spine = vertical
      ? mk('drawing', cx - 4, body.y, 8, body.height, {
          points: [{ x: 4, y: 0 }, { x: 4, y: body.height }],
          stroke: accent, strokeWidth: 3,
        })
      : mk('drawing', body.x, cy - 4, body.width, 8, {
          points: [{ x: 0, y: 4 }, { x: body.width, y: 4 }],
          stroke: accent, strokeWidth: 3,
        });
    const nodes = items.map((it, i) => {
      const t = (i + 0.5) / items.length;
      const alt = i % 2 === 1;
      if (vertical) {
        const cardW = body.width * 0.38;
        const x = alt ? cx + 24 : cx - 24 - cardW;
        return shape(x, body.y + t * body.height - 34, cardW, 68, itemText(it), colorOf(it));
      }
      const cardW = clamp(body.width / items.length - 16, 84, 190);
      const x = body.x + t * body.width - cardW / 2;
      const y = alt ? cy + 26 : cy - 26 - 76;
      return shape(x, y, cardW, 76, itemText(it), colorOf(it));
    });
    nodes.forEach((node, i) => { if (i < nodes.length - 1) connect(node, nodes[i + 1]); });
    representative = representative ?? spine;
  } else if (kind === 'venn') {
    const circles = vennCircles(items.length, body.width, body.height);
    const nodes = circles.map((c, i) => {
      const circle = shape(
        body.x + c.cx - c.r, body.y + c.cy - c.r, c.r * 2, c.r * 2,
        '', withAlpha(colorOf(items[i]), '61'), 'circle',
      );
      const labelW = c.r * 1.5;
      textObj(
        body.x + c.cx - labelW / 2, body.y + c.cy - 34, labelW, 68,
        [labelOf(items[i]), ...(items[i].children ?? [])].join('\n'), 14,
      );
      return circle;
    });
    textObj(cx - 60, body.y + body.height - 30, 120, 26, '∩ shared', 14, accent);
    representative = representative ?? nodes[0];
  }

  if (!representative) representative = objects[0];
  if (!representative) return null;

  const explodedFrom: ExplodedFrom = {
    config: cloneStructure(config),
    bounds: { ...bounds },
  };
  // Representative carries the snapshot + the structure's own motion/code,
  // so presentation behavior survives the conversion as far as possible.
  representative.properties = {
    ...representative.properties,
    explodedFrom,
    ...(obj.properties.animation ? { animation: obj.properties.animation } : {}),
    ...(obj.properties.keyframes ? { keyframes: obj.properties.keyframes } : {}),
    ...(obj.properties.code ? { code: obj.properties.code, codeTrigger: obj.properties.codeTrigger } : {}),
    ...(obj.properties.triggers ? { triggers: obj.properties.triggers } : {}),
  };
  for (const o of objects) {
    o.connections = connections
      .filter((c) => c.fromId === o.id || c.toId === o.id)
      .map((c) => c.id);
  }

  return {
    objects,
    connections,
    group: {
      id: groupId,
      name: config.title,
      visible: obj.visible !== false,
      locked: false,
      explodedFrom,
    },
    representativeId: representative.id,
    config,
  };
}

function it_children(it: StructureItem): string[] {
  return it.children ?? [];
}

/* ---------------- implode: inference ---------------- */

/** Reading order: rows clustered by vertical overlap, left→right in a row. */
export function readingOrder(objects: StudioObject[]): StudioObject[] {
  const sorted = [...objects].sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
  );
  const rows: StudioObject[][] = [];
  for (const o of sorted) {
    const cy = o.position.y + o.size.height / 2;
    const row = rows.find((r) =>
      r.some((m) => cy >= m.position.y && cy <= m.position.y + m.size.height),
    );
    if (row) row.push(o);
    else rows.push([o]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.position.x - b.position.x));
}

export function selectionBounds(objects: StudioObject[]): Rect {
  const x = Math.min(...objects.map((o) => o.position.x));
  const y = Math.min(...objects.map((o) => o.position.y));
  const right = Math.max(...objects.map((o) => o.position.x + o.size.width));
  const bottom = Math.max(...objects.map((o) => o.position.y + o.size.height));
  return { x, y, width: right - x, height: bottom - y };
}

const EMOJI_PREFIX = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*)\s+/u;

function objectLabel(o: StudioObject): { label: string; icon?: string; rest: string[] } {
  let raw =
    o.type === 'structure'
      ? (normalizeStructure(o.properties.structure)?.title ?? o.properties.text ?? '')
      : o.type === 'plugin'
        ? (o.properties.text || o.properties.pluginTitle || 'Plugin card')
        : o.type === 'image'
          ? (o.properties.alt || o.properties.text || 'Image')
          : o.type === 'drawing'
            ? 'Drawing'
            : (o.properties.text ?? '');
  raw = raw.replace(/^#{1,6}\s+/, '').trim();
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  let label = (lines[0] ?? o.type).replace(/^\d+[.)]\s*/, '').replace(/^▾\s*/, '');
  let icon: string | undefined;
  const emoji = label.match(EMOJI_PREFIX);
  if (emoji) {
    icon = emoji[1];
    label = label.slice(emoji[0].length).trim();
  }
  return { label: label || o.type, icon, rest: lines.slice(1) };
}

function bulletChildren(lines: string[]): string[] {
  return lines
    .map((l) => l.replace(/^[-*•]\s*/, '').replace(/^\[[ x]\]\s*/i, '').trim())
    .filter(Boolean)
    .slice(0, 8);
}

function itemFromObject(o: StudioObject, index: number, kind: StructureKind): StructureItem {
  const { label, icon, rest } = objectLabel(o);
  const fill = o.properties.fill;
  const item: StructureItem = {
    id: `item-implode-${index}-${o.id.slice(-6)}`,
    label: label.slice(0, 80),
    color: isValidStructureColor(fill)
      ? (fill as string).replace(/#([0-9a-fA-F]{6})[0-9a-fA-F]{2}$/, '#$1')
      : STRUCTURE_PALETTE[index % STRUCTURE_PALETTE.length],
    ...(icon ? { icon } : {}),
  };
  if (kind === 'toggles') {
    if (o.type === 'container' && o.properties.linkedPageId) {
      item.contentType = 'page';
      item.pageId = o.properties.linkedPageId;
      if (rest.length) item.content = rest.join('\n');
    } else if (o.type === 'note') {
      item.contentType = 'markdown';
      item.content = (o.properties.text ?? '').slice(0, 4000);
    } else {
      item.contentType = 'explanation';
      if (rest.length) item.content = rest.join('\n');
    }
    return item;
  }
  const children = bulletChildren(rest);
  const wantsChildren = ['radial', 'comparison', 'kanban', 'matrix', 'venn'].includes(kind);
  if (wantsChildren && children.length > 0) item.children = children;
  else if (rest.length > 0) item.description = rest.join(' ').slice(0, 240);
  return item;
}

const contains = (outer: StudioObject, inner: StudioObject) => {
  const cx = inner.position.x + inner.size.width / 2;
  const cy = inner.position.y + inner.size.height / 2;
  return (
    cx > outer.position.x && cx < outer.position.x + outer.size.width &&
    cy > outer.position.y && cy < outer.position.y + outer.size.height
  );
};

/**
 * Infer a structure config of `kind` from selected objects. Containers
 * become columns/quadrants for comparison/kanban/matrix with the objects
 * inside them as children; otherwise one item per object in reading
 * order. Item count is padded/trimmed to the kind's bounds so the builder
 * always opens on a valid draft.
 */
export function inferStructureConfig(
  objects: StudioObject[],
  kind: StructureKind,
  title?: string,
): StructureConfig {
  const meta = STRUCTURE_META[kind];
  const ordered = readingOrder(objects.filter((o) => o.type !== 'drawing'));
  let items: StructureItem[];

  if (['comparison', 'kanban', 'matrix'].includes(kind)) {
    const containers = ordered.filter((o) => o.type === 'container');
    if (containers.length >= 2) {
      items = containers.map((col, i) => {
        const item = itemFromObject(col, i, kind);
        const inside = ordered.filter(
          (o) => o.id !== col.id && o.type !== 'container' && contains(col, o),
        );
        const children = inside
          .map((o) => objectLabel(o).label)
          .filter((l) => l && l !== item.label)
          .slice(0, 8);
        if (children.length > 0) item.children = children;
        return item;
      });
    } else {
      items = ordered.map((o, i) => itemFromObject(o, i, kind));
    }
  } else if (kind === 'toggles') {
    // Title-bar + content pairs (exploded toggles) fold back together:
    // a shape followed by a note/container becomes one toggle.
    items = [];
    for (let i = 0; i < ordered.length; i++) {
      const o = ordered[i];
      const next = ordered[i + 1];
      if (
        o.type === 'shape' && next &&
        (next.type === 'note' || next.type === 'container') &&
        Math.abs(next.position.x - o.position.x) < 60
      ) {
        const item = itemFromObject(next, items.length, kind);
        item.label = objectLabel(o).label.slice(0, 80);
        item.color = itemFromObject(o, items.length, kind).color;
        items.push(item);
        i += 1;
      } else {
        items.push(itemFromObject(o, items.length, kind));
      }
    }
  } else {
    items = ordered.map((o, i) => itemFromObject(o, i, kind));
  }

  items = items.slice(0, meta.maxItems);
  while (items.length < meta.minItems) {
    items.push({
      id: `item-implode-pad-${items.length}`,
      label: `Item ${items.length + 1}`,
      color: STRUCTURE_PALETTE[items.length % STRUCTURE_PALETTE.length],
    });
  }
  const config: StructureConfig = {
    kind,
    title: (title?.trim() || 'Converted structure').slice(0, 120),
    items,
    ...(kind === 'cycle' || kind === 'radial'
      ? { options: { centerLabel: (title?.trim() || 'Topic').slice(0, 80) } }
      : kind === 'flow' || kind === 'timeline' || kind === 'staircase'
        ? { options: { direction: 'horizontal' as const } }
        : {}),
  };
  return normalizeStructure(config) ?? config;
}

/** Heuristic starting kind for implode when there's no exact snapshot. */
export function suggestStructureKind(objects: StudioObject[]): StructureKind {
  const containers = objects.filter((o) => o.type === 'container');
  const circles = objects.filter(
    (o) => o.type === 'shape' && o.properties.shape === 'circle',
  );
  if (containers.some((o) => o.properties.linkedPageId)) return 'toggles';
  if (circles.length >= 2 && circles.length <= 3 && objects.length <= 6) return 'venn';
  if (containers.length >= 2 && containers.length <= 3) return 'comparison';
  if (containers.length === 4) return 'matrix';
  if (objects.some((o) => o.type === 'note') && objects.length >= 2) return 'toggles';
  return 'flow';
}

/**
 * Exact-restore snapshot for a selection, if it came from an explode:
 * the group record wins, else any selected object's mirrored snapshot.
 */
export function explodedSnapshotFor(
  page: Page,
  selectedIds: string[],
): ExplodedFrom | null {
  const selected = page.objects.filter((o) => selectedIds.includes(o.id));
  const groupIds = new Set(selected.map((o) => o.groupId).filter(Boolean));
  for (const g of page.groups) {
    if (groupIds.has(g.id) && g.explodedFrom) {
      const config = normalizeStructure(g.explodedFrom.config);
      if (config) return { config, bounds: g.explodedFrom.bounds };
    }
  }
  for (const o of selected) {
    const snap = o.properties.explodedFrom;
    if (snap && typeof snap === 'object') {
      const config = normalizeStructure((snap as ExplodedFrom).config);
      const b = (snap as ExplodedFrom).bounds;
      if (config && b && Number.isFinite(b.x) && Number.isFinite(b.width)) {
        return { config, bounds: b };
      }
    }
  }
  return null;
}
