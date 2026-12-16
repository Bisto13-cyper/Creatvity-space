import { parseAssetRef } from './assets';
import { strokePath } from './drawing';
import { isDocumentPage, pageBackgroundSvg } from './pageFeatures';
import type { Page, Project, StudioObject, StructureConfig } from './types';
import {
  columnBoxes,
  cyclePositions,
  funnelWidths,
  matrixBoxes,
  nestedRects,
  normalizeStructure,
  pyramidWidths,
  staircaseBoxes,
  vennCircles,
} from './structures';

/**
 * Standalone SVG export of one page (Phase 9).
 *
 * Pure string building: objects, connections, drawings, and text are
 * serialized with the studio's dark background so the file looks like the
 * canvas. Text wrapping is approximate (character-count based, no font
 * metrics) and Markdown notes export as plain text with markers stripped —
 * this is a shareable picture of the page, not a pixel-perfect render.
 * Images embed as data URIs when the caller supplies fetched bytes via
 * imageSrcOverrides (core/assets.ts embedPageImages).
 * Hidden objects (or objects in hidden groups) are omitted, as on canvas.
 */

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const num = (n: number) => Math.round(n * 10) / 10;

/** Strip the Markdown constructs notes use, keeping readable plain text. */
export function markdownToPlainText(source: string): string {
  return source
    .split('\n')
    .map((line) =>
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s?/, '')
        .replace(/^(\s*)[-*]\s+\[( |x|X)\]\s+/, '$1$2 ')
        .replace(/^(\s*)[-*]\s+/, '$1• ')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
    )
    .join('\n');
}

/**
 * Approximate word wrap: maxChars per line, honoring explicit newlines.
 * Long words are hard-split. Exported for tests.
 */
export function wrapText(text: string, maxChars: number): string[] {
  const limit = Math.max(4, Math.floor(maxChars));
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (paragraph.trim() === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const pieces =
        word.length > limit
          ? (word.match(new RegExp(`.{1,${limit}}`, 'g')) ?? [word])
          : [word];
      for (const piece of pieces) {
        if (line === '') line = piece;
        else if (line.length + 1 + piece.length <= limit) line += ` ${piece}`;
        else {
          lines.push(line);
          line = piece;
        }
      }
    }
    if (line !== '') lines.push(line);
  }
  return lines;
}

function textBlock(
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fontSize: number,
  color: string,
  options: { anchor?: 'start' | 'middle'; bold?: boolean; pad?: number } = {},
): string {
  const pad = options.pad ?? 10;
  const maxChars = Math.max(4, (width - pad * 2) / (fontSize * 0.55));
  const lineHeight = fontSize * 1.3;
  const maxLines = Math.max(1, Math.floor((height - pad) / lineHeight));
  let lines = wrapText(text, maxChars);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/…?$/, '')}…`;
  }
  const anchor = options.anchor ?? 'start';
  const tx = anchor === 'middle' ? x + width / 2 : x + pad;
  const totalHeight = lines.length * lineHeight;
  const startY =
    anchor === 'middle'
      ? y + (height - totalHeight) / 2 + fontSize
      : y + pad + fontSize * 0.9;
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${num(tx)}" y="${num(startY + i * lineHeight)}">${escapeXml(line) || ' '}</tspan>`,
    )
    .join('');
  return `<text font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-size="${num(fontSize)}" fill="${escapeXml(color)}" text-anchor="${anchor}"${options.bold ? ' font-weight="650"' : ''}>${tspans}</text>`;
}


/** Structure diagram as SVG (resting pose; toggles export expanded text). */
function structureSvg(
  config: StructureConfig,
  x: number,
  y: number,
  w: number,
  h: number,
  pageNameById?: Map<string, string>,
): string {
  const accent = config.options?.accent ?? '#7c5cff';
  const showTitle = config.options?.showTitle !== false && config.title.trim();
  const titleH = showTitle ? Math.min(44, h * 0.12) : 0;
  const bx = x + 12;
  const by = y + titleH + 8;
  const bw = w - 24;
  const bh = h - titleH - 20;
  const parts: string[] = [
    `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="16" fill="#171a2b" stroke="#343a5e"/>`,
  ];
  if (showTitle) {
    parts.push(textBlock(config.title, x, y + 4, w, titleH, Math.min(24, Math.max(13, w / 22)), '#f4f4f8', { anchor: 'middle', bold: true }));
  }
  const box = (
    rx: number, ry: number, rw: number, rh: number, fill: string,
    label: string, desc?: string, children?: string[],
  ) => {
    const lines = [label, ...(desc ? [desc] : []), ...(children ?? []).map((c) => `• ${c}`)].join('\n');
    return (
      `<rect x="${num(rx)}" y="${num(ry)}" width="${num(rw)}" height="${num(rh)}" rx="12" fill="${escapeXml(fill)}"/>` +
      textBlock(lines, rx, ry, rw, rh, Math.min(17, Math.max(10, rw / 11)), '#ffffff', { anchor: 'middle', bold: true })
    );
  };
  const items = config.items;
  switch (config.kind) {
    case 'cycle':
    case 'radial': {
      const cx = bx + bw / 2;
      const cy = by + bh / 2;
      const radius = Math.min(bw, bh) * 0.36;
      const positions = cyclePositions(items.length, cx, cy, radius);
      if (config.kind === 'radial') {
        for (const [i, pos] of positions.entries()) {
          parts.push(`<line x1="${num(cx)}" y1="${num(cy)}" x2="${num(pos.x)}" y2="${num(pos.y)}" stroke="${escapeXml(items[i].color ?? accent)}" stroke-width="2.5"/>`);
        }
      } else {
        parts.push(`<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(radius)}" fill="none" stroke="${escapeXml(accent)}" stroke-width="2.5" stroke-dasharray="7 6"/>`);
      }
      const nodeW = Math.min(150, bw * 0.3);
      const nodeH = Math.min(76, bh * 0.24);
      items.forEach((it, i) => {
        parts.push(box(positions[i].x - nodeW / 2, positions[i].y - nodeH / 2, nodeW, nodeH, it.color ?? '#4f6df5', it.label, undefined, config.kind === 'radial' ? it.children : undefined));
      });
      const cr = Math.min(bw, bh) * 0.14;
      parts.push(`<circle cx="${num(cx)}" cy="${num(cy)}" r="${num(cr)}" fill="${escapeXml(accent)}"/>`);
      parts.push(textBlock(config.options?.centerLabel ?? config.title, cx - cr, cy - cr, cr * 2, cr * 2, Math.min(18, Math.max(10, cr / 3.4)), '#ffffff', { anchor: 'middle', bold: true }));
      break;
    }
    case 'pyramid':
    case 'funnel': {
      const widths = config.kind === 'pyramid'
        ? pyramidWidths(items.length, bw, config.options?.variant === 'inverted')
        : funnelWidths(items.length, bw);
      const lh = bh / items.length;
      items.forEach((it, i) => {
        parts.push(box(bx + (bw - widths[i]) / 2, by + i * lh, widths[i], lh - 3, it.color ?? '#4f6df5', it.label, it.description));
      });
      break;
    }
    case 'nested': {
      const rects = nestedRects(items.length, bw, bh, bw * 0.07, bh * 0.11);
      // Draw outer first, labels at each layer's top edge.
      rects.forEach((r, i) => {
        parts.push(`<rect x="${num(bx + r.x)}" y="${num(by + r.y)}" width="${num(r.width)}" height="${num(r.height)}" rx="14" fill="${escapeXml(items[i].color ?? '#4f6df5')}" fill-opacity="0.22" stroke="${escapeXml(items[i].color ?? '#4f6df5')}" stroke-width="2"/>`);
        parts.push(textBlock(items[i].label, bx + r.x + 8, by + r.y + 2, r.width - 16, 26, 15, items[i].color ?? '#f4f4f8', { bold: true, pad: 2 }));
      });
      break;
    }
    case 'comparison':
    case 'kanban':
    case 'matrix': {
      const boxes = config.kind === 'matrix' ? matrixBoxes(bw, bh) : columnBoxes(items.length, bw, bh);
      boxes.forEach((b, i) => {
        const it = items[i];
        if (!it) return;
        parts.push(`<rect x="${num(bx + b.x)}" y="${num(by + b.y)}" width="${num(b.width)}" height="${num(b.height)}" rx="12" fill="#1f2338" stroke="#343a5e"/>`);
        parts.push(box(bx + b.x, by + b.y, b.width, Math.min(52, b.height * 0.22), it.color ?? '#4f6df5', it.label));
        const lines = [...(it.description ? [it.description] : []), ...(it.children ?? []).map((c) => `• ${c}`)].join('\n');
        if (lines) {
          parts.push(textBlock(lines, bx + b.x, by + b.y + Math.min(56, b.height * 0.24), b.width, b.height * 0.7, 14, '#dfe3f5'));
        }
      });
      if (config.kind === 'comparison' && items.length === 2) {
        parts.push(`<circle cx="${num(bx + bw / 2)}" cy="${num(by + bh / 2)}" r="24" fill="${escapeXml(accent)}"/>`);
        parts.push(textBlock('VS', bx + bw / 2 - 24, by + bh / 2 - 24, 48, 48, 16, '#ffffff', { anchor: 'middle', bold: true }));
      }
      break;
    }
    case 'toggles': {
      let cy = by;
      const rowH = bh / items.length;
      items.forEach((it) => {
        const detail =
          it.contentType === 'page'
            ? `⤵ Open ${it.pageId ? pageNameById?.get(it.pageId) ?? 'linked page' : 'linked page'}`
            : it.contentType === 'workflow'
              ? (it.steps ?? []).join(' → ')
              : markdownToPlainText(it.content ?? it.description ?? '');
        parts.push(`<rect x="${num(bx)}" y="${num(cy)}" width="${num(bw)}" height="${num(rowH - 6)}" rx="10" fill="#1f2338" stroke="#343a5e"/>`);
        parts.push(`<rect x="${num(bx)}" y="${num(cy)}" width="6" height="${num(rowH - 6)}" fill="${escapeXml(it.color ?? accent)}"/>`);
        parts.push(textBlock(`▸ ${it.label}`, bx + 8, cy + 2, bw - 16, 30, 16, '#f4f4f8', { bold: true }));
        if (detail) parts.push(textBlock(detail, bx + 8, cy + 30, bw - 16, Math.max(20, rowH - 38), 13, '#c6cbe0'));
        cy += rowH;
      });
      break;
    }
    case 'venn': {
      const circles = vennCircles(items.length, bw, bh);
      circles.forEach((c, i) => {
        parts.push(`<circle cx="${num(bx + c.cx)}" cy="${num(by + c.cy)}" r="${num(c.r)}" fill="${escapeXml(items[i].color ?? '#4f6df5')}" fill-opacity="0.38" stroke="${escapeXml(items[i].color ?? '#4f6df5')}" stroke-width="2"/>`);
        const lines = [items[i].label, ...(items[i].children ?? [])].join('\n');
        parts.push(textBlock(lines, bx + c.cx - c.r * 0.7, by + c.cy - c.r * 0.55, c.r * 1.4, c.r * 1.1, 15, '#ffffff', { anchor: 'middle', bold: true }));
      });
      break;
    }
    case 'staircase': {
      const boxes = staircaseBoxes(items.length, bw, bh, config.options?.variant === 'down');
      boxes.forEach((b, i) => {
        parts.push(box(bx + b.x, by + b.y, b.width - 4, b.height, items[i].color ?? '#4f6df5', items[i].label, items[i].description));
      });
      break;
    }
    case 'flow':
    case 'timeline':
    default: {
      const vertical = config.options?.direction === 'vertical';
      if (vertical) {
        const rowH = bh / items.length;
        items.forEach((it, i) => {
          parts.push(box(bx + bw * 0.12, by + i * rowH, bw * 0.76, rowH - 12, it.color ?? '#4f6df5', `${i + 1}. ${it.label}`, it.description));
          if (i < items.length - 1) {
            parts.push(textBlock('↓', bx, by + (i + 1) * rowH - 14, bw, 20, 18, accent, { anchor: 'middle', bold: true }));
          }
        });
      } else {
        const boxes = columnBoxes(items.length, bw, Math.min(bh, 190), 26);
        const top = by + Math.max(0, (bh - Math.min(bh, 190)) / 2);
        boxes.forEach((b, i) => {
          parts.push(box(bx + b.x, top, b.width, b.height, items[i].color ?? '#4f6df5', `${i + 1}. ${items[i].label}`, items[i].description));
          if (i < items.length - 1) {
            parts.push(textBlock('→', bx + b.x + b.width - 4, top + b.height / 2 - 14, 34, 28, 22, accent, { anchor: 'middle', bold: true }));
          }
        });
      }
      break;
    }
  }
  return parts.join('');
}

function objectSvg(
  obj: StudioObject,
  pageNameById?: Map<string, string>,
  imageSrcOverrides?: Map<string, string>,
): string {
  const { x, y } = obj.position;
  const { width: w, height: h } = obj.size;
  const p = obj.properties;
  const fontSize = typeof p.fontSize === 'number' ? p.fontSize : 16;
  const color = typeof p.color === 'string' ? p.color : '#f4f4f8';
  const text = typeof p.text === 'string' ? p.text : '';
  switch (obj.type) {
    case 'shape': {
      const shape =
        p.shape === 'circle'
          ? `<ellipse cx="${num(x + w / 2)}" cy="${num(y + h / 2)}" rx="${num(w / 2)}" ry="${num(h / 2)}" fill="${escapeXml(String(p.fill ?? '#4f6df5'))}"/>`
          : `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="18" fill="${escapeXml(String(p.fill ?? '#4f6df5'))}"/>`;
      return shape + textBlock(text, x, y, w, h, fontSize, color, { anchor: 'middle' });
    }
    case 'note':
      return (
        `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="10" fill="${escapeXml(String(p.fill ?? '#f7d774'))}"/>` +
        textBlock(markdownToPlainText(text), x, y, w, h, fontSize, color)
      );
    case 'container': {
      const linkedName =
        typeof p.linkedPageId === 'string' ? pageNameById?.get(p.linkedPageId) : undefined;
      const portal = linkedName
        ? textBlock(`⤵ ${linkedName}`, x, y + h - 34, w, 34, 13, '#c9bcff', { bold: true })
        : '';
      return (
        `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="16" fill="${escapeXml(String(p.fill ?? 'rgba(124, 92, 255, 0.08)'))}" stroke="#7c5cff" stroke-dasharray="6 5"/>` +
        textBlock(text, x, y, w, Math.min(h, fontSize * 2.4), fontSize, color, { bold: true }) +
        portal
      );
    }
    case 'image': {
      const src = typeof p.src === 'string' ? p.src.trim() : '';
      const alt = typeof p.alt === 'string' && p.alt ? p.alt : text;
      const placeholder = (label: string, detail?: string) =>
        `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="10" fill="#1d2033" stroke="#2a2e45"/>` +
        (detail ? `<title>${escapeXml(detail)}</title>` : '') +
        textBlock(label, x, y, w, detail ? Math.max(24, h - 26) : h, 14, '#9aa0b8', {
          anchor: 'middle',
        }) +
        (detail
          ? textBlock(detail, x, y + h - 26, w, 26, 10, '#6b7194', { anchor: 'middle' })
          : '');
      if (!src) return placeholder('🖼️ No image yet');
      // Embedded bytes (data URI) when the caller fetched them; external
      // references stay references. An unresolved asset: reference is not
      // a valid href anywhere, so it exports as a labeled placeholder.
      const resolved = imageSrcOverrides?.get(src) ?? src;
      const assetId = parseAssetRef(resolved);
      if (assetId) {
        return placeholder(`🖼️ ${alt || 'Image unavailable'}`, `${assetId} unavailable`);
      }
      return `<image href="${escapeXml(resolved)}" x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" preserveAspectRatio="xMidYMid slice"/>`;
    }
    case 'drawing': {
      const points = Array.isArray(p.points) ? p.points : [];
      // Points are relative to the bounding box; translate into page space.
      // (Object size equals the creation box unless resized — apply the same
      // viewBox scaling the canvas uses via a transform.)
      const d = strokePath(points);
      return `<g transform="translate(${num(x)} ${num(y)})"><path d="${escapeXml(d)}" fill="none" stroke="${escapeXml(String(p.stroke ?? '#ffb020'))}" stroke-width="${num(typeof p.strokeWidth === 'number' ? p.strokeWidth : 3)}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
    }
    case 'plugin': {
      const title = `${typeof p.pluginIcon === 'string' ? p.pluginIcon : '🧩'} ${typeof p.pluginTitle === 'string' ? p.pluginTitle : 'Plugin card'}`;
      const footer = `🧩 ${typeof p.pluginId === 'string' ? p.pluginId : 'unknown'}`;
      return (
        `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="14" fill="${escapeXml(String(p.fill ?? '#2a2e45'))}" stroke="#7c5cff"/>` +
        textBlock(title, x, y, w, Math.min(h, fontSize * 2.2), Math.max(12, fontSize - 2), color, { bold: true }) +
        textBlock(text, x, y + fontSize * 1.9, w, Math.max(20, h - fontSize * 3.4), fontSize, color) +
        textBlock(footer, x, y + h - 30, w, 30, 11, '#9aa0b8')
      );
    }
    case 'structure': {
      const config = normalizeStructure(p.structure);
      if (!config) {
        return (
          `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="14" fill="#1d2033" stroke="#343a5e"/>` +
          textBlock('🎨 Structure', x, y, w, h, fontSize, color, { anchor: 'middle', bold: true })
        );
      }
      return structureSvg(config, x, y, w, h, pageNameById);
    }
    case 'text':
    default:
      return textBlock(text, x, y, w, h, fontSize, color, { bold: true, pad: 4 });
  }
}

export interface PageSvgOptions {
  background?: string;
  padding?: number;
  /**
   * src -> replacement href for export, typically data URIs embedding the
   * image bytes (see embedPageImages in core/assets.ts). Asset references
   * without an override export as labeled placeholders.
   */
  imageSrcOverrides?: Map<string, string>;
}

/**
 * SVG for a document (note) page: an honest rendered-text approximation —
 * title + Markdown as wrapped plain text on the page background. It is a
 * picture of the note, not the note; the Export menu's Download .md is
 * the faithful source export. Very long notes are truncated with a note.
 */
function documentPageToSvg(project: Project, page: Page, options: PageSvgOptions): string {
  const width = 960;
  const pad = 64;
  const plain = markdownToPlainText(page.markdown ?? '');
  const allLines = wrapText(plain, 92);
  const maxLines = 160;
  const lines = allLines.slice(0, maxLines);
  const truncated = allLines.length > maxLines;
  const lineHeight = 26;
  const height = Math.max(320, pad * 2 + 64 + lines.length * lineHeight + 40);
  const bg = pageBackgroundSvg(
    page.background,
    { x: 0, y: 0, width, height },
    escapeXml,
    'ves-page-bg',
    options.background ?? '#10121d',
  );
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${pad}" y="${num(pad + 84 + i * lineHeight)}">${escapeXml(line) || ' '}</tspan>`,
    )
    .join('');
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${num(height)}" viewBox="0 0 ${width} ${num(height)}">`,
    `<title>${escapeXml(project.name)} — ${escapeXml(page.name)}</title>`,
    bg.defs ? `<defs>${bg.defs}</defs>` : '',
    bg.body,
    `<text x="${pad}" y="${num(pad + 36)}" font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-size="34" font-weight="700" fill="#f4f4f8">📝 ${escapeXml(page.name)}</text>`,
    `<text font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-size="17" fill="#dfe3f5">${tspans}</text>`,
    truncated
      ? `<text x="${pad}" y="${num(height - 28)}" font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-size="13" fill="#9aa0b8">… truncated in SVG export — use Download .md for the full note.</text>`
      : '',
    `</svg>`,
    '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Serialize one page to a standalone SVG document string. */
export function pageToSvg(project: Project, page: Page, options: PageSvgOptions = {}): string {
  if (isDocumentPage(page)) return documentPageToSvg(project, page, options);
  const padding = options.padding ?? 48;
  const groupById = new Map(page.groups.map((g) => [g.id, g]));
  const visible = page.objects.filter(
    (o) => o.visible !== false && (!o.groupId || groupById.get(o.groupId)?.visible !== false),
  );
  const byId = new Map(visible.map((o) => [o.id, o]));

  let minX = 0;
  let minY = 0;
  let maxX = 800;
  let maxY = 500;
  if (visible.length > 0) {
    minX = Math.min(...visible.map((o) => o.position.x));
    minY = Math.min(...visible.map((o) => o.position.y));
    maxX = Math.max(...visible.map((o) => o.position.x + o.size.width));
    maxY = Math.max(...visible.map((o) => o.position.y + o.size.height));
  }
  const viewX = minX - padding;
  const viewY = minY - padding;
  const viewW = Math.max(200, maxX - minX + padding * 2);
  const viewH = Math.max(160, maxY - minY + padding * 2);

  const center = (o: StudioObject) => ({
    x: o.position.x + o.size.width / 2,
    y: o.position.y + o.size.height / 2,
  });
  const connections = page.connections
    .map((c) => {
      const from = byId.get(c.fromId);
      const to = byId.get(c.toId);
      if (!from || !to) return '';
      const a = center(from);
      const b = center(to);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2 - 40;
      const label = c.label
        ? `<text x="${num(mx)}" y="${num(my - 8)}" text-anchor="middle" font-family="Inter, ui-sans-serif, system-ui, sans-serif" font-size="14" fill="#c9d4ff">${escapeXml(c.label)}</text>`
        : '';
      return `<path d="M ${num(a.x)} ${num(a.y)} Q ${num(mx)} ${num(my)} ${num(b.x)} ${num(b.y)}" fill="none" stroke="#9db4ff" stroke-width="2.5" marker-end="url(#ves-arrow)"/>${label}`;
    })
    .join('\n');

  const pageNameById = new Map(project.pages.map((pg) => [pg.id, pg.name]));
  const objects = visible
    .map((o) => {
      const svg = objectSvg(o, pageNameById, options.imageSrcOverrides);
      // Static rotation exports as-is (keyframed motion is not exported —
      // the SVG is the resting pose).
      const rotation = o.properties.rotation;
      return typeof rotation === 'number' && rotation !== 0
        ? `<g transform="rotate(${num(rotation)} ${num(o.position.x + o.size.width / 2)} ${num(o.position.y + o.size.height / 2)})">${svg}</g>`
        : svg;
    })
    .join('\n');
  // Designed page background (gradient/pattern defs + rects); without one
  // this is the classic solid rect. options.background only overrides the
  // no-background fallback color.
  const bg = pageBackgroundSvg(
    page.background,
    { x: viewX, y: viewY, width: viewW, height: viewH },
    escapeXml,
    'ves-page-bg',
    options.background ?? '#10121d',
  );
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(viewW)}" height="${num(viewH)}" viewBox="${num(viewX)} ${num(viewY)} ${num(viewW)} ${num(viewH)}">`,
    `<title>${escapeXml(project.name)} — ${escapeXml(page.name)}</title>`,
    `<defs><marker id="ves-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#9db4ff"/></marker>${bg.defs}</defs>`,
    bg.body,
    connections,
    objects,
    `</svg>`,
    '',
  ].join('\n');
}
