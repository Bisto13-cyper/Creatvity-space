import type {
  Page,
  PageBackground,
  PageBackgroundPattern,
  PageGroup,
  Project,
} from './types';
import { buildPageTree, type PageNode } from './pages';

/**
 * Page-level features: designed backgrounds, sidebar page groups (folders),
 * and document (Markdown note) pages. Pure logic only — no DOM/React — so
 * normalization, rendering helpers, and group ops are Node-testable.
 *
 * All three are additive format-v1 fields: a page without `background`,
 * `groupId`, or `kind`, and a project without `pageGroups`, behave exactly
 * as before these features existed.
 */

export const MAX_MARKDOWN_LENGTH = 200_000;
export const MAX_PAGE_GROUPS = 100;
export const PAGE_BACKGROUND_PATTERNS: PageBackgroundPattern[] = [
  'dots',
  'grid',
  'lines',
  'vertical-lines',
  'none',
];

/** Classic editor canvas look (no background set). */
export const DEFAULT_EDITOR_BG = { color: '#10121d', patternColor: '#2c3050' };
/** Classic presentation stage look (no background set). */
export const DEFAULT_STAGE_BG = { color: '#0d0f1a', patternColor: '#232742' };
/** Pattern color used when a designed background omits one. */
export const DEFAULT_PATTERN_COLOR = 'rgba(148, 163, 255, 0.28)';
export const DEFAULT_PAGE_GROUP_COLOR = '#7c5cff';

/** Same CSS-color shape the backend accepts (backend/app/objects.py). */
const COLOR_RE =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-z]+)$/i;

export function isCssColor(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && COLOR_RE.test(value.trim());
}

function cleanColor(value: unknown): string | undefined {
  return isCssColor(value) ? (value as string).trim() : undefined;
}

/* ---------------- page background ---------------- */

/**
 * Normalize an imported/agent-supplied background. Returns undefined when
 * there is no usable background (absent, not an object, or every field
 * invalid); recoverable problems are repaired and reported in `warnings`
 * when provided. A present-but-partial background defaults `color` to the
 * classic canvas color and `pattern` to 'none'.
 */
export function normalizePageBackground(
  raw: unknown,
  warnings?: string[],
  label = 'page background',
): PageBackground | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    warnings?.push(`The ${label} was not an object; removed it.`);
    return undefined;
  }
  const bg = raw as Record<string, unknown>;
  let color = cleanColor(bg.color);
  if (bg.color !== undefined && !color) {
    warnings?.push(`The ${label} color was invalid; used the default canvas color.`);
  }
  color = color ?? DEFAULT_EDITOR_BG.color;

  let pattern: PageBackgroundPattern = 'none';
  if (bg.pattern !== undefined) {
    if (PAGE_BACKGROUND_PATTERNS.includes(bg.pattern as PageBackgroundPattern)) {
      pattern = bg.pattern as PageBackgroundPattern;
    } else {
      warnings?.push(
        `The ${label} pattern “${String(bg.pattern)}” is not dots/grid/lines/vertical-lines/none; used none.`,
      );
    }
  }

  let patternColor = cleanColor(bg.patternColor);
  if (bg.patternColor !== undefined && !patternColor) {
    warnings?.push(`The ${label} pattern color was invalid; removed it.`);
    patternColor = undefined;
  }

  let gradient: PageBackground['gradient'];
  if (bg.gradient !== undefined && bg.gradient !== null) {
    const g = bg.gradient as Record<string, unknown>;
    const from = typeof g === 'object' ? cleanColor(g.from) : undefined;
    const to = typeof g === 'object' ? cleanColor(g.to) : undefined;
    if (from && to) {
      const rawAngle = Number(g.angle);
      const angle = Number.isFinite(rawAngle)
        ? ((rawAngle % 360) + 360) % 360
        : 135;
      if (g.angle !== undefined && !Number.isFinite(rawAngle)) {
        warnings?.push(`The ${label} gradient angle was invalid; used 135°.`);
      }
      gradient = { from, to, angle };
    } else {
      warnings?.push(`The ${label} gradient needed valid from/to colors; removed it.`);
    }
  }

  return {
    color,
    pattern,
    ...(patternColor ? { patternColor } : {}),
    ...(gradient ? { gradient } : {}),
  };
}

/** Pattern tile size in world units (matches the classic dotted grid). */
export const PATTERN_TILE = 28;

function patternImage(pattern: PageBackgroundPattern, patternColor: string): string | null {
  switch (pattern) {
    case 'dots':
      return `radial-gradient(circle, ${patternColor} 1.2px, transparent 1.3px)`;
    case 'grid':
      return (
        `linear-gradient(${patternColor} 1px, transparent 1px), ` +
        `linear-gradient(90deg, ${patternColor} 1px, transparent 1px)`
      );
    case 'lines':
      return `linear-gradient(${patternColor} 1px, transparent 1px)`;
    case 'vertical-lines':
      return `linear-gradient(90deg, ${patternColor} 1px, transparent 1px)`;
    case 'none':
      return null;
  }
}

export interface BackgroundCss {
  backgroundColor: string;
  backgroundImage: string;
  backgroundSize: string;
  backgroundPosition: string;
}

/**
 * CSS background for the editor canvas / presentation stage.
 *
 * - No background set: the classic look, byte-for-byte the old inline style
 *   (editor dots pan/zoom with the camera via scale/offset; stage is fixed).
 * - Background set: flat color or gradient fill, pattern layer on top.
 *   In the editor the pattern pans/zooms with the world (it is part of the
 *   page design); the gradient stays fixed to the viewport. On the
 *   presentation stage everything is viewport-fixed.
 */
export function pageBackgroundCss(
  background: PageBackground | undefined,
  opts: {
    variant: 'editor' | 'presentation';
    scale?: number;
    offsetX?: number;
    offsetY?: number;
  },
): BackgroundCss {
  const scale = opts.variant === 'editor' ? (opts.scale ?? 1) : 1;
  const offsetX = opts.variant === 'editor' ? (opts.offsetX ?? 0) : 0;
  const offsetY = opts.variant === 'editor' ? (opts.offsetY ?? 0) : 0;
  const tile = `${PATTERN_TILE * scale}px ${PATTERN_TILE * scale}px`;
  const pos = `${offsetX}px ${offsetY}px`;

  if (!background) {
    const d = opts.variant === 'editor' ? DEFAULT_EDITOR_BG : DEFAULT_STAGE_BG;
    return {
      backgroundColor: d.color,
      backgroundImage: `radial-gradient(circle, ${d.patternColor} 1.2px, transparent 1.2px)`,
      backgroundSize: tile,
      backgroundPosition: pos,
    };
  }

  const layers: string[] = [];
  const sizes: string[] = [];
  const positions: string[] = [];
  const pattern = patternImage(
    background.pattern,
    background.patternColor ?? DEFAULT_PATTERN_COLOR,
  );
  if (pattern) {
    // Grid is two CSS layers sharing one tile/position.
    const count = background.pattern === 'grid' ? 2 : 1;
    layers.push(pattern);
    for (let i = 0; i < count; i++) {
      sizes.push(tile);
      positions.push(pos);
    }
  }
  if (background.gradient) {
    const { from, to, angle } = background.gradient;
    layers.push(`linear-gradient(${angle}deg, ${from}, ${to})`);
    sizes.push('100% 100%');
    positions.push('0 0');
  }
  return {
    backgroundColor: background.color,
    backgroundImage: layers.length > 0 ? layers.join(', ') : 'none',
    backgroundSize: sizes.length > 0 ? sizes.join(', ') : 'auto',
    backgroundPosition: positions.length > 0 ? positions.join(', ') : '0 0',
  };
}

/**
 * SVG defs + rects painting a page background over [x,y,w,h] for export.
 * `escape` is the caller's XML escaper (core/exportPage.ts). Ids carry the
 * given suffix so multiple exports never collide. With no background this
 * is the classic solid rect exports have always had.
 */
export function pageBackgroundSvg(
  background: PageBackground | undefined,
  rect: { x: number; y: number; width: number; height: number },
  escape: (s: string) => string,
  idSuffix = 'page-bg',
  fallbackColor = DEFAULT_EDITOR_BG.color,
): { defs: string; body: string } {
  const num = (n: number) => Math.round(n * 10) / 10;
  const rectTag = (fill: string) =>
    `<rect x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}" fill="${fill}"/>`;
  if (!background) return { defs: '', body: rectTag(escape(fallbackColor)) };

  const defs: string[] = [];
  const body: string[] = [];
  if (background.gradient) {
    const { from, to, angle } = background.gradient;
    // CSS angle: 0deg = to top, 90deg = to right. Convert to a unit vector
    // and place gradient endpoints symmetrically around the center.
    const rad = (angle * Math.PI) / 180;
    const dx = Math.sin(rad) / 2;
    const dy = -Math.cos(rad) / 2;
    const id = `${idSuffix}-gradient`;
    defs.push(
      `<linearGradient id="${id}" x1="${num(0.5 - dx)}" y1="${num(0.5 - dy)}" x2="${num(0.5 + dx)}" y2="${num(0.5 + dy)}">` +
        `<stop offset="0" stop-color="${escape(from)}"/><stop offset="1" stop-color="${escape(to)}"/>` +
        `</linearGradient>`,
    );
    body.push(rectTag(`url(#${id})`));
  } else {
    body.push(rectTag(escape(background.color)));
  }

  if (background.pattern !== 'none') {
    const pc = escape(background.patternColor ?? DEFAULT_PATTERN_COLOR);
    const id = `${idSuffix}-pattern`;
    const inner =
      background.pattern === 'dots'
        ? `<circle cx="1" cy="1" r="1.2" fill="${pc}"/>`
        : background.pattern === 'grid'
          ? `<path d="M ${PATTERN_TILE} 0 L 0 0 0 ${PATTERN_TILE}" fill="none" stroke="${pc}" stroke-width="1"/>`
          : background.pattern === 'vertical-lines'
            ? `<path d="M 0.5 0 L 0.5 ${PATTERN_TILE}" fill="none" stroke="${pc}" stroke-width="1"/>`
            : `<path d="M 0 0.5 L ${PATTERN_TILE} 0.5" fill="none" stroke="${pc}" stroke-width="1"/>`;
    defs.push(
      `<pattern id="${id}" width="${PATTERN_TILE}" height="${PATTERN_TILE}" patternUnits="userSpaceOnUse">${inner}</pattern>`,
    );
    body.push(rectTag(`url(#${id})`));
  }
  return { defs: defs.join(''), body: body.join('\n') };
}

/* ---------------- page groups (sidebar folders) ---------------- */

/**
 * Normalize project.pageGroups on import: entries need a unique string id;
 * duplicates after the first are dropped, names/colors/collapsed repaired,
 * the list capped. Dangling page.groupId refs are pruned by the caller
 * (it knows the pages) via pruneDanglingPageGroupRefs.
 */
export function normalizePageGroups(raw: unknown, warnings: string[]): PageGroup[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    warnings.push('pageGroups was not an array; ignored it.');
    return [];
  }
  const groups: PageGroup[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      warnings.push('A page group was not an object and was dropped.');
      continue;
    }
    const g = entry as Partial<PageGroup>;
    if (typeof g.id !== 'string' || !g.id) {
      warnings.push('A page group had no id and was dropped.');
      continue;
    }
    if (seen.has(g.id)) {
      warnings.push(`Duplicate page group id “${g.id}” dropped (first one kept).`);
      continue;
    }
    if (groups.length >= MAX_PAGE_GROUPS) {
      warnings.push(`More than ${MAX_PAGE_GROUPS} page groups; extra groups dropped.`);
      break;
    }
    seen.add(g.id);
    const color = cleanColor(g.color);
    if (g.color !== undefined && !color) {
      warnings.push(`Page group “${String(g.name ?? g.id)}” had an invalid color; removed it.`);
    }
    groups.push({
      id: g.id,
      name: typeof g.name === 'string' && g.name.trim() ? g.name.slice(0, 200) : 'Group',
      ...(color ? { color } : {}),
      ...(g.collapsed === true ? { collapsed: true } : {}),
    });
  }
  return groups;
}

/** Clear page.groupId values that point at missing groups. Returns count. */
export function pruneDanglingPageGroupRefs(pages: Page[], groups: PageGroup[]): number {
  const ids = new Set(groups.map((g) => g.id));
  let pruned = 0;
  for (const page of pages) {
    if (page.groupId === undefined || page.groupId === null) {
      page.groupId = undefined;
    } else if (typeof page.groupId !== 'string' || !ids.has(page.groupId)) {
      page.groupId = undefined;
      pruned += 1;
    }
  }
  return pruned;
}

export function pageGroupById(project: Project, groupId: string | null | undefined) {
  if (!groupId) return undefined;
  return (project.pageGroups ?? []).find((g) => g.id === groupId);
}

/** Member count per group id (direct groupId assignment). */
export function pageGroupCounts(project: Project): Map<string, number> {
  const counts = new Map<string, number>();
  for (const page of project.pages) {
    if (page.groupId) counts.set(page.groupId, (counts.get(page.groupId) ?? 0) + 1);
  }
  return counts;
}

/* Group ops: pure Project -> Project, so App commits them as undo steps. */

export function addPageGroup(project: Project, group: PageGroup): Project {
  return { ...project, pageGroups: [...(project.pageGroups ?? []), group] };
}

export function renamePageGroup(project: Project, groupId: string, name: string): Project {
  return {
    ...project,
    pageGroups: (project.pageGroups ?? []).map((g) =>
      g.id === groupId ? { ...g, name } : g,
    ),
  };
}

export function setPageGroupColor(
  project: Project,
  groupId: string,
  color: string,
): Project {
  return {
    ...project,
    pageGroups: (project.pageGroups ?? []).map((g) =>
      g.id === groupId ? { ...g, color } : g,
    ),
  };
}

export function setPageGroupCollapsed(
  project: Project,
  groupId: string,
  collapsed: boolean,
): Project {
  return {
    ...project,
    pageGroups: (project.pageGroups ?? []).map((g) =>
      g.id === groupId ? { ...g, collapsed: collapsed || undefined } : g,
    ),
  };
}

/** Delete a folder: its pages become ungrouped, never deleted. */
export function deletePageGroup(project: Project, groupId: string): Project {
  return {
    ...project,
    pageGroups: (project.pageGroups ?? []).filter((g) => g.id !== groupId),
    pages: project.pages.map((p) =>
      p.groupId === groupId ? { ...p, groupId: undefined } : p,
    ),
  };
}

/** Move one page into a group (null = ungrouped). Nesting is untouched. */
export function movePageToGroup(
  project: Project,
  pageId: string,
  groupId: string | null,
): Project {
  return {
    ...project,
    pages: project.pages.map((p) =>
      p.id === pageId ? { ...p, groupId: groupId ?? undefined } : p,
    ),
  };
}

export interface SidebarSection {
  /** Null = the ungrouped section. */
  group: PageGroup | null;
  nodes: PageNode[];
  /** Direct member count (pages whose groupId is this group). */
  count: number;
}

/**
 * Sidebar sections: one per page group (in pageGroups order), ungrouped
 * last. Every page appears exactly once, in the section of its own
 * groupId. Within a section the nesting tree is preserved where parent
 * and child share the section; a page whose parent lives in another
 * section is promoted to its section's top level but keeps its depth
 * indent, so the nesting is still visible. With no groups at all this is
 * a single ungrouped section = the classic flat tree.
 */
export function buildSidebarSections(project: Project): SidebarSection[] {
  const groups = project.pageGroups ?? [];
  const tree = buildPageTree(project.pages);
  const counts = pageGroupCounts(project);

  const filterTree = (nodes: PageNode[], groupId: string | null): PageNode[] => {
    const out: PageNode[] = [];
    for (const node of nodes) {
      const children = filterTree(node.children, groupId);
      if ((node.page.groupId ?? null) === groupId) {
        out.push({ ...node, children });
      } else {
        out.push(...children); // promote: parent is in another section
      }
    }
    return out;
  };

  const sections: SidebarSection[] = groups.map((group) => ({
    group,
    nodes: filterTree(tree, group.id),
    count: counts.get(group.id) ?? 0,
  }));
  sections.push({
    group: null,
    nodes: filterTree(tree, null),
    count: project.pages.filter((p) => !p.groupId).length,
  });
  return sections;
}

/* ---------------- document (note) pages ---------------- */

export function isDocumentPage(page: Page): boolean {
  return page.kind === 'document';
}

/**
 * Normalize kind/markdown on import. Mutates the page copy (normalization
 * owns it). Document pages keep objects/connections/steps empty — stray
 * canvas content is dropped with a warning, never silently merged.
 * Canvas pages drop any stray markdown. Returns nothing; warnings tell
 * the story.
 */
export function normalizePageKind(page: Page, warnings: string[]): void {
  const rawKind = page.kind as unknown;
  if (rawKind !== undefined && rawKind !== 'canvas' && rawKind !== 'document') {
    warnings.push(
      `Page “${page.name}” had unknown kind “${String(rawKind)}”; treated as a canvas page.`,
    );
    page.kind = undefined;
  }
  if (page.kind === 'document') {
    if (typeof page.markdown !== 'string') {
      if (page.markdown !== undefined) {
        warnings.push(`Note page “${page.name}” had non-text markdown; emptied it.`);
      }
      page.markdown = '';
    }
    if (page.markdown.length > MAX_MARKDOWN_LENGTH) {
      warnings.push(
        `Note page “${page.name}” markdown was over ${MAX_MARKDOWN_LENGTH} chars; truncated it.`,
      );
      page.markdown = page.markdown.slice(0, MAX_MARKDOWN_LENGTH);
    }
    if (page.objects.length > 0 || page.connections.length > 0 || (page.steps ?? []).length > 0) {
      warnings.push(
        `Note page “${page.name}” also carried canvas objects/connections/steps; dropped them (note pages hold Markdown only).`,
      );
      page.objects = [];
      page.connections = [];
      page.groups = [];
      page.steps = [];
    }
  } else {
    page.kind = undefined;
    if (page.markdown !== undefined) {
      warnings.push(
        `Canvas page “${page.name}” carried markdown; dropped it (markdown belongs to note pages).`,
      );
      page.markdown = undefined;
    }
  }
}

export function markdownStats(markdown: string): { words: number; chars: number } {
  const trimmed = markdown.trim();
  return {
    words: trimmed ? trimmed.split(/\s+/).length : 0,
    chars: markdown.length,
  };
}

/**
 * The .md download for a document page: the Markdown source as written,
 * with the page title prepended as an H1 when the source does not already
 * start with a heading (so the file is self-describing). Always ends with
 * a newline.
 */
export function documentPageMarkdown(page: Page): string {
  const source = (page.markdown ?? '').replace(/\s+$/, '');
  if (!source) return `# ${page.name}\n`;
  if (/^#{1,6}\s/.test(source)) return `${source}\n`;
  return `# ${page.name}\n\n${source}\n`;
}
