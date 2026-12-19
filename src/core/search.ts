import type { Page, Project, StudioObject } from './types';
import { markdownPreview } from './markdown';
import { depthFirstPages, pagePathLabel } from './pages';
import { normalizeStructure, structureSearchText, STRUCTURE_META } from './structures';
import { normalizeQuiz } from './quiz';
import { liveDataSearchText, normalizeChart, normalizeSlider } from './liveData';
import { equationPlainText, equationSearchText, normalizeEquation } from './equation';

/**
 * In-project search: pure index building, querying, ranking, and snippet
 * extraction. No DOM/React here so it is unit-testable in Node.
 *
 * Matching is case-insensitive substring with multi-word AND semantics:
 * every whitespace-separated term must appear somewhere in the entry
 * (title, body, page name, or kind/type). Title matches rank above body
 * matches. Snippets are returned as plain-text segments ({text, match})
 * so the UI can highlight with React text nodes — content HTML is never
 * interpreted.
 */

export type SearchKind = 'object' | 'page' | 'step' | 'connection' | 'group';

export interface SearchEntry {
  kind: SearchKind;
  pageId: string;
  pageName: string;
  /** Breadcrumb path for nested pages, e.g. "Journey / Inside DNS". */
  pagePath: string;
  pageIndex: number;
  objectId?: string;
  objectType?: StudioObject['type'];
  stepId?: string;
  stepIndex?: number;
  connectionId?: string;
  /** Endpoint object ids for connection results (select/frame both). */
  objectIds?: string[];
  groupId?: string;
  title: string;
  body: string;
  icon: string;
  /** Object hidden via 👁 (itself or its group). Findable, never auto-unhidden. */
  hidden?: boolean;
  locked?: boolean;
}

export interface SnippetSegment {
  text: string;
  match: boolean;
}

export interface SearchResult extends SearchEntry {
  score: number;
  snippet: SnippetSegment[];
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

export function objectSearchTitle(o: StudioObject): string {
  if (o.type === 'drawing') return 'Drawing';
  if (o.type === 'structure') {
    const config = normalizeStructure(o.properties.structure);
    return config?.title || o.properties.text || 'Structure';
  }
  if (o.type === 'chart') {
    return normalizeChart(o.properties.chart)?.title || o.properties.text || 'Chart';
  }
  if (o.type === 'slider') {
    const config = normalizeSlider(o.properties.slider);
    return config ? `${config.label} {{${config.name}}}` : o.properties.text || 'Slider';
  }
  if (o.type === 'equation') {
    const config = normalizeEquation(o.properties.equation);
    const label = (o.properties.text ?? '').split('\n')[0].trim();
    if (label) return label.slice(0, 80);
    return config ? `∑ ${equationPlainText(config.states[0])}`.slice(0, 80) : 'Equation';
  }
  if (o.type === 'plugin') {
    const raw = (o.properties.text ?? '').split('\n')[0].trim().slice(0, 80);
    return raw || o.properties.pluginTitle || 'Plugin card';
  }
  const raw = o.properties.text || (o.type === 'image' ? o.properties.alt ?? '' : '');
  const text = o.type === 'note' ? markdownPreview(raw) : raw.split('\n')[0].trim().slice(0, 80);
  return text || o.type;
}

function objectBody(o: StudioObject): string {
  const parts = [o.properties.text ?? '', o.type];
  if (o.type === 'shape' && o.properties.shape) parts.push(o.properties.shape);
  if (o.type === 'image') {
    if (o.properties.src) parts.push(o.properties.src);
    if (o.properties.alt) parts.push(o.properties.alt);
  }
  if (o.type === 'plugin') {
    parts.push(o.properties.pluginTitle ?? '', o.properties.pluginId ?? '', o.properties.pluginType ?? '');
  }
  if (o.type === 'structure') {
    const config = normalizeStructure(o.properties.structure);
    if (config) parts.push(structureSearchText(config));
  }
  if (o.type === 'chart' || o.type === 'slider') parts.push(liveDataSearchText(o));
  if (o.type === 'equation') parts.push(equationSearchText(o));
  const quiz = normalizeQuiz(o.properties.quiz);
  if (quiz) {
    parts.push(
      'quiz',
      quiz.question,
      quiz.answer,
      ...(quiz.choices ?? []),
      quiz.hint ?? '',
      quiz.explanation ?? '',
    );
  }
  return parts.join('\n');
}

/** Flatten a project into searchable entries (objects, pages, steps, …). */
export function buildSearchIndex(project: Project): SearchEntry[] {
  const entries: SearchEntry[] = [];
  depthFirstPages(project.pages).forEach((page: Page, pageIndex: number) => {
    const path = pagePathLabel(project.pages, page.id);
    const groupById = new Map((page.groups ?? []).map((g) => [g.id, g]));
    const byId = new Map(page.objects.map((o) => [o.id, o]));

    const pageGroup = page.groupId
      ? (project.pageGroups ?? []).find((g) => g.id === page.groupId)
      : undefined;
    const isDocument = page.kind === 'document';
    entries.push({
      kind: 'page',
      pageId: page.id,
      pageName: page.name,
      pagePath: path,
      pageIndex,
      title: page.name,
      // Note pages index their full Markdown; the folder name is indexed
      // too, so searching a group finds the pages filed under it.
      body: isDocument
        ? `note page document markdown ${pageGroup ? `group ${pageGroup.name}` : ''}\n${page.markdown ?? ''}`
        : `page ${page.objects.length} objects${pageGroup ? ` group ${pageGroup.name}` : ''}`,
      icon: isDocument ? '📝' : '📄',
    });

    for (const o of page.objects) {
      const group = o.groupId ? groupById.get(o.groupId) : undefined;
      entries.push({
        kind: 'object',
        pageId: page.id,
        pageName: page.name,
      pagePath: path,
        pageIndex,
        objectId: o.id,
        objectType: o.type,
        groupId: o.groupId ?? undefined,
        title: objectSearchTitle(o),
        body: o.properties.linkedPageId ? `${objectBody(o)}\nportal ⤵ ${path}` : objectBody(o),
        icon: o.type === 'plugin' ? (o.properties.pluginIcon ?? TYPE_ICON.plugin) : o.type === 'structure' ? (STRUCTURE_META[normalizeStructure(o.properties.structure)?.kind ?? 'cycle'].icon) : TYPE_ICON[o.type],
        hidden: o.visible === false || group?.visible === false,
        locked: o.locked === true || group?.locked === true,
      });
    }

    for (const g of page.groups ?? []) {
      const members = page.objects.filter((o) => o.groupId === g.id);
      entries.push({
        kind: 'group',
        pageId: page.id,
        pageName: page.name,
      pagePath: path,
        pageIndex,
        groupId: g.id,
        objectIds: members.map((m) => m.id),
        title: g.name,
        body: `group ${members.map(objectSearchTitle).join(' ')}`,
        icon: '⧉',
        hidden: g.visible === false,
        locked: g.locked === true,
      });
    }

    for (const c of page.connections ?? []) {
      const from = byId.get(c.fromId);
      const to = byId.get(c.toId);
      const endpoints = [from, to].filter(Boolean).map((o) => objectSearchTitle(o!));
      entries.push({
        kind: 'connection',
        pageId: page.id,
        pageName: page.name,
      pagePath: path,
        pageIndex,
        connectionId: c.id,
        objectIds: [c.fromId, c.toId],
        title: c.label?.trim() || `Connection: ${endpoints.join(' → ')}`,
        body: `connection ${c.label ?? ''} ${endpoints.join(' ')}`,
        icon: '↗',
      });
    }

    (page.steps ?? []).forEach((step, stepIndex) => {
      entries.push({
        kind: 'step',
        pageId: page.id,
        pageName: page.name,
      pagePath: path,
        pageIndex,
        stepId: step.id,
        stepIndex,
        objectIds: [...step.objectIds],
        title: step.title,
        body: `step ${step.title}\n${step.note ?? ''}`,
        icon: '🎬',
      });
    });
  });
  return entries;
}

export function queryTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

const KIND_BONUS: Record<SearchKind, number> = {
  object: 6,
  page: 4,
  step: 3,
  group: 2,
  connection: 1,
};

function scoreEntry(entry: SearchEntry, terms: string[], phrase: string): number | null {
  const title = entry.title.toLowerCase();
  const body = entry.body.toLowerCase();
  const pageName = entry.pagePath.toLowerCase();
  const haystack = `${title}\n${body}\n${pageName}\n${entry.kind} ${entry.objectType ?? ''}`;
  if (!terms.every((t) => haystack.includes(t))) return null;

  let score = KIND_BONUS[entry.kind];
  if (phrase && title === phrase) score += 100;
  else if (phrase && title.startsWith(phrase)) score += 60;
  else if (phrase && title.includes(phrase)) score += 40;
  for (const t of terms) {
    if (title.includes(t)) score += 30;
    else if (body.includes(t)) score += 10;
    else if (pageName.includes(t)) score += 4;
  }
  // Prefer concise titles (closer to an exact label) over long text dumps.
  score += Math.max(0, 8 - Math.floor(entry.title.length / 24));
  return score;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Split plain text into match / non-match segments for highlighting.
 * The concatenation of segment texts always equals the input, so rendering
 * segments as React text nodes can never inject markup from content.
 */
export function highlightSegments(text: string, terms: string[]): SnippetSegment[] {
  const clean = terms.filter(Boolean);
  if (!text) return [];
  if (clean.length === 0) return [{ text, match: false }];
  const re = new RegExp(`(${clean.map(escapeRegExp).join('|')})`, 'gi');
  const segments: SnippetSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) segments.push({ text: text.slice(last, idx), match: false });
    segments.push({ text: m[0], match: true });
    last = idx + m[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last), match: false });
  return segments.length > 0 ? segments : [{ text, match: false }];
}

/** Window of text around the first term occurrence, as highlight segments. */
export function makeSnippet(entry: SearchEntry, terms: string[], radius = 56): SnippetSegment[] {
  const bodyHasTerm = terms.some((t) => entry.body.toLowerCase().includes(t));
  const source = (bodyHasTerm ? entry.body : entry.title).replace(/\s+/g, ' ').trim();
  if (!source) return [];
  const lower = source.toLowerCase();
  let first = -1;
  let firstLen = 0;
  for (const t of terms) {
    const idx = lower.indexOf(t);
    if (idx >= 0 && (first < 0 || idx < first)) {
      first = idx;
      firstLen = t.length;
    }
  }
  if (first < 0) {
    const cut = source.slice(0, radius * 2);
    return highlightSegments(cut + (source.length > cut.length ? '…' : ''), terms);
  }
  const start = Math.max(0, first - radius);
  const end = Math.min(source.length, first + firstLen + radius);
  const window = `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
  return highlightSegments(window, terms);
}

export function searchProject(project: Project, query: string, limit = 60): SearchResult[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const phrase = terms.join(' ');
  const results: SearchResult[] = [];
  for (const entry of buildSearchIndex(project)) {
    const score = scoreEntry(entry, terms, phrase);
    if (score === null) continue;
    results.push({ ...entry, score, snippet: makeSnippet(entry, terms) });
  }
  results.sort(
    (a, b) =>
      b.score - a.score || a.pageIndex - b.pageIndex || a.title.localeCompare(b.title),
  );
  return results.slice(0, limit);
}
