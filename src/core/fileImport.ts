/**
 * Safe file-import helpers: HTML → Markdown, PDF import planning/layout,
 * and turning imported content into Studio pages.
 *
 * Security model (HTML): the input is parsed by the small pure-TypeScript
 * tokenizer/tree builder below — never by DOMParser/innerHTML — so imported
 * markup is inert data in the browser and in Node tests alike; nothing is
 * ever executed or inserted into a live DOM. Active/embedded elements
 * (script, style, iframe, object, embed, form controls, svg, …) are dropped
 * with their contents, every attribute is ignored except href/src/alt/
 * title/start/class(language-…)/width/height (so event handlers and inline
 * styles cannot survive), and URLs are allowlisted: links http/https/mailto
 * only, images http/https/data:image (raster, base64) only. Anything else
 * degrades to its plain text / alt text. Relative URLs are rejected unless
 * the caller supplies a valid http(s) `baseUrl` to resolve them against.
 *
 * PDF rendering itself (pdfjs-dist) lives with the caller; this module owns
 * the pure decisions around it: how many pages to import, where rendered
 * page images sit, how extracted text becomes a note page, and how the
 * resulting pages are shaped.
 */
import { uid } from './project';
import type { Page, StudioObject } from './types';

/** Default cap on HTML source accepted by {@link htmlToMarkdown} (chars). */
export const MAX_HTML_INPUT_LENGTH = 2_000_000;
/** Default cap on imported Markdown (chars) — matches the note-page cap. */
export const MAX_IMPORTED_MARKDOWN_LENGTH = 200_000;
/** Default cap on images collected from one HTML document. */
export const MAX_IMPORTED_IMAGES = 100;
/** Default cap on PDF pages imported in one go. */
export const DEFAULT_MAX_PDF_PAGES = 50;
/** Hard ceiling for PDF pages imported in one go, whatever the caller asks. */
export const MAX_PDF_PAGES = 500;

const MAX_TITLE_LENGTH = 200;
const MAX_PAGE_NAME_LENGTH = 120;
const MAX_PARSE_DEPTH = 256;
const MAX_PARSE_NODES = 100_000;

/* ------------------------------------------------------------------ */
/* Shared small helpers                                                */
/* ------------------------------------------------------------------ */

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function collapseWhitespace(text: string): string {
  return text.replace(/[ \t\r\n\f\v]+/g, ' ');
}

function cleanTitle(raw: string | undefined, fallback: string): string {
  const title = collapseWhitespace(raw ?? '').trim().slice(0, MAX_TITLE_LENGTH).trim();
  return title || fallback;
}

function pageName(title: string, suffix?: string): string {
  const base = cleanTitle(title, 'Imported');
  const name = suffix ? `${base} — ${suffix}` : base;
  return name.length > MAX_PAGE_NAME_LENGTH
    ? `${name.slice(0, MAX_PAGE_NAME_LENGTH - 1).trimEnd()}…`
    : name;
}

/** Escape text so it stays literal text in Markdown (never raw HTML). */
function escapeMarkdownText(text: string, inTable = false): string {
  let out = text
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\*/g, '\\*')
    .replace(/_/g, '\\_')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '\\<')
    .replace(/~/g, '\\~');
  if (inTable) out = out.replace(/\|/g, '\\|');
  return out;
}

/** Escape a leading character that would turn a plain line into a block. */
function escapeLineStart(line: string): string {
  if (/^\s*(#{1,6}\s|>|[-+]\s|={3,}\s*$|-{3,}\s*$|```)/.test(line)) {
    return line.replace(/^(\s*)(\S)/, '$1\\$2');
  }
  // "1. text" / "1) text" would become an ordered list.
  return line.replace(/^(\s*\d+)([.)])(\s)/, '$1\\$2$3');
}

function escapeParagraphLines(markdown: string): string {
  return markdown.split('\n').map(escapeLineStart).join('\n');
}

/** Markdown link/image destination; parentheses are %-encoded so the
 *  studio's own Markdown renderer (which stops at the first `)`) keeps
 *  recognising the URL. */
function markdownDestination(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29');
}

/* ------------------------------------------------------------------ */
/* Entities                                                            */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  Tab: '\t', NewLine: '\n', colon: ':', sol: '/', bsol: '\\', semi: ';',
  equals: '=', quest: '?', commat: '@', num: '#', dollar: '$', percnt: '%',
  plus: '+', comma: ',', period: '.', excl: '!', lpar: '(', rpar: ')',
  lsqb: '[', rsqb: ']', lcub: '{', rcub: '}', verbar: '|', Hat: '^',
  lowbar: '_', grave: '`', tilde: '~', ast: '*',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  sbquo: '‚', bdquo: '„', prime: '′', Prime: '″', dagger: '†', Dagger: '‡',
  permil: '‰', bull: '•', middot: '·', deg: '°', plusmn: '±', times: '×',
  divide: '÷', frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²',
  sup3: '³', micro: 'µ', para: '¶', sect: '§', cent: '¢', pound: '£',
  yen: '¥', euro: '€', curren: '¤', brvbar: '¦', uml: '¨', ordf: 'ª',
  ordm: 'º', iexcl: '¡', iquest: '¿', szlig: 'ß', agrave: 'à', aacute: 'á',
  acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç',
  egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í',
  icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô',
  otilde: 'õ', ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û',
  uuml: 'ü', yacute: 'ý', yuml: 'ÿ', Agrave: 'À', Aacute: 'Á', Acirc: 'Â',
  Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È',
  Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë', Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î',
  Iuml: 'Ï', Ntilde: 'Ñ', Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ',
  Ouml: 'Ö', Oslash: 'Ø', Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü',
  Yacute: 'Ý', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
  theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ',
  omega: 'ω', Alpha: 'Α', Beta: 'Β', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ',
  Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω', infin: '∞',
  ne: '≠', le: '≤', ge: '≥', approx: '≈', minus: '−', radic: '√',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', check: '✓',
  cross: '✗', star: '★', hearts: '♥', spades: '♠', clubs: '♣', diams: '♦',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c',
  zwj: '\u200d', lrm: '\u200e', rlm: '\u200f', shy: '\u00ad',
};

/** Decode HTML entities (named, decimal, hex). Unknown entities stay literal. */
export function decodeHtmlEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    /&(#(?:x|X)[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (whole, body: string) => {
      if (body.startsWith('#')) {
        const code =
          body[1] === 'x' || body[1] === 'X'
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        if (
          !Number.isFinite(code) ||
          code <= 0 ||
          code > 0x10ffff ||
          (code >= 0xd800 && code <= 0xdfff)
        ) {
          return '\uFFFD';
        }
        return String.fromCodePoint(code);
      }
      return NAMED_ENTITIES[body] ?? whole;
    },
  );
}

/* ------------------------------------------------------------------ */
/* URL allowlist                                                       */
/* ------------------------------------------------------------------ */

const DATA_IMAGE_RE =
  /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,([a-z0-9+/=\s]+)$/i;
const ASSET_REF_RE = /^asset:[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Normalise a candidate URL and return it only if its scheme is allowed.
 * Entities must already be decoded (the parser does that for attributes);
 * ASCII controls/tabs/newlines are stripped the way browsers strip them, so
 * `java&#9;script:` cannot smuggle a scheme past the check.
 */
function normalizeUrl(
  raw: string,
  allowedSchemes: ReadonlySet<string>,
  baseUrl?: string,
): string | null {
  if (typeof raw !== 'string') return null;
  // Browsers remove tab/LF/CR anywhere in a URL and trim leading C0/space.
  let candidate = raw.replace(/[\t\r\n]/g, '').trim();
  candidate = candidate.replace(/^[\u0000-\u0020\u007f]+/, '');
  if (!candidate || /[\u0000-\u0020\u007f]/.test(candidate.replace(/^data:[^,]*,/i, ''))) {
    // A literal space/control inside the URL (data: payloads may wrap).
    if (!/^data:/i.test(candidate)) return null;
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(candidate);
  if (!schemeMatch) {
    // Relative or protocol-relative: only with an explicit http(s) base.
    if (!baseUrl) return null;
    try {
      const resolved = new URL(candidate, baseUrl);
      return normalizeUrl(resolved.href, allowedSchemes);
    } catch {
      return null;
    }
  }
  const scheme = schemeMatch[1].toLowerCase();
  if (!allowedSchemes.has(scheme)) return null;

  if (scheme === 'data') {
    const m = DATA_IMAGE_RE.exec(candidate);
    if (!m) return null;
    const payload = m[1].replace(/\s+/g, '');
    if (!payload) return null;
    const mime = candidate.slice(5, candidate.indexOf(';')).toLowerCase();
    return `data:${mime};base64,${payload}`;
  }
  if (scheme === 'mailto') {
    const rest = candidate.slice(schemeMatch[0].length);
    if (!/^[^@\s<>]+@[^@\s<>]+(?:\?[^\s<>]*)?$/.test(rest)) return null;
    return `mailto:${rest}`;
  }
  // http / https
  try {
    const url = new URL(candidate);
    if (!url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

const LINK_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto']);
const IMAGE_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'data']);

/** True for http/https/mailto URLs (entity-encoded input is decoded first). */
export function isSafeLinkUrl(url: string): boolean {
  return typeof url === 'string' && normalizeUrl(decodeHtmlEntities(url), LINK_SCHEMES) !== null;
}

/**
 * True for http/https URLs and base64 raster `data:image/…` URLs.
 * SVG data URLs are deliberately excluded (scriptable as a document).
 */
export function isSafeImageUrl(url: string): boolean {
  return typeof url === 'string' && normalizeUrl(decodeHtmlEntities(url), IMAGE_SCHEMES) !== null;
}

/** Image srcs the page builders accept: safe URLs plus `asset:<id>` refs. */
function safeImportedImageSrc(src: unknown): string | null {
  if (typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (ASSET_REF_RE.test(trimmed)) return trimmed;
  return normalizeUrl(decodeHtmlEntities(trimmed), IMAGE_SCHEMES);
}

/* ------------------------------------------------------------------ */
/* HTML tokenizer / tree builder (pure TS, no DOM)                     */
/* ------------------------------------------------------------------ */

interface HtmlTextNode {
  kind: 'text';
  text: string;
}
interface HtmlElementNode {
  kind: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}
type HtmlNode = HtmlTextNode | HtmlElementNode;

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);

/** Elements whose content is raw text / RCDATA in HTML: consume verbatim
 *  up to the matching close tag so e.g. `</p>` inside a script string can
 *  never become markup. */
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

/** Dropped with their contents: active, embedded, or form content. */
const DROP_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button',
  'select', 'textarea', 'noscript', 'template', 'svg', 'math', 'canvas',
  'video', 'audio', 'source', 'track', 'link', 'meta', 'base', 'frame',
  'frameset', 'applet', 'head', 'title', 'dialog', 'menu',
]);
const FORM_TAGS = new Set(['form', 'input', 'button', 'select', 'textarea']);

/** Start tags that implicitly close an open <p>. */
const P_CLOSING_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'nav', 'ol', 'p',
  'pre', 'section', 'table', 'ul',
]);

interface ParseStats {
  nodeCapHit: boolean;
  depthCapHit: boolean;
}

function parseHtml(input: string, stats: ParseStats): HtmlElementNode {
  const root: HtmlElementNode = { kind: 'element', tag: '#root', attrs: {}, children: [] };
  const stack: HtmlElementNode[] = [root];
  let nodeCount = 0;
  let i = 0;

  const current = () => stack[stack.length - 1];
  const appendText = (raw: string) => {
    if (!raw) return;
    const text = decodeHtmlEntities(raw);
    const siblings = current().children;
    const last = siblings[siblings.length - 1];
    if (last?.kind === 'text') last.text += text;
    else siblings.push({ kind: 'text', text });
  };
  /** Pop through the nearest open `tag`, unless a boundary tag comes first. */
  const closeThrough = (tag: string, boundaries: ReadonlySet<string>) => {
    for (let s = stack.length - 1; s >= 1; s--) {
      if (stack[s].tag === tag) {
        stack.length = s;
        return;
      }
      if (boundaries.has(stack[s].tag)) return;
    }
  };

  while (i < input.length) {
    if (nodeCount > MAX_PARSE_NODES) {
      stats.nodeCapHit = true;
      break;
    }
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      appendText(input.slice(i));
      break;
    }
    if (lt > i) appendText(input.slice(i, lt));
    i = lt;

    if (input.startsWith('<!--', i)) {
      const end = input.indexOf('-->', i + 4);
      i = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith('<![CDATA[', i)) {
      const end = input.indexOf(']]>', i + 9);
      appendText(end === -1 ? input.slice(i + 9) : input.slice(i + 9, end));
      i = end === -1 ? input.length : end + 3;
      continue;
    }
    if (input.startsWith('<!', i) || input.startsWith('<?', i)) {
      const end = input.indexOf('>', i + 2);
      i = end === -1 ? input.length : end + 1;
      continue;
    }

    const endTag = /^<\/\s*([a-zA-Z][^\s/>]*)\s*[^>]*>/.exec(input.slice(i));
    if (endTag) {
      const tag = endTag[1].toLowerCase();
      i += endTag[0].length;
      if (!VOID_TAGS.has(tag)) closeThrough(tag, new Set());
      continue;
    }

    const startTag = /^<([a-zA-Z][^\s/>]*)/.exec(input.slice(i));
    if (!startTag) {
      appendText('<');
      i += 1;
      continue;
    }
    const tag = startTag[1].toLowerCase();
    // Scan attributes up to the closing '>', respecting quoted values.
    let j = i + startTag[0].length;
    const attrs: Record<string, string> = {};
    let selfClosing = false;
    let closed = false;
    while (j < input.length) {
      while (j < input.length && /[\s]/.test(input[j])) j++;
      if (j >= input.length) break;
      if (input[j] === '>') {
        closed = true;
        j++;
        break;
      }
      if (input[j] === '/' && input[j + 1] === '>') {
        selfClosing = true;
        closed = true;
        j += 2;
        break;
      }
      const nameMatch = /^[^\s/>=]+/.exec(input.slice(j));
      if (!nameMatch) {
        j++; // stray character inside the tag; skip it
        continue;
      }
      const name = nameMatch[0].toLowerCase();
      j += nameMatch[0].length;
      while (j < input.length && /\s/.test(input[j])) j++;
      let value = '';
      if (input[j] === '=') {
        j++;
        while (j < input.length && /\s/.test(input[j])) j++;
        const quote = input[j];
        if (quote === '"' || quote === "'") {
          const end = input.indexOf(quote, j + 1);
          if (end === -1) {
            value = input.slice(j + 1);
            j = input.length;
          } else {
            value = input.slice(j + 1, end);
            j = end + 1;
          }
        } else {
          const valueMatch = /^[^\s>]*/.exec(input.slice(j));
          value = valueMatch?.[0] ?? '';
          j += value.length;
        }
      }
      // First occurrence wins, like browsers (a second href is ignored).
      if (!(name in attrs)) attrs[name] = decodeHtmlEntities(value);
    }
    if (!closed) {
      // Unterminated tag at EOF: keep it as inert text.
      appendText(input.slice(i));
      break;
    }
    i = j;
    nodeCount++;

    // Implicit closes (a forgiving subset of the HTML tree rules).
    if (P_CLOSING_TAGS.has(tag)) closeThrough('p', new Set(['li', 'td', 'th', 'button']));
    if (tag === 'li') closeThrough('li', new Set(['ul', 'ol']));
    if (tag === 'dt' || tag === 'dd') {
      closeThrough('dt', new Set(['dl']));
      closeThrough('dd', new Set(['dl']));
    }
    if (tag === 'tr') closeThrough('tr', new Set(['table']));
    if (tag === 'td' || tag === 'th') {
      closeThrough('td', new Set(['tr', 'table']));
      closeThrough('th', new Set(['tr', 'table']));
    }
    if (tag === 'a') closeThrough('a', new Set());
    if (/^h[1-6]$/.test(tag) && /^h[1-6]$/.test(current().tag)) stack.pop();

    const element: HtmlElementNode = { kind: 'element', tag, attrs, children: [] };
    current().children.push(element);
    if (VOID_TAGS.has(tag) || selfClosing) continue;

    if (RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}(?=[\\s/>])[^>]*>`, 'i');
      const rest = input.slice(i);
      const close = closeRe.exec(rest);
      const rawText = close ? rest.slice(0, close.index) : rest;
      // Only <title> text is kept (for the document title); script/style/
      // textarea contents are discarded here and never reach the output.
      if (tag === 'title' && rawText) {
        element.children.push({ kind: 'text', text: decodeHtmlEntities(rawText) });
      }
      i = close ? i + close.index + close[0].length : input.length;
      continue;
    }

    if (stack.length > MAX_PARSE_DEPTH) {
      // Absurd nesting: keep the element but don't descend further.
      stats.depthCapHit = true;
      continue;
    }
    stack.push(element);
  }
  return root;
}

/** First element with `tag` not inside a dropped subtree (document order). */
function findElement(node: HtmlElementNode, tag: string): HtmlElementNode | null {
  for (const child of node.children) {
    if (child.kind !== 'element') continue;
    if (child.tag === tag) return child;
    if (DROP_TAGS.has(child.tag) && child.tag !== 'head') continue;
    const found = findElement(child, tag);
    if (found) return found;
  }
  return null;
}

/** Plain text of a subtree; dropped elements contribute nothing. */
function textContent(node: HtmlNode, preserveNewlines = false): string {
  if (node.kind === 'text') return node.text;
  // <title> text is readable here (for the document title); renderers check
  // DROP_TAGS before ever asking for a title's text as body content.
  if (DROP_TAGS.has(node.tag) && node.tag !== 'title') return '';
  if (node.tag === 'br') return preserveNewlines ? '\n' : ' ';
  return node.children.map((child) => textContent(child, preserveNewlines)).join('');
}

/* ------------------------------------------------------------------ */
/* HTML → Markdown                                                     */
/* ------------------------------------------------------------------ */

export interface HtmlImportImage {
  src: string;
  alt: string;
  /** From width/height attributes when numeric. */
  width?: number;
  height?: number;
}

export interface HtmlToMarkdownOptions {
  /** Cap on input length in chars (default {@link MAX_HTML_INPUT_LENGTH}). */
  maxInputLength?: number;
  /** Cap on output Markdown in chars (default {@link MAX_IMPORTED_MARKDOWN_LENGTH}). */
  maxMarkdownLength?: number;
  /** Cap on collected images (default {@link MAX_IMPORTED_IMAGES}). */
  maxImages?: number;
  /** Valid http(s) base used to resolve relative link/image URLs.
   *  Without it, relative URLs degrade to text/alt. */
  baseUrl?: string;
  /** Title used when the document has neither <title> nor an <h1>. */
  fallbackTitle?: string;
}

export interface HtmlImportResult {
  title: string;
  markdown: string;
  /** Safe images in document order, de-duplicated by src. */
  images: HtmlImportImage[];
  warnings: string[];
}

interface RenderContext {
  images: HtmlImportImage[];
  imageSrcs: Set<string>;
  maxImages: number;
  baseUrl?: string;
  removedActive: number;
  removedForm: number;
  unsafeLinks: number;
  unsafeImages: number;
  imagesCapped: boolean;
}

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl',
  'fieldset', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol', 'p',
  'pre', 'section', 'summary', 'table', 'ul', 'dt', 'dd',
]);

function countRemoved(ctx: RenderContext, tag: string): void {
  if (FORM_TAGS.has(tag)) ctx.removedForm++;
  else ctx.removedActive++;
}

/** Wrap inline content in markers, keeping edge spaces outside them. */
function wrapInline(inner: string, marker: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  if (!m || !m[2]) return inner;
  return `${m[1]}${marker}${m[2]}${marker}${m[3]}`;
}

function imageMarkdown(
  node: HtmlElementNode,
  ctx: RenderContext,
  inTable = false,
): string {
  const alt = collapseWhitespace(node.attrs.alt ?? '').trim();
  // Fall back to the first srcset candidate when src is missing (lazy-load
  // markup); it goes through the same allowlist as src.
  const srcsetFirst = (node.attrs.srcset ?? '').trim().split(/\s+/)[0]?.replace(/,$/, '');
  const candidate = node.attrs.src?.trim() ? node.attrs.src : (srcsetFirst ?? '');
  const src = normalizeUrl(candidate, IMAGE_SCHEMES, ctx.baseUrl);
  if (!src) {
    ctx.unsafeImages++;
    return alt ? escapeMarkdownText(alt, inTable) : '';
  }
  if (!ctx.imageSrcs.has(src)) {
    if (ctx.images.length >= ctx.maxImages) {
      ctx.imagesCapped = true;
    } else {
      ctx.imageSrcs.add(src);
      const width = Number(node.attrs.width);
      const height = Number(node.attrs.height);
      ctx.images.push({
        src,
        alt,
        ...(Number.isFinite(width) && width > 0 ? { width } : {}),
        ...(Number.isFinite(height) && height > 0 ? { height } : {}),
      });
    }
  }
  return `![${escapeMarkdownText(alt, inTable)}](${markdownDestination(src)})`;
}

interface InlineOptions {
  inHeading?: boolean;
  inTable?: boolean;
}

function renderInlineChildren(
  node: HtmlElementNode,
  ctx: RenderContext,
  opts: InlineOptions,
): string {
  return node.children.map((child) => renderInline(child, ctx, opts)).join('');
}

function renderInline(node: HtmlNode, ctx: RenderContext, opts: InlineOptions): string {
  if (node.kind === 'text') {
    return escapeMarkdownText(collapseWhitespace(node.text), opts.inTable);
  }
  const { tag } = node;
  if (DROP_TAGS.has(tag)) {
    countRemoved(ctx, tag);
    return '';
  }
  switch (tag) {
    case 'br':
      return opts.inHeading || opts.inTable ? ' ' : '  \n';
    case 'img':
      return imageMarkdown(node, ctx, opts.inTable);
    case 'a': {
      const inner = renderInlineChildren(node, ctx, opts).trim();
      const href = normalizeUrl(node.attrs.href ?? '', LINK_SCHEMES, ctx.baseUrl);
      if (!href) {
        if (node.attrs.href) ctx.unsafeLinks++;
        return inner;
      }
      const label = inner || escapeMarkdownText(href);
      return `[${label}](${markdownDestination(href)})`;
    }
    case 'strong':
    case 'b':
      return wrapInline(renderInlineChildren(node, ctx, opts), '**');
    case 'em':
    case 'i':
    case 'cite':
      return wrapInline(renderInlineChildren(node, ctx, opts), '*');
    case 'del':
    case 's':
    case 'strike':
      return wrapInline(renderInlineChildren(node, ctx, opts), '~~');
    case 'code': {
      const rawCode = collapseWhitespace(textContent(node)).trim();
      const code = opts.inTable ? rawCode.replace(/\|/g, '\\|') : rawCode;
      if (!code) return '';
      const longestRun = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
      const fence = '`'.repeat(longestRun + 1);
      const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
      return `${fence}${pad}${code}${pad}${fence}`;
    }
    case 'q': {
      const inner = renderInlineChildren(node, ctx, opts).trim();
      return inner ? `“${inner}”` : '';
    }
    default:
      // Inline/unknown/container tags are transparent; block tags met in an
      // inline context contribute their text plus a separating space.
      if (BLOCK_TAGS.has(tag)) {
        const inner = renderInlineChildren(node, ctx, opts).trim();
        return inner ? `${inner} ` : '';
      }
      return renderInlineChildren(node, ctx, opts);
  }
}

/** Trim inline output, preserving the two-space hard break from <br>. */
function cleanupInline(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '  \n')
    .replace(/\n[ \t]+/g, '\n')
    .trim();
}

function inlineText(node: HtmlElementNode, ctx: RenderContext, opts: InlineOptions = {}): string {
  return cleanupInline(renderInlineChildren(node, ctx, opts));
}

function renderList(node: HtmlElementNode, ctx: RenderContext, depth: number): string {
  const ordered = node.tag === 'ol';
  const start = Number.parseInt(node.attrs.start ?? '', 10);
  let counter = Number.isFinite(start) ? start : 1;
  const indent = '  '.repeat(depth);
  const lines: string[] = [];

  for (const child of node.children) {
    if (child.kind !== 'element') continue;
    if (DROP_TAGS.has(child.tag)) {
      countRemoved(ctx, child.tag);
      continue;
    }
    if (child.tag !== 'li') {
      // Stray content inside a list: keep it as an indented block.
      for (const block of renderBlocks([child], ctx)) {
        lines.push(...block.split('\n').map((line) => `${indent}${line}`));
      }
      continue;
    }
    const marker = ordered ? `${counter++}.` : '-';
    const nestedLists = child.children.filter(
      (c): c is HtmlElementNode =>
        c.kind === 'element' && (c.tag === 'ul' || c.tag === 'ol'),
    );
    const ownChildren = child.children.filter((c) => !nestedLists.includes(c as HtmlElementNode));
    // A checkbox input is stripped like every form control, but its state
    // survives as a Markdown task marker.
    const checkbox = ownChildren.find(
      (c): c is HtmlElementNode =>
        c.kind === 'element' &&
        c.tag === 'input' &&
        (c.attrs.type ?? '').toLowerCase() === 'checkbox',
    );
    const task = checkbox ? `[${'checked' in checkbox.attrs ? 'x' : ' '}] ` : '';
    // The checkbox itself is consumed as the task marker, not "removed".
    const blocks = renderBlocks(
      ownChildren.filter((c) => c !== checkbox),
      ctx,
    );
    const first = blocks[0] ?? '';
    const firstLines = first.split('\n');
    lines.push(`${indent}${marker} ${task}${firstLines[0] ?? ''}`.trimEnd());
    const continuationIndent = `${indent}${' '.repeat(marker.length + 1)}`;
    for (const line of firstLines.slice(1)) lines.push(`${continuationIndent}${line}`);
    for (const block of blocks.slice(1)) {
      for (const line of block.split('\n')) lines.push(`${continuationIndent}${line}`);
    }
    for (const nested of nestedLists) {
      lines.push(...renderList(nested, ctx, depth + 1).split('\n'));
    }
  }
  return lines.join('\n');
}

function renderTable(node: HtmlElementNode, ctx: RenderContext): string[] {
  const rows: string[][] = [];
  let caption = '';
  const collectRows = (el: HtmlElementNode) => {
    for (const child of el.children) {
      if (child.kind !== 'element') continue;
      if (child.tag === 'caption') {
        caption = inlineText(child, ctx);
      } else if (child.tag === 'tr') {
        const cells = child.children
          .filter(
            (c): c is HtmlElementNode =>
              c.kind === 'element' && (c.tag === 'td' || c.tag === 'th'),
          )
          .map((cell) => inlineText(cell, ctx, { inTable: true }).replace(/\n+/g, ' '));
        if (cells.length > 0) rows.push(cells);
      } else if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') {
        collectRows(child);
      } else if (DROP_TAGS.has(child.tag)) {
        countRemoved(ctx, child.tag);
      }
      // Nested tables inside cells are flattened by inlineText; a table
      // directly inside a table (invalid HTML) is ignored.
    }
  };
  collectRows(node);
  if (rows.length === 0) return caption ? [`*${caption}*`] : [];
  const width = Math.max(...rows.map((row) => row.length));
  const pad = (row: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`;
  const table = [
    pad(rows[0]),
    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
    ...rows.slice(1).map(pad),
  ].join('\n');
  return caption ? [`*${caption}*`, table] : [table];
}

function renderPre(node: HtmlElementNode): string {
  const raw = textContent(node, true).replace(/^\n/, '').replace(/\s+$/, '');
  const codeChild = node.children.find(
    (c): c is HtmlElementNode => c.kind === 'element' && c.tag === 'code',
  );
  const classAttr = `${node.attrs.class ?? ''} ${codeChild?.attrs.class ?? ''}`;
  const langMatch = /(?:language|lang)-([a-zA-Z0-9+#-]+)/.exec(classAttr);
  const lang = langMatch ? langMatch[1].toLowerCase() : '';
  const longestRun = Math.max(0, ...[...raw.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}${lang}\n${raw}\n${fence}`;
}

function renderBlocks(nodes: HtmlNode[], ctx: RenderContext): string[] {
  const blocks: string[] = [];
  let inlineBuffer = '';
  const flushInline = () => {
    const text = cleanupInline(inlineBuffer);
    inlineBuffer = '';
    if (text) blocks.push(escapeParagraphLines(text));
  };

  for (const node of nodes) {
    if (node.kind === 'text') {
      inlineBuffer += escapeMarkdownText(collapseWhitespace(node.text));
      continue;
    }
    const { tag } = node;
    if (DROP_TAGS.has(tag)) {
      countRemoved(ctx, tag);
      continue;
    }
    if (!BLOCK_TAGS.has(tag)) {
      inlineBuffer += renderInline(node, ctx, {});
      continue;
    }
    flushInline();
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const text = inlineText(node, ctx, { inHeading: true });
      if (text) blocks.push(`${'#'.repeat(Number(heading[1]))} ${text}`);
    } else if (tag === 'p' || tag === 'address') {
      const text = inlineText(node, ctx);
      if (text) blocks.push(escapeParagraphLines(text));
    } else if (tag === 'hr') {
      blocks.push('---');
    } else if (tag === 'pre') {
      blocks.push(renderPre(node));
    } else if (tag === 'blockquote') {
      const inner = renderBlocks(node.children, ctx).join('\n\n');
      if (inner) {
        blocks.push(
          inner
            .split('\n')
            .map((line) => (line ? `> ${line}` : '>'))
            .join('\n'),
        );
      }
    } else if (tag === 'ul' || tag === 'ol') {
      const list = renderList(node, ctx, 0);
      if (list.trim()) blocks.push(list);
    } else if (tag === 'li') {
      const wrapper: HtmlElementNode = {
        kind: 'element', tag: 'ul', attrs: {}, children: [node],
      };
      blocks.push(renderList(wrapper, ctx, 0));
    } else if (tag === 'table') {
      blocks.push(...renderTable(node, ctx));
    } else if (tag === 'figure') {
      blocks.push(...renderBlocks(node.children, ctx));
    } else if (tag === 'figcaption') {
      const text = inlineText(node, ctx);
      if (text) blocks.push(`*${text}*`);
    } else if (tag === 'summary') {
      const text = inlineText(node, ctx);
      if (text) blocks.push(`**${text}**`);
    } else if (tag === 'dl') {
      const lines: string[] = [];
      for (const child of node.children) {
        if (child.kind !== 'element') continue;
        if (child.tag === 'dt') {
          const text = inlineText(child, ctx);
          if (text) lines.push(`- **${text}**`);
        } else if (child.tag === 'dd') {
          const text = inlineText(child, ctx);
          if (text) lines.push(`  ${text}`);
        }
      }
      if (lines.length > 0) blocks.push(lines.join('\n'));
    } else if (tag === 'dt' || tag === 'dd') {
      const text = inlineText(node, ctx);
      if (text) blocks.push(tag === 'dt' ? `**${text}**` : text);
    } else {
      // Generic containers (div/section/article/main/header/footer/nav/
      // aside/details/fieldset/hgroup/…): recurse into their children.
      blocks.push(...renderBlocks(node.children, ctx));
    }
  }
  flushInline();
  return blocks;
}

function truncateMarkdown(markdown: string, maxLength: number): string {
  if (markdown.length <= maxLength) return markdown;
  const note = '\n\n_…truncated during import._';
  const budget = Math.max(0, maxLength - note.length);
  let cut = markdown.slice(0, budget);
  const lastBreak = cut.lastIndexOf('\n\n');
  if (lastBreak > budget * 0.8) cut = cut.slice(0, lastBreak);
  return `${cut.trimEnd()}${note}`.slice(0, maxLength);
}

/**
 * Convert an HTML document/fragment to Markdown, safely.
 *
 * Headings, paragraphs, line breaks, rules, nested lists (incl. task
 * checkboxes), links, images, inline/fenced code, blockquotes, emphasis,
 * strikethrough and simple tables are converted; entities are decoded;
 * everything active or unsafe is stripped (see the module header). The
 * title comes from <title>, else the first <h1>, else `fallbackTitle`.
 */
export function htmlToMarkdown(
  html: string,
  opts: HtmlToMarkdownOptions = {},
): HtmlImportResult {
  const warnings: string[] = [];
  const maxInputLength = clampInt(opts.maxInputLength, MAX_HTML_INPUT_LENGTH, 0, 10_000_000);
  const maxMarkdownLength = clampInt(
    opts.maxMarkdownLength, MAX_IMPORTED_MARKDOWN_LENGTH, 0, 1_000_000,
  );
  const maxImages = clampInt(opts.maxImages, MAX_IMPORTED_IMAGES, 0, 1_000);

  let source = typeof html === 'string' ? html : '';
  if (source.length > maxInputLength) {
    source = source.slice(0, maxInputLength);
    warnings.push(
      `HTML input was longer than ${maxInputLength} characters; only the first part was imported.`,
    );
  }

  let baseUrl: string | undefined;
  if (opts.baseUrl) {
    const normalized = normalizeUrl(opts.baseUrl, new Set(['http', 'https']));
    if (normalized) baseUrl = normalized;
    else warnings.push('The supplied base URL was not a valid http(s) URL; relative URLs were dropped.');
  }

  const stats: ParseStats = { nodeCapHit: false, depthCapHit: false };
  const root = parseHtml(source, stats);
  if (stats.nodeCapHit) warnings.push('The document had too many elements; the rest was skipped.');
  if (stats.depthCapHit) warnings.push('The document was nested too deeply; deep content was flattened.');

  const titleElement = findElement(root, 'title');
  const body = findElement(root, 'body');
  const scope = body ?? root;
  const firstHeading = findElement(scope, 'h1');
  const title = cleanTitle(
    (titleElement ? textContent(titleElement) : '') ||
      (firstHeading ? textContent(firstHeading) : ''),
    cleanTitle(opts.fallbackTitle, 'Imported HTML'),
  );

  const ctx: RenderContext = {
    images: [],
    imageSrcs: new Set(),
    maxImages,
    baseUrl,
    removedActive: 0,
    removedForm: 0,
    unsafeLinks: 0,
    unsafeImages: 0,
    imagesCapped: false,
  };
  let markdown = renderBlocks(scope.children, ctx)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (markdown.length > maxMarkdownLength) {
    markdown = truncateMarkdown(markdown, maxMarkdownLength);
    warnings.push(`Imported Markdown was truncated to ${maxMarkdownLength} characters.`);
  }
  if (ctx.removedActive > 0) {
    warnings.push(
      `Removed ${ctx.removedActive} active/embedded element(s) (script/style/iframe/object/embed/svg/…) for safety.`,
    );
  }
  if (ctx.removedForm > 0) {
    warnings.push(`Removed ${ctx.removedForm} form element(s); forms are not imported.`);
  }
  if (ctx.unsafeLinks > 0) {
    warnings.push(
      `Dropped ${ctx.unsafeLinks} unsafe or relative link URL(s); only http/https/mailto links are kept.`,
    );
  }
  if (ctx.unsafeImages > 0) {
    warnings.push(
      `Dropped ${ctx.unsafeImages} unsafe or relative image URL(s); only http/https/data:image images are kept.`,
    );
  }
  if (ctx.imagesCapped) {
    warnings.push(`Only the first ${maxImages} image(s) were collected.`);
  }
  return { title, markdown, images: ctx.images, warnings };
}

/* ------------------------------------------------------------------ */
/* File-type helpers                                                   */
/* ------------------------------------------------------------------ */

/** Minimal shape of a browser File (or a plain filename string). */
export interface ImportFileLike {
  name?: string;
  type?: string;
}

function fileNameAndType(file: string | ImportFileLike): { name: string; type: string } {
  if (typeof file === 'string') return { name: file.toLowerCase(), type: '' };
  return {
    name: typeof file?.name === 'string' ? file.name.toLowerCase() : '',
    type: typeof file?.type === 'string'
      ? file.type.toLowerCase().split(';')[0].trim()
      : '',
  };
}

function hasExtension(name: string, extensions: string[]): boolean {
  return extensions.some((ext) => name.endsWith(ext));
}

/** True when the filename ends in .pdf or the MIME type is a PDF type. */
export function isPdfFile(file: string | ImportFileLike): boolean {
  const { name, type } = fileNameAndType(file);
  return hasExtension(name, ['.pdf']) || type === 'application/pdf' || type === 'application/x-pdf';
}

/** True for .html/.htm/.xhtml filenames or HTML MIME types. */
export function isHtmlFile(file: string | ImportFileLike): boolean {
  const { name, type } = fileNameAndType(file);
  return (
    hasExtension(name, ['.html', '.htm', '.xhtml']) ||
    type === 'text/html' ||
    type === 'application/xhtml+xml'
  );
}

/**
 * True for Dommand command-language files: .dommand.txt (the exported
 * command.txt form), .dommand, or a MIME type mentioning dommand.
 */
export function isDommandFile(file: string | ImportFileLike): boolean {
  const { name, type } = fileNameAndType(file);
  return hasExtension(name, ['.dommand.txt', '.dommand']) || type.includes('dommand');
}

export type ImportFileKind = 'pdf' | 'html' | 'dommand';

/** Classify an importable file, or null when it is none of the known kinds. */
export function classifyImportFile(file: string | ImportFileLike): ImportFileKind | null {
  if (isPdfFile(file)) return 'pdf';
  if (isHtmlFile(file)) return 'html';
  if (isDommandFile(file)) return 'dommand';
  return null;
}

/* ------------------------------------------------------------------ */
/* PDF import planning, text, and layout                               */
/* ------------------------------------------------------------------ */

/**
 * How a PDF is imported:
 * - 'grid': rendered page images in a grid on one canvas page
 * - 'page-per-page': one Studio page per PDF page
 * - 'text-only': extracted text as one Markdown note page, no images
 */
export type PdfImportMode = 'grid' | 'page-per-page' | 'text-only';

export interface PdfImportOptions {
  mode?: PdfImportMode;
  /** Cap on pages imported (default {@link DEFAULT_MAX_PDF_PAGES},
   *  hard ceiling {@link MAX_PDF_PAGES}). */
  maxPages?: number;
}

export interface PdfImportPlan {
  mode: PdfImportMode;
  /** Total pages in the PDF (sanitised). */
  pageCount: number;
  /** Effective page cap after clamping. */
  maxPages: number;
  /** 1-based page numbers to import, in order. */
  pagesToImport: number[];
  importedPageCount: number;
  skippedPageCount: number;
  truncated: boolean;
  warnings: string[];
}

const PDF_MODES: ReadonlySet<string> = new Set(['grid', 'page-per-page', 'text-only']);

/** Decide which PDF pages to import, capped, with warnings. Never throws. */
export function planPdfImport(pageCount: number, opts: PdfImportOptions = {}): PdfImportPlan {
  const warnings: string[] = [];
  let mode: PdfImportMode = 'grid';
  if (opts.mode !== undefined) {
    if (PDF_MODES.has(opts.mode)) mode = opts.mode;
    else warnings.push(`Unknown PDF import mode “${String(opts.mode)}”; using grid.`);
  }
  const maxPages = clampInt(opts.maxPages, DEFAULT_MAX_PDF_PAGES, 0, MAX_PDF_PAGES);
  if (opts.maxPages !== undefined && Number.isFinite(opts.maxPages) && opts.maxPages > MAX_PDF_PAGES) {
    warnings.push(`PDF page cap was limited to ${MAX_PDF_PAGES} pages.`);
  }
  const total =
    Number.isFinite(pageCount) && pageCount > 0 ? Math.floor(pageCount) : 0;
  if (total === 0) warnings.push('The PDF has no pages to import.');
  const importedPageCount = Math.min(total, maxPages);
  const skippedPageCount = total - importedPageCount;
  if (skippedPageCount > 0) {
    warnings.push(
      `Only the first ${importedPageCount} of ${total} PDF pages will be imported (page cap ${maxPages}).`,
    );
  }
  return {
    mode,
    pageCount: total,
    maxPages,
    pagesToImport: Array.from({ length: importedPageCount }, (_, i) => i + 1),
    importedPageCount,
    skippedPageCount,
    truncated: skippedPageCount > 0,
    warnings,
  };
}

/** One PDF page's extracted text (pdfjs text items are also accepted). */
export interface PdfTextPage {
  pageNumber: number;
  text?: string;
  /** Raw pdfjs-style text items, used when `text` is absent. */
  items?: Array<{ str: string; hasEOL?: boolean }>;
}

export interface PdfTextMarkdownOptions {
  /** Optional document title, emitted as an H1 above the page headings. */
  title?: string;
  /** Cap on output length (default {@link MAX_IMPORTED_MARKDOWN_LENGTH}). */
  maxMarkdownLength?: number;
}

function pdfPageText(page: PdfTextPage): string {
  if (typeof page.text === 'string') return page.text;
  if (Array.isArray(page.items)) {
    let out = '';
    for (const item of page.items) {
      if (!item || typeof item.str !== 'string') continue;
      out += item.str;
      out += item.hasEOL ? '\n' : ' ';
    }
    return out;
  }
  return '';
}

/** Make extracted PDF text safe literal Markdown, line by line. */
function escapePdfText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => escapeLineStart(escapeMarkdownText(line.replace(/[ \t]+/g, ' ')).trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Turn extracted per-page PDF text into Markdown note content:
 * an optional `# title`, then `## Page N` sections in page order.
 * Pages with no extractable text get an explicit placeholder.
 */
export function pdfTextItemsToMarkdown(
  pages: PdfTextPage[],
  opts: PdfTextMarkdownOptions = {},
): string {
  const maxMarkdownLength = clampInt(
    opts.maxMarkdownLength, MAX_IMPORTED_MARKDOWN_LENGTH, 0, 1_000_000,
  );
  const sorted = [...(Array.isArray(pages) ? pages : [])]
    .filter((page) => page && Number.isFinite(page.pageNumber))
    .sort((a, b) => a.pageNumber - b.pageNumber);
  const sections: string[] = [];
  const title = cleanTitle(opts.title, '');
  if (title) sections.push(`# ${escapeMarkdownText(title)}`);
  for (const page of sorted) {
    const text = escapePdfText(pdfPageText(page));
    sections.push(
      `## Page ${Math.floor(page.pageNumber)}\n\n${text || '_No extractable text on this page._'}`,
    );
  }
  const markdown = sections.join('\n\n').trim();
  return markdown.length > maxMarkdownLength
    ? truncateMarkdown(markdown, maxMarkdownLength)
    : markdown;
}

export interface PdfPageSize {
  width: number;
  height: number;
  pageNumber?: number;
}

export interface PdfLayoutOptions {
  originX?: number;
  originY?: number;
  /** Gap between grid cells. */
  gap?: number;
  /** Grid columns; default is a near-square grid. */
  columns?: number;
  /** Max width of one laid-out page image. */
  maxWidth?: number;
  /** Max height of one laid-out page image. */
  maxHeight?: number;
}

export interface PdfPageLayout {
  /** 0-based index into the input sizes array. */
  pageIndex: number;
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Scale applied to the source page size. */
  scale: number;
}

function saneSize(size: PdfPageSize | undefined): { width: number; height: number } {
  const width = Number(size?.width);
  const height = Number(size?.height);
  return {
    width: Number.isFinite(width) && width > 0 ? width : 612,
    height: Number.isFinite(height) && height > 0 ? height : 792,
  };
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/**
 * Lay out rendered PDF page images without overlap.
 * - 'grid': row-major grid on one canvas (pages are only scaled down).
 * - 'page-per-page': every page at the origin, scaled to fit — each entry
 *   belongs on its own Studio page, so positions repeat by design.
 * - 'text-only': no image layout, returns [].
 */
export function layoutPdfPages(
  sizes: PdfPageSize[],
  mode: PdfImportMode,
  opts: PdfLayoutOptions = {},
): PdfPageLayout[] {
  const list = Array.isArray(sizes) ? sizes : [];
  if (mode === 'text-only' || list.length === 0) return [];
  const originX = finiteOr(opts.originX, 48);
  const originY = finiteOr(opts.originY, 48);
  const gap = Math.max(0, finiteOr(opts.gap, 32));
  const maxWidth = Math.max(24, finiteOr(opts.maxWidth, mode === 'grid' ? 420 : 900));
  const maxHeight = Math.max(24, finiteOr(opts.maxHeight, mode === 'grid' ? 560 : 1200));

  const scaled = list.map((size, pageIndex) => {
    const { width, height } = saneSize(size);
    const fit = Math.min(maxWidth / width, maxHeight / height);
    const scale = mode === 'grid' ? Math.min(1, fit) : fit;
    return {
      pageIndex,
      pageNumber:
        size && Number.isFinite(size.pageNumber) ? Math.floor(size.pageNumber as number) : pageIndex + 1,
      width: Math.round(width * scale),
      height: Math.round(height * scale),
      scale,
    };
  });

  if (mode === 'page-per-page') {
    return scaled.map((entry) => ({ ...entry, x: originX, y: originY }));
  }
  const columns = clampInt(
    opts.columns, Math.ceil(Math.sqrt(scaled.length)), 1, Math.max(1, scaled.length),
  );
  const cellWidth = Math.max(...scaled.map((entry) => entry.width));
  const layouts: PdfPageLayout[] = [];
  let y = originY;
  for (let rowStart = 0; rowStart < scaled.length; rowStart += columns) {
    const row = scaled.slice(rowStart, rowStart + columns);
    const rowHeight = Math.max(...row.map((entry) => entry.height));
    row.forEach((entry, column) => {
      layouts.push({
        ...entry,
        x: originX + column * (cellWidth + gap),
        y,
      });
    });
    y += rowHeight + gap;
  }
  return layouts;
}

/* ------------------------------------------------------------------ */
/* Building Studio pages from imported content                         */
/* ------------------------------------------------------------------ */

export interface BuildImportedPagesInput {
  title: string;
  markdown?: string;
  images?: HtmlImportImage[];
  /** Original filename, recorded as a provenance footer when given. */
  sourceName?: string;
  /** Add a canvas page of image objects (default true when images exist;
   *  the Markdown note page already references the images inline). */
  includeImagePage?: boolean;
  /** Cap on image objects placed (default {@link MAX_IMPORTED_IMAGES}). */
  maxImages?: number;
  parentPageId?: string | null;
  groupId?: string | null;
}

function basePage(
  name: string,
  input: { parentPageId?: string | null; groupId?: string | null },
): Page {
  return {
    id: uid('page'),
    name,
    ...(input.parentPageId ? { parentPageId: input.parentPageId } : {}),
    ...(input.groupId ? { groupId: input.groupId } : {}),
    objects: [],
    connections: [],
    groups: [],
    steps: [],
  };
}

function documentPage(
  title: string,
  markdown: string,
  input: { parentPageId?: string | null; groupId?: string | null; sourceName?: string },
): Page {
  const clean = cleanTitle(title, 'Imported');
  let body = (markdown ?? '').trim();
  // Give the note an H1 unless it already opens with the same heading.
  const firstLine = body.split('\n', 1)[0]?.trim() ?? '';
  const firstHeading = /^#\s+(.*)$/.exec(firstLine)?.[1]?.trim();
  if (firstHeading?.toLowerCase() !== clean.toLowerCase()) {
    body = body ? `# ${escapeMarkdownText(clean)}\n\n${body}` : `# ${escapeMarkdownText(clean)}`;
  }
  if (input.sourceName) {
    body += `\n\n---\n\n_Imported from ${escapeMarkdownText(collapseWhitespace(input.sourceName).trim())}._`;
  }
  const page = basePage(pageName(clean), input);
  page.kind = 'document';
  page.markdown = truncateMarkdown(body, MAX_IMPORTED_MARKDOWN_LENGTH);
  return page;
}

function imageObject(
  src: string,
  alt: string,
  layout: { x: number; y: number; width: number; height: number },
): StudioObject {
  return {
    id: uid('image'),
    type: 'image',
    position: { x: layout.x, y: layout.y },
    size: { width: layout.width, height: layout.height },
    properties: { src, alt, text: alt },
    children: [],
    connections: [],
    groupId: null,
    visible: true,
    locked: false,
  };
}

/**
 * Build Studio pages from imported title/Markdown/images (e.g. an
 * {@link HtmlImportResult}): a Markdown note (document) page, plus — when
 * images are present — a canvas page holding them as image objects in a
 * non-overlapping grid. Unsafe image srcs are dropped here too, so callers
 * cannot smuggle one in by skipping htmlToMarkdown.
 */
export function buildImportedPages(input: BuildImportedPagesInput): Page[] {
  const title = cleanTitle(input?.title, 'Imported');
  const maxImages = clampInt(input?.maxImages, MAX_IMPORTED_IMAGES, 0, 1_000);
  const safeImages = (Array.isArray(input?.images) ? input.images : [])
    .map((image) => {
      const src = safeImportedImageSrc(image?.src);
      return src
        ? {
            src,
            alt: collapseWhitespace(image.alt ?? '').trim(),
            width: image.width,
            height: image.height,
          }
        : null;
    })
    .filter((image): image is NonNullable<typeof image> => image !== null)
    .slice(0, maxImages);

  const pages: Page[] = [documentPage(title, input?.markdown ?? '', input ?? {})];
  if (safeImages.length > 0 && input?.includeImagePage !== false) {
    const layouts = layoutPdfPages(
      safeImages.map((image) => ({
        width: image.width && image.width > 0 ? image.width : 360,
        height: image.height && image.height > 0 ? image.height : 270,
      })),
      'grid',
      { maxWidth: 360, maxHeight: 360 },
    );
    const imagePage = basePage(pageName(title, 'Images'), input ?? {});
    imagePage.objects = safeImages.map((image, i) =>
      imageObject(image.src, image.alt, layouts[i]),
    );
    pages.push(imagePage);
  }
  return pages;
}

/** One rendered PDF page image, ready to place (data URL or asset ref). */
export interface PdfPageImage {
  src: string;
  pageNumber?: number;
  alt?: string;
  width?: number;
  height?: number;
}

export interface BuildPdfImportedPagesInput {
  title: string;
  mode: PdfImportMode;
  /** Extracted-text Markdown (see {@link pdfTextItemsToMarkdown}). */
  markdown?: string;
  /** Rendered page images for 'grid' / 'page-per-page' modes. */
  pageImages?: PdfPageImage[];
  sourceName?: string;
  parentPageId?: string | null;
  groupId?: string | null;
}

/**
 * Build Studio pages for a PDF import:
 * - 'text-only': one Markdown note page.
 * - 'grid': optional note page (when Markdown is given) + one canvas page
 *   with every rendered page image in a grid.
 * - 'page-per-page': optional note page + one canvas page per PDF page.
 * Falls back to a note page when no usable page images are supplied.
 */
export function buildPdfImportedPages(input: BuildPdfImportedPagesInput): Page[] {
  const title = cleanTitle(input?.title, 'Imported PDF');
  const mode: PdfImportMode = PDF_MODES.has(input?.mode) ? input.mode : 'grid';
  const markdown = (input?.markdown ?? '').trim();
  const safeImages = (Array.isArray(input?.pageImages) ? input.pageImages : [])
    .map((image, i) => {
      const src = safeImportedImageSrc(image?.src);
      if (!src) return null;
      const pageNumber =
        image.pageNumber !== undefined && Number.isFinite(image.pageNumber)
          ? Math.floor(image.pageNumber)
          : i + 1;
      return {
        src,
        pageNumber,
        alt: collapseWhitespace(image.alt ?? '').trim() || `Page ${pageNumber}`,
        width: image.width && image.width > 0 ? image.width : 612,
        height: image.height && image.height > 0 ? image.height : 792,
      };
    })
    .filter((image): image is NonNullable<typeof image> => image !== null)
    .slice(0, MAX_PDF_PAGES);

  if (mode === 'text-only' || safeImages.length === 0) {
    return [
      documentPage(
        title,
        markdown || '_No extractable text was found in this PDF._',
        input ?? {},
      ),
    ];
  }

  const pages: Page[] = [];
  if (markdown) pages.push(documentPage(title, markdown, input ?? {}));

  if (mode === 'grid') {
    const layouts = layoutPdfPages(
      safeImages.map((image) => ({
        width: image.width,
        height: image.height,
        pageNumber: image.pageNumber,
      })),
      'grid',
    );
    const gridPage = basePage(
      pageName(title, markdown ? 'Pages' : undefined),
      input ?? {},
    );
    gridPage.objects = safeImages.map((image, i) =>
      imageObject(image.src, image.alt, layouts[i]),
    );
    pages.push(gridPage);
    return pages;
  }

  // page-per-page
  const layouts = layoutPdfPages(
    safeImages.map((image) => ({
      width: image.width,
      height: image.height,
      pageNumber: image.pageNumber,
    })),
    'page-per-page',
  );
  safeImages.forEach((image, i) => {
    const page = basePage(pageName(title, `Page ${image.pageNumber}`), input ?? {});
    page.objects = [imageObject(image.src, image.alt, layouts[i])];
    pages.push(page);
  });
  return pages;
}
