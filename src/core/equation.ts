/**
 * Math / equation objects (∑): LaTeX states with a step transform.
 *
 * One additive v1 object type:
 * - `equation` — properties.equation {states: string[] (LaTeX, 1–12,
 *   each ≤1000 chars), stateIndex?, display?, color?, fontSize?, align?}
 *
 * Rendering decision (measured 2026-12-19): KaTeX 0.16.22, LAZY-loaded
 * (dynamic import in components/EquationView.tsx) — katex.min.js is
 * 265 KB minified (77.5 KB gzip) plus 29 KB CSS (8 KB gzip) and ~1.1 MB of font
 * files that the browser only fetches for glyphs actually used. A hand
 * renderer would have to reimplement fractions/radicals/scripts/
 * delimiters badly; lazy KaTeX keeps the main bundle untouched for
 * projects without equations. Safety: trust:false (so \href, \html*
 * etc. render as inert red text, never links/HTML), throwOnError:false
 * (bad LaTeX shows in red instead of crashing), one custom macro
 * (\highlight), maxExpand/maxSize caps. Dangerous commands are ALSO
 * rejected on strict paths / stripped on import (see below), so they
 * never even reach the renderer from agent/code/Dommand input.
 *
 * Exports stay self-contained: SVG/PNG/scrolly use the styled plain-text
 * snapshot (equationSvgInner) at the current state with slider bindings
 * substituted — KaTeX fonts/CSS would break the single-file guarantee.
 * The app itself always renders full KaTeX.
 *
 * {{name}} / {{expression}} slider bindings (core/liveData.ts safe
 * parser) substitute into the LaTeX before rendering, so a slider can
 * drive a coefficient live: `f(x) = {{a}}x^2`.
 *
 * This module is pure (no DOM/React/KaTeX) so validation, highlight
 * parsing, diff highlighting, plain-text snapshots, and the SVG builder
 * are unit-testable in Node. Backend mirror: backend/app/objects.py
 * validate_equation.
 */
import type { EquationAlign, EquationConfig, StudioObject } from './types';
import { isCssColor, substituteBindings } from './liveData';

export const MAX_EQUATION_STATES = 12;
export const MAX_EQUATION_LATEX = 1000;
export const EQUATION_ALIGNS: EquationAlign[] = ['left', 'center', 'right'];
export const MIN_EQUATION_FONT = 8;
export const MAX_EQUATION_FONT = 96;

/**
 * Commands that must never reach the renderer: links, images, raw
 * HTML/CSS injection, file inclusion, and macro (re)definition (which
 * could redefine \highlight or loop expansion). KaTeX trust:false
 * already neuters most of these; rejecting them on entry keeps stored
 * projects clean and makes agent errors explicit instead of silent.
 */
export const DANGEROUS_LATEX_COMMANDS = [
  'href', 'url', 'includegraphics', 'htmlClass', 'htmlId', 'htmlStyle',
  'htmlData', 'class', 'id', 'style', 'data', 'include', 'input',
  'write', 'openout', 'def', 'gdef', 'edef', 'xdef', 'let',
  'newcommand', 'renewcommand', 'providecommand', 'expandafter',
  'catcode', 'csname', 'special', 'raisebox',
] as const;

const DANGEROUS_RE = new RegExp(
  `\\\\(${DANGEROUS_LATEX_COMMANDS.join('|')})\\b`,
  'g',
);

/** Dangerous commands present in a LaTeX string, in first-use order. */
export function dangerousLatexCommands(latex: string): string[] {
  const found: string[] = [];
  for (const match of latex.matchAll(DANGEROUS_RE)) {
    const name = `\\${match[1]}`;
    if (!found.includes(name)) found.push(name);
  }
  return found;
}

/**
 * Strip dangerous commands for import repair: two-argument wrappers
 * (`\href{url}{text}`, `\htmlStyle{css}{x}`, …) keep their last brace
 * argument (the visible text), inclusion commands vanish, others keep
 * their first argument. Repeats until clean (nesting).
 */
export function sanitizeEquationLatex(latex: string): string {
  let out = latex;
  for (let pass = 0; pass < 8; pass += 1) {
    const match = new RegExp(DANGEROUS_RE.source).exec(out);
    if (!match) break;
    const cmd = match[1];
    let i = match.index + match[0].length;
    // Optional [...] argument.
    if (out[i] === '[') {
      const close = out.indexOf(']', i);
      if (close >= 0) i = close + 1;
    }
    const args: string[] = [];
    while (out[i] === '{') {
      const arg = readBraceGroup(out, i);
      if (!arg) break;
      args.push(arg.inner);
      i = arg.end;
    }
    const keepLast = ['href', 'url', 'htmlClass', 'htmlId', 'htmlStyle',
      'htmlData', 'class', 'id', 'style', 'data', 'raisebox'].includes(cmd);
    const vanish = ['includegraphics', 'include', 'input', 'write',
      'openout', 'catcode', 'special'].includes(cmd);
    const keep = vanish ? '' : keepLast
      ? (args[args.length - 1] ?? '')
      : (args[0] ?? '');
    out = out.slice(0, match.index) + keep + out.slice(i);
  }
  return out;
}

/** Read a balanced {...} group starting at `start` (which must be '{'). */
export function readBraceGroup(
  text: string,
  start: number,
): { inner: string; end: number } | null {
  if (text[start] !== '{') return null;
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return { inner: text.slice(start + 1, i), end: i + 1 };
    }
  }
  return null;
}

export function defaultEquation(): EquationConfig {
  return { states: ['E = mc^2'] };
}

/** The quadratic-formula derivation used by examples/sample/inspector. */
export const QUADRATIC_STATES: string[] = [
  'ax^2 + bx + c = 0 \\quad (a \\ne 0)',
  'x^2 + \\frac{b}{a}x = -\\frac{c}{a}',
  '\\left(x + \\frac{b}{2a}\\right)^2 = \\highlight{\\frac{b^2 - 4ac}{4a^2}}',
  'x = \\frac{-b \\pm \\sqrt{\\highlight{b^2 - 4ac}}}{2a}',
];

export function quadraticEquation(): EquationConfig {
  return { states: [...QUADRATIC_STATES] };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Repair an equation config for import/render. Returns null only when
 * the raw value is not an object at all (caller substitutes a default).
 * Dangerous commands are stripped with a warning; over-cap states are
 * truncated/dropped with a warning — never fatal to the object.
 */
export function normalizeEquation(
  raw: unknown,
  warnings?: string[],
  label = 'equation',
): EquationConfig | null {
  if (!isRecord(raw)) {
    if (raw !== undefined) warnings?.push(`${label} config was not an object; reset to defaults.`);
    return null;
  }
  let states: string[] = [];
  if (Array.isArray(raw.states)) {
    if (raw.states.length > MAX_EQUATION_STATES) {
      warnings?.push(
        `${label} had ${raw.states.length} states; kept the first ${MAX_EQUATION_STATES}.`,
      );
    }
    states = raw.states
      .slice(0, MAX_EQUATION_STATES)
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .map((s, i) => {
        let state = s;
        if (state.length > MAX_EQUATION_LATEX) {
          warnings?.push(
            `${label} state ${i + 1} was ${state.length} chars; truncated to ${MAX_EQUATION_LATEX}.`,
          );
          state = state.slice(0, MAX_EQUATION_LATEX);
        }
        const dangerous = dangerousLatexCommands(state);
        if (dangerous.length > 0) {
          warnings?.push(
            `${label} state ${i + 1} used blocked command(s) ${dangerous.join(', ')}; stripped (equations cannot link, embed, or redefine macros).`,
          );
          state = sanitizeEquationLatex(state);
        }
        return state;
      })
      .filter((s) => s.trim().length > 0);
  }
  if (states.length === 0) {
    warnings?.push(`${label} had no usable LaTeX states; filled with a sample equation.`);
    states = defaultEquation().states;
  }
  const out: EquationConfig = { states };
  const index = Number(raw.stateIndex);
  if (Number.isFinite(index) && Math.floor(index) !== 0) {
    out.stateIndex = Math.min(states.length - 1, Math.max(0, Math.floor(index)));
  }
  // Canonical form: defaults (display:true, align:'center', stateIndex:0)
  // are omitted, so Dommand round-trips stay exact.
  if (raw.display === false) out.display = false;
  if (isCssColor(raw.color)) out.color = (raw.color as string).trim();
  else if (raw.color !== undefined) {
    warnings?.push(`${label} color was invalid; dropped.`);
  }
  const fontSize = Number(raw.fontSize);
  if (Number.isFinite(fontSize)) {
    out.fontSize = Math.min(MAX_EQUATION_FONT, Math.max(MIN_EQUATION_FONT, fontSize));
  }
  if (typeof raw.align === 'string' && (EQUATION_ALIGNS as string[]).includes(raw.align)) {
    if (raw.align !== 'center') out.align = raw.align as EquationAlign;
  } else if (raw.align !== undefined) {
    warnings?.push(`${label} align ${JSON.stringify(raw.align)} is unknown; using "center".`);
  }
  return out;
}

/** Strict equation validation for agent/code paths. Error string or null. */
export function equationConfigError(raw: unknown): string | null {
  if (!isRecord(raw)) {
    return '"equation" must be an object {states: [latex, ...], stateIndex?, display?, color?, fontSize?, align?}.';
  }
  const allowed = ['states', 'stateIndex', 'display', 'color', 'fontSize', 'align'];
  const unknown = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    return `Unknown key(s) ${unknown.join(', ')} in equation. Valid keys: ${allowed.join(', ')}.`;
  }
  if (!Array.isArray(raw.states) || raw.states.length === 0 ||
      raw.states.length > MAX_EQUATION_STATES) {
    return `"equation.states" must be an array of 1–${MAX_EQUATION_STATES} LaTeX strings.`;
  }
  for (let i = 0; i < raw.states.length; i += 1) {
    const state = raw.states[i];
    if (typeof state !== 'string' || !state.trim()) {
      return `equation.states[${i}] must be a non-empty LaTeX string.`;
    }
    if (state.length > MAX_EQUATION_LATEX) {
      return `equation.states[${i}] is ${state.length} chars; the cap is ${MAX_EQUATION_LATEX}.`;
    }
    const dangerous = dangerousLatexCommands(state);
    if (dangerous.length > 0) {
      return `equation.states[${i}] uses blocked command(s) ${dangerous.join(', ')} — equations cannot link, embed images/HTML, or define macros. Use plain math plus \\highlight{...}.`;
    }
  }
  if (raw.stateIndex !== undefined &&
      (typeof raw.stateIndex !== 'number' || !Number.isInteger(raw.stateIndex) ||
       raw.stateIndex < 0 || raw.stateIndex >= raw.states.length)) {
    return `"equation.stateIndex" must be an integer in [0, ${raw.states.length - 1}].`;
  }
  if (raw.display !== undefined && typeof raw.display !== 'boolean') {
    return '"equation.display" must be true or false.';
  }
  if (raw.color !== undefined && !isCssColor(raw.color)) {
    return '"equation.color" must be a CSS color like "#f4f4f8".';
  }
  if (raw.fontSize !== undefined &&
      (typeof raw.fontSize !== 'number' || !Number.isFinite(raw.fontSize) ||
       raw.fontSize < MIN_EQUATION_FONT || raw.fontSize > MAX_EQUATION_FONT)) {
    return `"equation.fontSize" must be a number in [${MIN_EQUATION_FONT}, ${MAX_EQUATION_FONT}].`;
  }
  if (raw.align !== undefined &&
      (typeof raw.align !== 'string' || !(EQUATION_ALIGNS as string[]).includes(raw.align))) {
    return `"equation.align" must be one of: ${EQUATION_ALIGNS.join(', ')}.`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* State machine (presentation step transform)                         */
/* ------------------------------------------------------------------ */

/** Clamp an index into the config's state range. */
export function clampEquationIndex(config: EquationConfig, index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.min(config.states.length - 1, Math.max(0, Math.floor(index)));
}

/** Authored current state (editor / export snapshot). */
export const equationIndex = (config: EquationConfig): number =>
  clampEquationIndex(config, config.stateIndex ?? 0);

export const equationCanAdvance = (config: EquationConfig, index: number): boolean =>
  clampEquationIndex(config, index) < config.states.length - 1;

/* ------------------------------------------------------------------ */
/* \highlight{...} + diff highlighting                                */
/* ------------------------------------------------------------------ */

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

/** Split LaTeX into plain / \highlight{...} segments (balanced braces). */
export function parseHighlights(latex: string): HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  let rest = latex;
  for (;;) {
    const at = rest.indexOf('\\highlight');
    if (at < 0) break;
    const after = at + '\\highlight'.length;
    if (rest[after] !== '{') break;
    const group = readBraceGroup(rest, after);
    if (!group) break;
    if (at > 0) segments.push({ text: rest.slice(0, at), highlighted: false });
    segments.push({ text: group.inner, highlighted: true });
    rest = rest.slice(group.end);
  }
  if (rest) segments.push({ text: rest, highlighted: false });
  return segments;
}

/** LaTeX atoms for diffing: commands (with one brace arg), words, numbers. */
const ATOM_RE = /\\[a-zA-Z]+(?:\{[^{}]*\})?|[A-Za-z]+|\d+(?:\.\d+)?|\S/g;

function latexAtoms(latex: string): string[] {
  return latex.match(ATOM_RE) ?? [];
}

/**
 * Wrap terms in `current` that did not appear (as a multiset) in
 * `previous` with \highlight{...}, so a derivation step accents what
 * changed. Conservative by design:
 * - atoms already inside \highlight{...} are left alone;
 * - operators/braces/scripts (^2, _i) and structural commands
 *   (\frac, \sqrt, \left, …) are never wrapped (wrapping them
 *   breaks KaTeX parsing);
 * - if more than ~60% of atoms changed it is a new equation, not a
 *   step — nothing is wrapped;
 * - at most 8 wraps, so the accent stays meaningful.
 */
export function diffHighlight(previous: string, current: string): string {
  if (!previous || previous === current) return current;
  const prevCounts = new Map<string, number>();
  for (const atom of latexAtoms(previous)) {
    prevCounts.set(atom, (prevCounts.get(atom) ?? 0) + 1);
  }
  const segments = parseHighlights(current);
  // First pass: count changed atoms outside explicit highlights.
  let total = 0;
  let changed = 0;
  const plan = segments.map((segment) => {
    if (segment.highlighted) return { segment, atoms: [] as string[] };
    const atoms = latexAtoms(segment.text);
    for (const atom of atoms) {
      total += 1;
      const left = prevCounts.get(atom) ?? 0;
      if (left > 0) prevCounts.set(atom, left - 1);
      else changed += 1;
    }
    return { segment, atoms };
  });
  if (total === 0 || changed === 0 || changed / total > 0.6) return current;
  // Second pass with a fresh multiset, wrapping changed atoms.
  const counts = new Map<string, number>();
  for (const atom of latexAtoms(previous)) {
    counts.set(atom, (counts.get(atom) ?? 0) + 1);
  }
  let wraps = 0;
  // Structural commands (\frac, \sqrt, \left, …) take arguments or
  // delimiters — wrapping the bare command breaks KaTeX parsing, so
  // only standalone symbol commands may be wrapped.
  const SAFE_COMMANDS = new Set([
    'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu',
    'pi', 'rho', 'sigma', 'tau', 'phi', 'omega', 'Gamma', 'Delta', 'Theta',
    'Lambda', 'Pi', 'Sigma', 'Phi', 'Omega', 'pm', 'mp', 'times', 'cdot',
    'div', 'ne', 'neq', 'le', 'leq', 'ge', 'geq', 'approx', 'equiv',
    'infty', 'partial', 'nabla', 'to', 'rightarrow', 'leftarrow', 'in',
    'subset', 'cup', 'cap', 'forall', 'exists', 'angle', 'perp',
  ]);
  const wrappable = (atom: string, before: string): boolean =>
    wraps < 8 &&
    !['^', '_'].includes(before.trimEnd().slice(-1)) &&
    (/^[A-Za-z]+$/.test(atom) || /^\d/.test(atom) ||
      (atom.startsWith('\\') && SAFE_COMMANDS.has(atom.slice(1))));
  return plan
    .map(({ segment, atoms }) => {
      if (segment.highlighted) return `\\highlight{${segment.text}}`;
      let out = '';
      let cursor = 0;
      for (const atom of atoms) {
        const at = segment.text.indexOf(atom, cursor);
        const gap = segment.text.slice(cursor, at);
        out += gap;
        const left = counts.get(atom) ?? 0;
        if (left > 0) {
          counts.set(atom, left - 1);
          out += atom;
        } else if (wrappable(atom, out)) {
          wraps += 1;
          out += `\\highlight{${atom}}`;
        } else {
          out += atom;
        }
        cursor = at + atom.length;
      }
      out += segment.text.slice(cursor);
      return out;
    })
    .join('');
}

/**
 * The LaTeX actually handed to KaTeX for one state: slider bindings
 * substituted (unknown variables become a visible ?name), then diff
 * highlighting against the previous state when one is given.
 */
export function renderableLatex(
  config: EquationConfig,
  index: number,
  variables: Record<string, number> = {},
  previousIndex?: number,
): string {
  const at = clampEquationIndex(config, index);
  const substitute = (latex: string): string =>
    substituteBindings(latex, variables).text.replace(
      /\{\{\?([^{}]*)\}\}/g,
      '\\text{?$1}',
    );
  const current = substitute(config.states[at]);
  if (previousIndex === undefined || previousIndex === at) return current;
  const prev = substitute(config.states[clampEquationIndex(config, previousIndex)]);
  return diffHighlight(prev, current);
}

/* ------------------------------------------------------------------ */
/* Plain-text snapshot (export / scrolly / quiz / search / layers)     */
/* ------------------------------------------------------------------ */

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ',
  mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
  upsilon: 'υ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  pm: '±', mp: '∓', times: '×', cdot: '·', div: '÷', ne: '≠', neq: '≠',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', approx: '≈', equiv: '≡',
  propto: '∝', infty: '∞', partial: '∂', nabla: '∇', sum: '∑',
  prod: '∏', int: '∫', sqrt: '√', to: '→', rightarrow: '→',
  leftarrow: '←', Rightarrow: '⇒', Leftrightarrow: '⇔', in: '∈',
  notin: '∉', subset: '⊂', supset: '⊃', cup: '∪', cap: '∩',
  emptyset: '∅', forall: '∀', exists: '∃', neg: '¬', land: '∧',
  lor: '∨', angle: '∠', perp: '⊥', parallel: '∥', degree: '°',
  quad: ' ', qquad: '  ', text: '', mathrm: '', mathbf: '',
  mathit: '', mathbb: '', mathcal: '', left: '', right: '',
  big: '', Big: '', bigg: '', Bigg: '', displaystyle: '',
  highlight: '', boxed: '', frac: '', dfrac: '', tfrac: '',
};

/**
 * Readable plain text for one LaTeX state: \frac{a}{b} → (a)/(b),
 * \sqrt{x} → √(x), Greek/operators → Unicode, \highlight{x} → x,
 * scripts keep ^/_ notation. Bindings substitute first when vars given.
 */
export function equationPlainText(
  latex: string,
  variables: Record<string, number> = {},
): string {
  let out = substituteBindings(latex, variables).text.replace(
    /\{\{\?([^{}]*)\}\}/g,
    '?$1',
  );
  // \frac{a}{b} / \sqrt{x} iteratively (nested fractions included).
  for (let pass = 0; pass < 12; pass += 1) {
    const frac = /\\[dt]?frac\s*\{/.exec(out);
    const sqrt = /\\sqrt\s*(?:\[[^\]]*\])?\s*\{/.exec(out);
    const match = frac && sqrt
      ? (frac.index <= sqrt.index ? { m: frac, kind: 'frac' } : { m: sqrt, kind: 'sqrt' })
      : frac
        ? { m: frac, kind: 'frac' }
        : sqrt
          ? { m: sqrt, kind: 'sqrt' }
          : null;
    if (!match) break;
    const braceAt = match.m.index + match.m[0].length - 1;
    const first = readBraceGroup(out, braceAt);
    if (!first) break;
    if (match.kind === 'sqrt') {
      out = `${out.slice(0, match.m.index)}√(${first.inner})${out.slice(first.end)}`;
    } else {
      const secondAt = out.indexOf('{', first.end);
      const second = secondAt === first.end ? readBraceGroup(out, secondAt) : null;
      if (!second) break;
      out = `${out.slice(0, match.m.index)}(${first.inner})/(${second.inner})${out.slice(second.end)}`;
    }
  }
  out = out
    .replace(/\\highlight\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:text|mathrm|mathbf|mathit|mathbb|mathcal|boxed)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\([a-zA-Z]+)/g, (_whole, name: string) => LATEX_SYMBOLS[name] ?? name)
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

/** Searchable text for an equation object (search index). */
export function equationSearchText(obj: StudioObject): string {
  const config = normalizeEquation(obj.properties.equation);
  if (!config) return 'equation math latex';
  return [
    'equation', 'math', 'latex', '∑',
    ...config.states,
    ...config.states.map((s) => equationPlainText(s)),
  ].join('\n');
}

const escapeXmlText = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Inner SVG markup for an equation in a width×height box: the styled
 * plain-text snapshot used by SVG/PNG/scrolly export (self-contained —
 * no KaTeX fonts/CSS). Shows the current state (stateIndex) with
 * bindings substituted, a ∑ badge, and a state counter when the
 * derivation has more than one state.
 */
export function equationSvgInner(
  config: EquationConfig,
  variables: Record<string, number>,
  width: number,
  height: number,
  options: { color?: string; fill?: string; label?: string } = {},
): string {
  const index = equationIndex(config);
  const plain = equationPlainText(config.states[index], variables) || '∑';
  const fontSize = Math.min(
    MAX_EQUATION_FONT,
    Math.max(12, config.fontSize ?? 28),
  );
  const color = isCssColor(options.color ?? config.color)
    ? (options.color ?? config.color)!
    : '#f4f4f8';
  const fill = isCssColor(options.fill) ? options.fill! : 'rgba(255, 255, 255, 0.04)';
  const align = config.align ?? 'center';
  const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
  const tx = align === 'left' ? 18 : align === 'right' ? width - 18 : width / 2;
  // Approximate wrap by character count (no font metrics in export).
  const maxChars = Math.max(6, Math.floor((width - 36) / (fontSize * 0.52)));
  const lines: string[] = [];
  let line = '';
  for (const word of plain.split(/\s+/)) {
    if (line && line.length + 1 + word.length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  const shown = lines.slice(0, Math.max(1, Math.floor((height - 44) / (fontSize * 1.35))));
  const lineHeight = fontSize * 1.35;
  const startY = height / 2 - ((shown.length - 1) * lineHeight) / 2 + fontSize * 0.35;
  const tspans = shown
    .map(
      (l, i) =>
        `<tspan x="${tx}"${i > 0 ? ` dy="${lineHeight}"` : ''}>${escapeXmlText(l)}</tspan>`,
    )
    .join('');
  const counter = config.states.length > 1
    ? `<text x="${width - 14}" y="${height - 12}" text-anchor="end" font-size="12" fill="#9aa0b8">∑ ${index + 1}/${config.states.length}</text>`
    : '';
  const label = options.label
    ? `<text x="14" y="22" font-size="12" fill="#9aa0b8">${escapeXmlText(options.label)}</text>`
    : '';
  return (
    `<rect x="0" y="0" width="${width}" height="${height}" rx="14" fill="${escapeXmlText(fill)}" stroke="rgba(148, 163, 255, 0.35)"/>` +
    label +
    `<text x="${tx}" y="${startY}" text-anchor="${anchor}" font-size="${fontSize}" font-family="Georgia, 'Times New Roman', serif" font-style="italic" fill="${escapeXmlText(color)}">${tspans}</text>` +
    counter
  );
}

/** Symbol palette for the inspector (insert at cursor). */
export const EQUATION_SYMBOLS: Array<{ label: string; insert: string; title: string }> = [
  { label: 'a⁄b', insert: '\\frac{a}{b}', title: 'Fraction' },
  { label: '√', insert: '\\sqrt{x}', title: 'Square root' },
  { label: 'x²', insert: 'x^{2}', title: 'Power' },
  { label: 'xᵢ', insert: 'x_{i}', title: 'Subscript' },
  { label: '∑', insert: '\\sum_{i=1}^{n}', title: 'Sum' },
  { label: '∫', insert: '\\int_{a}^{b}', title: 'Integral' },
  { label: 'π', insert: '\\pi', title: 'Pi' },
  { label: 'θ', insert: '\\theta', title: 'Theta' },
  { label: 'α', insert: '\\alpha', title: 'Alpha' },
  { label: 'λ', insert: '\\lambda', title: 'Lambda' },
  { label: 'Δ', insert: '\\Delta', title: 'Delta' },
  { label: '∞', insert: '\\infty', title: 'Infinity' },
  { label: '±', insert: '\\pm', title: 'Plus/minus' },
  { label: '×', insert: '\\times', title: 'Times' },
  { label: '·', insert: '\\cdot', title: 'Dot product' },
  { label: '≤', insert: '\\le', title: 'Less or equal' },
  { label: '≥', insert: '\\ge', title: 'Greater or equal' },
  { label: '≠', insert: '\\ne', title: 'Not equal' },
  { label: '≈', insert: '\\approx', title: 'Approximately' },
  { label: '→', insert: '\\to', title: 'Arrow' },
  { label: '∈', insert: '\\in', title: 'Element of' },
  { label: '( )', insert: '\\left( \\right)', title: 'Sized parentheses' },
  { label: 'highlight', insert: '\\highlight{x}', title: 'Highlight a term' },
];
