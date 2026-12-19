/**
 * Code Studio core (Phase 6) — pure logic, no DOM, Node-testable.
 *
 * SECURITY MODEL — read before touching:
 * User/agent JavaScript is DATA. It must never execute in the app's main
 * context. It runs only inside a sandboxed iframe
 * (sandbox="allow-scripts", deliberately NO allow-same-origin, so the frame
 * gets an opaque origin: no parent DOM, no localStorage/cookies, no app
 * state) whose document carries a strict CSP (default-src 'none',
 * connect-src 'none', …) so it cannot reach the network either. The frame
 * talks to the host only via postMessage; every message is shape-validated
 * here (validateSandboxMessage), the host checks event.source is exactly
 * that iframe, and every API request is validated + capped here before it
 * can touch the project (applyCodeMutation). Mutations are transactional:
 * they apply to a working copy during the run and are committed to the
 * store as ONE undo step only if the script finishes successfully.
 *
 * The actual iframe/host wiring lives in core/useCodeRunner.ts; the editor
 * UI in components/CodeStudio.tsx. This file holds the protocol, the
 * mutation validation, snapshots, the sandbox document builder, and the
 * example scripts so all of it can be unit-tested without a browser.
 */

import type {
  AnimationPreset,
  AnimationTrigger,
  CodeTrigger,
  ObjectAnimation,
  ObjectKeyframes,
  ObjectType,
  Page,
  PageBackground,
  PageKind,
  Project,
  ChartConfig,
  EquationConfig,
  QuizConfig,
  ShapeKind,
  SliderConfig,
  StudioObject,
  StructureConfig,
} from './types';
import { defaultAnimation, normalizeAnimation, normalizeKeyframes } from './animation';
import { pageDepth, pagePathLabel } from './pages';
import { normalizeTriggers, pruneDanglingTriggers } from './triggers';
import { defaultStructure, normalizeStructure, structureConfigError } from './structures';
import { normalizeQuiz } from './quiz';
import {
  chartConfigError,
  defaultChart,
  defaultSlider,
  normalizeChart,
  normalizeSlider,
  sliderConfigError,
} from './liveData';
import {
  defaultEquation,
  equationConfigError,
  normalizeEquation,
} from './equation';

/* ---------------- limits ---------------- */

export const STUDIO_API_VERSION = 1;
/** Max stored script length (chars); longer code is truncated on import. */
export const MAX_CODE_LENGTH = 50_000;
/** Hard wall-clock budget for one run; the iframe is destroyed after this. */
export const CODE_RUN_TIMEOUT_MS = 2_000;
/** Max project mutations (create/update/remove/rename) per run. */
export const MAX_MUTATIONS_PER_RUN = 100;
/** Max total API requests per run (reads included). */
export const MAX_API_CALLS_PER_RUN = 500;
/** Max console entries accepted per run. */
export const MAX_LOG_ENTRIES_PER_RUN = 100;
/** Max chars kept from one log/error message. */
export const MAX_LOG_TEXT_LENGTH = 2_000;
/** Max text length a script may set on one object. */
export const MAX_OBJECT_TEXT_LENGTH = 5_000;

export const CODE_TRIGGERS: Array<{ value: CodeTrigger; label: string }> = [
  { value: 'manual', label: 'Manual (Run button only)' },
  { value: 'click', label: 'Click during presentation' },
  { value: 'present-step', label: 'When its step is revealed (presentation)' },
];

const TRIGGER_SET = new Set<string>(CODE_TRIGGERS.map((t) => t.value));
const OBJECT_TYPES = new Set<string>(['text', 'shape', 'note', 'image', 'container', 'drawing', 'plugin', 'structure', 'chart', 'slider', 'equation']);
const ANIMATION_PRESET_SET = new Set<string>([
  'fade-in',
  'slide-in',
  'pop',
  'pulse',
  'float',
  'spin',
  'draw-on',
]);

/* ---------------- normalization (import) ---------------- */

/**
 * Sanitize a stored script. Returns undefined for non-strings and empty
 * code; truncates over-long code and reports it via `warnings` when given.
 */
export function normalizeCode(
  raw: unknown,
  warnings?: string[],
  label = 'code',
): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') {
    warnings?.push(`Ignored non-string ${label}; scripts must be stored as text.`);
    return undefined;
  }
  if (raw.trim().length === 0) return undefined;
  if (raw.length > MAX_CODE_LENGTH) {
    warnings?.push(
      `${label} was ${raw.length.toLocaleString()} chars; truncated to the ${MAX_CODE_LENGTH.toLocaleString()}-char limit.`,
    );
    return raw.slice(0, MAX_CODE_LENGTH);
  }
  return raw;
}

export function normalizeCodeTrigger(
  raw: unknown,
  warnings?: string[],
  label = 'codeTrigger',
): CodeTrigger | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string' && TRIGGER_SET.has(raw)) return raw as CodeTrigger;
  warnings?.push(`Ignored invalid ${label} “${String(raw)}”; scripts default to manual.`);
  return undefined;
}

/* ---------------- snapshots handed to the sandbox ---------------- */

/** Plain-data view of an object. Deliberately excludes the object's code. */
export interface ObjectSnapshot {
  id: string;
  type: ObjectType;
  pageId: string;
  text: string;
  position: { x: number; y: number };
  size: { width: number; height: number };
  fill?: string;
  color?: string;
  fontSize?: number;
  shape?: ShapeKind;
  src?: string;
  alt?: string;
  visible: boolean;
  locked: boolean;
  groupId: string | null;
  hasCode: boolean;
  codeTrigger: CodeTrigger;
  /** Portal target page id (containers only), when linked. */
  linkedPageId?: string;
  /** Plugin identity (type 'plugin' only). */
  pluginId?: string;
  pluginType?: string;
  animation?: ObjectAnimation;
  /** Keyframed timeline animation (takes precedence over animation). */
  keyframes?: ObjectKeyframes;
  /** Static rotation in degrees, when set. */
  rotation?: number;
  /** Event-triggered animations, when set (see core/triggers.ts). */
  triggers?: AnimationTrigger[];
  /** Structure diagram config (type 'structure' only). */
  structure?: StructureConfig;
  /** Authored Quiz Mode card, when set (see core/quiz.ts). */
  quiz?: QuizConfig;
  /** Chart config (type 'chart' only; see core/liveData.ts). */
  chart?: ChartConfig;
  /** Slider variable config (type 'slider' only). */
  slider?: SliderConfig;
  /** Equation config (type 'equation' only; LaTeX states). */
  equation?: EquationConfig;
}

export interface PageSnapshot {
  id: string;
  name: string;
  /** Parent page id for nested pages, null at the top level. */
  parentPageId: string | null;
  /** Breadcrumb path, e.g. "Journey / Inside DNS" (needs project context). */
  path: string;
  /** Nesting depth: top level = 1. */
  depth: number;
  objectCount: number;
  connectionCount: number;
  stepCount: number;
  /** 'canvas' or 'document' (Markdown note page). Read-only. */
  kind: PageKind;
  /** Sidebar folder id/name when grouped, else null. Read-only. */
  groupId: string | null;
  groupName: string | null;
  /** Designed background copy, when the page has one. Read-only. */
  background?: PageBackground;
  /**
   * Document pages only: Markdown source, capped at
   * SNAPSHOT_MARKDOWN_CAP chars (markdownTruncated flags the cut).
   * Read-only — scripts cannot edit note pages.
   */
  markdown?: string;
  markdownTruncated?: boolean;
}

/** Cap for document markdown exposed to sandboxed scripts. */
export const SNAPSHOT_MARKDOWN_CAP = 20_000;

export function snapshotObject(object: StudioObject, pageId: string): ObjectSnapshot {
  const p = object.properties;
  return {
    id: object.id,
    type: object.type,
    pageId,
    text: typeof p.text === 'string' ? p.text : '',
    position: { ...object.position },
    size: { ...object.size },
    ...(typeof p.fill === 'string' ? { fill: p.fill } : {}),
    ...(typeof p.color === 'string' ? { color: p.color } : {}),
    ...(typeof p.fontSize === 'number' ? { fontSize: p.fontSize } : {}),
    ...(p.shape ? { shape: p.shape } : {}),
    ...(typeof p.src === 'string' ? { src: p.src } : {}),
    ...(typeof p.alt === 'string' ? { alt: p.alt } : {}),
    visible: object.visible !== false,
    locked: object.locked === true,
    groupId: object.groupId ?? null,
    hasCode: typeof p.code === 'string' && p.code.trim().length > 0,
    codeTrigger: p.codeTrigger ?? 'manual',
    ...(typeof p.linkedPageId === 'string' ? { linkedPageId: p.linkedPageId } : {}),
    ...(typeof p.pluginId === 'string' ? { pluginId: p.pluginId } : {}),
    ...(typeof p.pluginType === 'string' ? { pluginType: p.pluginType } : {}),
    ...(p.animation ? { animation: { ...p.animation } } : {}),
    ...(p.keyframes
      ? { keyframes: JSON.parse(JSON.stringify(p.keyframes)) as ObjectKeyframes }
      : {}),
    ...(typeof p.rotation === 'number' ? { rotation: p.rotation } : {}),
    ...(Array.isArray(p.triggers) && p.triggers.length > 0
      ? { triggers: JSON.parse(JSON.stringify(p.triggers)) as AnimationTrigger[] }
      : {}),
    ...(object.type === 'structure' && p.structure
      ? { structure: JSON.parse(JSON.stringify(p.structure)) as StructureConfig }
      : {}),
    ...(p.quiz ? { quiz: JSON.parse(JSON.stringify(p.quiz)) as QuizConfig } : {}),
    ...(object.type === 'chart' && p.chart
      ? { chart: JSON.parse(JSON.stringify(p.chart)) as ChartConfig }
      : {}),
    ...(object.type === 'slider' && p.slider
      ? { slider: JSON.parse(JSON.stringify(p.slider)) as SliderConfig }
      : {}),
    ...(object.type === 'equation' && p.equation
      ? { equation: JSON.parse(JSON.stringify(p.equation)) as EquationConfig }
      : {}),
  };
}

export function snapshotPage(page: Page, project?: Project): PageSnapshot {
  const group =
    page.groupId && project
      ? (project.pageGroups ?? []).find((g) => g.id === page.groupId)
      : undefined;
  const markdown = page.kind === 'document' ? (page.markdown ?? '') : undefined;
  return {
    id: page.id,
    name: page.name,
    parentPageId: page.parentPageId ?? null,
    path: project ? pagePathLabel(project.pages, page.id) : page.name,
    depth: project ? pageDepth(project.pages, page.id) : page.parentPageId ? 2 : 1,
    objectCount: page.objects.length,
    connectionCount: page.connections.length,
    stepCount: (page.steps ?? []).length,
    kind: page.kind ?? 'canvas',
    groupId: page.groupId ?? null,
    groupName: group?.name ?? null,
    ...(page.background
      ? { background: JSON.parse(JSON.stringify(page.background)) as PageBackground }
      : {}),
    ...(markdown !== undefined
      ? {
          markdown: markdown.slice(0, SNAPSHOT_MARKDOWN_CAP),
          ...(markdown.length > SNAPSHOT_MARKDOWN_CAP
            ? { markdownTruncated: true }
            : {}),
        }
      : {}),
  };
}

export function findObject(
  project: Project,
  id: string,
): { page: Page; object: StudioObject } | null {
  for (const page of project.pages) {
    const object = page.objects.find((o) => o.id === id);
    if (object) return { page, object };
  }
  return null;
}

function isGroupLocked(page: Page, object: StudioObject): boolean {
  return (
    object.locked === true ||
    (!!object.groupId && page.groups.find((g) => g.id === object.groupId)?.locked === true)
  );
}

/* ---------------- mutation validation + application ---------------- */

export class CodeApiError extends Error {}

/** Normalized, replayable mutation. Recorded during a run, then replayed
 *  onto the latest project and committed as one undo step. */
export type CodeMutationOp =
  | { kind: 'create'; pageId: string; object: StudioObject }
  | { kind: 'update'; pageId: string; id: string; patch: ObjectPatch }
  | { kind: 'remove'; pageId: string; id: string }
  | { kind: 'rename-page'; pageId: string; name: string };

export interface ObjectPatch {
  text?: string;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
  fill?: string;
  color?: string;
  fontSize?: number;
  shape?: ShapeKind;
  src?: string;
  alt?: string;
  stroke?: string;
  strokeWidth?: number;
  points?: Array<{ x: number; y: number }>;
  visible?: boolean;
  locked?: boolean;
  /** null removes the animation. */
  animation?: ObjectAnimation | null;
  /** null removes the keyframed animation. */
  keyframes?: ObjectKeyframes | null;
  rotation?: number;
  /** null removes all event triggers. */
  triggers?: AnimationTrigger[] | null;
  /** Structure diagram config (type 'structure'; validated, capped). */
  structure?: StructureConfig;
  /** Authored Quiz Mode card (any type; validated, capped). null removes. */
  quiz?: QuizConfig | null;
  /** Chart config (type 'chart'; validated, capped). */
  chart?: ChartConfig;
  /** Slider variable config (type 'slider'; validated, capped). */
  slider?: SliderConfig;
  /** Equation config (type 'equation'; validated, capped). */
  equation?: EquationConfig;
}

export type CodeMutationRequest =
  | { method: 'objects.create'; args: unknown }
  | { method: 'objects.update'; args: unknown }
  | { method: 'objects.remove'; args: unknown }
  | { method: 'pages.rename'; args: unknown };

export interface MutationContext {
  /** Page creates land on unless the script names another page. */
  currentPageId: string;
  /** Host id generator (kept injectable for tests). */
  makeId: (prefix: string) => string;
  /**
   * Set only for plugin invocations: allows creating type 'plugin' objects
   * and stamps this plugin id on them (a plugin cannot spoof another
   * plugin's identity — any pluginId in the spec is ignored). Code Studio
   * scripts leave this unset and cannot create plugin objects.
   */
  pluginId?: string;
  /** Registered object types of the invoking plugin, for defaults/title. */
  pluginObjectTypes?: Array<{
    id: string;
    title: string;
    icon: string;
    defaults: { text: string; fill: string; color: string; fontSize: number; width: number; height: number };
  }>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value: unknown, field: string): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new CodeApiError(`"${field}" must be a finite number.`);
  return n;
}

function optionalFinite(value: unknown, field: string): number | undefined {
  return value === undefined ? undefined : finiteNumber(value, field);
}

const COLOR_RE =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-z]+)$/i;

function validateColor(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length > 64 || !COLOR_RE.test(value.trim())) {
    throw new CodeApiError(`"${field}" must be a CSS color like "#4f6df5" or "tomato".`);
  }
  return value.trim();
}

function validateText(value: unknown, field = 'text'): string {
  if (typeof value !== 'string') throw new CodeApiError(`"${field}" must be a string.`);
  if (value.length > MAX_OBJECT_TEXT_LENGTH) {
    throw new CodeApiError(
      `"${field}" is too long (${value.length} chars; max ${MAX_OBJECT_TEXT_LENGTH}).`,
    );
  }
  return value;
}

function validateSrc(value: unknown): string {
  if (typeof value !== 'string') throw new CodeApiError('"src" must be a string URL.');
  const src = value.trim();
  if (src.length > 2048) throw new CodeApiError('"src" URL is too long (max 2048 chars).');
  if (/[\u0000-\u0020]/.test(src)) throw new CodeApiError('"src" must not contain spaces or controls.');
  const scheme = src.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme === 'asset') {
    // Uploaded-image reference; ids are server-generated (🖼 Assets).
    if (!/^asset:asset-[0-9a-f]{16}$/.test(src)) {
      throw new CodeApiError(
        '"src" asset references must look like "asset:asset-<16 hex chars>" (see 🖼 Assets).',
      );
    }
    return src;
  }
  if (scheme && scheme !== 'http' && scheme !== 'https' && scheme !== 'data') {
    throw new CodeApiError(
      `"src" scheme "${scheme}:" is not allowed (use http/https, an asset:<id> reference, or a relative path).`,
    );
  }
  if (scheme === 'data' && !/^data:image\//i.test(src)) {
    throw new CodeApiError('Only data:image/ URLs are allowed for "src".');
  }
  return src;
}

function validatePoints(value: unknown): Array<{ x: number; y: number }> {
  if (!Array.isArray(value)) throw new CodeApiError('"points" must be an array of {x, y}.');
  if (value.length > 2000) throw new CodeApiError('"points" has too many points (max 2000).');
  return value.map((pt, i) => {
    if (!isRecord(pt)) throw new CodeApiError(`points[${i}] must be an {x, y} object.`);
    return {
      x: clamp(finiteNumber(pt.x, `points[${i}].x`), -10_000, 10_000),
      y: clamp(finiteNumber(pt.y, `points[${i}].y`), -10_000, 10_000),
    };
  });
}

function validateAnimationPatch(value: unknown): ObjectAnimation | null {
  if (value === null) return null;
  if (typeof value === 'string') {
    if (!ANIMATION_PRESET_SET.has(value)) {
      throw new CodeApiError(`Unknown animation preset "${value}".`);
    }
    return defaultAnimation(value as AnimationPreset);
  }
  const animation = normalizeAnimation(value);
  if (!animation) throw new CodeApiError('Invalid "animation" — pass a preset name or an animation object.');
  return animation;
}

function validateKeyframesPatch(value: unknown): ObjectKeyframes | null {
  if (value === null) return null;
  const keyframes = normalizeKeyframes(value);
  if (!keyframes) {
    throw new CodeApiError(
      'Invalid "keyframes" — pass {durationMs, delayMs?, repeat?, tracks: ' +
        '{opacity|x|y|scale|rotation: [{t: 0..1, value, easing?}]}} with at ' +
        'least one keyframe, or null to remove.',
    );
  }
  return keyframes;
}

function validateTriggersPatch(value: unknown): AnimationTrigger[] | null {
  if (value === null) return null;
  if (!Array.isArray(value)) {
    throw new CodeApiError(
      '"triggers" must be an array of {id?, event, delayMs?, action: ' +
        '{type: "animate", targetId?, preset?, keyframes?}} (max 8), or null to remove.',
    );
  }
  if (value.length === 0) return null;
  const warnings: string[] = [];
  const triggers = normalizeTriggers(value, { warnings, label: 'triggers' });
  if (!triggers || warnings.length > 0) {
    throw new CodeApiError(
      warnings[0] ??
        'Invalid "triggers" — events: click, hover, step-enter, after-delay; ' +
          'action.preset is an animation preset, or omit preset/keyframes to ' +
          "replay the target's own motion.",
    );
  }
  return triggers;
}

function validateQuizPatch(value: unknown): QuizConfig | null {
  if (value === null) return null;
  const warnings: string[] = [];
  const quiz = normalizeQuiz(value, warnings, 'quiz');
  if (!quiz || warnings.length > 0) {
    throw new CodeApiError(
      warnings[0] ??
        'Invalid "quiz" — pass {question, kind: "flashcard"|"choice"|"fill-blank", ' +
          'answer, choices? (choice kind: 2-6, answer among them), hint?, ' +
          'explanation?}, or null to remove.',
    );
  }
  return quiz;
}

function assertTriggerTargets(
  page: Page,
  patch: ObjectPatch,
  selfId?: string,
): void {
  if (!patch.triggers) return;
  const ids = new Set(page.objects.map((o) => o.id));
  if (selfId) ids.add(selfId);
  for (const trigger of patch.triggers) {
    const targetId = trigger.action.targetId;
    if (targetId && !ids.has(targetId)) {
      throw new CodeApiError(
        `Trigger "${trigger.id}" targets "${targetId}", which is not an object ` +
          'on the same page. Omit targetId to animate the object itself.',
      );
    }
  }
}

const PATCH_KEYS = new Set([
  'text', 'x', 'y', 'width', 'height', 'position', 'size', 'fill', 'color',
  'fontSize', 'shape', 'src', 'alt', 'stroke', 'strokeWidth', 'points', 'visible',
  'locked', 'animation', 'keyframes', 'rotation', 'triggers', 'structure', 'quiz', 'chart', 'slider', 'equation',
]);

/** Validate + normalize an update patch (also used for create specs). */
export function validateObjectPatch(raw: unknown, current?: StudioObject, targetType?: ObjectType): ObjectPatch {
  if (!isRecord(raw)) throw new CodeApiError('Expected an object of properties to set.');
  for (const key of Object.keys(raw)) {
    if (!PATCH_KEYS.has(key)) {
      throw new CodeApiError(
        `Unknown or read-only property "${key}". Scripts cannot change id, type, code, or codeTrigger.`,
      );
    }
  }
  const patch: ObjectPatch = {};
  if (raw.text !== undefined) patch.text = validateText(raw.text);
  const posRaw = isRecord(raw.position) ? raw.position : {};
  const x = optionalFinite(raw.x ?? posRaw.x, 'x');
  const y = optionalFinite(raw.y ?? posRaw.y, 'y');
  if (x !== undefined || y !== undefined) {
    patch.position = {
      x: clamp(x ?? current?.position.x ?? 0, -100_000, 100_000),
      y: clamp(y ?? current?.position.y ?? 0, -100_000, 100_000),
    };
  }
  const sizeRaw = isRecord(raw.size) ? raw.size : {};
  const width = optionalFinite(raw.width ?? sizeRaw.width, 'width');
  const height = optionalFinite(raw.height ?? sizeRaw.height, 'height');
  if (width !== undefined || height !== undefined) {
    const min = current?.type === 'drawing' ? 8 : 24;
    patch.size = {
      width: clamp(width ?? current?.size.width ?? 200, min, 10_000),
      height: clamp(height ?? current?.size.height ?? 120, min, 10_000),
    };
  }
  if (raw.fill !== undefined) patch.fill = validateColor(raw.fill, 'fill');
  if (raw.color !== undefined) patch.color = validateColor(raw.color, 'color');
  if (raw.stroke !== undefined) patch.stroke = validateColor(raw.stroke, 'stroke');
  if (raw.fontSize !== undefined) {
    patch.fontSize = clamp(finiteNumber(raw.fontSize, 'fontSize'), 6, 200);
  }
  if (raw.strokeWidth !== undefined) {
    patch.strokeWidth = clamp(finiteNumber(raw.strokeWidth, 'strokeWidth'), 0.5, 40);
  }
  if (raw.shape !== undefined) {
    if (raw.shape !== 'rect' && raw.shape !== 'circle') {
      throw new CodeApiError('"shape" must be "rect" or "circle".');
    }
    patch.shape = raw.shape;
  }
  if (raw.src !== undefined) patch.src = validateSrc(raw.src);
  if (raw.alt !== undefined) patch.alt = validateText(raw.alt, 'alt');
  if (raw.points !== undefined) patch.points = validatePoints(raw.points);
  if (raw.visible !== undefined) {
    if (typeof raw.visible !== 'boolean') throw new CodeApiError('"visible" must be true or false.');
    patch.visible = raw.visible;
  }
  if (raw.locked !== undefined) {
    if (typeof raw.locked !== 'boolean') throw new CodeApiError('"locked" must be true or false.');
    patch.locked = raw.locked;
  }
  if (raw.animation !== undefined) patch.animation = validateAnimationPatch(raw.animation);
  if (raw.keyframes !== undefined) patch.keyframes = validateKeyframesPatch(raw.keyframes);
  if (raw.rotation !== undefined) {
    patch.rotation = clamp(finiteNumber(raw.rotation, 'rotation'), -3600, 3600);
  }
  if (raw.triggers !== undefined) patch.triggers = validateTriggersPatch(raw.triggers);
  if (raw.quiz !== undefined) patch.quiz = validateQuizPatch(raw.quiz);
  if (raw.structure !== undefined) {
    const error = structureConfigError(raw.structure);
    if (error) {
      throw new CodeApiError(
        `Invalid "structure": ${error} Pass {kind, title, items:[{label, description?, color?, children?}]} — kinds: cycle, flow, pyramid, radial, nested, comparison, toggles, timeline, funnel, matrix, kanban, venn, staircase.`,
      );
    }
    patch.structure = normalizeStructure(raw.structure)!;
    // Title is the object's plain label everywhere else.
    if (patch.text === undefined) patch.text = patch.structure.title;
  } else if (patch.text !== undefined && current?.type === 'structure' && current.properties.structure) {
    patch.structure = { ...current.properties.structure, title: patch.text };
  }
  const effectiveType = current?.type ?? targetType;
  if (raw.chart !== undefined) {
    if (effectiveType && effectiveType !== 'chart') {
      throw new CodeApiError(
        `"chart" config is only allowed on objects of type "chart"; this object is type "${effectiveType}". Create one with type: 'chart' instead.`,
      );
    }
    const error = chartConfigError(raw.chart);
    if (error) throw new CodeApiError(`Invalid "chart": ${error}`);
    patch.chart = normalizeChart(raw.chart)!;
    if (patch.text === undefined) patch.text = patch.chart.title;
  } else if (patch.text !== undefined && current?.type === 'chart' && current.properties.chart) {
    patch.chart = { ...current.properties.chart, title: patch.text };
  }
  if (raw.slider !== undefined) {
    if (effectiveType && effectiveType !== 'slider') {
      throw new CodeApiError(
        `"slider" config is only allowed on objects of type "slider"; this object is type "${effectiveType}". Create one with type: 'slider' instead.`,
      );
    }
    const error = sliderConfigError(raw.slider);
    if (error) throw new CodeApiError(`Invalid "slider": ${error}`);
    patch.slider = normalizeSlider(raw.slider)!;
    if (patch.text === undefined) patch.text = patch.slider.label;
  } else if (patch.text !== undefined && current?.type === 'slider' && current.properties.slider) {
    patch.slider = { ...current.properties.slider, label: patch.text };
  }
  if (raw.equation !== undefined) {
    if (effectiveType && effectiveType !== 'equation') {
      throw new CodeApiError(
        `"equation" config is only allowed on objects of type "equation"; this object is type "${effectiveType}". Create one with type: 'equation' instead.`,
      );
    }
    const error = equationConfigError(raw.equation);
    if (error) throw new CodeApiError(`Invalid "equation": ${error}`);
    patch.equation = normalizeEquation(raw.equation)!;
    // Mirror color/fontSize into the common props when the config sets them.
    if (patch.equation.color && patch.color === undefined) patch.color = patch.equation.color;
    if (patch.equation.fontSize && patch.fontSize === undefined) {
      patch.fontSize = patch.equation.fontSize;
    }
  }
  return patch;
}

function applyPatch(object: StudioObject, patch: ObjectPatch): StudioObject {
  const { position, size, visible, locked, animation, keyframes, triggers, quiz, ...props } = patch;
  const properties = { ...object.properties, ...props };
  if (animation === null) delete properties.animation;
  else if (animation !== undefined) properties.animation = animation;
  if (keyframes === null) delete properties.keyframes;
  else if (keyframes !== undefined) properties.keyframes = keyframes;
  if (triggers === null) delete properties.triggers;
  else if (triggers !== undefined) properties.triggers = triggers;
  if (quiz === null) delete properties.quiz;
  else if (quiz !== undefined) properties.quiz = quiz;
  if (properties.rotation === 0) delete properties.rotation;
  return {
    ...object,
    ...(position ? { position } : {}),
    ...(size ? { size } : {}),
    ...(visible !== undefined ? { visible } : {}),
    ...(locked !== undefined ? { locked } : {}),
    properties,
  };
}

const CREATE_DEFAULTS: Record<ObjectType, { size: { width: number; height: number }; properties: Record<string, unknown> }> = {
  text: { size: { width: 260, height: 64 }, properties: { text: 'Text', fontSize: 24, color: '#f4f4f8' } },
  shape: { size: { width: 200, height: 120 }, properties: { text: 'Block', shape: 'rect', fill: '#4f6df5', color: '#ffffff', fontSize: 18 } },
  note: { size: { width: 220, height: 150 }, properties: { text: '## Note', fill: '#f7d774', color: '#3a2f10', fontSize: 16 } },
  image: { size: { width: 300, height: 200 }, properties: { src: '', text: '', alt: '' } },
  container: { size: { width: 420, height: 300 }, properties: { text: 'Container', fill: 'rgba(124, 92, 255, 0.08)', color: '#c9bcff', fontSize: 16 } },
  drawing: { size: { width: 200, height: 120 }, properties: { points: [], stroke: '#ffb020', strokeWidth: 3 } },
  plugin: { size: { width: 220, height: 150 }, properties: { text: 'Plugin card', fill: '#2a2e45', color: '#f4f4f8', fontSize: 16 } },
  structure: { size: { width: 460, height: 420 }, properties: { text: 'The Cycle', fontSize: 16, color: '#f4f4f8', structure: defaultStructure('cycle') } },
  chart: { size: { width: 460, height: 320 }, properties: { text: 'Chart', fontSize: 16, color: '#f4f4f8', fill: 'rgba(255, 255, 255, 0.04)', chart: defaultChart() } },
  slider: { size: { width: 340, height: 110 }, properties: { text: 'Value', fontSize: 16, color: '#f4f4f8', fill: 'rgba(255, 255, 255, 0.04)', slider: defaultSlider() } },
  equation: { size: { width: 520, height: 160 }, properties: { text: 'Equation', fontSize: 28, color: '#f4f4f8', fill: 'rgba(255, 255, 255, 0.04)', equation: defaultEquation() } },
};

function mapPage(project: Project, pageId: string, fn: (page: Page) => Page): Project {
  return { ...project, pages: project.pages.map((p) => (p.id === pageId ? fn(p) : p)) };
}

/**
 * Replay one normalized op. Returns applied=false (with reason) instead of
 * throwing when the target vanished/was locked between run and commit.
 */
export function applyCodeMutationOp(
  project: Project,
  op: CodeMutationOp,
): { project: Project; applied: boolean; reason?: string } {
  const page = project.pages.find((p) => p.id === op.pageId);
  if (!page) return { project, applied: false, reason: `page ${op.pageId} no longer exists` };
  switch (op.kind) {
    case 'create': {
      if (findObject(project, op.object.id)) {
        return { project, applied: false, reason: `object ${op.object.id} already exists` };
      }
      // A trigger target may have vanished between run and commit: drop
      // those triggers instead of storing dangling references.
      const pageIds = new Set(page.objects.map((o) => o.id));
      const object = pruneDanglingTriggers(
        [op.object],
        new Set(
          (op.object.properties.triggers ?? [])
            .map((t) => t.action.targetId)
            .filter((id): id is string => !!id && !pageIds.has(id)),
        ),
      )[0];
      return {
        project: mapPage(project, op.pageId, (p) => ({ ...p, objects: [...p.objects, object] })),
        applied: true,
      };
    }
    case 'update': {
      const object = page.objects.find((o) => o.id === op.id);
      if (!object) return { project, applied: false, reason: `object ${op.id} no longer exists` };
      if (isGroupLocked(page, object) && op.patch.locked !== false) {
        return { project, applied: false, reason: `object ${op.id} is locked` };
      }
      const pageIds = new Set(page.objects.map((o) => o.id));
      const patch: ObjectPatch =
        op.patch.triggers && op.patch.triggers.length > 0
          ? {
              ...op.patch,
              triggers: op.patch.triggers.filter(
                (t) => !t.action.targetId || pageIds.has(t.action.targetId),
              ),
            }
          : op.patch;
      if (patch.triggers && patch.triggers.length === 0) patch.triggers = null;
      return {
        project: mapPage(project, op.pageId, (p) => ({
          ...p,
          objects: p.objects.map((o) => (o.id === op.id ? applyPatch(o, patch) : o)),
        })),
        applied: true,
      };
    }
    case 'remove': {
      const object = page.objects.find((o) => o.id === op.id);
      if (!object) return { project, applied: false, reason: `object ${op.id} no longer exists` };
      if (isGroupLocked(page, object)) {
        return { project, applied: false, reason: `object ${op.id} is locked` };
      }
      const remaining = page.objects.filter((o) => o.id !== op.id);
      const memberCount = new Map<string, number>();
      for (const o of remaining) {
        if (o.groupId) memberCount.set(o.groupId, (memberCount.get(o.groupId) ?? 0) + 1);
      }
      const liveGroups = page.groups.filter((g) => (memberCount.get(g.id) ?? 0) >= 2);
      const liveIds = new Set(liveGroups.map((g) => g.id));
      return {
        project: mapPage(project, op.pageId, (p) => ({
          ...p,
          objects: pruneDanglingTriggers(
            remaining.map((o) =>
              o.groupId && !liveIds.has(o.groupId) ? { ...o, groupId: null } : o,
            ),
            new Set([op.id]),
          ),
          groups: liveGroups,
          connections: p.connections.filter((c) => c.fromId !== op.id && c.toId !== op.id),
          steps: (p.steps ?? []).map((step) => ({
            ...step,
            objectIds: step.objectIds.filter((id) => id !== op.id),
          })),
        })),
        applied: true,
      };
    }
    case 'rename-page':
      return {
        project: mapPage(project, op.pageId, (p) => ({ ...p, name: op.name })),
        applied: true,
      };
  }
}

/**
 * Validate one script mutation request against the working project and
 * apply it. Throws CodeApiError with a script-friendly message on any
 * problem; the sandbox turns that into a rejected promise.
 */
export function applyCodeMutation(
  project: Project,
  request: CodeMutationRequest,
  ctx: MutationContext,
): { project: Project; op: CodeMutationOp; result: unknown } {
  switch (request.method) {
    case 'objects.create': {
      const spec = Array.isArray(request.args) ? request.args[0] : request.args;
      if (!isRecord(spec)) throw new CodeApiError('objects.create expects a spec object.');
      const { type, pageId: rawPageId, pluginType: rawPluginType, pluginId: _spoofed, ...rest } = spec;
      if (typeof type !== 'string' || !OBJECT_TYPES.has(type)) {
        throw new CodeApiError(
          `"type" must be one of: ${[...OBJECT_TYPES].join(', ')}.`,
        );
      }
      if (type === 'plugin' && !ctx.pluginId) {
        throw new CodeApiError(
          'Only plugins can create plugin objects (type "plugin"); Code Studio scripts cannot.',
        );
      }
      const pluginTypeDef =
        type === 'plugin'
          ? ctx.pluginObjectTypes?.find((t) => t.id === rawPluginType)
          : undefined;
      if (type === 'plugin' && !pluginTypeDef) {
        throw new CodeApiError(
          `"pluginType" must be one of this plugin's registered object types (${(ctx.pluginObjectTypes ?? []).map((t) => t.id).join(', ') || 'none registered'}).`,
        );
      }
      const pageId = rawPageId === undefined ? ctx.currentPageId : rawPageId;
      if (typeof pageId !== 'string' || !project.pages.some((p) => p.id === pageId)) {
        throw new CodeApiError(`No page with id "${String(pageId)}".`);
      }
      if (project.pages.find((p) => p.id === pageId)?.kind === 'document') {
        throw new CodeApiError(
          'That page is a document (note) page — it holds Markdown, not objects. Create on a canvas page instead.',
        );
      }
      const objectType = type as ObjectType;
      const defaults = CREATE_DEFAULTS[objectType];
      const patch = validateObjectPatch(rest, undefined, objectType);
      assertTriggerTargets(project.pages.find((p) => p.id === pageId)!, patch);
      if (pluginTypeDef) {
        // Registered defaults fill anything the create spec left unset.
        patch.text ??= pluginTypeDef.defaults.text;
        patch.fill ??= pluginTypeDef.defaults.fill;
        patch.color ??= pluginTypeDef.defaults.color;
        patch.fontSize ??= pluginTypeDef.defaults.fontSize;
        patch.size ??= {
          width: pluginTypeDef.defaults.width,
          height: pluginTypeDef.defaults.height,
        };
      }
      const base: StudioObject = {
        id: ctx.makeId(objectType),
        type: objectType,
        position: { x: 120, y: 120 },
        size: { ...defaults.size },
        properties: { ...defaults.properties },
        children: [],
        connections: [],
        groupId: null,
        visible: true,
        locked: false,
      };
      const object = applyPatch(base, patch);
      if (pluginTypeDef && ctx.pluginId) {
        object.properties = {
          ...object.properties,
          pluginId: ctx.pluginId,
          pluginType: pluginTypeDef.id,
          pluginTitle: pluginTypeDef.title,
          pluginIcon: pluginTypeDef.icon,
        };
      }
      const op: CodeMutationOp = { kind: 'create', pageId, object };
      const applied = applyCodeMutationOp(project, op);
      if (!applied.applied) throw new CodeApiError(applied.reason ?? 'Create failed.');
      return { project: applied.project, op, result: snapshotObject(object, pageId) };
    }
    case 'objects.update': {
      if (!Array.isArray(request.args) || request.args.length !== 2) {
        throw new CodeApiError('objects.update expects (id, patch).');
      }
      const [id, rawPatch] = request.args as [unknown, unknown];
      if (typeof id !== 'string') throw new CodeApiError('objects.update id must be a string.');
      const found = findObject(project, id);
      if (!found) throw new CodeApiError(`No object with id "${id}".`);
      const patch = validateObjectPatch(rawPatch, found.object);
      assertTriggerTargets(found.page, patch, id);
      if (Object.keys(patch).length === 0) {
        throw new CodeApiError('objects.update patch is empty — nothing to change.');
      }
      const op: CodeMutationOp = { kind: 'update', pageId: found.page.id, id, patch };
      const applied = applyCodeMutationOp(project, op);
      if (!applied.applied) throw new CodeApiError(applied.reason ?? 'Update failed.');
      const updated = findObject(applied.project, id)!;
      return { project: applied.project, op, result: snapshotObject(updated.object, updated.page.id) };
    }
    case 'objects.remove': {
      const id = Array.isArray(request.args) ? request.args[0] : undefined;
      if (typeof id !== 'string') throw new CodeApiError('objects.remove expects an id string.');
      const found = findObject(project, id);
      if (!found) throw new CodeApiError(`No object with id "${id}".`);
      const op: CodeMutationOp = { kind: 'remove', pageId: found.page.id, id };
      const applied = applyCodeMutationOp(project, op);
      if (!applied.applied) throw new CodeApiError(applied.reason ?? 'Remove failed.');
      return { project: applied.project, op, result: { removed: id } };
    }
    case 'pages.rename': {
      if (!Array.isArray(request.args) || request.args.length !== 2) {
        throw new CodeApiError('pages.rename expects (pageId, name).');
      }
      const [pageId, rawName] = request.args as [unknown, unknown];
      if (typeof pageId !== 'string' || !project.pages.some((p) => p.id === pageId)) {
        throw new CodeApiError(`No page with id "${String(pageId)}".`);
      }
      const name = validateText(rawName, 'name').trim();
      if (!name) throw new CodeApiError('Page name must not be empty.');
      if (name.length > 120) throw new CodeApiError('Page name is too long (max 120 chars).');
      const op: CodeMutationOp = { kind: 'rename-page', pageId, name };
      const applied = applyCodeMutationOp(project, op);
      if (!applied.applied) throw new CodeApiError(applied.reason ?? 'Rename failed.');
      const page = applied.project.pages.find((p) => p.id === pageId)!;
      return { project: applied.project, op, result: snapshotPage(page, applied.project) };
    }
  }
}

/**
 * Validate studio.animate(id, preset | keyframes, options?) against the
 * working project. The second argument is either a preset name or a
 * keyframes object ({durationMs, tracks, …}); options may override
 * delayMs/durationMs/repeat (and easing/direction for presets).
 */
export function validateAnimateRequest(
  project: Project,
  args: unknown,
): { id: string; pageId: string; animation: ObjectAnimation | ObjectKeyframes } {
  if (!Array.isArray(args) || args.length < 2) {
    throw new CodeApiError('studio.animate expects (id, preset | keyframes, options?).');
  }
  const [id, preset, options] = args as [unknown, unknown, unknown];
  if (typeof id !== 'string') throw new CodeApiError('studio.animate id must be a string.');
  const found = findObject(project, id);
  if (!found) throw new CodeApiError(`No object with id "${id}".`);
  if (isRecord(preset)) {
    const keyframes = normalizeKeyframes({
      ...preset,
      ...(isRecord(options) ? options : {}),
    });
    if (!keyframes) {
      throw new CodeApiError(
        'Invalid keyframes — pass {durationMs, tracks: {opacity|x|y|scale|rotation: ' +
          '[{t: 0..1, value, easing?}]}} with at least one keyframe.',
      );
    }
    // A script-triggered loop must not run forever in the editor.
    if (keyframes.repeat === 'infinite') keyframes.repeat = 3;
    return { id, pageId: found.page.id, animation: keyframes };
  }
  if (typeof preset !== 'string' || !ANIMATION_PRESET_SET.has(preset)) {
    throw new CodeApiError(
      `Unknown animation preset "${String(preset)}". Use: ${[...ANIMATION_PRESET_SET].join(', ')}, ` +
        'or pass a keyframes object.',
    );
  }
  const merged = {
    ...defaultAnimation(preset as AnimationPreset),
    ...(isRecord(options) ? options : {}),
    preset,
  };
  const animation = normalizeAnimation(merged);
  if (!animation) throw new CodeApiError('Invalid animation options.');
  // A script-triggered pulse must not spin forever in the editor.
  if (animation.repeat === 'infinite') animation.repeat = 3;
  return { id, pageId: found.page.id, animation };
}

/* ---------------- postMessage protocol ---------------- */

export const STUDIO_METHODS = [
  'objects.list',
  'objects.get',
  'objects.create',
  'objects.update',
  'objects.remove',
  'page.current',
  'pages.list',
  'pages.rename',
  'selection',
  'animate',
] as const;
export type StudioMethod = (typeof STUDIO_METHODS)[number];
const METHOD_SET = new Set<string>(STUDIO_METHODS);

export type SandboxMessage =
  | { kind: 'ves-ready'; nonce: string }
  | { kind: 'ves-log'; nonce: string; runId: string; level: 'log' | 'warn' | 'error'; text: string }
  | { kind: 'ves-request'; nonce: string; runId: string; requestId: string; method: StudioMethod; args: unknown }
  | { kind: 'ves-done'; nonce: string; runId: string; ok: boolean; error?: string; resultText?: string };

/**
 * Strict shape validation for anything arriving from the sandbox frame.
 * Returns null for anything unexpected — the host ignores those silently.
 * (The host additionally requires event.source === the iframe it created.)
 */
export function validateSandboxMessage(
  raw: unknown,
  expectedNonce: string,
  expectedRunId?: string,
): SandboxMessage | null {
  if (!isRecord(raw)) return null;
  if (raw.nonce !== expectedNonce) return null;
  const runOk = typeof raw.runId === 'string' && raw.runId.length <= 128 &&
    (expectedRunId === undefined || raw.runId === expectedRunId);
  switch (raw.kind) {
    case 'ves-ready':
      return { kind: 'ves-ready', nonce: expectedNonce };
    case 'ves-log': {
      if (!runOk) return null;
      if (raw.level !== 'log' && raw.level !== 'warn' && raw.level !== 'error') return null;
      if (typeof raw.text !== 'string') return null;
      return {
        kind: 'ves-log',
        nonce: expectedNonce,
        runId: raw.runId as string,
        level: raw.level,
        text: raw.text.slice(0, MAX_LOG_TEXT_LENGTH),
      };
    }
    case 'ves-request': {
      if (!runOk) return null;
      if (typeof raw.requestId !== 'string' || raw.requestId.length > 128) return null;
      if (typeof raw.method !== 'string' || !METHOD_SET.has(raw.method)) return null;
      return {
        kind: 'ves-request',
        nonce: expectedNonce,
        runId: raw.runId as string,
        requestId: raw.requestId,
        method: raw.method as StudioMethod,
        args: raw.args,
      };
    }
    case 'ves-done': {
      if (!runOk || typeof raw.ok !== 'boolean') return null;
      return {
        kind: 'ves-done',
        nonce: expectedNonce,
        runId: raw.runId as string,
        ok: raw.ok,
        ...(typeof raw.error === 'string'
          ? { error: raw.error.slice(0, MAX_LOG_TEXT_LENGTH) }
          : {}),
        ...(typeof raw.resultText === 'string'
          ? { resultText: raw.resultText.slice(0, MAX_LOG_TEXT_LENGTH) }
          : {}),
      };
    }
    default:
      return null;
  }
}

export interface RunContext {
  self: ObjectSnapshot | null;
  page: PageSnapshot;
  selection: string[];
}

export function makeHostRunMessage(nonce: string, runId: string, code: string, context: RunContext) {
  return { kind: 'ves-run' as const, nonce, runId, code, context };
}

export function makeHostResponseMessage(
  nonce: string,
  runId: string,
  requestId: string,
  ok: boolean,
  value: unknown,
) {
  return ok
    ? { kind: 'ves-response' as const, nonce, runId, requestId, ok: true as const, result: value }
    : {
        kind: 'ves-response' as const,
        nonce,
        runId,
        requestId,
        ok: false as const,
        error: String(value).slice(0, MAX_LOG_TEXT_LENGTH),
      };
}

/**
 * The sandbox document. Loaded via iframe srcdoc with
 * sandbox="allow-scripts" (NO allow-same-origin). The CSP blocks network,
 * images, frames, forms and plugins; 'unsafe-eval' is required to compile
 * the user's async function and is scoped to this throwaway document only.
 * The bootstrap exposes exactly one capability: the `studio` API, which is
 * a postMessage RPC stub — every call is validated host-side.
 */
export function buildSandboxSrcdoc(nonce: string): string {
  const bootstrap = `
(() => {
  'use strict';
  const NONCE = ${JSON.stringify(nonce)};
  let seq = 0;
  const pending = new Map();
  let currentRunId = null;

  const post = (msg) => { try { parent.postMessage(msg, '*'); } catch (e) { /* host gone */ } };

  function formatValue(v) {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.message;
    try {
      const s = JSON.stringify(v);
      return s === undefined ? String(v) : s;
    } catch (e) {
      return String(v);
    }
  }
  function formatArgs(args) {
    return args.map(formatValue).join(' ').slice(0, ${MAX_LOG_TEXT_LENGTH});
  }
  function log(level, args) {
    if (!currentRunId) return;
    post({ kind: 'ves-log', nonce: NONCE, runId: currentRunId, level, text: formatArgs(args) });
  }
  function request(method, args) {
    return new Promise((resolve, reject) => {
      const requestId = 'req-' + (++seq);
      pending.set(requestId, { resolve, reject });
      try {
        post({ kind: 'ves-request', nonce: NONCE, runId: currentRunId, requestId, method, args });
      } catch (e) {
        pending.delete(requestId);
        reject(new Error('studio API arguments must be plain data (no functions).'));
      }
    });
  }

  const studio = {
    version: ${STUDIO_API_VERSION},
    self: null,
    log: (...args) => log('log', args),
    warn: (...args) => log('warn', args),
    error: (...args) => log('error', args),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, Math.min(2000, Number(ms) || 0)))),
    objects: {
      list: (opts) => request('objects.list', [opts === undefined ? null : opts]),
      get: (id) => request('objects.get', [id]),
      create: (spec) => request('objects.create', spec),
      update: (id, patch) => request('objects.update', [id, patch]),
      remove: (id) => request('objects.remove', [id]),
    },
    page: { current: () => request('page.current', []) },
    pages: {
      list: () => request('pages.list', []),
      rename: (pageId, name) => request('pages.rename', [pageId, name]),
    },
    selection: () => request('selection', []),
    animate: (id, preset, options) => request('animate', [id, preset, options === undefined ? null : options]),
  };
  // Route console.* to the Code Studio console pane too.
  console.log = (...args) => log('log', args);
  console.info = (...args) => log('log', args);
  console.warn = (...args) => log('warn', args);
  console.error = (...args) => log('error', args);

  window.addEventListener('message', async (event) => {
    if (event.source !== parent) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.nonce !== NONCE) return;
    if (data.kind === 'ves-response') {
      const entry = pending.get(data.requestId);
      if (!entry) return;
      pending.delete(data.requestId);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(new Error(String(data.error || 'studio API error')));
      return;
    }
    if (data.kind !== 'ves-run' || typeof data.code !== 'string') return;
    currentRunId = data.runId;
    studio.self = (data.context && data.context.self) || null;
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const fn = new AsyncFunction('studio', '"use strict";\\n' + data.code);
      const result = await fn(studio);
      post({
        kind: 'ves-done', nonce: NONCE, runId: currentRunId, ok: true,
        resultText: result === undefined ? undefined : formatValue(result).slice(0, ${MAX_LOG_TEXT_LENGTH}),
      });
    } catch (err) {
      post({
        kind: 'ves-done', nonce: NONCE, runId: currentRunId, ok: false,
        error: (err && err.message ? String(err.message) : String(err)).slice(0, ${MAX_LOG_TEXT_LENGTH}),
      });
    } finally {
      currentRunId = null;
      pending.clear();
    }
  });

  post({ kind: 'ves-ready', nonce: NONCE });
})();
`;
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="',
    "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; ",
    "connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none'; ",
    "style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; ",
    "worker-src 'none'; base-uri 'none'; form-action 'none'",
    '"></head><body><script>',
    bootstrap,
    '</' + 'script></body></html>',
  ].join('');
}

/* ---------------- example scripts ---------------- */

export interface CodeExample {
  id: string;
  title: string;
  description: string;
  target: 'project' | 'object' | 'any';
  code: string;
}

export const CODE_EXAMPLES: CodeExample[] = [
  {
    id: 'pyramid',
    title: 'Build a pyramid of blocks',
    description: 'Creates a labeled pyramid on the current page.',
    target: 'project',
    code: [
      '// Build a pyramid: each level is one awaited studio call.',
      'const levels = [',
      "  ['Wisdom', '#7c5cff', 200],",
      "  ['Knowledge', '#4f6df5', 320],",
      "  ['Information', '#0ea47a', 440],",
      "  ['Data', '#f59e0b', 560],",
      '];',
      'for (let i = 0; i < levels.length; i++) {',
      '  const [label, fill, width] = levels[i];',
      '  await studio.objects.create({',
      "    type: 'shape', text: label, fill, color: '#ffffff', fontSize: 20,",
      '    x: 430 - width / 2, y: 110 + i * 118, width, height: 104,',
      '  });',
      '}',
      "studio.log('Pyramid built with', levels.length, 'levels');",
    ].join('\n'),
  },
  {
    id: 'color-shapes',
    title: 'Recolor every shape',
    description: 'Cycles a palette over all shapes on the current page.',
    target: 'project',
    code: [
      "const palette = ['#4f6df5', '#7c5cff', '#0ea47a', '#f59e0b', '#ff6b7a'];",
      'const objects = await studio.objects.list();',
      "const shapes = objects.filter((o) => o.type === 'shape');",
      'for (let i = 0; i < shapes.length; i++) {',
      '  await studio.objects.update(shapes[i].id, { fill: palette[i % palette.length] });',
      '}',
      "studio.log('Recolored', shapes.length, 'shapes');",
    ].join('\n'),
  },
  {
    id: 'count',
    title: 'Count objects per page',
    description: 'Read-only tour of pages and objects, logged to the console.',
    target: 'any',
    code: [
      'const pages = await studio.pages.list();',
      'for (const page of pages) {',
      '  const objects = await studio.objects.list({ pageId: page.id });',
      "  studio.log(page.name + ':', objects.length, 'objects');",
      '}',
      'const page = await studio.page.current();',
      "studio.log('You are on:', page.name);",
    ].join('\n'),
  },
  {
    id: 'animate-selection',
    title: 'Animate the selection',
    description: 'Pulses whatever is selected (select something first).',
    target: 'any',
    code: [
      'const ids = await studio.selection();',
      'if (ids.length === 0) {',
      "  studio.warn('Nothing selected — click an object first.');",
      '} else {',
      '  for (const id of ids) {',
      "    await studio.animate(id, 'pulse', { durationMs: 900, repeat: 2 });",
      '  }',
      "  studio.log('Pulsed', ids.length, 'object(s)');",
      '}',
    ].join('\n'),
  },
  {
    id: 'rename-pages',
    title: 'Number the pages',
    description: 'Renames pages to "1. Name", "2. Name", … (skips already-numbered).',
    target: 'project',
    code: [
      'const pages = await studio.pages.list();',
      'for (let i = 0; i < pages.length; i++) {',
      '  const name = pages[i].name;',
      '  if (!/^\\d+\\./.test(name)) {',
      "    await studio.pages.rename(pages[i].id, (i + 1) + '. ' + name);",
      '  }',
      '}',
      "studio.log('Numbered', pages.length, 'pages');",
    ].join('\n'),
  },
  {
    id: 'click-pulse',
    title: 'Click me: log + pulse (object)',
    description: 'Attach to an object with the “Click during presentation” trigger.',
    target: 'object',
    code: [
      '// Runs when this object is clicked during presentation',
      '// (set the trigger above the editor), or via Run.',
      "studio.log('Clicked:', studio.self.text || studio.self.id);",
      "await studio.animate(studio.self.id, 'pulse', { durationMs: 800, repeat: 2 });",
    ].join('\n'),
  },
];

/** Sample project script: creates a small labeled diagram on demand. */
export const SAMPLE_PROJECT_CODE = [
  '// Project script — runs from the Code Studio (</> Code in the toolbar).',
  '// It executes in a sandboxed iframe; the only way it can touch the',
  '// project is the validated `studio` API below. Try it: press Run.',
  '',
  "const title = await studio.objects.create({",
  "  type: 'text', text: 'Built by code ✨', fontSize: 30,",
  "  color: '#f4f4f8', x: 90, y: 640, width: 420, height: 52,",
  '});',
  'const labels = [',
  "  ['Idea', '#7c5cff'],",
  "  ['Sketch', '#4f6df5'],",
  "  ['Explain', '#0ea47a'],",
  '];',
  'for (let i = 0; i < labels.length; i++) {',
  '  await studio.objects.create({',
  "    type: 'shape', text: labels[i][0], fill: labels[i][1],",
  "    color: '#ffffff', fontSize: 18,",
  '    x: 90 + i * 250, y: 720, width: 200, height: 100,',
  '  });',
  '}',
  "await studio.animate(title.id, 'pop');",
  "studio.log('Created a title and', labels.length, 'blocks. Undo (Ctrl+Z) removes them all at once.');",
].join('\n');

/** Sample object script for the Packets object (click trigger). */
export const SAMPLE_OBJECT_CODE = [
  '// Click me during presentation (▶ Present, step “The request',
  '// travels as packets”) — or press Run here in the Code Studio.',
  "studio.log('📦 A packet hops to the next router…');",
  "await studio.animate(studio.self.id, 'pulse', { durationMs: 800, repeat: 2 });",
].join('\n');
