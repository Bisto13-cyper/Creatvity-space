/**
 * Live data objects: charts, sliders, and {{bindings}}.
 *
 * Two additive v1 object types:
 * - `chart`  — properties.chart  {kind: bar|line|pie, title, rows:
 *   [{label, value, valueExpr?, color?}], xLabel?, yLabel?, showValues?}
 * - `slider` — properties.slider {name, label, value, min, max, step, unit?}
 *
 * Sliders define project-wide variables by name. Text objects (plus
 * shape/container labels, structure item labels/descriptions, chart
 * titles/labels, connection labels) may embed `{{name}}` or
 * `{{expression}}` bindings; chart rows may carry a `valueExpr`. All
 * expressions run through the SAFE parser below — arithmetic
 * (+ - * / %, parentheses, unary minus), the functions
 * min/max/round/floor/ceil/abs, and slider variables by name. There is
 * no eval/Function anywhere: anything outside the grammar (property
 * access, strings, assignment, unknown functions, …) is a parse error,
 * and evaluation failures (unknown variable, divide by zero,
 * non-finite result) degrade to a `{{?expr}}` placeholder + warning,
 * never a crash.
 *
 * Duplicate slider names: the first slider in page order wins; later
 * ones are flagged as duplicates (inspector warning + import warning)
 * but keep working as objects. Hidden sliders still define variables.
 *
 * This module is pure (no DOM/React) so the expression evaluator, CSV
 * parser, chart geometry, and SVG builders are unit-testable in Node.
 * The expression parser is deliberately reusable — a future math
 * slice should build on parseExpression/evaluateExpression rather
 * than growing a second evaluator.
 */
import type {
  ChartConfig,
  ChartKind,
  ChartRow,
  Project,
  SliderConfig,
  StudioObject,
} from './types';

/* ------------------------------------------------------------------ */
/* Caps + vocabularies (mirrored in backend/app/objects.py)            */
/* ------------------------------------------------------------------ */

export const CHART_KINDS: ChartKind[] = ['bar', 'line', 'pie'];
export const MAX_CHART_ROWS = 50;
export const MAX_CHART_TITLE = 120;
export const MAX_CHART_LABEL = 80;
export const MAX_EXPRESSION_LENGTH = 200;
export const MAX_SLIDER_LABEL = 80;
export const MAX_SLIDER_UNIT = 24;
export const SLIDER_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
/** Function names an expression may call; sliders may not reuse them. */
export const EXPRESSION_FUNCTIONS = ['min', 'max', 'round', 'floor', 'ceil', 'abs'] as const;
export const CHART_PALETTE = [
  '#4f6df5', '#7c5cff', '#0ea47a', '#ffb020',
  '#ff6b7a', '#22b8cf', '#f06595', '#94d82d',
];

const COLOR_RE =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-z]+)$/i;
export const isCssColor = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 64 && COLOR_RE.test(v.trim());

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function defaultChart(): ChartConfig {
  return {
    kind: 'bar',
    title: 'Chart',
    rows: [
      { label: 'A', value: 10 },
      { label: 'B', value: 25 },
      { label: 'C', value: 15 },
    ],
  };
}

export function defaultSlider(name = 'value'): SliderConfig {
  return { name, label: 'Value', value: 50, min: 0, max: 100, step: 1 };
}

/* ------------------------------------------------------------------ */
/* Safe expression evaluator (parser, never eval)                      */
/* ------------------------------------------------------------------ */

export type ExprNode =
  | { kind: 'number'; value: number }
  | { kind: 'variable'; name: string }
  | { kind: 'unary'; op: '-'; arg: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '%'; left: ExprNode; right: ExprNode }
  | { kind: 'call'; fn: string; args: ExprNode[] };

export interface ExpressionParse {
  ok: boolean;
  ast?: ExprNode;
  /** Variable names referenced, in first-use order. */
  variables: string[];
  error?: string;
}

export interface ExpressionResult {
  ok: boolean;
  value?: number;
  error?: string;
}

const MAX_EXPR_TOKENS = 100;
const MAX_EXPR_DEPTH = 32;

interface Token {
  kind: 'number' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma';
  text: string;
  value?: number;
  at: number;
}

function tokenizeExpression(source: string): { tokens: Token[]; error?: string } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(i))!;
      const value = Number(match[0]);
      if (!Number.isFinite(value)) {
        return { tokens, error: `Number "${match[0]}" is not finite.` };
      }
      tokens.push({ kind: 'number', text: match[0], value, at: i });
      i += match[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i))!;
      tokens.push({ kind: 'ident', text: match[0], at: i });
      i += match[0].length;
      continue;
    }
    if ('+-*/%'.includes(ch)) { tokens.push({ kind: 'op', text: ch, at: i }); i += 1; continue; }
    if (ch === '(') { tokens.push({ kind: 'lparen', text: ch, at: i }); i += 1; continue; }
    if (ch === ')') { tokens.push({ kind: 'rparen', text: ch, at: i }); i += 1; continue; }
    if (ch === ',') { tokens.push({ kind: 'comma', text: ch, at: i }); i += 1; continue; }
    return {
      tokens,
      error: `Unexpected character "${ch}" at position ${i + 1}. ` +
        'Expressions allow numbers, variables, + - * / %, parentheses, ' +
        `and ${EXPRESSION_FUNCTIONS.join('/')}().`,
    };
  }
  return { tokens };
}

/**
 * Parse an expression into an AST. Grammar:
 *   expr    := term (('+'|'-') term)*
 *   term    := factor (('*'|'/'|'%') factor)*
 *   factor  := ('-'|'+') factor | primary
 *   primary := number | variable | fn '(' args ')' | '(' expr ')'
 * Anything else (strings, '.', '=', '[', unknown functions, …) errors.
 */
export function parseExpression(source: string): ExpressionParse {
  const fail = (error: string): ExpressionParse => ({ ok: false, variables: [], error });
  if (typeof source !== 'string' || source.trim() === '') {
    return fail('Expression is empty.');
  }
  if (source.length > MAX_EXPRESSION_LENGTH) {
    return fail(`Expression is too long (${source.length} chars; max ${MAX_EXPRESSION_LENGTH}).`);
  }
  const { tokens, error } = tokenizeExpression(source);
  if (error) return fail(error);
  if (tokens.length === 0) return fail('Expression is empty.');
  if (tokens.length > MAX_EXPR_TOKENS) {
    return fail(`Expression has too many parts (max ${MAX_EXPR_TOKENS}).`);
  }
  const variables: string[] = [];
  let pos = 0;
  const peek = () => tokens[pos];

  const parsePrimary = (depth: number): ExprNode => {
    if (depth > MAX_EXPR_DEPTH) throw new Error('Expression is nested too deeply.');
    const tok = peek();
    if (!tok) throw new Error('Expression ends unexpectedly.');
    if (tok.kind === 'number') { pos += 1; return { kind: 'number', value: tok.value! }; }
    if (tok.kind === 'lparen') {
      pos += 1;
      const inner = parseExpr(depth + 1);
      if (peek()?.kind !== 'rparen') {
        throw new Error(`Missing ")" for the "(" at position ${tok.at + 1}.`);
      }
      pos += 1;
      return inner;
    }
    if (tok.kind === 'ident') {
      pos += 1;
      if (peek()?.kind === 'lparen') {
        const fn = tok.text.toLowerCase();
        if (!(EXPRESSION_FUNCTIONS as readonly string[]).includes(fn)) {
          throw new Error(
            `Unknown function "${tok.text}()". Allowed: ${EXPRESSION_FUNCTIONS.join(', ')}.`,
          );
        }
        pos += 1;
        const args: ExprNode[] = [];
        if (peek()?.kind !== 'rparen') {
          args.push(parseExpr(depth + 1));
          while (peek()?.kind === 'comma') {
            pos += 1;
            args.push(parseExpr(depth + 1));
          }
        }
        if (peek()?.kind !== 'rparen') {
          throw new Error(`Missing ")" after ${fn}(… at position ${tok.at + 1}.`);
        }
        pos += 1;
        const arity: Record<string, [number, number]> = {
          min: [1, 16], max: [1, 16], round: [1, 2],
          floor: [1, 1], ceil: [1, 1], abs: [1, 1],
        };
        const [lo, hi] = arity[fn];
        if (args.length < lo || args.length > hi) {
          throw new Error(
            lo === hi
              ? `${fn}() takes exactly ${lo} argument${lo === 1 ? '' : 's'}; got ${args.length}.`
              : `${fn}() takes ${lo}–${hi} arguments; got ${args.length}.`,
          );
        }
        return { kind: 'call', fn, args };
      }
      if ((EXPRESSION_FUNCTIONS as readonly string[]).includes(tok.text.toLowerCase())) {
        throw new Error(`"${tok.text}" is a function — write ${tok.text.toLowerCase()}(…).`);
      }
      if (!variables.includes(tok.text)) variables.push(tok.text);
      return { kind: 'variable', name: tok.text };
    }
    throw new Error(`Unexpected "${tok.text}" at position ${tok.at + 1}.`);
  };
  const parseFactor = (depth: number): ExprNode => {
    const tok = peek();
    if (tok?.kind === 'op' && (tok.text === '-' || tok.text === '+')) {
      pos += 1;
      const arg = parseFactor(depth + 1);
      return tok.text === '-' ? { kind: 'unary', op: '-', arg } : arg;
    }
    return parsePrimary(depth);
  };
  const parseTerm = (depth: number): ExprNode => {
    let left = parseFactor(depth);
    while (peek()?.kind === 'op' && ['*', '/', '%'].includes(peek()!.text)) {
      const op = peek()!.text as '*' | '/' | '%';
      pos += 1;
      left = { kind: 'binary', op, left, right: parseFactor(depth) };
    }
    return left;
  };
  const parseExpr = (depth: number): ExprNode => {
    let left = parseTerm(depth);
    while (peek()?.kind === 'op' && (peek()!.text === '+' || peek()!.text === '-')) {
      const op = peek()!.text as '+' | '-';
      pos += 1;
      left = { kind: 'binary', op, left, right: parseTerm(depth) };
    }
    return left;
  };

  try {
    const ast = parseExpr(0);
    if (pos < tokens.length) {
      const tok = tokens[pos];
      return fail(`Unexpected "${tok.text}" at position ${tok.at + 1}.`);
    }
    return { ok: true, ast, variables };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

function evalNode(node: ExprNode, vars: Record<string, number>): number {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'variable': {
      const value = vars[node.name];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`Unknown variable "${node.name}" (no slider defines it).`);
      }
      return value;
    }
    case 'unary':
      return -evalNode(node.arg, vars);
    case 'binary': {
      const left = evalNode(node.left, vars);
      const right = evalNode(node.right, vars);
      if ((node.op === '/' || node.op === '%') && right === 0) {
        throw new Error(node.op === '/' ? 'Division by zero.' : 'Modulo by zero.');
      }
      const value =
        node.op === '+' ? left + right
        : node.op === '-' ? left - right
        : node.op === '*' ? left * right
        : node.op === '/' ? left / right
        : left % right;
      if (!Number.isFinite(value)) throw new Error('Result is not a finite number.');
      return value;
    }
    case 'call': {
      const args = node.args.map((a) => evalNode(a, vars));
      let value: number;
      switch (node.fn) {
        case 'min': value = Math.min(...args); break;
        case 'max': value = Math.max(...args); break;
        case 'floor': value = Math.floor(args[0]); break;
        case 'ceil': value = Math.ceil(args[0]); break;
        case 'abs': value = Math.abs(args[0]); break;
        case 'round': {
          const digits = args.length > 1 ? Math.trunc(args[1]) : 0;
          if (digits < -6 || digits > 10) {
            throw new Error('round(x, digits): digits must be between -6 and 10.');
          }
          const factor = 10 ** digits;
          value = Math.round(args[0] * factor) / factor;
          break;
        }
        default:
          throw new Error(`Unknown function "${node.fn}()".`);
      }
      if (!Number.isFinite(value)) throw new Error('Result is not a finite number.');
      return value;
    }
  }
}

/** Parse + evaluate. Never throws; failures come back as {ok:false,error}. */
export function evaluateExpression(
  source: string,
  vars: Record<string, number>,
): ExpressionResult {
  const parsed = parseExpression(source);
  if (!parsed.ok || !parsed.ast) return { ok: false, error: parsed.error };
  try {
    return { ok: true, value: evalNode(parsed.ast, vars) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Display formatting for bound values: trimmed, no grouping, no dust. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '?';
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e15 || abs < 1e-4) {
    return value.toExponential(4).replace(/\.?0+e/, 'e');
  }
  return String(parseFloat(value.toFixed(6)));
}

/* ------------------------------------------------------------------ */
/* {{bindings}} in text                                                */
/* ------------------------------------------------------------------ */

export interface BindingResult {
  text: string;
  /** One warning per failed binding (unknown var, bad expression, …). */
  warnings: string[];
  /** True when the source contained at least one binding. */
  hasBindings: boolean;
}

const BINDING_RE = /\\?\{\{([^{}]*)\}\}/g;

/**
 * Substitute {{name}} / {{expression}} bindings. Failures render as a
 * visible `{{?expr}}` placeholder and collect a warning — rendering
 * never crashes on a bad binding. `\{{x}}` escapes to a literal.
 */
export function substituteBindings(
  text: string,
  vars: Record<string, number>,
): BindingResult {
  const warnings: string[] = [];
  let hasBindings = false;
  const out = text.replace(BINDING_RE, (whole, inner: string) => {
    if (whole.startsWith('\\')) return whole.slice(1);
    hasBindings = true;
    const expr = inner.trim();
    if (!expr) {
      warnings.push('Empty binding {{}} — write a variable or expression inside.');
      return '{{?}}';
    }
    const result = evaluateExpression(expr, vars);
    if (!result.ok) {
      warnings.push(`Binding {{${expr}}}: ${result.error}`);
      return `{{?${expr}}}`;
    }
    return formatNumber(result.value!);
  });
  return { text: out, warnings, hasBindings };
}

export const hasBindings = (text: string | undefined): boolean =>
  typeof text === 'string' && /\{\{[^{}]+\}\}/.test(text);

/* ------------------------------------------------------------------ */
/* Variables: sliders define them, first name wins                     */
/* ------------------------------------------------------------------ */

export interface SliderRef {
  objectId: string;
  pageId: string;
  config: SliderConfig;
  /** True when an earlier slider already claimed this name. */
  duplicate: boolean;
}

export interface VariableScope {
  /** name -> current value (first slider with that name wins). */
  values: Record<string, number>;
  sliders: SliderRef[];
  /** Names claimed by more than one slider. */
  duplicateNames: string[];
}

export function collectVariables(project: Project): VariableScope {
  const values: Record<string, number> = {};
  const sliders: SliderRef[] = [];
  const counts = new Map<string, number>();
  for (const page of project.pages) {
    for (const obj of page.objects) {
      if (obj.type !== 'slider') continue;
      const config = normalizeSlider(obj.properties.slider);
      if (!config) continue;
      const seen = counts.get(config.name) ?? 0;
      counts.set(config.name, seen + 1);
      sliders.push({
        objectId: obj.id,
        pageId: page.id,
        config,
        duplicate: seen > 0,
      });
      if (seen === 0) values[config.name] = config.value;
    }
  }
  return {
    values,
    sliders,
    duplicateNames: [...counts.entries()].filter(([, n]) => n > 1).map(([n]) => n),
  };
}

/** Clamp + snap a raw slider value onto its step grid (float-dust safe). */
export function snapSliderValue(config: SliderConfig, raw: number): number {
  if (!Number.isFinite(raw)) return config.value;
  const clamped = Math.min(config.max, Math.max(config.min, raw));
  const steps = Math.round((clamped - config.min) / config.step);
  const snapped = config.min + steps * config.step;
  const bounded = Math.min(config.max, Math.max(config.min, snapped));
  return parseFloat(bounded.toFixed(10));
}

export const sliderFraction = (config: SliderConfig): number =>
  config.max > config.min
    ? Math.min(1, Math.max(0, (config.value - config.min) / (config.max - config.min)))
    : 0;

/* ------------------------------------------------------------------ */
/* Normalization (import repair) + strict validation (agent paths)     */
/* ------------------------------------------------------------------ */

function repairSliderName(raw: unknown): string {
  if (typeof raw === 'string' && SLIDER_NAME_RE.test(raw) &&
      !(EXPRESSION_FUNCTIONS as readonly string[]).includes(raw.toLowerCase())) {
    return raw;
  }
  const cleaned = String(raw ?? '')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^([0-9])/, '_$1')
    .slice(0, 32);
  if (cleaned && SLIDER_NAME_RE.test(cleaned) &&
      !(EXPRESSION_FUNCTIONS as readonly string[]).includes(cleaned.toLowerCase())) {
    return cleaned;
  }
  return 'value';
}

/**
 * Repair a slider config for import/render. Returns null only when the
 * raw value is not an object at all (caller substitutes a default).
 */
export function normalizeSlider(
  raw: unknown,
  warnings?: string[],
  label = 'slider',
): SliderConfig | null {
  if (!isRecord(raw)) {
    if (raw !== undefined) warnings?.push(`${label} config was not an object; reset to defaults.`);
    return null;
  }
  const name = repairSliderName(raw.name);
  if (name !== raw.name) {
    warnings?.push(
      `${label} name ${JSON.stringify(raw.name)} is not a valid variable name; renamed to "${name}".`,
    );
  }
  let min = Number(raw.min);
  let max = Number(raw.max);
  if (!Number.isFinite(min)) { min = 0; warnings?.push(`${label} min was invalid; set to 0.`); }
  if (!Number.isFinite(max)) { max = min + 100; warnings?.push(`${label} max was invalid; set to ${max}.`); }
  if (min >= max) {
    warnings?.push(`${label} had min ≥ max (${min} ≥ ${max}); widened max to ${min + 100}.`);
    max = min + 100;
  }
  let step = Number(raw.step);
  if (!Number.isFinite(step) || step <= 0 || step > max - min) {
    step = max - min >= 1 ? 1 : (max - min) / 10;
    warnings?.push(`${label} step was invalid; set to ${formatNumber(step)}.`);
  }
  let value = Number(raw.value);
  if (!Number.isFinite(value)) {
    value = min;
    warnings?.push(`${label} value was invalid; set to ${formatNumber(min)}.`);
  }
  value = Math.min(max, Math.max(min, value));
  const labelText =
    typeof raw.label === 'string' && raw.label.trim()
      ? raw.label.slice(0, MAX_SLIDER_LABEL)
      : name;
  const unit =
    typeof raw.unit === 'string' && raw.unit
      ? raw.unit.slice(0, MAX_SLIDER_UNIT)
      : undefined;
  return { name, label: labelText, value, min, max, step, ...(unit ? { unit } : {}) };
}

/** Strict slider validation for agent/code paths. Error string or null. */
export function sliderConfigError(raw: unknown): string | null {
  if (!isRecord(raw)) return '"slider" must be an object {name, label, value, min, max, step, unit?}.';
  const allowed = ['name', 'label', 'value', 'min', 'max', 'step', 'unit'];
  const unknown = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    return `Unknown key(s) ${unknown.join(', ')} in slider. Valid keys: ${allowed.join(', ')}.`;
  }
  if (typeof raw.name !== 'string' || !SLIDER_NAME_RE.test(raw.name)) {
    return '"slider.name" must match /^[A-Za-z_][A-Za-z0-9_]{0,31}$/ (it is the variable name bindings use).';
  }
  if ((EXPRESSION_FUNCTIONS as readonly string[]).includes(raw.name.toLowerCase())) {
    return `"slider.name" "${raw.name}" is a reserved expression function name (${EXPRESSION_FUNCTIONS.join(', ')}).`;
  }
  if (typeof raw.label !== 'string' || !raw.label.trim() || raw.label.length > MAX_SLIDER_LABEL) {
    return `"slider.label" is required (≤${MAX_SLIDER_LABEL} chars).`;
  }
  for (const field of ['value', 'min', 'max', 'step'] as const) {
    if (typeof raw[field] !== 'number' || !Number.isFinite(raw[field])) {
      return `"slider.${field}" must be a finite number.`;
    }
  }
  const { value, min, max, step } = raw as Record<string, number>;
  if (min >= max) return `"slider.min" (${min}) must be less than "slider.max" (${max}).`;
  if (step <= 0) return '"slider.step" must be greater than 0.';
  if (step > max - min) return `"slider.step" (${step}) must not exceed the range (${max - min}).`;
  if (value < min || value > max) {
    return `"slider.value" (${value}) must be within [min, max] = [${min}, ${max}].`;
  }
  if (raw.unit !== undefined &&
      (typeof raw.unit !== 'string' || raw.unit.length > MAX_SLIDER_UNIT)) {
    return `"slider.unit" must be a string of ≤${MAX_SLIDER_UNIT} chars.`;
  }
  return null;
}

function normalizeChartRow(
  raw: unknown,
  index: number,
  warnings?: string[],
  label = 'chart',
): ChartRow | null {
  if (!isRecord(raw)) {
    warnings?.push(`${label} row ${index + 1} was not an object; dropped.`);
    return null;
  }
  const rowLabel =
    typeof raw.label === 'string' && raw.label.trim()
      ? raw.label.slice(0, MAX_CHART_LABEL)
      : `Row ${index + 1}`;
  let value = Number(raw.value);
  if (!Number.isFinite(value)) {
    value = 0;
    warnings?.push(`${label} row "${rowLabel}" had an invalid value; set to 0.`);
  }
  let valueExpr: string | undefined;
  if (raw.valueExpr !== undefined) {
    if (typeof raw.valueExpr === 'string' && raw.valueExpr.trim()) {
      const parsed = parseExpression(raw.valueExpr.trim());
      if (parsed.ok) valueExpr = raw.valueExpr.trim();
      else {
        warnings?.push(
          `${label} row "${rowLabel}" valueExpr ${JSON.stringify(raw.valueExpr)} is invalid (${parsed.error}); dropped, keeping value ${formatNumber(value)}.`,
        );
      }
    } else {
      warnings?.push(`${label} row "${rowLabel}" valueExpr was not a string; dropped.`);
    }
  }
  const color = isCssColor(raw.color) ? (raw.color as string).trim() : undefined;
  if (raw.color !== undefined && !color) {
    warnings?.push(`${label} row "${rowLabel}" color was invalid; palette color used.`);
  }
  return { label: rowLabel, value, ...(valueExpr ? { valueExpr } : {}), ...(color ? { color } : {}) };
}

/**
 * Repair a chart config for import/render. Returns null only when the
 * raw value is not an object at all (caller substitutes a default).
 */
export function normalizeChart(
  raw: unknown,
  warnings?: string[],
  label = 'chart',
): ChartConfig | null {
  if (!isRecord(raw)) {
    if (raw !== undefined) warnings?.push(`${label} config was not an object; reset to defaults.`);
    return null;
  }
  let kind: ChartKind = 'bar';
  if (typeof raw.kind === 'string' && (CHART_KINDS as string[]).includes(raw.kind)) {
    kind = raw.kind as ChartKind;
  } else if (raw.kind !== undefined) {
    warnings?.push(`${label} kind ${JSON.stringify(raw.kind)} is unknown; using "bar".`);
  }
  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.slice(0, MAX_CHART_TITLE)
      : 'Chart';
  let rows: ChartRow[] = [];
  if (Array.isArray(raw.rows)) {
    if (raw.rows.length > MAX_CHART_ROWS) {
      warnings?.push(`${label} had ${raw.rows.length} rows; kept the first ${MAX_CHART_ROWS}.`);
    }
    rows = raw.rows
      .slice(0, MAX_CHART_ROWS)
      .map((r, i) => normalizeChartRow(r, i, warnings, label))
      .filter((r): r is ChartRow => r !== null);
  }
  if (rows.length === 0) {
    warnings?.push(`${label} had no usable rows; filled with sample data.`);
    rows = defaultChart().rows;
  }
  const axis = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() ? v.slice(0, MAX_CHART_LABEL) : undefined;
  return {
    kind,
    title,
    rows,
    ...(axis(raw.xLabel) ? { xLabel: axis(raw.xLabel) } : {}),
    ...(axis(raw.yLabel) ? { yLabel: axis(raw.yLabel) } : {}),
    ...(raw.showValues === false ? { showValues: false } : {}),
  };
}

/** Strict chart validation for agent/code paths. Error string or null. */
export function chartConfigError(raw: unknown): string | null {
  if (!isRecord(raw)) {
    return '"chart" must be an object {kind, title, rows: [{label, value, valueExpr?, color?}], xLabel?, yLabel?, showValues?}.';
  }
  const allowed = ['kind', 'title', 'rows', 'xLabel', 'yLabel', 'showValues'];
  const unknown = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    return `Unknown key(s) ${unknown.join(', ')} in chart. Valid keys: ${allowed.join(', ')}.`;
  }
  if (typeof raw.kind !== 'string' || !(CHART_KINDS as string[]).includes(raw.kind)) {
    return `"chart.kind" must be one of: ${CHART_KINDS.join(', ')}; got ${JSON.stringify(raw.kind)}.`;
  }
  if (typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > MAX_CHART_TITLE) {
    return `"chart.title" is required (≤${MAX_CHART_TITLE} chars).`;
  }
  if (!Array.isArray(raw.rows) || raw.rows.length === 0 || raw.rows.length > MAX_CHART_ROWS) {
    return `"chart.rows" must be an array of 1–${MAX_CHART_ROWS} rows.`;
  }
  for (let i = 0; i < raw.rows.length; i += 1) {
    const row = raw.rows[i];
    if (!isRecord(row)) return `chart.rows[${i}] must be an object {label, value, valueExpr?, color?}.`;
    const rowAllowed = ['label', 'value', 'valueExpr', 'color'];
    const rowUnknown = Object.keys(row).filter((k) => !rowAllowed.includes(k));
    if (rowUnknown.length > 0) {
      return `Unknown key(s) ${rowUnknown.join(', ')} in chart.rows[${i}]. Valid keys: ${rowAllowed.join(', ')}.`;
    }
    if (typeof row.label !== 'string' || !row.label.trim() || row.label.length > MAX_CHART_LABEL) {
      return `chart.rows[${i}].label is required (≤${MAX_CHART_LABEL} chars).`;
    }
    if (typeof row.value !== 'number' || !Number.isFinite(row.value)) {
      return `chart.rows[${i}].value must be a finite number (the fallback when valueExpr is set).`;
    }
    if (row.valueExpr !== undefined) {
      if (typeof row.valueExpr !== 'string' || !row.valueExpr.trim()) {
        return `chart.rows[${i}].valueExpr must be a non-empty expression string.`;
      }
      const parsed = parseExpression(row.valueExpr.trim());
      if (!parsed.ok) return `chart.rows[${i}].valueExpr is invalid: ${parsed.error}`;
    }
    if (row.color !== undefined && !isCssColor(row.color)) {
      return `chart.rows[${i}].color must be a CSS color like "#4f6df5".`;
    }
  }
  for (const field of ['xLabel', 'yLabel'] as const) {
    if (raw[field] !== undefined &&
        (typeof raw[field] !== 'string' || (raw[field] as string).length > MAX_CHART_LABEL)) {
      return `"chart.${field}" must be a string of ≤${MAX_CHART_LABEL} chars.`;
    }
  }
  if (raw.showValues !== undefined && typeof raw.showValues !== 'boolean') {
    return '"chart.showValues" must be true or false.';
  }
  return null;
}

/** Searchable text for a chart/slider object (search index). */
export function liveDataSearchText(obj: StudioObject): string {
  const parts: string[] = [obj.type];
  if (obj.type === 'chart') {
    const config = normalizeChart(obj.properties.chart);
    if (config) {
      parts.push('chart', config.kind, config.title, config.xLabel ?? '', config.yLabel ?? '');
      for (const row of config.rows) {
        parts.push(row.label, row.valueExpr ?? '', formatNumber(row.value));
      }
    }
  }
  if (obj.type === 'slider') {
    const config = normalizeSlider(obj.properties.slider);
    if (config) {
      parts.push('slider', 'variable', config.name, config.label, config.unit ?? '',
        `{{${config.name}}}`);
    }
  }
  return parts.join('\n');
}

/* ------------------------------------------------------------------ */
/* CSV / TSV paste + file import                                       */
/* ------------------------------------------------------------------ */

export interface ChartCsvResult {
  rows: ChartRow[];
  /** Row-level problems (skipped rows, truncation). */
  errors: string[];
}

/** Split CSV text into records, honoring quoted fields/newlines. */
function splitCsvRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const pushField = () => { record.push(field); field = ''; };
  const pushRecord = () => { pushField(); records.push(record); record = []; };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (ch === delimiter) {
      pushField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      pushRecord();
    } else {
      field += ch;
    }
  }
  if (field !== '' || record.length > 0) pushRecord();
  return records;
}

const HEADER_WORDS = new Set([
  'label', 'name', 'category', 'x', 'month', 'day', 'item', 'series',
  'value', 'amount', 'count', 'total', 'y', 'number', 'quantity',
]);

/**
 * Parse pasted/imported CSV or TSV into chart rows.
 * - Delimiter auto-detected (tab, comma, or semicolon).
 * - A header row ("label,value" etc.) is skipped.
 * - Columns: label, value[, color]. A value starting with "=" or any
 *   non-numeric expression ("users * 0.5") becomes a valueExpr.
 * - Currency/% decorations and thousands commas are stripped.
 * - One numeric column alone gets labels 1, 2, 3, …
 */
export function parseChartCsv(text: string): ChartCsvResult {
  const errors: string[] = [];
  const cleaned = text.replace(/^\uFEFF/, '');
  const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const counts = { '\t': 0, ',': 0, ';': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch as keyof typeof counts] += 1;
  }
  const delimiter =
    counts['\t'] > 0 ? '\t' : counts[';'] > counts[','] ? ';' : ',';
  const records = splitCsvRecords(cleaned, delimiter)
    .map((r) => r.map((c) => c.trim()))
    .filter((r) => r.some((c) => c !== ''));
  if (records.length === 0) {
    return { rows: [], errors: ['No data found — paste rows like "Jan, 10" (one per line).'] };
  }
  const rows: ChartRow[] = [];
  records.forEach((cells, index) => {
    const [first, second, third] = cells;
    const isHeader =
      index === 0 && cells.length >= 2 &&
      (HEADER_WORDS.has(first.toLowerCase()) || HEADER_WORDS.has((second ?? '').toLowerCase())) &&
      Number.isNaN(Number((second ?? '').replace(/[$€£%,\s]/g, '')));
    if (isHeader) return;
    let label: string;
    let rawValue: string;
    let rawColor: string | undefined;
    if (cells.length === 1) {
      label = String(rows.length + 1);
      rawValue = first;
    } else {
      label = first || `Row ${index + 1}`;
      rawValue = second ?? '';
      rawColor = third;
    }
    if (cells.length > 3) {
      errors.push(`Line ${index + 1}: extra columns ignored (label, value, color only).`);
    }
    const color = rawColor && isCssColor(rawColor) ? rawColor : undefined;
    if (rawColor && !color) {
      errors.push(`Line ${index + 1}: color "${rawColor}" is not a CSS color; ignored.`);
    }
    const numericText = rawValue.replace(/[$€£%\s]/g, '').replace(/,(?=\d{3}\b)/g, '');
    const numeric = numericText === '' ? NaN : Number(numericText);
    if (Number.isFinite(numeric) && !rawValue.startsWith('=')) {
      rows.push({ label: label.slice(0, MAX_CHART_LABEL), value: numeric, ...(color ? { color } : {}) });
      return;
    }
    const expr = rawValue.replace(/^=/, '').trim();
    const parsed = parseExpression(expr);
    if (parsed.ok) {
      rows.push({
        label: label.slice(0, MAX_CHART_LABEL),
        value: 0,
        valueExpr: expr,
        ...(color ? { color } : {}),
      });
      return;
    }
    errors.push(
      `Line ${index + 1}: value "${rawValue}" is neither a number nor a valid expression (${parsed.error}); row skipped.`,
    );
  });
  if (rows.length > MAX_CHART_ROWS) {
    errors.push(`Kept the first ${MAX_CHART_ROWS} rows (chart cap).`);
    rows.length = MAX_CHART_ROWS;
  }
  if (rows.length === 0 && errors.length === 0) {
    errors.push('No usable rows found — paste rows like "Jan, 10" (one per line).');
  }
  return { rows, errors };
}

/** Rows back to CSV text (inspector paste box seed / copy-out). */
export function chartRowsToCsv(rows: ChartRow[]): string {
  return rows
    .map((r) => `${r.label}, ${r.valueExpr ? `=${r.valueExpr}` : formatNumber(r.value)}${r.color ? `, ${r.color}` : ''}`)
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* Dommand data encoding: data:"Jan:10|Feb:users*2@#0ea47a"           */
/* ------------------------------------------------------------------ */

/**
 * Encode rows for a Dommand `data:` prop. Returns null when a label
 * contains `|`/`:` (caller falls back to data-json). A row with an
 * expression encodes `label:expr~fallbackValue`; `@color` suffixes.
 */
export function encodeChartData(rows: ChartRow[]): string | null {
  const parts: string[] = [];
  for (const row of rows) {
    if (/[|:]/.test(row.label) || row.label.trim() !== row.label || row.label === '') {
      return null;
    }
    let value = row.valueExpr
      ? `${row.valueExpr}~${formatNumber(row.value)}`
      : formatNumber(row.value);
    if (row.color) value += `@${row.color}`;
    parts.push(`${row.label}:${value}`);
  }
  return parts.join('|');
}

/** Decode a Dommand `data:` prop. Error string in `error` on failure. */
export function decodeChartData(
  data: string,
): { rows: ChartRow[]; error?: string } {
  const rows: ChartRow[] = [];
  for (const part of data.split('|')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      return { rows: [], error: `data entry "${trimmed}" needs the form Label:value (e.g. data:"Jan:10|Feb:20").` };
    }
    const label = trimmed.slice(0, colon).trim();
    let rest = trimmed.slice(colon + 1).trim();
    let color: string | undefined;
    const at = rest.lastIndexOf('@');
    if (at > 0 && isCssColor(rest.slice(at + 1).trim())) {
      color = rest.slice(at + 1).trim();
      rest = rest.slice(0, at).trim();
    }
    let fallback = 0;
    const tilde = rest.lastIndexOf('~');
    if (tilde > 0 && Number.isFinite(Number(rest.slice(tilde + 1)))) {
      fallback = Number(rest.slice(tilde + 1));
      rest = rest.slice(0, tilde).trim();
    }
    const numeric = Number(rest);
    if (rest !== '' && Number.isFinite(numeric)) {
      rows.push({ label, value: numeric, ...(color ? { color } : {}) });
      continue;
    }
    const parsed = parseExpression(rest);
    if (!parsed.ok) {
      return { rows: [], error: `data entry "${trimmed}": ${parsed.error}` };
    }
    rows.push({ label, value: fallback, valueExpr: rest, ...(color ? { color } : {}) });
  }
  if (rows.length === 0) return { rows: [], error: 'data: needs at least one Label:value entry.' };
  if (rows.length > MAX_CHART_ROWS) {
    return { rows: [], error: `data: has ${rows.length} rows; the chart cap is ${MAX_CHART_ROWS}.` };
  }
  return { rows };
}

/* ------------------------------------------------------------------ */
/* Chart geometry + SVG (editor, presentation, export, scrolly)        */
/* ------------------------------------------------------------------ */

export interface ResolvedRow {
  label: string;
  value: number;
  color: string;
  /** Set when valueExpr failed; value is then the stored fallback. */
  error?: string;
}

export function resolveChartRows(
  config: ChartConfig,
  vars: Record<string, number>,
): ResolvedRow[] {
  return config.rows.map((row, i) => {
    const color = row.color ?? CHART_PALETTE[i % CHART_PALETTE.length];
    const label = substituteBindings(row.label, vars).text;
    if (!row.valueExpr) return { label, value: row.value, color };
    const result = evaluateExpression(row.valueExpr, vars);
    if (result.ok) return { label, value: result.value!, color };
    return { label, value: row.value, color, error: result.error };
  });
}

export interface ChartLayout {
  kind: ChartKind;
  title: string;
  rows: ResolvedRow[];
  plot: { x: number; y: number; width: number; height: number };
  min: number;
  max: number;
  zeroY: number;
  ticks: Array<{ value: number; y: number }>;
  bars: Array<{ x: number; y: number; width: number; height: number; row: ResolvedRow }>;
  points: Array<{ x: number; y: number; row: ResolvedRow }>;
  linePath: string;
  slices: Array<{
    path: string; row: ResolvedRow; percent: number;
    labelX: number; labelY: number;
  }>;
  legend: Array<{ x: number; y: number; row: ResolvedRow; percent: number }>;
  pieCenter: { x: number; y: number; radius: number };
  pieEmpty: boolean;
}

/** Pure chart geometry in a width×height box (origin top-left). */
export function computeChartLayout(
  config: ChartConfig,
  vars: Record<string, number>,
  width: number,
  height: number,
): ChartLayout {
  const rows = resolveChartRows(config, vars);
  const title = substituteBindings(config.title, vars).text;
  const titleH = title ? 30 : 10;
  const layout: ChartLayout = {
    kind: config.kind, title, rows,
    plot: { x: 0, y: 0, width, height },
    min: 0, max: 1, zeroY: 0, ticks: [], bars: [], points: [],
    linePath: '', slices: [], legend: [],
    pieCenter: { x: width / 2, y: height / 2, radius: 0 },
    pieEmpty: false,
  };
  if (config.kind === 'pie') {
    const legendW = Math.min(150, Math.max(90, width * 0.34));
    const plotW = Math.max(60, width - legendW - 16);
    const plotH = Math.max(60, height - titleH - 12);
    const radius = Math.max(10, Math.min(plotW, plotH) / 2 - 6);
    const cx = 8 + plotW / 2;
    const cy = titleH + plotH / 2;
    layout.plot = { x: 8, y: titleH, width: plotW, height: plotH };
    layout.pieCenter = { x: cx, y: cy, radius };
    const total = rows.reduce((sum, r) => sum + Math.max(0, r.value), 0);
    layout.pieEmpty = total <= 0;
    let angle = -Math.PI / 2;
    rows.forEach((row, i) => {
      const share = total > 0 ? Math.max(0, row.value) / total : 0;
      const sweep = share * Math.PI * 2;
      const start = angle;
      const end = angle + sweep;
      angle = end;
      let path: string;
      if (share <= 0) {
        path = '';
      } else if (share >= 0.9999) {
        path = `M ${cx - radius} ${cy} a ${radius} ${radius} 0 1 0 ${radius * 2} 0 ` +
          `a ${radius} ${radius} 0 1 0 ${-radius * 2} 0 Z`;
      } else {
        const x1 = cx + radius * Math.cos(start);
        const y1 = cy + radius * Math.sin(start);
        const x2 = cx + radius * Math.cos(end);
        const y2 = cy + radius * Math.sin(end);
        path = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`;
      }
      const mid = start + sweep / 2;
      layout.slices.push({
        path, row, percent: share * 100,
        labelX: cx + radius * 0.68 * Math.cos(mid),
        labelY: cy + radius * 0.68 * Math.sin(mid),
      });
      layout.legend.push({
        x: width - legendW + 4,
        y: titleH + 14 + i * 20,
        row, percent: share * 100,
      });
    });
    return layout;
  }
  // bar / line
  const left = 48;
  const right = 14;
  const bottom = 24 + (config.xLabel ? 18 : 0);
  const top = titleH + 14;
  const plot = {
    x: left, y: top,
    width: Math.max(40, width - left - right),
    height: Math.max(40, height - top - bottom),
  };
  layout.plot = plot;
  const values = rows.map((r) => r.value);
  let min = Math.min(0, ...values);
  let max = Math.max(0, ...values);
  if (min === max) { max = min + 1; }
  const pad = (max - min) * 0.08;
  if (max > 0) max += pad;
  if (min < 0) min -= pad;
  layout.min = min;
  layout.max = max;
  const yFor = (v: number) => plot.y + plot.height - ((v - min) / (max - min)) * plot.height;
  layout.zeroY = yFor(0);
  for (let i = 0; i <= 4; i += 1) {
    const value = min + ((max - min) * i) / 4;
    layout.ticks.push({ value, y: yFor(value) });
  }
  const slot = plot.width / Math.max(1, rows.length);
  rows.forEach((row, i) => {
    const cx = plot.x + slot * (i + 0.5);
    const y = yFor(row.value);
    layout.points.push({ x: cx, y, row });
    const barW = Math.min(64, slot * 0.62);
    const barTop = Math.min(y, layout.zeroY);
    layout.bars.push({
      x: cx - barW / 2, y: barTop, width: barW,
      height: Math.max(1, Math.abs(layout.zeroY - y)), row,
    });
  });
  layout.linePath = layout.points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
    .join(' ');
  return layout;
}

const escapeXml = (text: string): string =>
  text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const n1 = (n: number) => Math.round(n * 10) / 10;

export interface LiveSvgOptions {
  /** Text color. */
  color?: string;
  /** Card background fill. */
  fill?: string;
  fontSize?: number;
}

/**
 * Inner SVG markup for a chart in a width×height box. Every label is
 * XML-escaped and colors come from validated config, so embedding this
 * via innerHTML (editor) or into an exported file is safe.
 */
export function chartSvgInner(
  config: ChartConfig,
  vars: Record<string, number>,
  width: number,
  height: number,
  options: LiveSvgOptions = {},
): string {
  const color = options.color ?? '#f4f4f8';
  const fill = options.fill ?? 'rgba(255,255,255,0.04)';
  const layout = computeChartLayout(config, vars, width, height);
  const showValues = config.showValues !== false;
  const parts: string[] = [
    `<rect x="0" y="0" width="${n1(width)}" height="${n1(height)}" rx="14" fill="${escapeXml(fill)}" stroke="rgba(148,163,255,0.35)"/>`,
  ];
  if (layout.title) {
    parts.push(
      `<text x="${n1(width / 2)}" y="21" text-anchor="middle" font-size="15" font-weight="700" fill="${escapeXml(color)}">${escapeXml(layout.title)}</text>`,
    );
  }
  const muted = `fill="${escapeXml(color)}" opacity="0.62"`;
  if (config.kind === 'pie') {
    if (layout.pieEmpty) {
      const { x, y, radius } = layout.pieCenter;
      parts.push(
        `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(radius)}" fill="none" stroke="rgba(148,163,255,0.4)" stroke-dasharray="5 5"/>` +
        `<text x="${n1(x)}" y="${n1(y + 4)}" text-anchor="middle" font-size="12" ${muted}>no positive values</text>`,
      );
    }
    for (const slice of layout.slices) {
      if (slice.path) {
        parts.push(`<path d="${slice.path}" fill="${escapeXml(slice.row.color)}" stroke="rgba(10,12,24,0.55)" stroke-width="1.5"/>`);
      }
      if (showValues && slice.percent >= 6) {
        parts.push(
          `<text x="${n1(slice.labelX)}" y="${n1(slice.labelY + 4)}" text-anchor="middle" font-size="12" font-weight="700" fill="#ffffff">${formatNumber(Math.round(slice.percent * 10) / 10)}%</text>`,
        );
      }
    }
    for (const entry of layout.legend) {
      if (entry.y > height - 6) break;
      parts.push(
        `<rect x="${n1(entry.x)}" y="${n1(entry.y - 10)}" width="11" height="11" rx="3" fill="${escapeXml(entry.row.color)}"/>` +
        `<text x="${n1(entry.x + 17)}" y="${n1(entry.y)}" font-size="12" fill="${escapeXml(color)}">${escapeXml(entry.row.label)}${showValues ? ` · ${formatNumber(entry.row.value)}` : ''}</text>`,
      );
    }
    return parts.join('');
  }
  // axes + ticks
  for (const tick of layout.ticks) {
    parts.push(
      `<line x1="${n1(layout.plot.x)}" y1="${n1(tick.y)}" x2="${n1(layout.plot.x + layout.plot.width)}" y2="${n1(tick.y)}" stroke="rgba(148,163,255,0.16)"/>` +
      `<text x="${n1(layout.plot.x - 6)}" y="${n1(tick.y + 4)}" text-anchor="end" font-size="11" ${muted}>${formatNumber(Math.round(tick.value * 100) / 100)}</text>`,
    );
  }
  parts.push(
    `<line x1="${n1(layout.plot.x)}" y1="${n1(layout.zeroY)}" x2="${n1(layout.plot.x + layout.plot.width)}" y2="${n1(layout.zeroY)}" stroke="rgba(148,163,255,0.55)" stroke-width="1.5"/>`,
  );
  if (config.kind === 'bar') {
    for (const bar of layout.bars) {
      parts.push(
        `<rect x="${n1(bar.x)}" y="${n1(bar.y)}" width="${n1(bar.width)}" height="${n1(bar.height)}" rx="4" fill="${escapeXml(bar.row.color)}"/>`,
      );
      if (showValues) {
        const above = bar.row.value >= 0;
        parts.push(
          `<text x="${n1(bar.x + bar.width / 2)}" y="${n1(above ? bar.y - 5 : bar.y + bar.height + 14)}" text-anchor="middle" font-size="12" font-weight="700" fill="${escapeXml(color)}">${formatNumber(bar.row.value)}${bar.row.error ? ' ⚠' : ''}</text>`,
        );
      }
    }
  } else {
    if (layout.points.length > 1) {
      parts.push(`<path d="${layout.linePath}" fill="none" stroke="${escapeXml(layout.rows[0]?.color ?? CHART_PALETTE[0])}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    for (const point of layout.points) {
      parts.push(
        `<circle cx="${n1(point.x)}" cy="${n1(point.y)}" r="5" fill="${escapeXml(point.row.color)}" stroke="rgba(10,12,24,0.6)" stroke-width="1.5"/>`,
      );
      if (showValues) {
        parts.push(
          `<text x="${n1(point.x)}" y="${n1(point.y - 10)}" text-anchor="middle" font-size="12" font-weight="700" fill="${escapeXml(color)}">${formatNumber(point.row.value)}${point.row.error ? ' ⚠' : ''}</text>`,
        );
      }
    }
  }
  // category labels (skip some when crowded)
  const slot = layout.plot.width / Math.max(1, layout.rows.length);
  const every = slot < 34 ? Math.ceil(34 / Math.max(1, slot)) : 1;
  layout.points.forEach((point, i) => {
    if (i % every !== 0) return;
    parts.push(
      `<text x="${n1(point.x)}" y="${n1(layout.plot.y + layout.plot.height + 16)}" text-anchor="middle" font-size="11.5" ${muted}>${escapeXml(point.row.label)}</text>`,
    );
  });
  if (config.xLabel) {
    parts.push(
      `<text x="${n1(layout.plot.x + layout.plot.width / 2)}" y="${n1(height - 5)}" text-anchor="middle" font-size="12" ${muted}>${escapeXml(substituteBindings(config.xLabel, vars).text)}</text>`,
    );
  }
  if (config.yLabel) {
    const cy = layout.plot.y + layout.plot.height / 2;
    parts.push(
      `<text x="13" y="${n1(cy)}" text-anchor="middle" font-size="12" ${muted} transform="rotate(-90 13 ${n1(cy)})">${escapeXml(substituteBindings(config.yLabel, vars).text)}</text>`,
    );
  }
  return parts.join('');
}

/** Static slider snapshot (export/scrolly): label, value, track, thumb. */
export function sliderSvgInner(
  config: SliderConfig,
  width: number,
  height: number,
  options: LiveSvgOptions = {},
): string {
  const color = options.color ?? '#f4f4f8';
  const fill = options.fill ?? 'rgba(255,255,255,0.04)';
  const fraction = sliderFraction(config);
  const trackX = 16;
  const trackW = Math.max(40, width - 32);
  const trackY = Math.min(height - 26, Math.max(44, height / 2 + 12));
  const thumbX = trackX + fraction * trackW;
  const valueText = `${formatNumber(config.value)}${config.unit ?? ''}`;
  return [
    `<rect x="0" y="0" width="${n1(width)}" height="${n1(height)}" rx="14" fill="${escapeXml(fill)}" stroke="rgba(148,163,255,0.35)"/>`,
    `<text x="16" y="26" font-size="14" font-weight="700" fill="${escapeXml(color)}">${escapeXml(config.label)}</text>`,
    `<text x="${n1(width - 16)}" y="26" text-anchor="end" font-size="14" font-weight="700" fill="${escapeXml(color)}">${escapeXml(valueText)}</text>`,
    `<text x="16" y="42" font-size="11" fill="${escapeXml(color)}" opacity="0.62">{{${escapeXml(config.name)}}}</text>`,
    `<rect x="${trackX}" y="${n1(trackY - 4)}" width="${n1(trackW)}" height="8" rx="4" fill="rgba(148,163,255,0.28)"/>`,
    `<rect x="${trackX}" y="${n1(trackY - 4)}" width="${n1(fraction * trackW)}" height="8" rx="4" fill="#1288c9"/>`,
    `<circle cx="${n1(thumbX)}" cy="${n1(trackY)}" r="11" fill="#22d3ee" stroke="rgba(10,12,24,0.6)" stroke-width="2"/>`,
    `<text x="${trackX}" y="${n1(trackY + 24)}" font-size="11" fill="${escapeXml(color)}" opacity="0.62">${formatNumber(config.min)}</text>`,
    `<text x="${n1(width - 16)}" y="${n1(trackY + 24)}" text-anchor="end" font-size="11" fill="${escapeXml(color)}" opacity="0.62">${formatNumber(config.max)}</text>`,
  ].join('');
}
