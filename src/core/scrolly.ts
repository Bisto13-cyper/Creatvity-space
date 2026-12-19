import { boundsOf, buildPresentation, type Bounds } from './animation';
import {
  bytesToBase64,
  pageImageSrcs,
  resolveImageSrc,
  type EmbeddedImages,
} from './assets';
import { slugify } from './backup';
import { markdownToPlainText, pageToSvg } from './exportPage';
import { escapeHtml, renderMarkdown } from './markdown';
import { depthFirstPages, pagePathLabel } from './pages';
import { isDocumentPage } from './pageFeatures';
import { normalizeStructure } from './structures';
import { normalizeChart, normalizeSlider } from './liveData';
import { equationPlainText, normalizeEquation } from './equation';
import type { Page, Project, StudioObject } from './types';

/**
 * Scrollytelling export (📜): the whole project as ONE self-contained HTML
 * file — a sticky stage on the left, story cards scrolling on the right.
 * Scrolling drives step reveal (objects/connections appear as their story
 * step arrives), camera framing (the stage SVG viewBox tweens to frame the
 * revealed objects, or a step's stored camera), and a simplified structure
 * stagger (a structure object eases in over a duration scaled by its item
 * count, delayed by its position among the entering objects).
 *
 * Everything here is pure string building (Node-testable): the standalone
 * runtime is a generated string, page rendering reuses the SVG export
 * helpers (core/exportPage.ts tagged groups), and note Markdown reuses the
 * escape-first safe renderer (core/markdown.ts).
 *
 * Self-contained means it: no external requests of any kind. Images embed
 * as data URIs when fetchable (embedProjectImages below — asset: refs via
 * the backend, external URLs attempted); anything unfetchable exports as a
 * labeled placeholder, never as a live reference. Markdown links render as
 * plain text for the same reason. A CSP meta locks the file down further:
 * default-src 'none', only inline style/script and data: images allowed.
 * All project content (names, titles, notes, Markdown, labels) is escaped
 * or rendered through the safe Markdown renderer — project code, triggers,
 * keyframes, and quiz cards are inert data here and never run. Charts,
 * sliders, equations (styled plain-text snapshot of the current
 * state — no KaTeX fonts in a single file), and {{bindings}} render
 * as a static snapshot at the sliders' current values (pageToSvg
 * resolves them).
 */

export const SCROLLY_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; " +
  "script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

/** One scroll beat: a story step, an implicit whole-page step, or a note page. */
export interface ScrollyStep {
  /** Global index across the whole story (depth-first page order). */
  index: number;
  pageId: string;
  pageName: string;
  /** Breadcrumb path, e.g. "The Journey of a Click / Inside DNS". */
  pagePath: string;
  /** Index into depthFirstPages(project.pages) — the stage page to show. */
  pageIndex: number;
  kind: 'canvas' | 'document';
  /** Index into page.steps, or null for an implicit/note-page beat. */
  stepIndex: number | null;
  title: string;
  /** Speaker note (plain text), '' when the step has none. */
  note: string;
  /** Objects visible once this beat arrives (cumulative, presentation rules). */
  revealedIds: string[];
  /** Objects whose entrance this beat triggers. */
  enteringIds: string[];
  /** Plain-text labels of the entering objects, for card fallbacks. */
  enteringLabels: string[];
  /** Bounds of the revealed visible objects (camera framing), if any. */
  bounds: Bounds | null;
  /**
   * The step's stored camera converted to a world-space viewBox
   * [x, y, width, height], approximated against a 1200×800 reference
   * stage (stored cameras are screen-space translate + zoom).
   */
  cameraViewBox: [number, number, number, number] | null;
  /** Note pages only: the full Markdown source. */
  markdown?: string;
}

function visibleObjects(page: Page): StudioObject[] {
  const groupById = new Map(page.groups.map((g) => [g.id, g]));
  return page.objects.filter(
    (o) => o.visible !== false && (!o.groupId || groupById.get(o.groupId)?.visible !== false),
  );
}

function objectLabel(obj: StudioObject): string {
  const p = obj.properties;
  if (obj.type === 'structure') {
    const config = normalizeStructure(p.structure);
    if (config?.title.trim()) return config.title.trim();
  }
  if (obj.type === 'chart') {
    const config = normalizeChart(p.chart);
    if (config?.title.trim()) return config.title.trim();
  }
  if (obj.type === 'equation') {
    const config = normalizeEquation(p.equation);
    const label = typeof p.text === 'string' ? p.text.trim() : '';
    if (label) return label.slice(0, 120);
    if (config) return `∑ ${equationPlainText(config.states[config.stateIndex ?? 0] ?? config.states[0])}`.slice(0, 120);
  }
  if (obj.type === 'slider') {
    const config = normalizeSlider(p.slider);
    if (config) return `${config.label} {{${config.name}}}`;
  }
  const text = typeof p.text === 'string' ? p.text : '';
  const firstLine =
    obj.type === 'note'
      ? markdownToPlainText(text).split('\n').find((l) => l.trim()) ?? ''
      : text.split('\n').find((l) => l.trim()) ?? '';
  if (firstLine.trim()) return firstLine.trim().slice(0, 120);
  if (typeof p.alt === 'string' && p.alt.trim()) return p.alt.trim().slice(0, 120);
  if (obj.type === 'plugin' && typeof p.pluginTitle === 'string') return p.pluginTitle;
  return obj.type;
}

/**
 * Flatten a project into scrolly beats. Presentation semantics exactly:
 * depth-first page order, each page's story steps in order, objects in no
 * step visible from the page's first beat, pages without steps (and note
 * pages) as one implicit beat.
 */
export function extractScrollySteps(project: Project): ScrollyStep[] {
  const pageById = new Map(project.pages.map((p) => [p.id, p]));
  return buildPresentation(project).map((frame, index) => {
    const page = pageById.get(frame.pageId);
    const visible = page ? visibleObjects(page) : [];
    const visibleById = new Map(visible.map((o) => [o.id, o]));
    const revealedVisible = [...frame.revealedIds]
      .map((id) => visibleById.get(id))
      .filter((o): o is StudioObject => Boolean(o));
    let cameraViewBox: ScrollyStep['cameraViewBox'] = null;
    if (frame.camera && Number.isFinite(frame.camera.zoom) && frame.camera.zoom > 0) {
      const zoom = Math.min(3, Math.max(0.15, frame.camera.zoom));
      cameraViewBox = [
        -frame.camera.x / zoom,
        -frame.camera.y / zoom,
        1200 / zoom,
        800 / zoom,
      ];
    }
    const document = page ? isDocumentPage(page) : false;
    return {
      index,
      pageId: frame.pageId,
      pageName: frame.pageName,
      pagePath: frame.pagePath || pagePathLabel(project.pages, frame.pageId),
      pageIndex: frame.pageIndex,
      kind: document ? 'document' : 'canvas',
      stepIndex: frame.stepIndex,
      title: frame.title,
      note: frame.note ?? '',
      // Hidden objects stay hidden in the export, as in presentation.
      revealedIds: [...frame.revealedIds].filter((id) => visibleById.has(id)),
      enteringIds: frame.enteringIds.filter((id) => visibleById.has(id)),
      enteringLabels: frame.enteringIds
        .map((id) => visibleById.get(id))
        .filter((o): o is StudioObject => Boolean(o))
        .map(objectLabel),
      bounds: document ? null : boundsOf(revealedVisible),
      cameraViewBox,
      ...(document ? { markdown: page?.markdown ?? '' } : {}),
    };
  });
}

/** e.g. how-the-internet-works-scrolly-2026-12-19.html */
export function scrollyFilename(project: Project, date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${slugify(project.name)}-scrolly-${stamp}.html`;
}

const EMBEDDABLE_MIME = /^image\/(png|jpeg|gif|webp|svg\+xml)$/i;
const MAX_EMBED_BYTES = 10 * 1024 * 1024;
const EMBED_TIMEOUT_MS = 10_000;

type FetchFn = typeof fetch;

/**
 * Fetch every image in the project and turn it into a data URI, so the
 * exported HTML needs no network: asset: references resolve through the
 * backend, external http(s)/relative URLs are attempted (CORS may block
 * them). Non-image responses and oversize images are refused. Failures are
 * reported by src and export as labeled placeholders — never as references.
 */
export async function embedProjectImages(
  project: Project,
  apiBaseUrl: string,
  fetchFn: FetchFn = fetch,
): Promise<EmbeddedImages> {
  const srcs = [...new Set(project.pages.flatMap((page) => pageImageSrcs(page)))];
  const overrides = new Map<string, string>();
  const failures: string[] = [];
  await Promise.all(
    srcs.map(async (src) => {
      if (/^data:image\//i.test(src)) return; // already embedded
      if (src.startsWith('data:')) {
        failures.push(src);
        return;
      }
      const url = resolveImageSrc(src, apiBaseUrl);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const res = await Promise.race([
          fetchFn(url),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error(`timed out after ${EMBED_TIMEOUT_MS}ms`)),
              EMBED_TIMEOUT_MS,
            );
          }),
        ]);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (!EMBEDDABLE_MIME.test(blob.type || '')) {
          throw new Error(`not an embeddable image (${blob.type || 'unknown type'})`);
        }
        if (blob.size > MAX_EMBED_BYTES) throw new Error('image over 10 MiB');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        overrides.set(src, `data:${blob.type};base64,${bytesToBase64(bytes)}`);
      } catch {
        failures.push(src);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    }),
  );
  return { overrides, failures };
}

/* ---------------- HTML building ---------------- */

/** Only plain CSS colors may reach an inline style; anything else defaults. */
export function safeCssColor(value: unknown, fallback = '#10121d'): string {
  if (typeof value !== 'string') return fallback;
  const color = value.trim();
  if (
    /^#[0-9a-f]{3,8}$/i.test(color) ||
    /^(rgba?|hsla?)\([\d\s.,%/]+\)$/i.test(color) ||
    /^[a-z]{3,20}$/i.test(color)
  ) {
    return color;
  }
  return fallback;
}

/** Relative luminance of a #rgb/#rrggbb color, or null when unparseable. */
function hexLuminance(color: string): number | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Safe Markdown → HTML for the export: the studio's escape-first renderer,
 * with anchors flattened to plain text (no external requests, ever) and
 * task checkboxes disabled (the file is read-only).
 */
export function scrollyMarkdown(source: string): string {
  return renderMarkdown(source)
    .replace(/<a [^>]*>(.*?)<\/a>/g, '$1')
    .replace(/<input type="checkbox"/g, '<input type="checkbox" disabled');
}

function noteHeadings(markdown: string): string[] {
  const headings: string[] = [];
  for (const line of markdown.split('\n')) {
    const match = /^#{1,6}\s+(.*)$/.exec(line.trim());
    if (match) {
      const text = match[1].replace(/[*_`~[\]()]/g, '').trim();
      if (text) headings.push(text.slice(0, 120));
    }
    if (headings.length >= 12) break;
  }
  return headings;
}

const SCROLLY_CSS = `
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:#07182e;color:#f4f4f8;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.55}
a{color:#22d3ee}
button{font:inherit;cursor:pointer}
button:focus-visible,[tabindex]:focus-visible{outline:3px solid #22d3ee;outline-offset:2px}
#progress{position:fixed;top:0;left:0;height:4px;width:0;background:linear-gradient(90deg,#1288c9,#22d3ee);z-index:60}
.hero{min-height:92vh;display:flex;flex-direction:column;justify-content:center;padding:10vh 7vw;background:radial-gradient(1100px 600px at 18% 8%,rgba(18,136,201,.35),transparent 60%),radial-gradient(900px 520px at 88% 92%,rgba(34,211,238,.18),transparent 60%),#07182e}
.hero .kicker{letter-spacing:.22em;text-transform:uppercase;font-size:.78rem;color:#22d3ee;font-weight:700}
.hero h1{font-size:clamp(2.4rem,6vw,4.6rem);line-height:1.05;margin:.4rem 0 1rem;max-width:16ch}
.hero .meta{color:#b9c7e6;font-size:1.05rem}
.hero .hint{color:#8fa3c8;margin-top:2.2rem}
.hero .start{align-self:flex-start;margin-top:1.4rem;background:#1288c9;color:#fff;border:0;border-radius:999px;padding:.8rem 1.6rem;font-weight:700;font-size:1rem}
.hero .start:hover{background:#22d3ee;color:#04263b}
.scrolly{position:relative}
.stage{position:sticky;top:0;height:100vh;width:63%;overflow:hidden;background:#0d0f1a}
.page-stage{position:absolute;inset:0;display:none}
.page-stage.is-active{display:block}
.page-stage svg{width:100%;height:100%;display:block}
.sheet{height:100%;overflow:auto;padding:9vh 6vw;color:#f4f4f8}
.sheet.is-light{color:#17203a}
.sheet .badge{display:inline-block;padding:.2rem .7rem;border:1px solid currentColor;border-radius:999px;font-size:.78rem;letter-spacing:.14em;text-transform:uppercase;opacity:.85}
.sheet h2{font-size:clamp(1.9rem,4vw,3rem);line-height:1.12;margin:.8rem 0 1.2rem}
.sheet ol{font-size:1.12rem;line-height:1.9;padding-left:1.4rem}
.sheet .excerpt{font-size:1.08rem;opacity:.88;max-width:62ch;white-space:pre-wrap}
.steps{position:relative;z-index:2;margin-top:-100vh;margin-left:63%;width:37%;pointer-events:none}
.step{min-height:100vh;display:flex;align-items:center;padding:12vh 2rem;pointer-events:none}
.card{pointer-events:auto;width:100%;background:rgba(10,22,44,.94);border:1px solid rgba(148,163,255,.30);border-radius:20px;padding:1.6rem 1.7rem;box-shadow:0 24px 60px rgba(0,0,0,.45);opacity:.38;transform:translateY(14px);transition:opacity .45s ease,transform .45s ease,border-color .45s ease}
.step.is-active .card{opacity:1;transform:none;border-color:rgba(34,211,238,.6)}
.card .kicker{font-size:.76rem;letter-spacing:.16em;text-transform:uppercase;color:#22d3ee;font-weight:700}
.card h2{margin:.45rem 0 .7rem;font-size:1.65rem;line-height:1.2}
.card .note{color:#dbe5fb;white-space:pre-wrap;margin:0}
.card .labels{margin:.9rem 0 0;padding-left:1.2rem;color:#b9c7e6}
.card .md{color:#dbe5fb;overflow-wrap:anywhere}
.card .md h1,.card .md h2,.card .md h3{color:#f4f4f8;line-height:1.25}
.card .md code{background:rgba(148,163,255,.18);padding:.08rem .35rem;border-radius:6px}
.card .md pre{background:rgba(4,12,28,.85);padding:1rem;border-radius:12px;overflow:auto}
.card .md pre code{background:none;padding:0}
.card .md blockquote{border-left:3px solid #22d3ee;margin-left:0;padding-left:1rem;color:#b9c7e6}
html.js .scrolly-obj{opacity:0;transform:translateY(16px) scale(.985);transform-box:fill-box;transform-origin:center;transition:opacity .55s ease,transform .55s ease}
html.js .scrolly-conn{opacity:0;transition:opacity .55s ease}
html.js .scrolly-obj.is-revealed,html.js .scrolly-conn.is-revealed{opacity:1;transform:none;transition-delay:var(--d,0ms)}
html.js .scrolly-obj.is-structure{transition-duration:min(1.5s,calc(.55s + var(--items,1)*.07s))}
.controls{position:fixed;left:50%;bottom:1rem;transform:translateX(-50%);z-index:60;display:flex;align-items:center;gap:.7rem;background:rgba(7,24,46,.88);border:1px solid rgba(148,163,255,.35);border-radius:999px;padding:.45rem .6rem;backdrop-filter:blur(10px);max-width:calc(100vw - 1.5rem)}
.controls button{background:#1288c9;color:#fff;border:0;border-radius:999px;padding:.55rem 1.1rem;font-weight:700}
.controls button:hover:not(:disabled){background:#22d3ee;color:#04263b}
.controls button:disabled{opacity:.35;cursor:default}
.controls .where{display:flex;flex-direction:column;align-items:center;min-width:0;line-height:1.25}
.controls .counter{font-size:.78rem;color:#8fa3c8;font-variant-numeric:tabular-nums}
.controls .ctitle{font-size:.9rem;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:34vw}
.end{padding:16vh 7vw 22vh;text-align:center;color:#b9c7e6;background:#07182e}
.end .big{font-size:1.6rem;color:#f4f4f8;font-weight:700}
html:not(.js) .stage{position:static;width:100%;height:auto}
html:not(.js) .page-stage{position:relative;display:block;height:72vh}
html:not(.js) .steps{margin:0;width:100%}
html:not(.js) .step{min-height:auto;padding:1rem 2rem}
html:not(.js) .card{opacity:1;transform:none}
html:not(.js) .controls,html:not(.js) #progress{display:none}
@media (max-width:860px){
  .stage{width:100%;height:54vh;z-index:3}
  .steps{margin-top:0;margin-left:0;width:100%;z-index:2}
  .step{min-height:92vh;align-items:flex-end;padding:1rem 1rem 16vh}
  .controls .ctitle{display:none}
  .sheet{padding:5vh 7vw}
}
@media (prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  *,*::before,*::after{transition:none!important;animation:none!important}
  .card{opacity:1;transform:none}
  html.js .scrolly-obj,html.js .scrolly-conn{opacity:1;transform:none}
}
@media print{
  body{background:#fff;color:#111}
  .hero{min-height:auto;background:#fff;color:#111;padding:2rem 0}
  .hero .meta,.hero .hint{color:#333}
  .hero .start,#progress,.controls{display:none!important}
  .stage{position:static;width:100%;height:auto;overflow:visible;background:#fff}
  .page-stage{position:static;display:block!important;height:auto;margin:0 0 1rem;page-break-inside:avoid}
  .page-stage svg{height:auto;max-height:72vh}
  .sheet{overflow:visible;height:auto;padding:1rem}
  .steps{margin:0;width:100%}
  .step{min-height:auto;padding:.6rem 0;page-break-inside:avoid}
  .card{opacity:1;transform:none;background:#fff;color:#111;border-color:#bbb;box-shadow:none}
  .card .note,.card .labels,.card .md{color:#222}
  .card .md h1,.card .md h2,.card .md h3{color:#111}
  .scrolly-obj,.scrolly-conn{opacity:1!important;transform:none!important}
  .end{background:#fff;color:#333;padding:2rem 0}
  .end .big{color:#111}
}
`;

/**
 * The standalone runtime, as a generated string. Plain ES2019, no
 * dependencies, no network: IntersectionObserver activates the card
 * crossing the viewport's middle band, the stage switches pages, objects
 * reveal by data-reveal, the SVG viewBox tweens to the step's framing,
 * and buttons/keyboard scroll between beats. Reduced motion: everything
 * visible, no tweening, instant jumps.
 */
const SCROLLY_RUNTIME = `
(function () {
  'use strict';
  var data = JSON.parse(document.getElementById('scrolly-data').textContent);
  var stepEls = Array.prototype.slice.call(document.querySelectorAll('.step'));
  var pageEls = Array.prototype.slice.call(document.querySelectorAll('.page-stage'));
  var revealEls = Array.prototype.slice.call(
    document.querySelectorAll('.scrolly-obj,.scrolly-conn')
  );
  var stageEl = document.querySelector('.stage');
  var prevBtn = document.getElementById('scrolly-prev');
  var nextBtn = document.getElementById('scrolly-next');
  var counterEl = document.getElementById('scrolly-counter');
  var titleEl = document.getElementById('scrolly-title');
  var progressEl = document.getElementById('progress');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var active = -1;
  var animToken = 0;

  function clampIndex(i) {
    return Math.max(0, Math.min(data.steps.length - 1, i));
  }
  function parseViewBox(svg) {
    var parts = (svg.getAttribute('viewBox') || '').split(/\\s+/).map(Number);
    return parts.length === 4 && parts.every(isFinite) ? parts : null;
  }
  function fitViewBox(step) {
    var rect = stageEl.getBoundingClientRect();
    var aspect = rect.height > 0 ? rect.width / rect.height : 4 / 3;
    var box;
    if (step.camera) {
      box = step.camera.slice();
    } else if (step.bounds) {
      var b = step.bounds;
      var w = Math.max(1, b[2] - b[0]);
      var h = Math.max(1, b[3] - b[1]);
      var pad = Math.max(48, 0.09 * Math.max(w, h));
      box = [b[0] - pad, b[1] - pad, w + pad * 2, h + pad * 2];
    } else {
      return null;
    }
    // Expand the shorter side so the page background fills the stage.
    var cx = box[0] + box[2] / 2;
    var cy = box[1] + box[3] / 2;
    if (box[2] / box[3] < aspect) box[2] = box[3] * aspect;
    else box[3] = box[2] / aspect;
    box[0] = cx - box[2] / 2;
    box[1] = cy - box[3] / 2;
    return box;
  }
  function setViewBox(svg, box) {
    svg.setAttribute('viewBox', box.map(function (n) { return Math.round(n * 10) / 10; }).join(' '));
  }
  function tweenViewBox(svg, to, instant) {
    var token = ++animToken;
    var from = parseViewBox(svg);
    if (instant || reduced.matches || !from || !to) {
      if (to) setViewBox(svg, to);
      return;
    }
    var started = null;
    var duration = 650;
    function frame(now) {
      if (token !== animToken) return;
      if (started === null) started = now;
      var t = Math.min(1, (now - started) / duration);
      var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      setViewBox(svg, from.map(function (v, i) { return v + (to[i] - v) * e; }));
      if (t < 1) window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);
  }
  function setActive(index, instant) {
    index = clampIndex(index);
    if (index === active && !instant) return;
    active = index;
    var step = data.steps[index];
    stepEls.forEach(function (el, i) {
      el.classList.toggle('is-active', i === index);
      if (i === index) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    });
    pageEls.forEach(function (el, i) {
      el.classList.toggle('is-active', i === step.page);
    });
    revealEls.forEach(function (el) {
      var revealAt = Number(el.getAttribute('data-reveal') || 0);
      el.classList.toggle('is-revealed', reduced.matches || revealAt <= index);
    });
    counterEl.textContent = index + 1 + ' / ' + data.steps.length;
    titleEl.textContent = step.title;
    prevBtn.disabled = index <= 0;
    nextBtn.disabled = index >= data.steps.length - 1;
    var pageEl = pageEls[step.page];
    var svg = pageEl ? pageEl.querySelector('svg') : null;
    if (svg) tweenViewBox(svg, fitViewBox(step), instant);
  }
  function goTo(index) {
    index = clampIndex(index);
    setActive(index, false);
    stepEls[index].scrollIntoView({
      behavior: reduced.matches ? 'auto' : 'smooth',
      block: 'center'
    });
  }
  prevBtn.addEventListener('click', function () { goTo(active - 1); });
  nextBtn.addEventListener('click', function () { goTo(active + 1); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-goto]'), function (el) {
    el.addEventListener('click', function () { goTo(Number(el.getAttribute('data-goto'))); });
  });
  document.addEventListener('keydown', function (event) {
    var target = event.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable)) return;
    var key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowRight' || key === 'PageDown') {
      event.preventDefault(); goTo(active + 1);
    } else if (key === 'ArrowUp' || key === 'ArrowLeft' || key === 'PageUp') {
      event.preventDefault(); goTo(active - 1);
    } else if (key === 'Home') {
      event.preventDefault(); goTo(0);
    } else if (key === 'End') {
      event.preventDefault(); goTo(data.steps.length - 1);
    }
  });
  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          setActive(Number(entry.target.getAttribute('data-step')), false);
        }
      });
    }, { rootMargin: '-42% 0px -42% 0px', threshold: 0 });
    stepEls.forEach(function (el) { observer.observe(el); });
  }
  var ticking = false;
  function updateProgress() {
    var max = document.documentElement.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    progressEl.style.width = ratio * 100 + '%';
    ticking = false;
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; window.requestAnimationFrame(updateProgress); }
  }, { passive: true });
  window.addEventListener('resize', function () {
    if (active >= 0) setActive(active, true);
    updateProgress();
  });
  if (reduced.addEventListener) {
    reduced.addEventListener('change', function () {
      if (active >= 0) setActive(active, true);
    });
  }
  var start = 0;
  var hashMatch = /^#step-(\\d+)$/.exec(window.location.hash || '');
  if (hashMatch) start = clampIndex(Number(hashMatch[1]) - 1);
  setActive(start, true);
  if (start > 0) stepEls[start].scrollIntoView({ behavior: 'auto', block: 'center' });
  updateProgress();
})();
`;

export interface ScrollyHtmlOptions {
  /**
   * src -> data URI for embedded images (embedProjectImages). Overrides
   * that are not data:image URIs are ignored — the export never references
   * anything external.
   */
  imageSrcOverrides?: Map<string, string>;
}

/** Build the complete self-contained scrollytelling HTML document. */
export function buildScrollyHtml(project: Project, options: ScrollyHtmlOptions = {}): string {
  const pages = depthFirstPages(project.pages);
  const steps = extractScrollySteps(project);
  const overrides = new Map(
    [...(options.imageSrcOverrides ?? new Map<string, string>())].filter(([, value]) =>
      /^data:image\//i.test(value),
    ),
  );

  // First beat at which each object enters, per page (presentation rules:
  // unstepped objects enter with the page's first beat).
  const firstReveal = new Map<string, number>();
  const enteringOrder = new Map<string, number>();
  for (const step of steps) {
    step.enteringIds.forEach((id, order) => {
      const key = `${step.pageId}:${id}`;
      if (!firstReveal.has(key)) {
        firstReveal.set(key, step.index);
        enteringOrder.set(key, order);
      }
    });
  }
  const revealOf = (pageId: string, objectId: string, fallback: number) =>
    firstReveal.get(`${pageId}:${objectId}`) ?? fallback;

  const stagePages = pages.map((page, pageIndex) => {
    const pageSteps = steps.filter((s) => s.pageIndex === pageIndex);
    const firstBeat = pageSteps[0]?.index ?? 0;
    const bgColor = safeCssColor(page.background?.color);
    // The SVG background rect covers the page bounds; the stage behind it
    // (visible when the camera frames beyond them) mirrors the page design
    // so there is no visible seam.
    const gradient = page.background?.gradient;
    const style = gradient
      ? `background:linear-gradient(${Number.isFinite(gradient.angle) ? gradient.angle : 135}deg,` +
        `${escapeHtml(safeCssColor(gradient.from, bgColor))},` +
        `${escapeHtml(safeCssColor(gradient.to, bgColor))})`
      : `background:${escapeHtml(bgColor)}`;
    const activeClass = pageIndex === (steps[0]?.pageIndex ?? 0) ? ' is-active' : '';
    if (isDocumentPage(page)) {
      const markdown = page.markdown ?? '';
      const headings = noteHeadings(markdown);
      const excerpt = markdownToPlainText(markdown).trim().slice(0, 700);
      const light = (hexLuminance(bgColor) ?? 0) > 0.6 ? ' is-light' : '';
      const body =
        headings.length > 0
          ? `<ol>${headings.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ol>`
          : `<p class="excerpt">${escapeHtml(excerpt || 'An empty note page.')}</p>`;
      return (
        `<div class="page-stage${activeClass}" data-page="${pageIndex}" style="${style}">` +
        `<div class="sheet${light}"><span class="badge">📝 Note page</span>` +
        `<h2>${escapeHtml(page.name)}</h2>${body}</div></div>`
      );
    }
    const svg = pageToSvg(project, page, {
      inline: true,
      idPrefix: `scrolly-p${pageIndex}-`,
      imageSrcOverrides: overrides,
      unresolvedImagesAsPlaceholders: true,
      svgAttrs: { role: 'img', 'aria-label': page.name },
      objectGroupAttrs: (obj) => {
        const reveal = revealOf(page.id, obj.id, firstBeat);
        const order = enteringOrder.get(`${page.id}:${obj.id}`) ?? 0;
        const delay = Math.min(order * 90, 720);
        const structure =
          obj.type === 'structure' ? normalizeStructure(obj.properties.structure) : null;
        return {
          class:
            `scrolly-obj${structure ? ' is-structure' : ''}` +
            (reveal <= 0 ? ' is-revealed' : ''),
          'data-reveal': String(reveal),
          'data-object-id': obj.id,
          style: structure
            ? `--d:${delay}ms;--items:${structure.items.length}`
            : `--d:${delay}ms`,
        };
      },
      connectionGroupAttrs: (conn) => {
        const reveal = Math.max(
          revealOf(page.id, conn.fromId, firstBeat),
          revealOf(page.id, conn.toId, firstBeat),
        );
        return {
          class: `scrolly-conn${reveal <= 0 ? ' is-revealed' : ''}`,
          'data-reveal': String(reveal),
        };
      },
    });
    return (
      `<div class="page-stage${activeClass}" data-page="${pageIndex}" style="${style}">` +
      `${svg}</div>`
    );
  });

  const cards = steps.map((step) => {
    const kicker = `${step.pagePath} · Step ${step.index + 1} of ${steps.length}`;
    let body: string;
    if (step.kind === 'document') {
      body = `<div class="md">${scrollyMarkdown(step.markdown ?? '')}</div>`;
    } else if (step.note.trim()) {
      body = `<p class="note">${escapeHtml(step.note.trim())}</p>`;
    } else if (step.enteringLabels.length > 0) {
      const shown = step.enteringLabels.slice(0, 12);
      const more = step.enteringLabels.length - shown.length;
      body =
        `<ul class="labels">${shown.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}` +
        (more > 0 ? `<li>… and ${more} more</li>` : '') +
        `</ul>`;
    } else {
      body = `<p class="note">${escapeHtml(step.pageName)}</p>`;
    }
    return (
      `<section class="step${step.index === 0 ? ' is-active' : ''}" data-step="${step.index}" ` +
      `id="step-${step.index + 1}" aria-label="${escapeHtml(step.title)}">` +
      `<article class="card"><div class="kicker">${escapeHtml(kicker)}</div>` +
      `<h2>${escapeHtml(step.title)}</h2>${body}</article></section>`
    );
  });

  const metadata = {
    steps: steps.map((step) => ({
      page: step.pageIndex,
      title: step.title,
      bounds: step.bounds
        ? [step.bounds.minX, step.bounds.minY, step.bounds.maxX, step.bounds.maxY]
        : null,
      camera: step.cameraViewBox,
    })),
  };
  // JSON inside <script>: neutralize </script> and friends in user titles.
  const metadataJson = JSON.stringify(metadata)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');

  const firstTitle = steps[0]?.title ?? project.name;
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    // SCROLLY_CSP is our own constant (single quotes are safe inside the
    // double-quoted attribute and must reach the browser verbatim).
    `<meta http-equiv="Content-Security-Policy" content="${SCROLLY_CSP}" />`,
    `<title>${escapeHtml(project.name)} — a Leklaro scrollytelling story</title>`,
    '<script>document.documentElement.classList.add("js");</script>',
    `<style>${SCROLLY_CSS}</style>`,
    '</head>',
    '<body>',
    '<div id="progress" aria-hidden="true"></div>',
    '<header class="hero">',
    '<div class="kicker">◆ Leklaro · Ideas, unfolded</div>',
    `<h1>${escapeHtml(project.name)}</h1>`,
    `<p class="meta">${pages.length} page${pages.length === 1 ? '' : 's'} · ` +
      `${steps.length} step${steps.length === 1 ? '' : 's'} — a scroll-driven story. ` +
      'Everything in this file is self-contained; it works offline.</p>',
    '<button class="start" type="button" data-goto="0">Start scrolling ↓</button>',
    '<p class="hint">Scroll, use the ← → arrow keys, or the Prev / Next buttons.</p>',
    '</header>',
    '<main class="scrolly">',
    `<div class="stage" aria-label="Story stage">${stagePages.join('\n')}</div>`,
    `<div class="steps">${cards.join('\n')}</div>`,
    '</main>',
    '<footer class="end">',
    `<p class="big">◆ ${escapeHtml(project.name)}</p>`,
    '<p>End of the story. Made with Leklaro — ideas, unfolded. ' +
      'Print this page for a stacked, all-steps version.</p>',
    '</footer>',
    '<nav class="controls" aria-label="Story controls">',
    '<button id="scrolly-prev" type="button" disabled>← Prev</button>',
    `<span class="where"><span class="counter" id="scrolly-counter">1 / ${steps.length}</span>` +
      `<span class="ctitle" id="scrolly-title">${escapeHtml(firstTitle)}</span></span>`,
    `<button id="scrolly-next" type="button"${steps.length <= 1 ? ' disabled' : ''}>Next →</button>`,
    '</nav>',
    `<script type="application/json" id="scrolly-data">${metadataJson}</script>`,
    `<script>${SCROLLY_RUNTIME}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
