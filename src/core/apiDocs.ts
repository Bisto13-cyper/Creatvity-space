/**
 * Studio/plugin API metadata — single source of truth for editor
 * autocomplete + hover docs (components/apiCompletion.ts).
 *
 * Pure data + pure text analysis, no DOM and no CodeMirror imports, so it
 * is Node-testable and stays inside the lazy editor chunk (only CmEditor
 * imports it). Keep in sync with the sandbox bootstraps in core/code.ts
 * (`studio`) and core/plugins.ts (`plugin` + gated `studio`) and with
 * AGENT.md — tests assert every implemented method is documented here.
 */

export type ApiMode = 'studio' | 'plugin';

export interface ApiMember {
  name: string;
  kind: 'method' | 'property' | 'namespace';
  /** Short signature shown next to the completion label. */
  detail: string;
  /** One-paragraph documentation shown in the info pane / hover. */
  info: string;
  example?: string;
  /** Snippet template (CM snippet syntax) inserted instead of the name. */
  snippet?: string;
  children?: ApiMember[];
}

const m = (
  name: string,
  detail: string,
  info: string,
  extra: Partial<ApiMember> = {},
): ApiMember => ({ name, kind: 'method', detail, info, ...extra });
const prop = (name: string, detail: string, info: string): ApiMember => ({
  name,
  kind: 'property',
  detail,
  info,
});
const ns = (name: string, detail: string, info: string, children: ApiMember[]): ApiMember => ({
  name,
  kind: 'namespace',
  detail,
  info,
  children,
});

/* ---------------- studio API (core/code.ts bootstrap) ---------------- */

export const STUDIO_API: ApiMember = ns(
  'studio',
  'studio API v1',
  'The only channel from a sandboxed script to the project. Every call is validated and capped host-side; mutations commit as one undo step only if the script finishes without error. Top-level await works.',
  [
    prop('version', '1', 'Studio API version (currently 1).'),
    prop(
      'self',
      'ObjectSnapshot | null',
      'Snapshot of the object this script is attached to, or null for project scripts. Snapshots expose hasCode/codeTrigger, never code source.',
    ),
    m('log', '(...args) → void', 'Write to the Code Studio console. console.log is routed here too.', {
      example: "studio.log('objects:', objects.length);",
      snippet: "log(${})",
    }),
    m('warn', '(...args) → void', 'Write a warning to the Code Studio console.', {
      snippet: 'warn(${})',
    }),
    m('error', '(...args) → void', 'Write an error line to the Code Studio console (does not throw).', {
      snippet: 'error(${})',
    }),
    m('sleep', '(ms) → Promise<void>', 'Wait between steps of a script. Capped at 2000 ms; the whole run has a 2 s budget.', {
      example: 'await studio.sleep(300);',
      snippet: 'sleep(${1:300})',
    }),
    ns('objects', 'objects API', 'Read and mutate objects on any page. Locked objects refuse updates/removal.', [
      m(
        'list',
        '(opts?) → Promise<ObjectSnapshot[]>',
        'Snapshots of objects: current page by default, { pageId } for one page, { all: true } for the whole project. A page-id string also works.',
        { example: 'const objects = await studio.objects.list({ all: true });', snippet: 'list(${})' },
      ),
      m('get', '(id) → Promise<ObjectSnapshot | null>', 'One object snapshot by id, or null if it does not exist.', {
        snippet: 'get(${})',
      }),
      m(
        'create',
        '(spec) → Promise<ObjectSnapshot>',
        'Create an object. spec.type is required (text/shape/note/image/container/drawing/structure/chart/slider/equation); x/y/width/height/text/fill/color/fontSize/shape/src/stroke/strokeWidth/points/visible/locked/animation/keyframes/rotation/triggers/structure/chart/slider/equation/quiz/pageId optional. Snapshots expose chart/slider/equation configs. Returns the new snapshot (use .id).',
        {
          example: "const box = await studio.objects.create({ type: 'shape', text: 'Hi', x: 120, y: 120 });",
          snippet: "create({\n  type: '${1:shape}',\n  text: '${2:Text}',\n  x: ${3:120}, y: ${4:120},\n})",
        },
      ),
      m(
        'update',
        '(id, patch) → Promise<ObjectSnapshot>',
        'Patch an object (same fields as create minus type/pageId). id, type, code and codeTrigger are read-only; animation: null / keyframes: null / triggers: null / quiz: null remove them.',
        { example: "await studio.objects.update(box.id, { fill: '#0ea47a' });", snippet: 'update(${1:id}, {\n  ${}\n})' },
      ),
      m('remove', '(id) → Promise<{removed}>', 'Delete an object; its connections, story-step entries and singleton groups are pruned.', {
        snippet: 'remove(${})',
      }),
    ]),
    ns('page', 'current page', 'The page the script is running on.', [
      m(
        'current',
        '() → Promise<PageSnapshot>',
        'Snapshot of the current page: {id, name, parentPageId, path, depth, objectCount, connectionCount, stepCount, kind, groupId, groupName, background?, markdown?}. kind is canvas|document; document (note) pages expose read-only markdown (capped).',
        { snippet: 'current()' },
      ),
    ]),
    ns('pages', 'pages API', 'List and rename pages (nested pages included, depth-first order).', [
      m('list', '() → Promise<PageSnapshot[]>', 'All pages with breadcrumb path and depth (top level = 1), plus kind (canvas|document), sidebar groupId/groupName, background, and capped read-only markdown for note pages.', {
        snippet: 'list()',
      }),
      m('rename', '(pageId, name) → Promise<PageSnapshot>', 'Rename a page (max 120 chars, must not be empty).', {
        snippet: 'rename(${1:pageId}, ${2:name})',
      }),
    ]),
    m('selection', '() → Promise<string[]>', 'Ids of the objects selected in the editor when the script ran.', {
      snippet: 'selection()',
    }),
    m(
      'animate',
      '(id, preset | keyframes, opts?) → Promise<void>',
      "Play a one-off animation: a preset name ('fade-in' | 'slide-in' | 'pop' | 'pulse' | 'float' | 'spin' | 'draw-on') or a keyframes object {durationMs, tracks: {opacity|x|y|scale|rotation: [{t: 0..1, value, easing?}]}}. opts: {delayMs, durationMs, easing, repeat, direction}; repeat 'infinite' is capped to 3.",
      {
        example: "await studio.animate(box.id, { durationMs: 900, tracks: { y: [{ t: 0, value: 0 }, { t: 0.5, value: -40 }, { t: 1, value: 0 }] } });",
        snippet: "animate(${1:id}, '${2:pulse}'${3})",
      },
    ),
  ],
);

/* ---------------- plugin API (core/plugins.ts bootstrap) ---------------- */

export const PLUGIN_API: ApiMember = ns(
  'plugin',
  'plugin API v1',
  'Plugin entry code registers tools/object types at top level; handlers then use the permission-gated studio API. Execution is stateless — persist state in plugin.storage, not variables.',
  [
    prop('id', 'string', 'This plugin’s manifest id.'),
    prop('version', '1', 'Plugin API version (currently 1).'),
    m('log', '(...args) → void', 'Write to the plugin console. console.log is routed here too.', { snippet: 'log(${})' }),
    m('warn', '(...args) → void', 'Write a warning to the plugin console.', { snippet: 'warn(${})' }),
    m('error', '(...args) → void', 'Write an error line to the plugin console (does not throw).', { snippet: 'error(${})' }),
    m(
      'registerTool',
      '({id, title, icon, run}) → void',
      'Register a palette tool. run(ctx) receives {toolId, selection, pageId} and may use the gated studio API. Top-level registration only — data APIs are refused while registering.',
      {
        snippet:
          "registerTool({\n  id: '${1:go}', title: '${2:Go}', icon: '${3:▶}',\n  async run(ctx) {\n    ${}\n  },\n})",
      },
    ),
    m(
      'registerObjectType',
      '({id, title, icon, defaults}) → void',
      'Register a custom object type, rendered host-side as a data card. Create instances with studio.objects.create({ type: \'plugin\', pluginType: id, … }) — only your own types.',
      {
        snippet:
          "registerObjectType({\n  id: '${1:card}', title: '${2:Card}', icon: '${3:🃏}',\n  defaults: { text: '${4:Card}', fill: '#2a2e45', color: '#f4f4f8', width: 220, height: 150, fontSize: 16 },\n})",
      },
    ),
    m('onTool', '(handler) → void', 'Fallback handler for tools registered without their own run function.', {
      snippet: 'onTool(async (ctx) => {\n  ${}\n})',
    }),
    ns('storage', 'key-value storage', 'Host-held per-plugin storage (needs the storage permission). JSON values only, ~64 KB / 100 keys total.', [
      m('get', '(key) → Promise<value | null>', 'Read a stored JSON value, or null.', { snippet: 'get(${})' }),
      m('set', '(key, value) → Promise<void>', 'Store a JSON value (no functions/cycles).', { snippet: 'set(${1:key}, ${2:value})' }),
      m('remove', '(key) → Promise<void>', 'Delete a stored key.', { snippet: 'remove(${})' }),
    ]),
  ],
);

export function apiRoots(mode: ApiMode): ApiMember[] {
  return mode === 'plugin' ? [PLUGIN_API, STUDIO_API] : [STUDIO_API];
}

/** Resolve a dotted path like ['studio','objects','create'] to its member. */
export function lookupApiPath(path: string[], mode: ApiMode): ApiMember | null {
  let level: ApiMember[] = apiRoots(mode);
  let found: ApiMember | null = null;
  for (const segment of path) {
    found = level.find((member) => member.name === segment) ?? null;
    if (!found) return null;
    level = found.children ?? [];
  }
  return found;
}

/* ---------------- enum values ---------------- */

export interface EnumValue {
  value: string;
  detail: string;
}

export const OBJECT_TYPE_VALUES: EnumValue[] = [
  { value: 'text', detail: 'Plain text label' },
  { value: 'shape', detail: 'Rectangle/circle block with a label' },
  { value: 'note', detail: 'Markdown note card' },
  { value: 'image', detail: 'Image by URL (src)' },
  { value: 'container', detail: 'Frame / portal doorway to a nested page' },
  { value: 'drawing', detail: 'Freehand stroke (points, stroke, strokeWidth)' },
  { value: 'structure', detail: '🎨 Whole diagram as one object (structure config: cycle/flow/pyramid/radial/nested/comparison/toggles/…)' },
  { value: 'chart', detail: '📊 Data chart (chart config: bar/line/pie rows, expressions over slider variables)' },
  { value: 'slider', detail: '🎚️ Slider variable (slider config: name/value/min/max/step; bindings use {{name}})' },
  { value: 'equation', detail: '∑ Math equation (equation config: LaTeX states, step transform in presentation)' },
];
export const PLUGIN_OBJECT_TYPE_VALUE: EnumValue = {
  value: 'plugin',
  detail: 'Your registered custom type (pluginType required; plugins only)',
};
export const SHAPE_VALUES: EnumValue[] = [
  { value: 'rect', detail: 'Rectangle' },
  { value: 'circle', detail: 'Circle / ellipse' },
];
export const ANIMATION_PRESET_VALUES: EnumValue[] = [
  { value: 'fade-in', detail: 'Fade in on reveal' },
  { value: 'slide-in', detail: 'Slide in (direction option)' },
  { value: 'pop', detail: 'Scale pop on reveal' },
  { value: 'pulse', detail: 'Ambient scale pulse' },
  { value: 'float', detail: 'Ambient gentle float' },
  { value: 'spin', detail: 'Ambient rotation' },
  { value: 'draw-on', detail: 'Stroke draws itself (drawings; fades otherwise)' },
];
export const EASING_VALUES: EnumValue[] = ['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'bounce'].map(
  (value) => ({ value, detail: 'Animation easing' }),
);
export const DIRECTION_VALUES: EnumValue[] = ['left', 'right', 'up', 'down'].map((value) => ({
  value,
  detail: 'Slide-in origin side',
}));
export const TRIGGER_EVENT_VALUES: EnumValue[] = [
  { value: 'click', detail: 'Clicked during presentation (instead of advancing)' },
  { value: 'hover', detail: 'Pointer enters it during presentation' },
  { value: 'step-enter', detail: 'Revealed by a story step' },
  { value: 'after-delay', detail: 'delayMs after it is revealed' },
];
export const QUIZ_KIND_VALUES: EnumValue[] = [
  { value: 'flashcard', detail: 'Recall, then flip to reveal the answer' },
  { value: 'choice', detail: 'Multiple choice (2-6 choices, answer among them)' },
  { value: 'fill-blank', detail: 'Type the missing word (lenient matching)' },
];
export const CODE_TRIGGER_VALUES: EnumValue[] = [
  { value: 'manual', detail: 'Run button only (default)' },
  { value: 'click', detail: 'Clicked during presentation' },
  { value: 'present-step', detail: 'When its story step is revealed' },
];

export type EnumName =
  | 'objectType'
  | 'shape'
  | 'animationPreset'
  | 'easing'
  | 'direction'
  | 'codeTrigger'
  | 'triggerEvent'
  | 'quizKind';

export function enumValues(name: EnumName, mode: ApiMode): EnumValue[] {
  switch (name) {
    case 'objectType':
      return mode === 'plugin' ? [...OBJECT_TYPE_VALUES, PLUGIN_OBJECT_TYPE_VALUE] : OBJECT_TYPE_VALUES;
    case 'shape':
      return SHAPE_VALUES;
    case 'animationPreset':
      return ANIMATION_PRESET_VALUES;
    case 'easing':
      return EASING_VALUES;
    case 'direction':
      return DIRECTION_VALUES;
    case 'codeTrigger':
      return CODE_TRIGGER_VALUES;
    case 'triggerEvent':
      return TRIGGER_EVENT_VALUES;
    case 'quizKind':
      return QUIZ_KIND_VALUES;
  }
}

/* ---------------- object-literal property docs ---------------- */

export interface PropDoc {
  name: string;
  detail: string;
  info: string;
  /** Snippet inserted for `name: value` (CM snippet syntax). */
  snippet: string;
  /** Object types this property is meaningful for (undefined = all). */
  forTypes?: string[];
}

const p = (name: string, detail: string, info: string, snippet: string, forTypes?: string[]): PropDoc => ({
  name,
  detail,
  info,
  snippet,
  ...(forTypes ? { forTypes } : {}),
});

/** Properties accepted by studio.objects.create (type/pageId/pluginType + patch). */
export const CREATE_PROPS: PropDoc[] = [
  p('type', "'text' | 'shape' | …", 'Object type (required). Plugin objects are plugins-only.', "type: '${1:shape}'"),
  p('pluginType', 'string', 'Your registered object-type id (required for type: \'plugin\').', "pluginType: '${}'", ['plugin']),
  p('pageId', 'string', 'Page to create on (default: current page).', 'pageId: ${}'),
  p('text', 'string', 'Label / note markdown (max 5000 chars).', "text: '${}'"),
  p('x', 'number', 'Left position in world units (clamped to ±100000).', 'x: ${1:120}'),
  p('y', 'number', 'Top position in world units (clamped to ±100000).', 'y: ${1:120}'),
  p('width', 'number', 'Width in world units (24–10000).', 'width: ${1:200}'),
  p('height', 'number', 'Height in world units (24–10000).', 'height: ${1:120}'),
  p('fill', 'CSS color', 'Background fill, e.g. \'#4f6df5\'.', "fill: '${1:#4f6df5}'", ['shape', 'note', 'container', 'plugin']),
  p('color', 'CSS color', 'Text color, e.g. \'#ffffff\'.', "color: '${1:#ffffff}'"),
  p('fontSize', 'number', 'Font size (6–200).', 'fontSize: ${1:18}'),
  p('shape', "'rect' | 'circle'", 'Shape kind for type: \'shape\'.', "shape: '${1:rect}'", ['shape']),
  p('src', 'string', 'Image source: asset:<id> (uploaded image, see 🖼 Assets), http(s) URL, relative path, or data:image/.', "src: '${}'", ['image']),
  p('alt', 'string', 'Image alt text for accessibility/export placeholders.', "alt: '${}'", ['image']),
  p('stroke', 'CSS color', 'Drawing stroke color.', "stroke: '${1:#ffb020}'", ['drawing']),
  p('strokeWidth', 'number', 'Drawing stroke width (0.5–40).', 'strokeWidth: ${1:3}', ['drawing']),
  p('points', '{x, y}[]', 'Drawing stroke points, relative to the bounding box (max 2000).', 'points: [${}]', ['drawing']),
  p('position', '{x, y}', 'Position as an object (alternative to x/y).', 'position: { x: ${1:120}, y: ${2:120} }'),
  p('size', '{width, height}', 'Size as an object (alternative to width/height).', 'size: { width: ${1:200}, height: ${2:120} }'),
  p('visible', 'boolean', 'Whether the object is rendered.', 'visible: ${1:true}'),
  p('locked', 'boolean', 'Locked objects refuse script updates/removal.', 'locked: ${1:true}'),
  p(
    'animation',
    'preset | object',
    'Entrance/ambient animation: a preset name or {preset, delayMs, durationMs, easing, repeat, direction}.',
    "animation: '${1:fade-in}'",
  ),
  p(
    'keyframes',
    'object',
    'Keyframed timeline animation (overrides animation): {durationMs, delayMs?, repeat?, tracks: {opacity|x|y|scale|rotation: [{t: 0..1, value, easing?}]}}. x/y are world-unit offsets, scale a multiplier, rotation degrees added to rotation.',
    'keyframes: {\n  durationMs: ${1:1200},\n  tracks: { y: [{ t: 0, value: 0 }, { t: 0.5, value: -40 }, { t: 1, value: 0 }] },\n}',
  ),
  p(
    'structure',
    'StructureConfig',
    "Diagram config for type: 'structure' — {kind: 'cycle'|'flow'|'pyramid'|'radial'|'nested'|'comparison'|'toggles'|'timeline'|'funnel'|'matrix'|'kanban'|'venn'|'staircase', title, items: [{label, description?, color?, icon?, children?, contentType?, content?, pageId?, steps?}], options?, reveal?: {mode: 'all'|'stagger'|'click-steps', staggerMs?, effect?: 'fade'|'pop'|'slide'|'draw', order?}}. Validated + capped like the 🎨 Customization builder.",
    "structure: {\n  kind: '${1:cycle}', title: '${2:Cycle}',\n  items: [{ label: '${3:Plan}' }, { label: '${4:Build}' }, { label: '${5:Learn}' }],\n}",
    ['structure'],
  ),
  p('rotation', 'number', 'Static rotation in degrees around the center (keyframe rotation adds on top).', 'rotation: ${1:0}'),
  p(
    'triggers',
    'AnimationTrigger[]',
    "Event-triggered animations (max 8): [{id?, event: 'click'|'hover'|'step-enter'|'after-delay', delayMs?, action: {type: 'animate', targetId?, preset?, keyframes?}}]. targetId is a same-page object (absent = itself); omit preset+keyframes to replay the target's own motion. Fires in presentation; click precedence slider track > code > portal > equation state > trigger > advance.",
    "triggers: [{\n  event: '${1:click}',\n  action: { type: 'animate', preset: '${2:pulse}' },\n}]",
  ),
  p(
    'chart',
    'ChartConfig',
    "Chart config for type: 'chart' — {kind: 'bar'|'line'|'pie', title (≤120), rows: [{label (≤80), value, valueExpr?, color?}] (1-50 rows), xLabel?, yLabel?, showValues?}. valueExpr is a safe arithmetic expression over slider variables (e.g. 'users * 0.4'; + - * / %, parentheses, min/max/round/floor/ceil/abs); value is its fallback. Text objects bind the same variables with {{name}} / {{expr}}.",
    "chart: {\n  kind: '${1:bar}', title: '${2:Chart}',\n  rows: [{ label: '${3:A}', value: ${4:10} }, { label: '${5:B}', value: 0, valueExpr: '${6:users * 0.4}' }],\n}",
    ['chart'],
  ),
  p(
    'slider',
    'SliderConfig',
    "Slider variable config for type: 'slider' — {name (/^[A-Za-z_][A-Za-z0-9_]{0,31}$/, not min/max/round/floor/ceil/abs), label (≤80), value, min, max, step (>0), unit?}. Sliders define project-wide variables; duplicate names: the first slider wins. Dragging in presentation updates bound text/charts live and never advances the story.",
    "slider: {\n  name: '${1:users}', label: '${2:Users}', value: ${3:120}, min: 0, max: ${4:500}, step: ${5:10},\n}",
    ['slider'],
  ),
  p(
    'equation',
    'EquationConfig',
    "Equation config for type: 'equation' — {states: [latex, ...] (1-12 states, each ≤1000 chars), stateIndex?, display?, color?, fontSize? (8-96), align?: 'left'|'center'|'right'}. States form a derivation: presenting, clicking the equation advances one state before the story. \\highlight{...} accents a term; changed terms accent automatically; {{name}} slider bindings substitute before rendering. Blocked: \\href/\\includegraphics/\\html*/macro definitions.",
    "equation: {\n  states: ['${1:ax^2 + bx + c = 0}', 'x = \\\\frac{-b \\\\pm \\\\sqrt{b^2 - 4ac}}{2a}'],\n}",
    ['equation'],
  ),
  p(
    'quiz',
    'QuizConfig',
    "Authored Quiz Mode card (any object type): {question (≤500), kind: 'flashcard'|'choice'|'fill-blank', answer (≤500; fill-blank alternatives separated by | or /), choices? (choice kind only: 2-6 options ≤200, answer must be one of them), hint? (≤500), explanation? (≤2000)}. Validated + capped like the 🎓 Quiz authoring UI.",
    "quiz: {\n  question: '${1:Question?}', kind: '${2:flashcard}', answer: '${3:Answer}',\n}",
  ),
];

/** Properties accepted by studio.objects.update (create minus type/pageId/pluginType). */
export const UPDATE_PROPS: PropDoc[] = CREATE_PROPS.filter(
  (propDoc) => !['type', 'pageId', 'pluginType'].includes(propDoc.name),
).map((propDoc) =>
  propDoc.name === 'animation' || propDoc.name === 'keyframes' || propDoc.name === 'triggers' || propDoc.name === 'quiz'
    ? { ...propDoc, info: `${propDoc.info} Pass null to remove it.` }
    : propDoc,
);

export const LIST_OPTION_PROPS: PropDoc[] = [
  p('pageId', 'string', 'List objects on this page instead of the current one.', 'pageId: ${}'),
  p('all', 'boolean', 'List objects across every page.', 'all: ${1:true}'),
];

export const ANIMATE_OPTION_PROPS: PropDoc[] = [
  p('delayMs', 'number', 'Delay before the animation starts.', 'delayMs: ${1:0}'),
  p('durationMs', 'number', 'Milliseconds per iteration.', 'durationMs: ${1:800}'),
  p('easing', 'EasingName', 'linear | ease | ease-in | ease-out | ease-in-out | bounce.', "easing: '${1:ease}'"),
  p('repeat', "number | 'infinite'", "Iteration count ('infinite' is capped to 3 for script runs).", 'repeat: ${1:1}'),
  p('direction', "'left'|'right'|'up'|'down'", "Slide-in origin side (preset 'slide-in' only).", "direction: '${1:left}'"),
];

export const ANIMATION_OBJECT_PROPS: PropDoc[] = [
  p('preset', 'AnimationPreset', 'fade-in | slide-in | pop | pulse | float | spin | draw-on.', "preset: '${1:fade-in}'"),
  ...ANIMATE_OPTION_PROPS,
];

export const REGISTER_TOOL_PROPS: PropDoc[] = [
  p('id', 'string', 'Tool id (kebab-case, unique in this plugin).', "id: '${}'"),
  p('title', 'string', 'Palette button label.', "title: '${}'"),
  p('icon', 'string', 'Palette button icon (emoji or short text).', "icon: '${1:▶}'"),
  p('run', '(ctx) → Promise<void>', 'Handler; ctx is {toolId, selection, pageId}. May use the gated studio API.', 'async run(ctx) {\n  ${}\n}'),
];

export const REGISTER_TYPE_PROPS: PropDoc[] = [
  p('id', 'string', 'Object-type id (unique in this plugin).', "id: '${}'"),
  p('title', 'string', 'Card title shown on canvas and in the palette.', "title: '${}'"),
  p('icon', 'string', 'Card icon (emoji or short text).', "icon: '${1:🃏}'"),
  p('defaults', 'object', 'Default text/fill/color/width/height/fontSize for new cards.', 'defaults: {\n  text: \'${1:Card}\', fill: \'#2a2e45\', color: \'#f4f4f8\',\n  width: 220, height: 150, fontSize: 16,\n}'),
];

export const TYPE_DEFAULT_PROPS: PropDoc[] = [
  p('text', 'string', 'Default card text.', "text: '${}'"),
  p('fill', 'CSS color', 'Default card fill.', "fill: '${1:#2a2e45}'"),
  p('color', 'CSS color', 'Default text color.', "color: '${1:#f4f4f8}'"),
  p('width', 'number', 'Default width.', 'width: ${1:220}'),
  p('height', 'number', 'Default height.', 'height: ${1:150}'),
  p('fontSize', 'number', 'Default font size.', 'fontSize: ${1:16}'),
];

export const POSITION_PROPS: PropDoc[] = [
  p('x', 'number', 'Left position in world units.', 'x: ${1:120}'),
  p('y', 'number', 'Top position in world units.', 'y: ${1:120}'),
];
export const SIZE_PROPS: PropDoc[] = [
  p('width', 'number', 'Width in world units.', 'width: ${1:200}'),
  p('height', 'number', 'Height in world units.', 'height: ${1:120}'),
];

/* ---------------- snippets (root context) ---------------- */

export interface ApiSnippet {
  /** Trigger label typed by the user. */
  label: string;
  detail: string;
  info: string;
  template: string;
  modes: ApiMode[];
}

export const API_SNIPPETS: ApiSnippet[] = [
  {
    label: 'createShape',
    detail: 'snippet · shape block',
    info: 'Create a labeled shape block and keep its snapshot.',
    template:
      "const ${1:box} = await studio.objects.create({\n  type: 'shape', text: '${2:Label}', fill: '${3:#4f6df5}',\n  color: '#ffffff', x: ${4:120}, y: ${5:120}, width: 200, height: 110,\n});",
    modes: ['studio', 'plugin'],
  },
  {
    label: 'createText',
    detail: 'snippet · text label',
    info: 'Create a text label.',
    template:
      "await studio.objects.create({\n  type: 'text', text: '${1:Title}', fontSize: ${2:28},\n  color: '#f4f4f8', x: ${3:120}, y: ${4:80},\n});",
    modes: ['studio', 'plugin'],
  },
  {
    label: 'createNote',
    detail: 'snippet · markdown note',
    info: 'Create a markdown note card.',
    template:
      "await studio.objects.create({\n  type: 'note', text: '## ${1:Note}\\n${2:Details}',\n  x: ${3:120}, y: ${4:160}, width: 240, height: 160,\n});",
    modes: ['studio', 'plugin'],
  },
  {
    label: 'forObjects',
    detail: 'snippet · loop over objects',
    info: 'List the current page’s objects and loop over them.',
    template:
      "const objects = await studio.objects.list();\nfor (const object of objects) {\n  ${}\n}",
    modes: ['studio', 'plugin'],
  },
  {
    label: 'createRow',
    detail: 'snippet · row of blocks',
    info: 'Create a row of labeled blocks in a loop.',
    template:
      "const labels = ['${1:One}', '${2:Two}', '${3:Three}'];\nfor (let i = 0; i < labels.length; i++) {\n  await studio.objects.create({\n    type: 'shape', text: labels[i], fill: '#4f6df5', color: '#ffffff',\n    x: 120 + i * 240, y: ${4:160}, width: 200, height: 110,\n  });\n}",
    modes: ['studio', 'plugin'],
  },
  {
    label: 'animateSelection',
    detail: 'snippet · pulse selection',
    info: 'Pulse every selected object.',
    template:
      "for (const id of await studio.selection()) {\n  await studio.animate(id, '${1:pulse}', { durationMs: 800, repeat: 2 });\n}",
    modes: ['studio', 'plugin'],
  },
  {
    label: 'registerTool',
    detail: 'snippet · plugin tool',
    info: 'Register a palette tool with an async handler.',
    template:
      "plugin.registerTool({\n  id: '${1:go}', title: '${2:Go}', icon: '${3:▶}',\n  async run(ctx) {\n    ${}\n  },\n});",
    modes: ['plugin'],
  },
];

/* ---------------- completion context analysis (pure) ---------------- */

export type LiteralKind =
  | 'create'
  | 'update'
  | 'list-options'
  | 'animate-options'
  | 'animation-object'
  | 'register-tool'
  | 'register-type'
  | 'type-defaults'
  | 'position-object'
  | 'size-object';

export type CompletionContext =
  | { kind: 'member'; path: string[]; prefix: string }
  | { kind: 'root'; prefix: string }
  | {
      kind: 'literal';
      literal: LiteralKind;
      prefix: string;
      existingKeys: string[];
      /** type: '…' value already present in a create literal, if any. */
      typeValue?: string;
    }
  | { kind: 'enum'; enumName: EnumName; prefix: string };

export function literalProps(literal: LiteralKind): PropDoc[] {
  switch (literal) {
    case 'create':
      return CREATE_PROPS;
    case 'update':
      return UPDATE_PROPS;
    case 'list-options':
      return LIST_OPTION_PROPS;
    case 'animate-options':
      return ANIMATE_OPTION_PROPS;
    case 'animation-object':
      return ANIMATION_OBJECT_PROPS;
    case 'register-tool':
      return REGISTER_TOOL_PROPS;
    case 'register-type':
      return REGISTER_TYPE_PROPS;
    case 'type-defaults':
      return TYPE_DEFAULT_PROPS;
    case 'position-object':
      return POSITION_PROPS;
    case 'size-object':
      return SIZE_PROPS;
  }
}

/** Blank out strings/comments (keeping length) so brace scanning is safe. */
function maskStringsAndComments(text: string): { masked: string; inString: boolean; inComment: boolean } {
  const chars = text.split('');
  let i = 0;
  let state: 'code' | 'single' | 'double' | 'template' | 'line-comment' | 'block-comment' = 'code';
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (state === 'code') {
      if (c === "'") state = 'single';
      else if (c === '"') state = 'double';
      else if (c === '`') state = 'template';
      else if (c === '/' && next === '/') state = 'line-comment';
      else if (c === '/' && next === '*') state = 'block-comment';
      else {
        i++;
        continue;
      }
      chars[i] = ' ';
      i++;
    } else if (state === 'line-comment') {
      if (c === '\n') state = 'code';
      else chars[i] = ' ';
      i++;
    } else if (state === 'block-comment') {
      if (c === '*' && next === '/') {
        chars[i] = chars[i + 1] = ' ';
        i += 2;
        state = 'code';
      } else {
        if (c !== '\n') chars[i] = ' ';
        i++;
      }
    } else {
      const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';
      if (c === '\\') {
        chars[i] = ' ';
        if (i + 1 < text.length && text[i + 1] !== '\n') chars[i + 1] = ' ';
        i += 2;
      } else if (c === quote) {
        chars[i] = ' ';
        i++;
        state = 'code';
      } else if (c === '\n' && state !== 'template') {
        state = 'code'; // unterminated string ends at the newline
        i++;
      } else {
        if (c !== '\n') chars[i] = ' ';
        i++;
      }
    }
  }
  return {
    masked: chars.join(''),
    inString: state === 'single' || state === 'double' || state === 'template',
    inComment: state === 'line-comment' || state === 'block-comment',
  };
}

const ENUM_KEY_TO_NAME: Record<string, EnumName> = {
  type: 'objectType',
  shape: 'shape',
  preset: 'animationPreset',
  easing: 'easing',
  direction: 'direction',
  codeTrigger: 'codeTrigger',
  animation: 'animationPreset',
  event: 'triggerEvent',
};

/**
 * Decide what to complete given the document text before the cursor.
 * Returns null when nothing API-specific applies (the editor then shows
 * no popup, except on explicit Ctrl+Space root completion).
 */
export function analyzeCompletionContext(
  before: string,
  mode: ApiMode,
  explicit = false,
): CompletionContext | null {
  const { masked, inString, inComment } = maskStringsAndComments(before);
  if (inComment) return null;

  if (inString) {
    // Enum string values: type: 'sh…', animate(id, 'pu…'), codeTrigger: '…
    const keyMatch = before.match(
      /(?:^|[^\w$])(type|shape|preset|easing|direction|codeTrigger|animation|event)\s*:\s*(['"`])([^'"`]*)$/,
    );
    if (keyMatch) {
      return { kind: 'enum', enumName: ENUM_KEY_TO_NAME[keyMatch[1]], prefix: keyMatch[3] };
    }
    const animateMatch = before.match(
      /(?:^|[^\w$.])studio\s*\.\s*animate\s*\((?:[^()]|\([^()]*\))*,?\s*(['"`])([^'"`]*)$/,
    );
    // Only the second argument is the preset: require exactly one comma at
    // the top level of the call so far.
    if (animateMatch) {
      const callStart = before.lastIndexOf('animate');
      const argsSoFar = before.slice(callStart);
      const commas = (maskStringsAndComments(argsSoFar).masked.match(/,/g) ?? []).length;
      if (commas === 1) {
        return { kind: 'enum', enumName: 'animationPreset', prefix: animateMatch[2] };
      }
    }
    return null;
  }

  // Member access: studio. / studio.objects.cr / plugin.storage.
  const memberMatch = masked.match(
    /(?:^|[^\w$.])(studio|plugin)((?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\.\s*([A-Za-z_$][\w$]*)?$/,
  );
  if (memberMatch) {
    const root = memberMatch[1];
    if (root === 'plugin' && mode !== 'plugin') return null;
    const path = [
      root,
      ...memberMatch[2]
        .split('.')
        .map((s) => s.trim())
        .filter(Boolean),
    ];
    const parent = lookupApiPath(path, mode);
    if (parent?.children?.length) {
      return { kind: 'member', path, prefix: memberMatch[3] ?? '' };
    }
    return null;
  }

  // Object-literal property position inside a known API call.
  const literal = analyzeLiteralContext(before, masked, mode);
  if (literal) return literal;

  // Root identifiers: studio / plugin / snippet triggers. While typing we
  // only offer these when the prefix could still match one, so the popup
  // doesn't chase every variable name; Ctrl+Space always offers them.
  const wordMatch = masked.match(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)$/);
  const prefix = wordMatch?.[1] ?? '';
  if (explicit) return { kind: 'root', prefix };
  if (!prefix) return null;
  const candidates = [
    ...apiRoots(mode).map((root) => root.name),
    ...API_SNIPPETS.filter((s) => s.modes.includes(mode)).map((s) => s.label),
  ];
  if (candidates.some((label) => label.startsWith(prefix) && label !== prefix)) {
    return { kind: 'root', prefix };
  }
  return null;
}

function analyzeLiteralContext(
  before: string,
  masked: string,
  mode: ApiMode,
): CompletionContext | null {
  // Find the innermost unmatched '{' before the cursor.
  let depth = 0;
  let openIndex = -1;
  for (let i = masked.length - 1; i >= 0; i--) {
    const c = masked[i];
    if (c === '}' || c === ')' || c === ']') depth++;
    else if (c === '{') {
      if (depth === 0) {
        openIndex = i;
        break;
      }
      depth--;
    } else if (c === '(' || c === '[') {
      if (depth === 0) return null; // inside a call/array, not a literal
      depth--;
    }
  }
  if (openIndex < 0) return null;

  const segmentMasked = masked.slice(openIndex + 1);
  const segment = before.slice(openIndex + 1);

  // Are we in key position? Look at the current entry (after the last
  // top-level comma): a top-level ':' means we're typing a value.
  let entryStart = 0;
  let d = 0;
  for (let i = 0; i < segmentMasked.length; i++) {
    const c = segmentMasked[i];
    if (c === '{' || c === '(' || c === '[') d++;
    else if (c === '}' || c === ')' || c === ']') d--;
    else if (c === ',' && d === 0) entryStart = i + 1;
  }
  const entry = segmentMasked.slice(entryStart);
  if (/(?:^|[^:])\:(?!:)/.test(entry.replace(/\?/g, '')) && !/^\s*async\s+run\s*\(/.test(entry)) {
    // Value position (enum strings are handled before this). A nested
    // literal would have been the innermost '{' instead.
    if (!/^\s*[A-Za-z_$][\w$]*\s*$/.test(entry)) return null;
  }
  const keyMatch = entry.match(/^\s*(?:\.\.\.\s*)?([A-Za-z_$][\w$]*)?$/);
  if (!keyMatch) return null;
  const prefix = keyMatch[1] ?? '';

  // Existing top-level keys + type value, from the literal so far.
  const existingKeys: string[] = [];
  for (const part of splitTopLevel(segmentMasked)) {
    const key = part.match(/^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*(?::|\()/);
    if (key) existingKeys.push(key[1]);
  }
  const typeValue = segment.match(/(?:^|[^\w$])type\s*:\s*['"`]([A-Za-z-]+)['"`]/)?.[1];

  const head = masked.slice(0, openIndex);
  const literal = classifyLiteral(head, mode);
  if (!literal) return null;
  return {
    kind: 'literal',
    literal,
    prefix,
    existingKeys: existingKeys.filter((k) => k !== prefix),
    ...(typeValue ? { typeValue } : {}),
  };
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function classifyLiteral(head: string, mode: ApiMode): LiteralKind | null {
  const tail = head.slice(-400);
  if (/(?:^|[^\w$.])studio\s*\.\s*objects\s*\.\s*create\s*\(\s*$/.test(tail)) return 'create';
  if (/(?:^|[^\w$.])studio\s*\.\s*objects\s*\.\s*update\s*\((?:[^()]|\([^()]*\))*,\s*$/.test(tail)) return 'update';
  if (/(?:^|[^\w$.])studio\s*\.\s*objects\s*\.\s*list\s*\(\s*$/.test(tail)) return 'list-options';
  if (/(?:^|[^\w$.])studio\s*\.\s*animate\s*\((?:[^()]|\([^()]*\))*,\s*$/.test(tail)) return 'animate-options';
  if (/(?:^|[,{]\s*)animation\s*:\s*$/.test(tail)) return 'animation-object';
  if (/(?:^|[,{]\s*)defaults\s*:\s*$/.test(tail)) return 'type-defaults';
  if (/(?:^|[,{]\s*)position\s*:\s*$/.test(tail)) return 'position-object';
  if (/(?:^|[,{]\s*)size\s*:\s*$/.test(tail)) return 'size-object';
  if (mode === 'plugin') {
    if (/(?:^|[^\w$.])plugin\s*\.\s*registerTool\s*\(\s*$/.test(tail)) return 'register-tool';
    if (/(?:^|[^\w$.])plugin\s*\.\s*registerObjectType\s*\(\s*$/.test(tail)) return 'register-type';
  }
  return null;
}

/**
 * Find the API member path around a character position (for hover docs):
 * given full text and an offset inside e.g. `studio.objects.create`,
 * returns ['studio','objects','create'] (truncated at the hovered segment
 * is NOT applied — the full path is returned) or null.
 */
export function memberPathAt(text: string, pos: number, mode: ApiMode): string[] | null {
  const { masked } = maskStringsAndComments(text);
  const isWord = (c: string | undefined) => !!c && /[\w$]/.test(c);
  let start = pos;
  while (start > 0 && (isWord(masked[start - 1]) || masked[start - 1] === '.')) start--;
  let end = pos;
  while (end < masked.length && (isWord(masked[end]) || masked[end] === '.')) end++;
  const chain = masked.slice(start, end).replace(/^\.+|\.+$/g, '');
  const path = chain.split('.').filter(Boolean);
  if (path.length < 2) return null;
  if (path[0] === 'plugin' && mode !== 'plugin') return null;
  if (!lookupApiPath(path, mode)) {
    // Maybe hovering a prefix of a longer chain with trailing calls etc.
    for (let len = path.length - 1; len >= 2; len--) {
      if (lookupApiPath(path.slice(0, len), mode)) return path.slice(0, len);
    }
    return null;
  }
  return path;
}
