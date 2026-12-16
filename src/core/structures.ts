import { DEFAULT_NEW_STRUCTURE_REVEAL, normalizeReveal } from './structureReveal';
import type {
  ExplodedFrom,
  StructureConfig,
  StructureItem,
  StructureKind,
  ToggleContentType,
} from './types';

/**
 * Customization: Structure Builder core (pure, no DOM/React).
 *
 * A structure is a whole diagram stored as ONE object
 * (type 'structure', properties.structure). This module owns:
 * - the kind catalog (7 requested + 6 creative additions) with defaults
 * - config validation/normalization used by EVERY entry path (builder,
 *   import, Code Studio/plugin patches, reusable library) — the backend
 *   mirrors these rules in backend/app/objects.py
 * - layout math (cycle/radial angles, pyramid widths, grids…) shared by
 *   the React renderer, the SVG exporter, and unit tests
 * - the reusable-structure library format (localStorage + export/import)
 */

export const STRUCTURE_KINDS: StructureKind[] = [
  'cycle',
  'flow',
  'pyramid',
  'radial',
  'nested',
  'comparison',
  'toggles',
  'timeline',
  'funnel',
  'matrix',
  'kanban',
  'venn',
  'staircase',
];

export interface StructureKindMeta {
  kind: StructureKind;
  label: string;
  icon: string;
  description: string;
  /** 'requested' = the user's list; 'creative' = our additions. */
  group: 'requested' | 'creative';
  defaultSize: { width: number; height: number };
  minItems: number;
  maxItems: number;
  /** Label for the children editor, when the kind uses children. */
  childrenLabel?: string;
  /** Direction option applies (flow/timeline/staircase). */
  hasDirection?: boolean;
  /** Variant choices for the builder, when the kind has them. */
  variants?: { value: string; label: string }[];
}

export const STRUCTURE_META: Record<StructureKind, StructureKindMeta> = {
  cycle: {
    kind: 'cycle', label: 'Cycle', icon: '🔄', group: 'requested',
    description: 'Items in a ring with arrows — loops, lifecycles, feedback.',
    defaultSize: { width: 460, height: 420 }, minItems: 3, maxItems: 10,
  },
  flow: {
    kind: 'flow', label: 'Flow', icon: '➡️', group: 'requested',
    description: 'Steps in a line with arrows or chevrons — processes.',
    defaultSize: { width: 680, height: 240 }, minItems: 2, maxItems: 8,
    hasDirection: true,
    variants: [
      { value: 'arrow', label: 'Arrows' },
      { value: 'chevron', label: 'Chevrons' },
    ],
  },
  pyramid: {
    kind: 'pyramid', label: 'Pyramid', icon: '🔺', group: 'requested',
    description: 'Stacked layers narrowing up — hierarchy, needs, priority.',
    defaultSize: { width: 480, height: 420 }, minItems: 2, maxItems: 8,
    variants: [
      { value: 'pyramid', label: 'Pyramid (narrow top)' },
      { value: 'inverted', label: 'Inverted (funnel top)' },
    ],
  },
  radial: {
    kind: 'radial', label: 'Radial Tree', icon: '🌳', group: 'requested',
    description: 'Center topic with branches and sub-branches — mind maps.',
    defaultSize: { width: 560, height: 460 }, minItems: 2, maxItems: 8,
    childrenLabel: 'Sub-branches (one per line)',
  },
  nested: {
    kind: 'nested', label: 'Nested Layers', icon: '🧅', group: 'requested',
    description: 'Concentric layers inside each other — scopes, onion models.',
    defaultSize: { width: 500, height: 400 }, minItems: 2, maxItems: 7,
  },
  comparison: {
    kind: 'comparison', label: 'Comparison', icon: '⚖️', group: 'requested',
    description: '2–3 columns side by side with a VS badge.',
    defaultSize: { width: 620, height: 420 }, minItems: 2, maxItems: 3,
    childrenLabel: 'Points (one per line)',
  },
  toggles: {
    kind: 'toggles', label: 'Toggles', icon: '🎛️', group: 'requested',
    description: 'Accordion: title bars expand to a big block — markdown, page link, explanation, or workflow.',
    defaultSize: { width: 520, height: 380 }, minItems: 1, maxItems: 10,
  },
  timeline: {
    kind: 'timeline', label: 'Timeline', icon: '🕐', group: 'creative',
    description: 'Milestones along a line, alternating cards.',
    defaultSize: { width: 700, height: 300 }, minItems: 2, maxItems: 8,
    hasDirection: true,
  },
  funnel: {
    kind: 'funnel', label: 'Funnel', icon: '🌪️', group: 'creative',
    description: 'Stages narrowing down — conversion, filtering.',
    defaultSize: { width: 460, height: 440 }, minItems: 2, maxItems: 7,
  },
  matrix: {
    kind: 'matrix', label: 'Matrix 2×2', icon: '⊞', group: 'creative',
    description: 'Four quadrants — SWOT, Eisenhower, prioritization.',
    defaultSize: { width: 540, height: 460 }, minItems: 4, maxItems: 4,
    childrenLabel: 'Points (one per line)',
  },
  kanban: {
    kind: 'kanban', label: 'Kanban', icon: '🗂️', group: 'creative',
    description: 'Columns of cards — To do / Doing / Done boards.',
    defaultSize: { width: 640, height: 420 }, minItems: 2, maxItems: 5,
    childrenLabel: 'Cards (one per line)',
  },
  venn: {
    kind: 'venn', label: 'Venn', icon: '⭕', group: 'creative',
    description: 'Overlapping circles — shared vs unique traits.',
    defaultSize: { width: 540, height: 400 }, minItems: 2, maxItems: 3,
    childrenLabel: 'Traits (one per line)',
  },
  staircase: {
    kind: 'staircase', label: 'Staircase', icon: '🪜', group: 'creative',
    description: 'Ascending steps — growth, levels, maturity.',
    defaultSize: { width: 640, height: 400 }, minItems: 2, maxItems: 8,
    hasDirection: true,
    variants: [
      { value: 'up', label: 'Ascending' },
      { value: 'down', label: 'Descending' },
    ],
  },
};

export const STRUCTURE_PALETTE = [
  '#4f6df5', '#7c5cff', '#0ea47a', '#ffb020',
  '#ff6b7a', '#22b8cf', '#f06595', '#94d82d',
];

export const MAX_STRUCTURE_TITLE = 120;
export const MAX_ITEM_LABEL = 80;
export const MAX_ITEM_DESCRIPTION = 240;
export const MAX_CHILDREN = 8;
export const MAX_CHILD_LABEL = 80;
export const MAX_TOGGLE_CONTENT = 4000;
export const MAX_TOGGLE_STEPS = 10;

let itemSeq = 0;
export function structureItemId(): string {
  itemSeq += 1;
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `item-${rand}${itemSeq.toString(36)}`;
}

const item = (
  label: string,
  extra: Partial<StructureItem> = {},
  colorIndex = 0,
): StructureItem => ({
  id: structureItemId(),
  label,
  color: STRUCTURE_PALETTE[colorIndex % STRUCTURE_PALETTE.length],
  ...extra,
});

/** Sensible starter content per kind (the builder's gallery defaults).
 * New structures default to a gentle stagger reveal in presentation;
 * structures saved before reveal existed have no `reveal` and show all
 * at once (see core/structureReveal.ts). */
export function defaultStructure(kind: StructureKind): StructureConfig {
  return { ...defaultStructureContent(kind), reveal: { ...DEFAULT_NEW_STRUCTURE_REVEAL } };
}

function defaultStructureContent(kind: StructureKind): StructureConfig {
  switch (kind) {
    case 'cycle':
      return {
        kind, title: 'The Cycle',
        items: ['Plan', 'Build', 'Test', 'Learn'].map((l, i) => item(l, {}, i)),
        options: { centerLabel: 'Iterate' },
      };
    case 'flow':
      return {
        kind, title: 'How it works',
        items: [
          item('Start', { description: 'Where it begins' }, 0),
          item('Process', { description: 'The main step' }, 1),
          item('Decide', { description: 'Check the result' }, 2),
          item('Done', { description: 'Ship it' }, 3),
        ],
        options: { direction: 'horizontal', variant: 'arrow' },
      };
    case 'pyramid':
      return {
        kind, title: 'Pyramid',
        items: [
          item('Vision', { description: 'The peak' }, 0),
          item('Strategy', {}, 1),
          item('Tactics', {}, 2),
          item('Daily actions', { description: 'The base' }, 3),
        ],
        options: { variant: 'pyramid' },
      };
    case 'radial':
      return {
        kind, title: 'Central Topic',
        items: [
          item('Branch A', { children: ['Detail 1', 'Detail 2'] }, 0),
          item('Branch B', { children: ['Detail 3'] }, 1),
          item('Branch C', { children: ['Detail 4', 'Detail 5'] }, 2),
          item('Branch D', { children: ['Detail 6'] }, 3),
        ],
        options: { centerLabel: 'Topic' },
      };
    case 'nested':
      return {
        kind, title: 'Layers',
        items: [
          item('Outer world', {}, 0),
          item('Community', {}, 1),
          item('Team', {}, 2),
          item('Core', { description: 'The center' }, 3),
        ],
      };
    case 'comparison':
      return {
        kind, title: 'A vs B',
        items: [
          item('Option A', { children: ['Fast to start', 'Simple', 'Limited scale'] }, 0),
          item('Option B', { children: ['Slower start', 'Flexible', 'Scales well'] }, 4),
        ],
      };
    case 'toggles':
      return {
        kind, title: 'Explore',
        items: [
          item('What is this?', {
            contentType: 'explanation',
            content: 'Write the explanation here. This big block opens when the title is clicked.',
          }, 0),
          item('Notes', {
            contentType: 'markdown',
            content: '## Markdown works\n\n- **Bold** ideas\n- [ ] A task to try',
          }, 1),
          item('How to do it', {
            contentType: 'workflow',
            steps: ['First step', 'Second step', 'Third step'],
          }, 2),
        ],
      };
    case 'timeline':
      return {
        kind, title: 'Roadmap',
        items: [
          item('Kickoff', { description: 'Week 1' }, 0),
          item('Prototype', { description: 'Week 3' }, 1),
          item('Beta', { description: 'Week 6' }, 2),
          item('Launch', { description: 'Week 10' }, 3),
        ],
        options: { direction: 'horizontal' },
      };
    case 'funnel':
      return {
        kind, title: 'Funnel',
        items: [
          item('Visitors', { description: '100%' }, 0),
          item('Sign-ups', { description: '40%' }, 1),
          item('Active', { description: '18%' }, 2),
          item('Customers', { description: '6%' }, 3),
        ],
      };
    case 'matrix':
      return {
        kind, title: 'SWOT',
        items: [
          item('Strengths', { children: ['Strong team'] }, 2),
          item('Weaknesses', { children: ['Small budget'] }, 4),
          item('Opportunities', { children: ['New market'] }, 0),
          item('Threats', { children: ['Competition'] }, 5),
        ],
      };
    case 'kanban':
      return {
        kind, title: 'Board',
        items: [
          item('To do', { children: ['First task', 'Second task'] }, 0),
          item('Doing', { children: ['In progress'] }, 3),
          item('Done', { children: ['Shipped ✓'] }, 2),
        ],
      };
    case 'venn':
      return {
        kind, title: 'Overlap',
        items: [
          item('Design', { children: ['Visual', 'Empathy'] }, 6),
          item('Engineering', { children: ['Systems', 'Logic'] }, 0),
        ],
      };
    case 'staircase':
      return {
        kind, title: 'Levels',
        items: [
          item('Beginner', {}, 0),
          item('Practicing', {}, 1),
          item('Confident', {}, 2),
          item('Expert', {}, 3),
        ],
        options: { direction: 'horizontal', variant: 'up' },
      };
  }
}

const COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\)|[a-zA-Z]{3,20})$/;

export function isValidStructureColor(value: unknown): value is string {
  return typeof value === 'string' && COLOR_RE.test(value.trim());
}

const TOGGLE_CONTENT_TYPES: ToggleContentType[] = [
  'markdown',
  'page',
  'explanation',
  'workflow',
];

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

function normalizeItem(
  raw: unknown,
  index: number,
  kind: StructureKind,
  warnings: string[] | undefined,
  label: string,
): StructureItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings?.push(`${label}: item ${index + 1} was not an object; dropped.`);
    return null;
  }
  const r = raw as Record<string, unknown>;
  const rawLabel = typeof r.label === 'string' ? r.label.trim() : '';
  if (!rawLabel) {
    warnings?.push(`${label}: item ${index + 1} had no label; dropped.`);
    return null;
  }
  const out: StructureItem = {
    id: typeof r.id === 'string' && r.id ? r.id : structureItemId(),
    label: clip(rawLabel, MAX_ITEM_LABEL),
    color: isValidStructureColor(r.color)
      ? (r.color as string).trim()
      : STRUCTURE_PALETTE[index % STRUCTURE_PALETTE.length],
  };
  if (typeof r.description === 'string' && r.description.trim()) {
    out.description = clip(r.description.trim(), MAX_ITEM_DESCRIPTION);
  }
  if (typeof r.icon === 'string' && r.icon.trim()) {
    out.icon = clip(r.icon.trim(), 8);
  }
  if (Array.isArray(r.children)) {
    const children = r.children
      .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      .slice(0, MAX_CHILDREN)
      .map((c) => clip(c.trim(), MAX_CHILD_LABEL));
    if (children.length > 0) out.children = children;
    if (r.children.length > MAX_CHILDREN) {
      warnings?.push(`${label}: “${out.label}” had more than ${MAX_CHILDREN} sub-items; trimmed.`);
    }
  }
  if (kind === 'toggles') {
    out.contentType = TOGGLE_CONTENT_TYPES.includes(r.contentType as ToggleContentType)
      ? (r.contentType as ToggleContentType)
      : 'explanation';
    if (typeof r.content === 'string' && r.content) {
      out.content = clip(r.content, MAX_TOGGLE_CONTENT);
    }
    if (typeof r.pageId === 'string' && r.pageId) out.pageId = r.pageId;
    if (Array.isArray(r.steps)) {
      const steps = r.steps
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .slice(0, MAX_TOGGLE_STEPS)
        .map((s) => clip(s.trim(), MAX_ITEM_LABEL));
      if (steps.length > 0) out.steps = steps;
    }
  }
  return out;
}

/**
 * Normalize an untrusted structure config. Returns undefined when the
 * config is unusable (unknown kind, too few items after repair); repairs
 * (clamps, dropped items, default colors) are reported via `warnings`.
 * Item count is clamped to the kind's [min, max]; matrix pads to 4.
 */
export function normalizeStructure(
  raw: unknown,
  warnings?: string[],
  label = 'structure',
): StructureConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings?.push(`${label}: config was not an object; removed.`);
    return undefined;
  }
  const r = raw as Record<string, unknown>;
  const kind = r.kind as StructureKind;
  if (!STRUCTURE_KINDS.includes(kind)) {
    warnings?.push(`${label}: unknown structure kind “${String(r.kind)}”; removed.`);
    return undefined;
  }
  const meta = STRUCTURE_META[kind];
  const rawItems = Array.isArray(r.items) ? r.items : [];
  let items = rawItems
    .map((it, i) => normalizeItem(it, i, kind, warnings, label))
    .filter((it): it is StructureItem => it !== null);
  // Unique item ids (later duplicates get fresh ids).
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.id)) it.id = structureItemId();
    seen.add(it.id);
  }
  if (items.length > meta.maxItems) {
    warnings?.push(
      `${label}: ${meta.label} holds at most ${meta.maxItems} items; trimmed ${items.length - meta.maxItems}.`,
    );
    items = items.slice(0, meta.maxItems);
  }
  if (kind === 'matrix') {
    while (items.length < 4) {
      items.push(item(`Quadrant ${items.length + 1}`, {}, items.length));
    }
  }
  if (items.length < meta.minItems) {
    warnings?.push(
      `${label}: ${meta.label} needs at least ${meta.minItems} items; removed.`,
    );
    return undefined;
  }
  const title =
    typeof r.title === 'string' && r.title.trim()
      ? clip(r.title.trim(), MAX_STRUCTURE_TITLE)
      : meta.label;
  const rawOptions =
    r.options && typeof r.options === 'object' && !Array.isArray(r.options)
      ? (r.options as Record<string, unknown>)
      : {};
  const options: StructureConfig['options'] = {};
  if (rawOptions.direction === 'horizontal' || rawOptions.direction === 'vertical') {
    options.direction = rawOptions.direction;
  }
  if (typeof rawOptions.variant === 'string' && rawOptions.variant) {
    const allowed = meta.variants?.map((v) => v.value);
    if (allowed?.includes(rawOptions.variant)) {
      options.variant = clip(rawOptions.variant, 24);
    }
  }
  if (isValidStructureColor(rawOptions.accent)) {
    options.accent = (rawOptions.accent as string).trim();
  }
  if (typeof rawOptions.showTitle === 'boolean') options.showTitle = rawOptions.showTitle;
  if (typeof rawOptions.centerLabel === 'string' && rawOptions.centerLabel.trim()) {
    options.centerLabel = clip(rawOptions.centerLabel.trim(), MAX_ITEM_LABEL);
  }
  const reveal = normalizeReveal(r.reveal, warnings, label);
  return {
    kind,
    title,
    items,
    ...(Object.keys(options).length > 0 ? { options } : {}),
    ...(reveal ? { reveal } : {}),
  };
}

/** Strict check for code/plugin patches: error string, or null when valid. */
export function structureConfigError(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return 'structure must be an object {kind, title, items}';
  }
  const warnings: string[] = [];
  const normalized = normalizeStructure(raw, warnings, 'structure');
  if (!normalized) return warnings[0] ?? 'invalid structure config';
  return null;
}

/**
 * Normalize an explode round-trip snapshot ({config, bounds}) from an
 * untrusted source; undefined when unusable. See core/structureConvert.ts.
 */
export function normalizeExplodedFrom(raw: unknown): ExplodedFrom | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const config = normalizeStructure(r.config);
  const b = r.bounds as Record<string, unknown> | undefined;
  if (!config || !b || typeof b !== 'object') return undefined;
  const bounds = {
    x: Number(b.x), y: Number(b.y),
    width: Number(b.width), height: Number(b.height),
  };
  if (!Object.values(bounds).every(Number.isFinite)) return undefined;
  bounds.width = Math.max(24, bounds.width);
  bounds.height = Math.max(24, bounds.height);
  return { config, bounds };
}

export function cloneStructure(config: StructureConfig): StructureConfig {
  return JSON.parse(JSON.stringify(config)) as StructureConfig;
}

/** Fresh item ids (inserting a saved structure = independent copy). */
export function rekeyStructure(config: StructureConfig): StructureConfig {
  const copy = cloneStructure(config);
  for (const it of copy.items) it.id = structureItemId();
  return copy;
}

/** All searchable text in a structure (title, labels, children, content). */
export function structureSearchText(config: StructureConfig): string {
  const parts = [config.title, config.kind, STRUCTURE_META[config.kind].label];
  for (const it of config.items) {
    parts.push(it.label, it.description ?? '', ...(it.children ?? []));
    if (it.content) parts.push(it.content);
    if (it.steps) parts.push(...it.steps);
  }
  return parts.filter(Boolean).join('\n');
}

/* ---------------- layout math (shared renderer/export/tests) ---------------- */

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
  itemIndex: number;
}

/** Points on a circle, first item at top, clockwise. */
export function cyclePositions(
  count: number,
  cx: number,
  cy: number,
  radius: number,
): { x: number; y: number; angle: number }[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (i / Math.max(1, count)) * Math.PI * 2;
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius, angle };
  });
}

/** Radial branch endpoints + angles (same convention as cycle). */
export const radialPositions = cyclePositions;

/** Pyramid layer widths: narrow→wide top-to-bottom (or inverted). */
export function pyramidWidths(
  count: number,
  maxWidth: number,
  inverted = false,
): number[] {
  const widths = Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 1 : 0.34 + (i / (count - 1)) * 0.66;
    return maxWidth * t;
  });
  return inverted ? widths.reverse() : widths;
}

/** Funnel stage widths: wide→narrow top-to-bottom. */
export function funnelWidths(count: number, maxWidth: number): number[] {
  return Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 1 : 1 - (i / (count - 1)) * 0.62;
    return maxWidth * t;
  });
}

/** Concentric nested rects, outermost first, each inset by `step`. */
export function nestedRects(
  count: number,
  width: number,
  height: number,
  stepX: number,
  stepY: number,
): LayoutBox[] {
  return Array.from({ length: count }, (_, i) => ({
    x: i * stepX,
    y: i * stepY,
    width: Math.max(40, width - i * stepX * 2),
    height: Math.max(32, height - i * stepY * 2),
    itemIndex: i,
  }));
}

/** Equal columns across a width with gaps (comparison/kanban). */
export function columnBoxes(
  count: number,
  width: number,
  height: number,
  gap = 14,
): LayoutBox[] {
  const colW = (width - gap * (count - 1)) / Math.max(1, count);
  return Array.from({ length: count }, (_, i) => ({
    x: i * (colW + gap),
    y: 0,
    width: colW,
    height,
    itemIndex: i,
  }));
}

/** 2×2 quadrant boxes (matrix). */
export function matrixBoxes(width: number, height: number, gap = 12): LayoutBox[] {
  const w = (width - gap) / 2;
  const h = (height - gap) / 2;
  return [0, 1, 2, 3].map((i) => ({
    x: (i % 2) * (w + gap),
    y: Math.floor(i / 2) * (h + gap),
    width: w,
    height: h,
    itemIndex: i,
  }));
}

/** Venn circle centers/radius for 2 or 3 circles in a box. */
export function vennCircles(
  count: number,
  width: number,
  height: number,
): { cx: number; cy: number; r: number }[] {
  const r = Math.min(width, height) * (count === 3 ? 0.31 : 0.34);
  if (count === 3) {
    return [
      { cx: width / 2, cy: height * 0.36, r },
      { cx: width * 0.34, cy: height * 0.64, r },
      { cx: width * 0.66, cy: height * 0.64, r },
    ];
  }
  return [
    { cx: width * 0.36, cy: height / 2, r },
    { cx: width * 0.64, cy: height / 2, r },
  ];
}

/** Staircase step boxes ascending left→right (or descending). */
export function staircaseBoxes(
  count: number,
  width: number,
  height: number,
  descending = false,
): LayoutBox[] {
  const stepW = width / Math.max(1, count);
  return Array.from({ length: count }, (_, i) => {
    const level = descending ? count - i : i + 1;
    const h = (height * level) / Math.max(1, count);
    return { x: i * stepW, y: height - h, width: stepW, height: h, itemIndex: i };
  });
}

/* ---------------- reusable library ---------------- */

export interface SavedStructure {
  id: string;
  name: string;
  config: StructureConfig;
  savedAt: string;
}

export const STRUCTURE_LIBRARY_KEY = 'ves.structureLibrary.v1';
export const MAX_SAVED_STRUCTURES = 100;

export function normalizeSavedStructures(raw: unknown): SavedStructure[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedStructure[] = [];
  for (const entry of raw.slice(0, MAX_SAVED_STRUCTURES)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const config = normalizeStructure(e.config);
    if (!config) continue;
    out.push({
      id: typeof e.id === 'string' && e.id ? e.id : structureItemId(),
      name:
        typeof e.name === 'string' && e.name.trim()
          ? clip(e.name.trim(), MAX_STRUCTURE_TITLE)
          : config.title,
      config,
      savedAt: typeof e.savedAt === 'string' ? e.savedAt : new Date().toISOString(),
    });
  }
  return out;
}

export interface StructureLibraryFile {
  kind: 'ves-structure-library';
  version: 1;
  structures: SavedStructure[];
}

export function exportStructureLibrary(
  saved: SavedStructure[],
): StructureLibraryFile {
  return { kind: 'ves-structure-library', version: 1, structures: saved };
}

/** Parse an imported library file; null when it isn't one. */
export function parseStructureLibrary(raw: unknown): SavedStructure[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'ves-structure-library' || r.version !== 1) return null;
  return normalizeSavedStructures(r.structures);
}

/**
 * Merge imported entries into the library: fresh ids, name collisions get
 * a numeric suffix, cap respected. Returns merged list + added count.
 */
export function mergeSavedStructures(
  existing: SavedStructure[],
  incoming: SavedStructure[],
): { merged: SavedStructure[]; added: number } {
  const merged = [...existing];
  const names = new Set(merged.map((s) => s.name.toLowerCase()));
  let added = 0;
  for (const entry of incoming) {
    if (merged.length >= MAX_SAVED_STRUCTURES) break;
    let name = entry.name;
    let n = 2;
    while (names.has(name.toLowerCase())) {
      name = `${entry.name} (${n})`;
      n += 1;
    }
    names.add(name.toLowerCase());
    merged.push({ ...entry, id: structureItemId(), name });
    added += 1;
  }
  return { merged, added };
}
