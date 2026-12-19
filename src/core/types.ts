/**
 * Core object model — the heart of Leklaro.
 *
 * Principle: everything is an object. The model is deliberately independent
 * from any rendering technology (DOM/SVG today, Konva/React Flow later), so
 * renderers can change without breaking saved projects or agent tooling.
 */

export const PROJECT_FORMAT = 'visual-explanation-studio';
export const PROJECT_FORMAT_VERSION = 1;

export type ObjectType =
  | 'text'
  | 'shape'
  | 'note'
  | 'image'
  | 'container'
  | 'drawing'
  | 'plugin'
  | 'structure'
  | 'chart'
  | 'slider'
  | 'equation';

/** Chart kinds drawn by a `chart` object (core/liveData.ts). */
export type ChartKind = 'bar' | 'line' | 'pie';

/**
 * One chart data row. `value` is the stored number; when `valueExpr` is
 * present it wins at render time (evaluated against project slider
 * variables, e.g. "users * 0.5") and `value` is the fallback shown when
 * the expression cannot be evaluated. See core/liveData.ts.
 */
export interface ChartRow {
  label: string;
  value: number;
  /** Safe arithmetic expression over slider variables (≤200 chars). */
  valueExpr?: string;
  /** CSS color for this bar/point/slice; absent = palette by index. */
  color?: string;
}

/**
 * A data chart as ONE object (type 'chart', properties.chart).
 * `properties.text` mirrors `title`. Rows are capped at 50.
 */
export interface ChartConfig {
  kind: ChartKind;
  title: string;
  rows: ChartRow[];
  /** Axis captions (bar/line). */
  xLabel?: string;
  yLabel?: string;
  /** Value labels on bars/points/slices. Default true (stored only when false). */
  showValues?: boolean;
}

export type EquationAlign = 'left' | 'center' | 'right';

/**
 * A math equation as ONE object (type 'equation', properties.equation).
 * `states` are LaTeX source strings (1-12, each <=1000 chars) forming a
 * step transform: presenting, clicking the equation (or advancing)
 * moves to the next state before the story moves on; Prev un-advances.
 * `\highlight{...}` marks the term to accent; terms that changed vs the
 * previous state are accented automatically. `{{name}}` slider bindings
 * substitute before rendering (core/liveData.ts expressions).
 * `properties.text` is the plain label (layers/search); color/fontSize
 * mirror properties.color/fontSize when set. See core/equation.ts.
 */
export interface EquationConfig {
  states: string[];
  /** State shown in the editor / export snapshot. Default 0. */
  stateIndex?: number;
  /** Display (block, larger operators) vs inline style. Default true. */
  display?: boolean;
  color?: string;
  fontSize?: number;
  align?: EquationAlign;
}

/**
 * A variable slider as ONE object (type 'slider', properties.slider).
 * Sliders define project-wide variables by `name`
 * (/^[A-Za-z_][A-Za-z0-9_]{0,31}$/, not a reserved function name);
 * text/chart bindings reference them as {{name}} / {{expr}}.
 * `properties.text` mirrors `label`. Duplicate names: the first slider
 * in page order wins and the rest are flagged (see core/liveData.ts).
 */
export interface SliderConfig {
  name: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Suffix shown after the value, e.g. " users" or "%". */
  unit?: string;
}

/** Structure kinds built in the 🎨 Customization builder (core/structures.ts). */
export type StructureKind =
  | 'cycle'
  | 'flow'
  | 'pyramid'
  | 'radial'
  | 'nested'
  | 'comparison'
  | 'toggles'
  | 'timeline'
  | 'funnel'
  | 'matrix'
  | 'kanban'
  | 'venn'
  | 'staircase';

/** What a toggle's expanded block holds. */
export type ToggleContentType = 'markdown' | 'page' | 'explanation' | 'workflow';

export interface StructureItem {
  id: string;
  label: string;
  description?: string;
  /** CSS color for this item's block. */
  color?: string;
  /** Short emoji/icon shown before the label. */
  icon?: string;
  /**
   * Sub-labels: radial sub-branches, comparison rows, kanban cards,
   * matrix points, venn overlap notes. Max 8, each ≤ 80 chars.
   */
  children?: string[];
  /** Toggles only: what the expanded block holds. Default 'explanation'. */
  contentType?: ToggleContentType;
  /** Toggles: markdown source or explanation text (≤ 4000 chars). */
  content?: string;
  /** Toggles with contentType 'page': page the Open button jumps to. */
  pageId?: string;
  /** Toggles with contentType 'workflow': mini flow steps (max 10). */
  steps?: string[];
}

export interface StructureOptions {
  direction?: 'horizontal' | 'vertical';
  /** Kind-specific variant, e.g. pyramid 'inverted', flow 'chevron'. */
  variant?: string;
  /** Accent CSS color (arrows, center, badges). */
  accent?: string;
  /** Show the structure title above the diagram. Default true. */
  showTitle?: boolean;
  /** Center label (cycle/radial); falls back to title. */
  centerLabel?: string;
}

/**
 * A whole diagram as ONE object (Customization builder). Host-rendered
 * from data like plugin cards — config is validated/capped on every entry
 * path (import, code, plugins, backend/MCP). See core/structures.ts.
 */
/** How a structure's items appear when revealed in presentation. */
export type StructureRevealMode = 'all' | 'stagger' | 'click-steps';
export type StructureRevealEffect = 'fade' | 'pop' | 'slide' | 'draw';

export interface StructureReveal {
  /**
   * all = whole diagram at once (default for structures saved before this
   * feature — absent reveal means 'all', no surprise); stagger = items
   * animate in sequentially; click-steps = each presentation advance
   * reveals the next item. New builder structures default to stagger.
   */
  mode: StructureRevealMode;
  /** Delay between successive items in stagger mode (0–5000ms). */
  staggerMs?: number;
  /** Per-item entrance effect. Default 'fade'. */
  effect?: StructureRevealEffect;
  /**
   * Item order. 'forward' is the kind's natural reading order (pyramid:
   * bottom→top); 'reverse' flips the item sequence (title/center stay
   * first). Default 'forward'.
   */
  order?: 'forward' | 'reverse';
}

export interface StructureConfig {
  kind: StructureKind;
  title: string;
  items: StructureItem[];
  options?: StructureOptions;
  reveal?: StructureReveal;
}

/**
 * Round-trip snapshot left behind when a structure is exploded into
 * native objects (💥 Explode). Stored on the exploded Group record AND
 * mirrored on the representative (title/center) object's
 * `properties.explodedFrom`, so exact restore survives ungrouping as long
 * as the representative survives. `bounds` is the structure object's
 * original position/size, so restore lands exactly where it was.
 * See core/structureConvert.ts.
 */
export interface ExplodedFrom {
  config: StructureConfig;
  bounds: { x: number; y: number; width: number; height: number };
}
export type ShapeKind = 'rect' | 'circle';

/**
 * Quiz Mode (core/quiz.ts): an authored flashcard / multiple-choice /
 * fill-blank question carried by ANY object type in
 * `properties.quiz`. Additive optional field, format stays v1.
 * - flashcard: recall, flip to reveal `answer`.
 * - choice: pick from `choices` (2–6); `answer` is one of them.
 * - fill-blank: type the missing word; matched leniently
 *   (case/umlaut-insensitive, `a|b` / `a/b` alternatives in `answer`).
 */
export type QuizKind = 'flashcard' | 'choice' | 'fill-blank';

export interface QuizConfig {
  question: string;
  kind: QuizKind;
  /** Choice kind only: 2–6 options, one of which is `answer`. */
  choices?: string[];
  answer: string;
  /** Shown after answering (why the answer is right). */
  explanation?: string;
  /** Shown on demand before answering. */
  hint?: string;
}

/** Entrance/ambient animation presets (Phase 5). See core/animation.ts. */
export type AnimationPreset =
  | 'fade-in'
  | 'slide-in'
  | 'pop'
  | 'pulse'
  | 'float'
  | 'spin'
  | 'draw-on';

export type EasingName =
  | 'linear'
  | 'ease'
  | 'ease-in'
  | 'ease-out'
  | 'ease-in-out'
  | 'bounce';

export type AnimationDirection = 'left' | 'right' | 'up' | 'down';

/**
 * Per-object animation. Additive optional field: v1 files without it load
 * as unanimated. `draw-on` only affects drawing objects (stroke dash);
 * other types degrade to fade-in. Ambient presets (pulse/float/spin) are
 * typically paired with repeat: 'infinite'.
 */
export interface ObjectAnimation {
  preset: AnimationPreset;
  /** Milliseconds to wait after the object is revealed before starting. */
  delayMs: number;
  /** Milliseconds per iteration. */
  durationMs: number;
  easing: EasingName;
  /** Iteration count, or 'infinite' for ambient motion. */
  repeat: number | 'infinite';
  /** Slide-in origin side. Only meaningful for preset 'slide-in'. */
  direction?: AnimationDirection;
}

/** Animatable property tracks in the keyframe timeline editor. */
export type KeyframeTrackName = 'opacity' | 'x' | 'y' | 'scale' | 'rotation';

export interface Keyframe {
  /**
   * Normalized time within one iteration, 0..1 (not ms): changing
   * durationMs stretches the whole timeline without moving keyframes.
   */
  t: number;
  /**
   * Track value. Semantics per track: opacity 0..1; x/y are offsets in
   * world units from the object's resting position; scale is a multiplier
   * (1 = resting size); rotation is degrees *added* to the object's static
   * `rotation` property.
   */
  value: number;
  /**
   * Easing of the segment that STARTS at this keyframe (to the next one).
   * The last keyframe's easing is unused. Default 'linear'.
   */
  easing?: EasingName;
}

/**
 * Keyframed animation (timeline editor). Additive optional field, format
 * stays v1. When present it takes precedence over the preset `animation`
 * (the UI keeps the two mutually exclusive; scripts/agents may set both,
 * keyframes win). Before a track's first keyframe and after its last, the
 * nearest value holds; a finished finite animation holds its final pose
 * (unlike presets, which rest at identity). See core/animation.ts.
 */
export interface ObjectKeyframes {
  /** Milliseconds per iteration (50..60000). */
  durationMs: number;
  /** Milliseconds to wait after reveal before starting. Default 0. */
  delayMs?: number;
  /** Iteration count, or 'infinite' for ambient loops. Default 1. */
  repeat?: number | 'infinite';
  tracks: Partial<Record<KeyframeTrackName, Keyframe[]>>;
}

/**
 * When an object's script runs (Phase 6, Code Studio):
 * - manual: only from the Code Studio / inspector Run button
 * - click: clicked during presentation mode (instead of advancing)
 * - present-step: when its story step is revealed in presentation mode
 */
export type CodeTrigger = 'manual' | 'click' | 'present-step';

/**
 * Event-triggered animation (Phase 5 continuation). A trigger lives on a
 * source object and plays a one-off animation on itself or another object
 * on the SAME page when the event fires in presentation mode:
 * - click: source clicked (precedence: slider track > click code > portal > equation state > trigger >
 *   advance — see core/triggers.ts)
 * - hover: pointer enters the source (presentation only, never the editor)
 * - step-enter: source is revealed by a story step
 * - after-delay: delayMs after the source is revealed
 * `delayMs` (when set) also delays click/hover/step-enter playback.
 */
export type TriggerEvent = 'click' | 'hover' | 'step-enter' | 'after-delay';

export interface AnimationTriggerAction {
  type: 'animate';
  /** Target object id on the same page; absent = the source object itself. */
  targetId?: string;
  /**
   * Preset to play (default timing for that preset; ambient repeats are
   * capped so the override releases). When both `preset` and `keyframes`
   * are absent, the target's own motion replays (its keyframes if it has
   * them, else its preset) — the inspector's "use target's keyframes".
   */
  preset?: AnimationPreset;
  /** Explicit keyframed motion to play; wins over `preset` if both set. */
  keyframes?: ObjectKeyframes;
}

export interface AnimationTrigger {
  id: string;
  event: TriggerEvent;
  /** Milliseconds to wait before playing (0..60000). Default 0. */
  delayMs?: number;
  action: AnimationTriggerAction;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Object-specific properties. Unknown keys are preserved on round-trip. */
export interface ObjectProperties {
  /** Text / container title content. For notes: Markdown source. */
  text?: string;
  /**
   * For type === 'drawing': stroke points relative to the object's
   * bounding-box top-left (position), in workspace units at creation time.
   * Rendered via an SVG viewBox of the object size, so resizing scales it.
   */
  points?: Vec2[];
  /** For type === 'drawing': stroke color (CSS color). */
  stroke?: string;
  /** For type === 'drawing': stroke width in workspace units. */
  strokeWidth?: number;
  /** Fill/background color (CSS color). */
  fill?: string;
  /** Text color (CSS color). */
  color?: string;
  fontSize?: number;
  /** For type === 'shape'. */
  shape?: ShapeKind;
  /**
   * For type === 'image'. An `asset:<id>` reference to an uploaded image
   * (backend asset library, see core/assets.ts), an http(s) URL, a relative
   * path, or a data:image/ URL — never raw binary in the project file.
   */
  src?: string;
  /** For type === 'image': alt text (falls back to `text` when absent). */
  alt?: string;
  /** Entrance/ambient animation played when revealed in presentation. */
  animation?: ObjectAnimation;
  /**
   * Keyframed animation from the timeline editor. Takes precedence over
   * `animation` when both are present. See ObjectKeyframes.
   */
  keyframes?: ObjectKeyframes;
  /**
   * Static rotation in degrees (around the object's center), applied at
   * rest in editor/presentation/export. Keyframe rotation track values and
   * the spin preset add on top of it. Default 0.
   */
  rotation?: number;
  /**
   * JavaScript source attached to this object (Phase 6). DATA, never code
   * for the host: it only ever runs inside the sandboxed Code Studio iframe
   * (see core/code.ts + core/useCodeRunner.ts), never in the app context.
   * Capped at 50,000 chars on import.
   */
  code?: string;
  /** When `code` runs. Default 'manual'. */
  codeTrigger?: CodeTrigger;
  /**
   * Event-triggered animations (max 8). Additive optional field, format
   * stays v1. Targets must be objects on the same page; dangling targets
   * are pruned on import/delete. See core/triggers.ts.
   */
  triggers?: AnimationTrigger[];
  /**
   * For type === 'container': portal doorway into a nested page.
   * Double-clicking the container (editor) or clicking it (presentation)
   * navigates to that page. Must not point at the object's own page or an
   * ancestor page (navigation loops) — enforced on import and in the UI.
   * See core/pages.ts.
   */
  linkedPageId?: string;
  /**
   * For type === 'plugin' (Phase 7): identity of the plugin object type
   * this card came from. The host renders the card from data (icon/title/
   * text/colors) — plugins never supply DOM/HTML. If the plugin is
   * disabled or uninstalled the card remains readable, labeled with
   * pluginId. See core/plugins.ts.
   */
  pluginId?: string;
  pluginType?: string;
  pluginTitle?: string;
  pluginIcon?: string;
  /**
   * For type === 'structure': the whole diagram config. `text` mirrors
   * structure.title so layers/search/inspector have a plain label.
   * Double-clicking reopens the Customization builder to edit it.
   */
  structure?: StructureConfig;
  /**
   * Set on the representative object of an exploded structure: the exact
   * config + bounds to restore on implode. Additive; cleared when the
   * object is converted back. See ExplodedFrom / core/structureConvert.ts.
   */
  explodedFrom?: ExplodedFrom;
  /**
   * Authored Quiz Mode card (any object type may carry one). Validated /
   * capped on every entry path (import, code, Dommand, backend/MCP) —
   * see core/quiz.ts normalizeQuiz.
   */
  quiz?: QuizConfig;
  /**
   * For type === 'chart': the chart config. `text` mirrors chart.title.
   * Row values may be expressions over slider variables (live data).
   */
  chart?: ChartConfig;
  /**
   * For type === 'slider': the variable definition. `text` mirrors
   * slider.label. Bindings in text/structure labels/chart rows
   * reference it by slider.name — see core/liveData.ts.
   */
  slider?: SliderConfig;
  /**
   * For type === 'equation': the LaTeX states config. `text` is the
   * plain label. See EquationConfig / core/equation.ts.
   */
  equation?: EquationConfig;
  [key: string]: unknown;
}

export interface StudioObject {
  /** Stable unique id. Never reuse an id for a different object. */
  id: string;
  type: ObjectType;
  position: Vec2;
  size: Size;
  properties: ObjectProperties;
  /** Ids of nested child objects (containers). Reserved for nesting. */
  children: string[];
  /** Ids of connections touching this object (mirror of page.connections). */
  connections: string[];
  /**
   * Group this object belongs to (see Page.groups), or null/undefined when
   * ungrouped. Additive optional field: v1 files without it load as ungrouped.
   */
  groupId?: string | null;
  /** Hidden objects are not rendered/selectable on canvas. Default true. */
  visible?: boolean;
  /** Locked objects cannot be dragged, edited, or deleted. Default false. */
  locked?: boolean;
}

/** A named set of objects on a page that select/move/layer as one unit. */
export interface Group {
  id: string;
  name: string;
  /** Group-level visibility; hiding a group hides all members. Default true. */
  visible?: boolean;
  /** Group-level lock; locking a group locks all members. Default false. */
  locked?: boolean;
  /**
   * Present when this group was created by exploding a structure object:
   * the exact config + bounds implode restores. Additive optional field.
   */
  explodedFrom?: ExplodedFrom;
}

export interface Connection {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
}

/**
 * One beat of a page's story. During presentation, a step reveals its
 * objects (with their animations); objects in no step are visible from the
 * start. Additive optional page field: pages without steps present as a
 * single implicit step showing everything.
 */
export interface PresentationStep {
  id: string;
  title: string;
  /** Objects revealed when this step arrives. */
  objectIds: string[];
  /**
   * Optional stored camera: x/y are screen-space translate in px, zoom is
   * the scale. When absent, presentation auto-frames the revealed objects.
   */
  camera?: { x: number; y: number; zoom: number };
  /** Speaker note shown subtly during presentation. */
  note?: string;
}

/** Page background pattern (see core/pageFeatures.ts). */
export type PageBackgroundPattern = 'dots' | 'grid' | 'lines' | 'vertical-lines' | 'none';

/**
 * Designed page background. Additive optional field: absent = the classic
 * studio look (dark #10121d + dots in the editor, slightly darker stage in
 * presentation), so older v1 files render exactly as before.
 * - `color` is the base fill (also the fallback under a gradient).
 * - `pattern` overlays dots/grid/lines (horizontal) / vertical-lines; when a background object is present
 *   but `pattern` is omitted on import it defaults to 'none' (an explicit
 *   background means "plain unless a pattern is asked for").
 * - `gradient` (from → to at `angle` degrees, CSS convention: 0 = to top,
 *   90 = to right) replaces the flat fill; the pattern draws over it.
 */
export interface PageBackground {
  color: string;
  pattern: PageBackgroundPattern;
  patternColor?: string;
  gradient?: { from: string; to: string; angle: number };
}

/**
 * A sidebar folder for pages (project.pageGroups). Orthogonal to nesting
 * (parentPageId): a page has at most one group AND at most one parent, and
 * neither implies the other. Groups are organizational only — presentation
 * and search order stay the depth-first page order. See README.
 */
export interface PageGroup {
  id: string;
  name: string;
  /** Color dot in the sidebar header (CSS color). */
  color?: string;
  /** Sidebar section collapsed. Default false. */
  collapsed?: boolean;
}

/** Canvas pages hold objects; document pages hold Markdown (a note page). */
export type PageKind = 'canvas' | 'document';

export interface Page {
  id: string;
  name: string;
  /**
   * Nested workspaces: id of the parent page, or absent/null for a
   * top-level page. Pages form a tree (max depth 8, no cycles — see
   * core/pages.ts). Additive optional field: older v1 files are flat.
   */
  parentPageId?: string | null;
  /**
   * Sidebar folder this page belongs to (project.pageGroups), or
   * absent/null when ungrouped. Orthogonal to parentPageId nesting.
   * Dangling ids are pruned on import. Additive optional field.
   */
  groupId?: string | null;
  /** Designed background; absent = classic studio look. Additive. */
  background?: PageBackground;
  /**
   * 'canvas' (default/absent) holds objects; 'document' is a Markdown note
   * page whose content is `markdown` and whose objects/connections/steps
   * stay empty. Kind is chosen at creation; there is no conversion.
   */
  kind?: PageKind;
  /** Markdown source for kind === 'document' (capped at 200,000 chars). */
  markdown?: string;
  objects: StudioObject[];
  connections: Connection[];
  /** Groups on this page. Members reference a group via StudioObject.groupId. */
  groups: Group[];
  /** Story steps for presentation mode. May be absent in older v1 files. */
  steps?: PresentationStep[];
}

export interface Project {
  format: typeof PROJECT_FORMAT;
  /** Project format version, for future migrations. */
  version: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  pages: Page[];
  /**
   * Sidebar page folders (see PageGroup). Additive optional field: absent
   * in older v1 files = no folders, flat page list as before.
   */
  pageGroups?: PageGroup[];
  activePageId: string;
  /**
   * Project-level JavaScript (Phase 6), run on demand from the Code Studio
   * with the full `studio` API. Same rules as object code: data only, runs
   * exclusively in the sandboxed iframe. Capped at 50,000 chars on import.
   */
  code?: string;
}
