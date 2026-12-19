/**
 * DOMMAND — a line-based DSL for Leklaro projects.
 *
 * DOMMAND is the text format agents (and humans) write to build a whole
 * project in one script, and the format a project serializes back to:
 *
 *   const { project, errors, warnings } = parseDommand(script);
 *   const script = projectToDommand(project);
 *
 * Design goals:
 * - One command per line; `#` comments; quoted strings with JSON-style
 *   escapes; `key:value` props; `"""` blocks for code/markdown/long text.
 * - Auto-layout: objects without x/y are placed deterministically without
 *   overlapping (page `layout:flow|grid|radial`, plus relative placement
 *   with right-of/below/left-of/above), so a script can be pure content.
 * - Friendly failures: the parser never throws on bad input. Problems come
 *   back as {line, message, suggestion?} issues with did-you-mean hints,
 *   and a best-effort project is still returned whenever one can be built.
 * - Faithful round-trip: projectToDommand emits explicit ids and positions
 *   for everything (pages, page groups, all object types, structures with
 *   full item fidelity, connections, groups, steps, animation, keyframes,
 *   triggers, code, portals, note pages, project code, active page).
 *   Anything DOMMAND has no native syntax for is preserved verbatim via
 *   the documented `props-json:"<json>"` / `extra-json:"<json>"` escape
 *   hatches, so parse(serialize(project)) loses nothing semantic and
 *   parse(serialize(parse(script))) is stable.
 *
 * DOMMAND_GRAMMAR_REFERENCE below is the full grammar as data — it is the
 * source used to generate the agent-facing AGENTS.md documentation.
 * DOMMAND_EXAMPLES holds complete scripts that all parse cleanly.
 *
 * Pure module: no DOM/React. Structure/animation vocabularies come from
 * core/structures.ts and core/animation.ts so the DSL cannot drift from
 * what the app itself accepts.
 */
import { ANIMATION_PRESETS, EASING_NAMES, defaultAnimation } from './animation';
import { STRUCTURE_KINDS, STRUCTURE_META, STRUCTURE_PALETTE } from './structures';
import { QUIZ_KINDS, normalizeQuiz } from './quiz';
import {
  CHART_KINDS,
  chartConfigError,
  decodeChartData,
  defaultChart,
  defaultSlider,
  encodeChartData,
  normalizeChart,
  normalizeSlider,
  sliderConfigError,
} from './liveData';
import {
  EQUATION_ALIGNS,
  defaultEquation,
  equationConfigError,
  normalizeEquation,
} from './equation';
import {
  PROJECT_FORMAT,
  PROJECT_FORMAT_VERSION,
  type AnimationPreset,
  type AnimationTrigger,
  type CodeTrigger,
  type Connection,
  type EasingName,
  type Group,
  type Keyframe,
  type KeyframeTrackName,
  type ObjectAnimation,
  type ObjectKeyframes,
  type ObjectProperties,
  type ObjectType,
  type Page,
  type PageBackground,
  type PageGroup,
  type PresentationStep,
  type Project,
  type ChartConfig,
  type EquationConfig,
  type QuizConfig,
  type SliderConfig,
  type StructureConfig,
  type StructureItem,
  type StructureKind,
  type StudioObject,
  type ToggleContentType,
  type TriggerEvent,
} from './types';

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export interface DommandIssue {
  /** 1-based line number in the script. */
  line: number;
  message: string;
  /** e.g. `Did you mean "connect"?` — present when a close match exists. */
  suggestion?: string;
}

/** Alias matching the errors[] element name in the parse result. */
export type DommandError = DommandIssue;

export interface DommandParseResult {
  /**
   * Best-effort project. Present whenever anything buildable was found
   * (even alongside errors); absent only for empty/unusable scripts.
   */
  project?: Project;
  errors: DommandIssue[];
  warnings: DommandIssue[];
}

export interface DommandExample {
  id: string;
  title: string;
  description: string;
  script: string;
}

export type DommandLayout = 'flow' | 'grid' | 'radial';

export const DOMMAND_LAYOUTS: DommandLayout[] = ['flow', 'grid', 'radial'];

/** Every top-level command word the parser accepts. */
export const DOMMAND_COMMANDS = [
  'project',
  'page-group',
  'page',
  'background',
  'markdown',
  'text',
  'rect',
  'circle',
  'shape',
  'note',
  'image',
  'container',
  'drawing',
  'plugin',
  'structure',
  'chart',
  'slider',
  'equation',
  'state',
  'item',
  'toggle-item',
  'quiz',
  'connect',
  'group',
  'step',
  'trigger',
  'trigger-json',
  'animate',
  'keyframes',
  'code',
  'portal',
] as const;

/* ------------------------------------------------------------------ */
/* Grammar reference (data — generates AGENTS.md)                      */
/* ------------------------------------------------------------------ */

export const DOMMAND_GRAMMAR_REFERENCE = `# DOMMAND grammar reference

DOMMAND is a line-based language for building a Leklaro
project. One command per line. Lines starting with \`#\` are comments; blank
lines are ignored. Strings are double-quoted with JSON-style escapes
(\\" \\\\ \\n \\t \\uXXXX). Props are \`key:value\` pairs; a value may be bare
(\`fill:#4f6df5\`, \`x:120\`, \`src:https://example.com/a.png\`) or quoted when it
contains spaces (\`fill:"rgba(124, 92, 255, 0.16)"\`). A line ending in
\`"""\` opens a raw block that runs until a line containing only \`"""\` —
use blocks for code, Markdown, and long text. \`key:"""\` also works: the
block becomes that prop's value.

## References and ids

Every object/page/group/step/connection may carry \`id:name\`. Ids made of
letters, digits, \`_\` and \`-\` (not starting with a digit) are written bare;
any other id is written quoted: \`id:"my id!"\` and referenced quoted too.
Without \`id:\`, an object gets a deterministic slug id from its label
(\`rect "Web Server"\` -> id \`web-server\`). Commands that reference an
object (connect, step objects:, trigger, animate, keyframes, code, portal,
right-of: etc.) accept its id, its exact label, or its label slug.
Page references (parent:, group:, active:, portal target, toggle page:)
accept a page name or id; the \`-id\` forms (parent-id:, group-id:,
active-id:, page-id:) always mean the exact id. References may point
forward to things defined later in the script.

## Project and pages

  project "Name" [id:..] [active:"Page Name"|active-id:..]
                 [created:<iso>] [updated:<iso>] [version:1]
  page-group "Folder" [id:..] [color:#7c5cff] [collapsed:true]
  page "Intro" [id:..] [layout:flow|grid|radial]
               [bg:#0f172a] [pattern:dots|grid|lines|vertical-lines|none]
               [pattern-color:"rgba(148, 163, 255, 0.20)"]
               [gradient:#111111-#222222@90]
               [group:"Folder"|group-id:..]
               [parent:"Page Name"|parent-id:..]
               [kind:canvas|note] [active:true]
  background [bg:#0f172a] [pattern:dots] [gradient:#111-#222@90]
             [pattern-color:..]        # restyle the current page
  markdown """                         # Markdown body of a kind:note page
  # Heading
  """

- \`project\` is optional; without it the project is named from the first
  page. Objects before any \`page\` line land on an implicit first page.
- \`layout\` chooses auto-placement for objects without x/y on that page
  (default flow). See "Layout" below.
- Background: \`bg\` is the base color, \`pattern\` overlays dots/grid/lines (horizontal) / vertical-lines,
  \`gradient:#from-#to@angle\` (angle in degrees, 90 = to the right)
  replaces the flat fill. Colors with spaces must be quoted; gradients
  with such colors use gradient-from:/gradient-to:/gradient-angle:.
- \`kind:note\` (alias kind:document) makes a Markdown note page; give its
  body with a following \`markdown """\` block or markdown:"...".
- \`parent:\` nests the page inside another page; \`group:\` files it in a
  sidebar page-group folder. The two are independent.

## Objects

  text      "Label" [props]
  rect      "Label" [props]            # shape with shape:'rect'
  circle    "Label" [props]            # shape with shape:'circle'
  shape     "Label" shape:rect|circle [props]
  note      "Markdown…" [props]        # or: note [props] """ block
  image     ["Label"] src:<url|asset:id|data:image/…> [alt:"…"] [props]
  container "Label" [props]            # portal doorway via portal command
  drawing   ["Label"] points:"x,y;x,y;…" [stroke:#ffb020]
            [stroke-width:3] [props]
  plugin    "Label" plugin-id:<id> [plugin-type:card]
            [plugin-title:"…"] [plugin-icon:"🧩"] [props]
  structure <kind> "Title" [structure props] [object props]
  chart     "Title" [chart props] [object props]
  slider    "Label" name:<variable> [slider props] [object props]
  equation  "Label" [equation props] [object props]
  state     "LaTeX…"                  # attaches to the equation above
  item      "Label" [item props]       # attaches to the structure above
  toggle-item "Label" [item props]     # alias of item, for toggles
  quiz      "Question" answer:"A" [quiz props] [object props]

Common object props:
  id:name  x:n  y:n  w:n  h:n  (aliases width:/height:)
  fill:<color>  color:<color>  size:n (font size, alias font-size:)
  rotation:degrees  visible:false  locked:true
  group:"Group Name"|group-id:..       # join/create a page group
  children:A,B                         # nested child object ids
  right-of:<ref> left-of:<ref> below:<ref> above:<ref> [gap:n]
  animate:<preset> [anim-delay:ms] [anim-duration:ms]
  [anim-easing:<easing>] [anim-repeat:n|infinite] [anim-direction:left]
  code-trigger:manual|click|present-step
  text:"…" (label alternative)  props-json:"<json>"  obj-json:"<json>"
  exploded-from:"<json>"               # explode/implode snapshot

Defaults when a prop is omitted mirror the studio's own object defaults
(rect fill #4f6df5, note fill #f7d774, text size 24, …) and per-kind
structure sizes. A note/text line ending in \`"""\` takes its text from the
block. Drawing points are relative to the object's top-left; w/h default
to the points' bounding box.

## Structures (one diagram = one object)

  structure cycle "Plan" items:"A|B|C"
  structure radial "Topic" items:"Branch: a1, a2 | Other: b1"
  structure toggles "Explore" reveal:click-steps:pop
  toggle-item "Why?" content-type:explanation content:"Because…"
  toggle-item "Notes" content-type:markdown content:"""
  ## Markdown block
  """
  toggle-item "How" content-type:workflow steps:"Ask|Check|Done"
  toggle-item "Next" content-type:page page:"Other Page" content:"Go →"

Kinds (item count range): cycle (3-10), flow (2-8), pyramid (2-8),
radial (2-8), nested (2-7), comparison (2-3), toggles (1-10),
timeline (2-8), funnel (2-7), matrix (exactly 4), kanban (2-5),
venn (2-3), staircase (2-8).

Structure props:
  items:"A|B|C"           inline items; "Label: child1, child2" adds
                          children (radial/comparison/matrix/kanban/venn)
  direction:horizontal|vertical   (flow/timeline/staircase)
  variant:<v>             flow: arrow|chevron; pyramid: pyramid|inverted;
                          staircase: up|down
  accent:<color>  center:"Center label"  show-title:false
  reveal:all | reveal:stagger[:ms][:fade|pop|slide|draw]
             | reveal:click-steps[:effect]     e.g. reveal:stagger:250:fade
  reveal-order:forward|reverse
  structure-json:"<json>"  escape hatch: the whole config verbatim

Item props (item / toggle-item lines, after their structure line):
  id:..  color:<color>  icon:"🔥"  desc:"…" (alias description:)
  children:"a,b,c"        (or a JSON array string when a child has a comma)
  content-type:markdown|page|explanation|workflow   (toggles)
  content:"…" or content:""" block   page:"Page Name"|page-id:..
  steps:"a|b|c"           (workflow toggles)
  item-json:"<json>"      escape hatch for extra item fields
Items without color: get the studio palette color for their position.
Inline items: and item lines may be combined; item lines append.

## Live data (📊 charts, 🎚️ sliders, {{bindings}})

  slider "Users" name:users value:120 min:0 max:500 step:10 unit:" users"
  chart "Audience" kind:bar data:"Visitors:users|Active:round(users * 0.4)|Paying:12"
        x-label:"Segment" y-label:"People" values:true
  text "With {{users}} users, {{round(users * 0.4)}} are active daily."

A slider defines a project-wide variable (name: matches
[A-Za-z_][A-Za-z0-9_]{0,31}, never min/max/round/floor/ceil/abs).
Duplicate names: the first slider in page order wins. Text/shape/
container/note labels, structure item labels, chart titles/labels, and
connection labels may embed {{name}} or {{expression}} bindings;
unknown variables render as a {{?name}} placeholder, never an error.
Expressions are SAFE arithmetic only: numbers, variables, + - * / %,
parentheses, unary minus, and min/max/round/floor/ceil/abs — no other
code ever runs. Dragging a slider (editor or presentation) updates
bound text and charts live and never advances the story.

Chart props:
  kind:bar|line|pie (default bar)
  data:"Label:value|Label2:expr~fallback@#color|…"   (1-50 rows;
        value is a number or an expression over slider variables;
        ~fallback is the value shown if the expression fails;
        @color sets the row color)
  data-json:"<json rows>"   escape hatch when a label contains | or :
  x-label:"Axis label"  y-label:"Axis label"  values:false (hide value labels)
  chart-json:"<json>"       escape hatch: the whole config verbatim
Without data:, a chart gets sample rows. In the app, chart data also
imports from pasted CSV/TSV or a .csv file (inspector).

Slider props: name:<variable> (required) value:n min:n max:n step:n
unit:"…" — defaults value:50 min:0 max:100 step:1; min < max and
step > 0 are required. slider-json:"<json>" is the verbatim escape
hatch. SVG/scrolly exports snapshot charts/sliders/bindings at the
sliders' current values.

## Math (∑ equations, LaTeX states)

  equation "Quadratic formula derivation" id:quad size:32
  state "ax^2 + bx + c = 0"
  state "x^2 + \\\\frac{b}{a}x = -\\\\frac{c}{a}"
  state "x = \\\\frac{-b \\\\pm \\\\sqrt{\\\\highlight{b^2 - 4ac}}}{2a}"
  equation "E = mc^2"                 # one state: the label IS the LaTeX
  equation "Bound" states:"f(x) = {{a}}x^2 ;; f'(x) = 2{{a}}x"

An equation holds 1-12 LaTeX states (each ≤1000 chars) forming a step
transform: while presenting, clicking the equation (or advancing)
moves to the next state before the story advances; Prev un-advances.
Landing forward shows the first state, backward/jump the last.
\\highlight{...} accents a term; terms changed vs the previous state
accent automatically. {{name}} slider bindings substitute before
rendering. Remember JSON escaping in quoted strings: write \\\\frac for
\\frac. Blocked commands (\\href, \\includegraphics, \\htmlClass,
macro definitions like \\newcommand) are errors — equations render
with KaTeX trust:false, so no links/HTML ever execute. SVG/scrolly
exports show a styled plain-text snapshot of the current state.

Equation props:
  states:"latex1 ;; latex2"   inline states, separated by " ;; "
  latex:"…"                   single state (label stays the plain label)
  display:true|false          block vs inline style (default true)
  align:left|center|right     (default center)
  state-index:n               state shown in editor/export (default 0)
  equation-json:"<json>"      escape hatch: the whole config verbatim
  color:/size: set the equation color/font size too. state lines after
  an equation line append states (the serializer emits them that way).

## Quiz cards (🎓 Quiz Mode)

  quiz "Ich ___ müde." answer:"bin" kind:choice choices:"bin|bist|ist" hint:"…" explanation:"…" id:q1
  quiz "Du ___ Zeit." answer:"hast" kind:fill-blank
  quiz "Wie sagt man „شكرًا“?" answer:"Danke"      # kind defaults to flashcard

A quiz line creates a text object (its text is the question) carrying an
authored Quiz Mode card. kind:flashcard|choice|fill-blank (default
flashcard); choice needs choices:"a|b|c" (2-6 options, answer among
them; a JSON array string when an option contains |). fill-blank answers
may list alternatives: answer:"Danke|Vielen Dank". hint:/explanation:
are optional. Common object props apply (id/x/y/w/h/fill/color/size/…);
shape:rect|circle makes it a shape block instead of text, and text:"…"
overrides the visible label when it differs from the question. Quiz Mode
also builds cards automatically from toggles, structures, multi-state
equations (derivation recall), and note-page
headings — author quiz lines for the questions that matter most.

## Connections, groups, steps, portals

  connect A -> B ["label"] [id:..] [label:"…"]
  group "Name" members:A,B,C [id:..] [visible:false] [locked:true]
               [exploded-from:"<json>"]
  step "Title" objects:A,B [id:..] [note:"speaker note"]
               [camera:x,y,zoom]
  portal A -> "Page Name"              # container A opens that page
  portal A page-id:<id>

Steps reveal their objects in order during presentation; objects in no
step show from the start. A group needs at least two members to survive
import validation. Members/objects lists are comma-separated refs, or a
JSON array string when an id contains a comma.

## Animation, keyframes, triggers, code

  animate A preset:pop [delay:ms] [duration:ms] [easing:<easing>]
            [repeat:n|infinite] [direction:left|right|up|down]
  keyframes A duration:ms [delay:ms] [repeat:n|infinite]
            [opacity:"0@0,1@1"] [x:"0@0:ease-out,46@0.5,0@1"]
            [y:"…"] [scale:"…"] [rotation:"…"]
  trigger A event:click|hover|step-enter|after-delay
            [target:B] [preset:pop] [delay:ms] [id:..]
            [kf-duration:ms] [kf-opacity:"0@0,1@1"] [kf-x:"…"] …
  code project """
  // project-level JavaScript (sandboxed Code Studio)
  """
  code A [trigger:manual|click|present-step] """
  // object-level JavaScript
  """

Presets: fade-in, slide-in, pop, pulse, float, spin, draw-on.
Easings: linear, ease, ease-in, ease-out, ease-in-out, bounce.
Keyframe entries are value@t (t normalized 0..1) with an optional
:easing for the segment starting at that keyframe. x/y values are offsets
from the resting position, scale is a multiplier, rotation is added
degrees, opacity is 0..1. A trigger with neither preset: nor kf-* tracks
replays the target's own motion. \`animate:pop\` on an object line is the
shorthand for a default-timing preset.

## Layout

Objects with both x: and y: sit exactly there. Objects with neither are
auto-placed deterministically and never overlap each other or explicitly
placed objects:
- flow (default): left-to-right shelves wrapping at x≈1260, gap 40.
- grid: row-major cells sized to the largest auto object.
- radial: a ring around a center, spaced so neighbours clear each other.
right-of:/below:/left-of:/above: place an object next to another (gap:
defaults to 40, tops/lefts aligned); the target may itself be auto-placed
or relative. Giving only x: or only y: auto-places, then overrides that
one coordinate.

## Escape hatches (lossless round-trip)

Anything with no native syntax is preserved as JSON so serializing a
project to DOMMAND and parsing it back loses nothing:
  props-json:"<json>"   unknown object properties (merged into properties)
  obj-json:"<json>"     unknown top-level object fields
  extra-json:"<json>"   unknown fields on project/page/page-group/group/
                        step/connect lines
  structure-json:"<json>" / item-json:"<json>" / trigger-json A "<json>"
                        whole structure config / extra item fields / a
                        whole trigger entry, verbatim
Hand-written scripts rarely need these; the serializer emits them only
when a project actually carries such data.

## Errors

Parsing never throws. Unknown commands/props, bad numbers, unknown
presets/kinds, and dangling references are reported with line numbers and
did-you-mean suggestions; the rest of the script still builds.
`;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const SAFE_ID = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const isSafeId = (id: string) => SAFE_ID.test(id);

const TRANSLITERATE: Record<string, string> = {
  ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'ae', Ö: 'oe', Ü: 'ue',
};

/** Deterministic slug used for generated ids and label references. */
export function dommandSlug(text: string): string {
  const slug = text
    .replace(/[äöüßÄÖÜ]/g, (c) => TRANSLITERATE[c] ?? c)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'item';
}

function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

/** Closest candidate within a forgiving distance, or undefined. */
function didYouMean(input: string, candidates: readonly string[]): string | undefined {
  const needle = input.toLowerCase();
  let best: string | undefined;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    const c = candidate.toLowerCase();
    let score = levenshtein(needle, c);
    if (c.startsWith(needle) || needle.startsWith(c)) score = Math.min(score, 1);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  const threshold = Math.max(2, Math.floor(needle.length / 3));
  return bestScore <= threshold ? best : undefined;
}

const fmtNum = (n: number): string => String(Object.is(n, -0) ? 0 : n);
const quote = (s: string): string => JSON.stringify(s);

/** Bare when the value survives tokenizing untouched, else quoted. */
function bareOrQuote(value: string): string {
  return /^[A-Za-z0-9_#@%.,:;|+\-/()=]+$/.test(value) && !value.includes('->')
    ? value
    : quote(value);
}
const prop = (key: string, value: string): string => `${key}:${bareOrQuote(value)}`;
const idToken = (id: string): string => (isSafeId(id) ? id : quote(id));
const idProp = (id: string): string => `id:${idToken(id)}`;

/** Comma list when every entry is a safe token, else a JSON array string. */
function listValue(ids: string[]): string {
  return ids.every(isSafeId) ? ids.join(',') : quote(JSON.stringify(ids));
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/* ------------------------------------------------------------------ */
/* Tokenizer                                                           */
/* ------------------------------------------------------------------ */

interface Token {
  kind: 'word' | 'string' | 'arrow';
  value: string;
  /** For `key:"quoted value"` the value part was quoted. */
  quotedValue?: boolean;
}

interface PropValue {
  value: string;
  quoted: boolean;
}

interface ParsedLine {
  command: string;
  args: Token[];
  props: Map<string, PropValue>;
  line: number;
  block?: string;
}

function parseQuoted(
  text: string,
  start: number,
  line: number,
  errors: DommandIssue[],
): { value: string; end: number } {
  let out = '';
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') return { value: out, end: i + 1 };
    if (ch === '\\' && i + 1 < text.length) {
      const esc = text[i + 1];
      if (esc === 'n') { out += '\n'; i += 2; }
      else if (esc === 't') { out += '\t'; i += 2; }
      else if (esc === 'r') { out += '\r'; i += 2; }
      else if (esc === 'b') { out += '\b'; i += 2; }
      else if (esc === 'f') { out += '\f'; i += 2; }
      else if (esc === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
        out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
        i += 6;
      } else { out += esc; i += 2; }
      continue;
    }
    out += ch;
    i += 1;
  }
  errors.push({ line, message: 'Unterminated quoted string; treating the rest of the line as the string.' });
  return { value: out, end: text.length };
}

function tokenize(text: string, line: number, errors: DommandIssue[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i])) i += 1;
    if (i >= text.length) break;
    if (text[i] === '#') break; // comment to end of line
    if (text.startsWith('->', i) && (i + 2 >= text.length || /\s/.test(text[i + 2]))) {
      tokens.push({ kind: 'arrow', value: '->' });
      i += 2;
      continue;
    }
    if (text[i] === '"') {
      const { value, end } = parseQuoted(text, i, line, errors);
      tokens.push({ kind: 'string', value });
      i = end;
      continue;
    }
    // Bare token; may embed a quoted segment after a colon: key:"a b"
    let value = '';
    let quotedValue = false;
    while (i < text.length && !/\s/.test(text[i])) {
      if (text[i] === '"' && value.endsWith(':')) {
        const parsed = parseQuoted(text, i, line, errors);
        value += parsed.value;
        quotedValue = true;
        i = parsed.end;
        break;
      }
      value += text[i];
      i += 1;
    }
    tokens.push({ kind: 'word', value, quotedValue });
  }
  return tokens;
}

const FLAG_PROPS = new Set(['locked', 'visible', 'collapsed', 'show-title', 'active']);

function parseLineTokens(
  text: string,
  line: number,
  block: string | undefined,
  errors: DommandIssue[],
  warnings: DommandIssue[],
): ParsedLine | null {
  const tokens = tokenize(text, line, errors);
  if (tokens.length === 0) return null;
  const command = tokens[0].value.toLowerCase();
  const args: Token[] = [];
  const props = new Map<string, PropValue>();
  for (const token of tokens.slice(1)) {
    if (token.kind === 'word') {
      const match = /^([a-z][a-z0-9-]*):([\s\S]*)$/.exec(token.value);
      if (match) {
        if (props.has(match[1])) {
          warnings.push({ line, message: `Prop "${match[1]}:" given twice; the last value wins.` });
        }
        props.set(match[1], { value: match[2], quoted: !!token.quotedValue });
        continue;
      }
      if (FLAG_PROPS.has(token.value)) {
        props.set(token.value, { value: 'true', quoted: false });
        continue;
      }
    }
    args.push(token);
  }
  return { command, args, props, line, block };
}

/** Split a script into logical lines, resolving """ blocks. */
function logicalLines(
  script: string,
  errors: DommandIssue[],
  warnings: DommandIssue[],
): ParsedLine[] {
  const rawLines = script.replace(/\r\n/g, '\n').split('\n');
  const out: ParsedLine[] = [];
  let i = 0;
  while (i < rawLines.length) {
    const raw = rawLines[i];
    const lineNo = i + 1;
    i += 1;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    // Inline triple-quoted string: note """hello""" -> note "hello"
    const inline = /^(.*?)\s*"""([^"]*)"""\s*$/.exec(raw);
    if (inline && !inline[1].trimEnd().endsWith(':')) {
      const parsed = parseLineTokens(
        `${inline[1]} ${quote(inline[2])}`, lineNo, undefined, errors, warnings,
      );
      if (parsed) out.push(parsed);
      continue;
    }
    if (trimmed.endsWith('"""')) {
      const prefix = raw.slice(0, raw.lastIndexOf('"""')).trimEnd();
      const blockLines: string[] = [];
      let closed = false;
      while (i < rawLines.length) {
        if (rawLines[i].trim() === '"""') { closed = true; i += 1; break; }
        blockLines.push(rawLines[i]);
        i += 1;
      }
      if (!closed) {
        errors.push({ line: lineNo, message: 'Unterminated """ block; it runs to the end of the script.' });
      }
      const block = blockLines.join('\n');
      if (prefix.endsWith(':')) {
        // key:""" block -> key:"<block as quoted string>"
        const parsed = parseLineTokens(prefix + quote(block), lineNo, undefined, errors, warnings);
        if (parsed) out.push(parsed);
      } else {
        const parsed = parseLineTokens(prefix, lineNo, block, errors, warnings);
        if (parsed) out.push(parsed);
      }
      continue;
    }
    const parsed = parseLineTokens(raw, lineNo, undefined, errors, warnings);
    if (parsed) out.push(parsed);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Parser                                                              */
/* ------------------------------------------------------------------ */

const PRESETS = ANIMATION_PRESETS.map((p) => p.value) as string[];
const EASINGS = EASING_NAMES as string[];
const DIRECTIONS = ['left', 'right', 'up', 'down'];
const TRIGGER_EVENT_NAMES = ['click', 'hover', 'step-enter', 'after-delay'];
const TOGGLE_CONTENT_TYPES = ['markdown', 'page', 'explanation', 'workflow'];
const CODE_TRIGGERS = ['manual', 'click', 'present-step'];
const PATTERNS = ['dots', 'grid', 'lines', 'vertical-lines', 'none'];
const TRACK_NAMES: KeyframeTrackName[] = ['opacity', 'x', 'y', 'scale', 'rotation'];

const COMMON_OBJECT_PROPS = [
  'id', 'x', 'y', 'w', 'h', 'width', 'height', 'fill', 'color', 'size',
  'font-size', 'rotation', 'visible', 'locked', 'group', 'group-id',
  'children', 'right-of', 'left-of', 'below', 'above', 'gap', 'animate',
  'anim-delay', 'anim-duration', 'anim-easing', 'anim-repeat',
  'anim-direction', 'code-trigger', 'text', 'label', 'props-json',
  'obj-json', 'exploded-from',
];

const ALLOWED_PROPS: Record<string, string[]> = {
  project: ['id', 'active', 'active-id', 'created', 'updated', 'version', 'format', 'extra-json'],
  'page-group': ['id', 'color', 'collapsed', 'extra-json'],
  page: [
    'id', 'layout', 'bg', 'background', 'pattern', 'pattern-color', 'gradient',
    'gradient-from', 'gradient-to', 'gradient-angle', 'group', 'group-id',
    'parent', 'parent-id', 'kind', 'markdown', 'active', 'extra-json',
  ],
  background: ['bg', 'background', 'color', 'pattern', 'pattern-color', 'gradient', 'gradient-from', 'gradient-to', 'gradient-angle'],
  markdown: ['text'],
  text: COMMON_OBJECT_PROPS,
  rect: COMMON_OBJECT_PROPS,
  circle: COMMON_OBJECT_PROPS,
  shape: [...COMMON_OBJECT_PROPS, 'shape'],
  note: COMMON_OBJECT_PROPS,
  image: [...COMMON_OBJECT_PROPS, 'src', 'alt'],
  container: [...COMMON_OBJECT_PROPS, 'linked-page', 'linked-page-id', 'portal'],
  drawing: [...COMMON_OBJECT_PROPS, 'points', 'stroke', 'stroke-width'],
  plugin: [...COMMON_OBJECT_PROPS, 'plugin', 'plugin-id', 'plugin-type', 'type', 'plugin-title', 'title', 'plugin-icon', 'icon'],
  structure: [
    ...COMMON_OBJECT_PROPS, 'items', 'direction', 'variant', 'accent',
    'center', 'show-title', 'reveal', 'reveal-ms', 'reveal-effect',
    'reveal-order', 'structure-json',
  ],
  quiz: [...COMMON_OBJECT_PROPS, 'answer', 'kind', 'choices', 'hint', 'explanation', 'shape'],
  chart: [...COMMON_OBJECT_PROPS, 'kind', 'data', 'data-json', 'x-label', 'y-label', 'values', 'chart-json'],
  slider: [...COMMON_OBJECT_PROPS, 'name', 'value', 'min', 'max', 'step', 'unit', 'slider-json'],
  equation: [...COMMON_OBJECT_PROPS, 'states', 'latex', 'display', 'align', 'state-index', 'equation-json'],
  state: [],
  item: ['id', 'color', 'icon', 'desc', 'description', 'children', 'content-type', 'content', 'page', 'page-id', 'steps', 'item-json'],
  'toggle-item': ['id', 'color', 'icon', 'desc', 'description', 'children', 'content-type', 'content', 'page', 'page-id', 'steps', 'item-json'],
  connect: ['id', 'label', 'extra-json'],
  group: ['id', 'members', 'visible', 'locked', 'exploded-from', 'extra-json'],
  step: ['id', 'objects', 'note', 'camera', 'extra-json'],
  trigger: [
    'id', 'event', 'target', 'preset', 'delay', 'kf-duration', 'kf-delay',
    'kf-repeat', 'kf-opacity', 'kf-x', 'kf-y', 'kf-scale', 'kf-rotation',
  ],
  'trigger-json': [],
  animate: ['preset', 'delay', 'duration', 'easing', 'repeat', 'direction'],
  keyframes: ['duration', 'delay', 'repeat', ...TRACK_NAMES],
  code: ['trigger', 'code-trigger'],
  portal: ['page', 'page-id'],
};

interface Placement {
  explicitX?: number;
  explicitY?: number;
  relative?: { kind: 'right-of' | 'left-of' | 'below' | 'above'; ref: string; gap: number; line: number };
}

interface PageState {
  page: Page;
  layout: DommandLayout;
  placements: Map<string, Placement>;
  objectIds: Set<string>;
  parentRef?: { ref: string; byId: boolean; line: number };
  groupRef?: { ref: string; byId: boolean; line: number };
}

const OBJECT_DEFAULTS: Record<ObjectType, { size: { width: number; height: number }; properties: ObjectProperties }> = {
  text: { size: { width: 260, height: 64 }, properties: { fontSize: 24, color: '#f4f4f8' } },
  shape: { size: { width: 200, height: 120 }, properties: { shape: 'rect', fill: '#4f6df5', color: '#ffffff', fontSize: 18 } },
  note: { size: { width: 220, height: 150 }, properties: { fill: '#f7d774', color: '#3a2f10', fontSize: 16 } },
  image: { size: { width: 300, height: 200 }, properties: { src: '', alt: '' } },
  container: { size: { width: 420, height: 300 }, properties: { fill: 'rgba(124, 92, 255, 0.08)', color: '#c9bcff', fontSize: 16 } },
  drawing: { size: { width: 200, height: 120 }, properties: { points: [], stroke: '#ffb020', strokeWidth: 3 } },
  structure: { size: { width: 460, height: 420 }, properties: { fontSize: 16, color: '#f4f4f8' } },
  chart: { size: { width: 460, height: 320 }, properties: { fontSize: 16, color: '#f4f4f8', fill: 'rgba(255, 255, 255, 0.04)' } },
  slider: { size: { width: 340, height: 110 }, properties: { fontSize: 16, color: '#f4f4f8', fill: 'rgba(255, 255, 255, 0.04)' } },
  equation: { size: { width: 520, height: 160 }, properties: { fontSize: 28, color: '#f4f4f8', fill: 'rgba(255, 255, 255, 0.04)' } },
  plugin: {
    size: { width: 220, height: 150 },
    properties: { fill: '#2a2e45', color: '#f4f4f8', fontSize: 16, pluginId: 'unknown', pluginType: 'card', pluginTitle: 'Plugin card', pluginIcon: '🧩' },
  },
};

export function parseDommand(script: string): DommandParseResult {
  const errors: DommandIssue[] = [];
  const warnings: DommandIssue[] = [];
  try {
    return parseDommandInner(typeof script === 'string' ? script : '', errors, warnings);
  } catch (err) {
    // The parser must never throw on bad input.
    errors.push({ line: 1, message: `Could not parse script: ${err instanceof Error ? err.message : String(err)}` });
    return { errors, warnings };
  }
}

function parseDommandInner(
  script: string,
  errors: DommandIssue[],
  warnings: DommandIssue[],
): DommandParseResult {
  const err = (line: number, message: string, suggestion?: string) =>
    errors.push(suggestion ? { line, message, suggestion } : { line, message });
  const warn = (line: number, message: string) => warnings.push({ line, message });

  if (!script.trim()) {
    err(1, 'Empty DOMMAND script; nothing to build.', 'Start with: project "My Project"');
    return { errors, warnings };
  }

  const lines = logicalLines(script, errors, warnings);

  /* ---- project-level state ---- */
  let projectName: string | undefined;
  let projectId: string | undefined;
  let createdAt: string | undefined;
  let updatedAt: string | undefined;
  let version = PROJECT_FORMAT_VERSION;
  let format: string = PROJECT_FORMAT;
  let projectExtra: Record<string, unknown> = {};
  let activeRef: { ref: string; byId: boolean; line: number } | undefined;
  let projectCode: string | undefined;
  let sawProjectLine = false;

  const pageGroups: PageGroup[] = [];
  const pageGroupIds = new Set<string>();
  const pageStates: PageState[] = [];
  const pageIds = new Set<string>();
  let current: PageState | null = null;
  let lastStructure: { state: PageState; object: StudioObject; line: number } | null = null;
  let lastEquation: { object: StudioObject; line: number } | null = null;
  const allEquations: Array<{ object: StudioObject; line: number }> = [];

  const deferred: Array<() => void> = [];
  const connectionOverrides = new Map<StudioObject, unknown>();

  /* ---- prop accessors ---- */
  const str = (p: ParsedLine, key: string): string | undefined => p.props.get(key)?.value;
  const num = (p: ParsedLine, key: string): number | undefined => {
    const raw = str(p, key);
    if (raw === undefined) return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      err(p.line, `Prop "${key}:${raw}" is not a number.`);
      return undefined;
    }
    return n;
  };
  const bool = (p: ParsedLine, key: string): boolean | undefined => {
    const raw = str(p, key);
    if (raw === undefined) return undefined;
    if (['true', 'yes', '1'].includes(raw.toLowerCase())) return true;
    if (['false', 'no', '0'].includes(raw.toLowerCase())) return false;
    err(p.line, `Prop "${key}:${raw}" is not true/false.`);
    return undefined;
  };
  const jsonProp = (p: ParsedLine, key: string): Record<string, unknown> | undefined => {
    const raw = str(p, key);
    if (raw === undefined) return undefined;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) return parsed;
      err(p.line, `Prop "${key}:" must hold a JSON object.`);
    } catch {
      err(p.line, `Prop "${key}:" does not hold valid JSON.`);
    }
    return undefined;
  };
  /** Comma list, or JSON array string when entries contain commas. */
  const list = (raw: string | undefined): string[] => {
    if (raw === undefined || raw === '') return [];
    if (raw.trimStart().startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
      } catch { /* fall through to comma split */ }
    }
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  };
  const choice = (
    p: ParsedLine, key: string, allowed: readonly string[], what: string,
  ): string | undefined => {
    const raw = str(p, key);
    if (raw === undefined) return undefined;
    if (allowed.includes(raw)) return raw;
    const near = didYouMean(raw, allowed);
    err(p.line, `Unknown ${what} "${raw}". Expected one of: ${allowed.join(', ')}.`,
      near ? `Did you mean "${near}"?` : undefined);
    return undefined;
  };

  const checkProps = (p: ParsedLine) => {
    const allowed = ALLOWED_PROPS[p.command];
    if (!allowed) return;
    for (const key of p.props.keys()) {
      if (!allowed.includes(key)) {
        const near = didYouMean(key, allowed);
        err(p.line, `Unknown prop "${key}:" on ${p.command}.`,
          near ? `Did you mean "${near}:"?` : undefined);
      }
    }
  };

  /* ---- reference resolution ---- */
  const resolveObject = (state: PageState, ref: string, line: number, what = 'object'): StudioObject | undefined => {
    const objects = state.page.objects;
    const byId = objects.find((o) => o.id === ref);
    if (byId) return byId;
    const byLabel = objects.filter(
      (o) => typeof o.properties.text === 'string' && o.properties.text === ref,
    );
    if (byLabel.length === 1) return byLabel[0];
    if (byLabel.length > 1) {
      warn(line, `Reference "${ref}" matches ${byLabel.length} objects by label; using the first. Give them id: props to be exact.`);
      return byLabel[0];
    }
    const slug = dommandSlug(ref);
    const bySlug = objects.filter(
      (o) => typeof o.properties.text === 'string' && dommandSlug(o.properties.text) === slug,
    );
    if (bySlug.length >= 1) return bySlug[0];
    const candidates = objects.flatMap((o) => [
      o.id,
      ...(typeof o.properties.text === 'string' ? [o.properties.text] : []),
    ]);
    const near = didYouMean(ref, candidates);
    err(line, `No ${what} "${ref}" on page "${state.page.name}".`,
      near ? `Did you mean "${near}"?` : undefined);
    return undefined;
  };

  const resolvePage = (ref: string, byId: boolean, line: number): Page | undefined => {
    const pages = pageStates.map((s) => s.page);
    const exact = pages.find((pg) => pg.id === ref);
    if (exact) return exact;
    if (!byId) {
      const byName = pages.filter((pg) => pg.name === ref);
      if (byName.length === 1) return byName[0];
      if (byName.length > 1) {
        warn(line, `Page name "${ref}" is used by ${byName.length} pages; using the first. Use an -id reference to be exact.`);
        return byName[0];
      }
      const slug = dommandSlug(ref);
      const bySlug = pages.find((pg) => dommandSlug(pg.name) === slug);
      if (bySlug) return bySlug;
    }
    const near = didYouMean(ref, pages.flatMap((pg) => [pg.id, pg.name]));
    err(line, `No page "${ref}".`, near ? `Did you mean "${near}"?` : undefined);
    return undefined;
  };

  const ensurePage = (line: number): PageState => {
    if (current) return current;
    const page: Page = {
      id: uniqueId('page-1', pageIds), name: 'Page 1',
      objects: [], connections: [], groups: [], steps: [],
    };
    pageIds.add(page.id);
    const state: PageState = { page, layout: 'flow', placements: new Map(), objectIds: new Set() };
    pageStates.push(state);
    current = state;
    warn(line, 'No page declared yet; created an implicit page "Page 1". Add a page line to name it.');
    return state;
  };

  const backgroundFrom = (p: ParsedLine, existing?: PageBackground): PageBackground | undefined => {
    const bg = str(p, 'bg') ?? str(p, 'background') ?? str(p, 'color');
    const patternRaw = str(p, 'pattern');
    const patternColor = str(p, 'pattern-color');
    const gradientRaw = str(p, 'gradient');
    const gFrom = str(p, 'gradient-from');
    const gTo = str(p, 'gradient-to');
    const gAngle = num(p, 'gradient-angle');
    if (!bg && !patternRaw && !patternColor && !gradientRaw && !gFrom && !gTo && gAngle === undefined) {
      return existing;
    }
    const pattern = patternRaw
      ? (choice(p, 'pattern', PATTERNS, 'background pattern') as PageBackground['pattern'] | undefined)
      : undefined;
    let gradient = existing?.gradient;
    if (gradientRaw) {
      const arrow = gradientRaw.split('->');
      // Python/MCP exporter form: gradient:"#from>#to@angle" (angle
      // optional there, defaulting to 135 as in the Python parser).
      const gtSplit = gradientRaw.match(/^(.+?)>(.+?)(?:@(-?[\d.]+))?$/);
      const atSplit = gradientRaw.match(/^(.+)-([^-]+)@(-?[\d.]+)$/);
      if (arrow.length === 2) {
        const [from, rest] = arrow;
        const m = /^(.+)@(-?[\d.]+)$/.exec(rest);
        gradient = m
          ? { from, to: m[1], angle: Number(m[2]) }
          : { from, to: rest, angle: 90 };
      } else if (gtSplit) {
        gradient = {
          from: gtSplit[1],
          to: gtSplit[2],
          angle: gtSplit[3] !== undefined ? Number(gtSplit[3]) : 135,
        };
      } else if (atSplit) {
        gradient = { from: atSplit[1], to: atSplit[2], angle: Number(atSplit[3]) };
      } else {
        err(p.line, `Gradient "${gradientRaw}" is not in #from-#to@angle form.`,
          'Example: gradient:#111111-#222222@90');
        gradient = undefined;
      }
    } else if (gFrom || gTo) {
      if (gFrom && gTo) gradient = { from: gFrom, to: gTo, angle: gAngle ?? 90 };
      else err(p.line, 'gradient-from: and gradient-to: must be given together.');
    } else if (gAngle !== undefined && gradient) {
      gradient = { ...gradient, angle: gAngle };
    }
    return {
      color: bg ?? existing?.color ?? '#10121d',
      pattern: pattern ?? existing?.pattern ?? 'none',
      ...(patternColor ?? existing?.patternColor
        ? { patternColor: patternColor ?? existing?.patternColor }
        : {}),
      ...(gradient ? { gradient } : {}),
    };
  };

  const parseKeyframesSpec = (
    p: ParsedLine,
    get: (key: string) => string | undefined,
    prefix: string,
  ): ObjectKeyframes | undefined => {
    const tracks: ObjectKeyframes['tracks'] = {};
    let any = false;
    for (const track of TRACK_NAMES) {
      const raw = get(prefix + track);
      if (raw === undefined) continue;
      const frames: Keyframe[] = [];
      for (const entry of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
        // Canonical value@t[:easing], plus the Python/MCP exporter's
        // t:value[:easing] alias (e.g. opacity:"0:0,0.5:1:ease-out,1:1").
        const atForm = /^(-?[\d.]+)@(-?[\d.]+)(?::([a-z-]+))?$/.exec(entry);
        const colonForm = atForm
          ? null
          : /^(-?[\d.]+):(-?[\d.]+)(?::([a-z-]+))?$/.exec(entry);
        if (!atForm && !colonForm) {
          err(p.line, `Keyframe "${entry}" is not in value@t[:easing] form.`,
            'Example: opacity:"0@0,1@1"');
          continue;
        }
        const frame: Keyframe = atForm
          ? { t: Number(atForm[2]), value: Number(atForm[1]) }
          : { t: Number(colonForm![1]), value: Number(colonForm![2]) };
        const easing = (atForm ?? colonForm)![3];
        if (easing) {
          if (EASINGS.includes(easing)) frame.easing = easing as EasingName;
          else {
            const near = didYouMean(easing, EASINGS);
            err(p.line, `Unknown easing "${easing}" in keyframes.`,
              near ? `Did you mean "${near}"?` : undefined);
          }
        }
        frames.push(frame);
      }
      if (frames.length > 0) { tracks[track] = frames; any = true; }
    }
    if (!any) return undefined;
    const durationRaw = get(prefix === 'kf-' ? 'kf-duration' : 'duration');
    const delayRaw = get(prefix === 'kf-' ? 'kf-delay' : 'delay');
    const repeatRaw = get(prefix === 'kf-' ? 'kf-repeat' : 'repeat');
    const parseMs = (raw: string | undefined, key: string): number | undefined => {
      if (raw === undefined) return undefined;
      const n = Number(raw);
      if (!Number.isFinite(n)) { err(p.line, `Prop "${key}:${raw}" is not a number.`); return undefined; }
      return n;
    };
    const duration = parseMs(durationRaw, 'duration');
    const delay = parseMs(delayRaw, 'delay');
    let repeat: number | 'infinite' | undefined;
    if (repeatRaw !== undefined) {
      if (repeatRaw === 'infinite') repeat = 'infinite';
      else {
        const n = Number(repeatRaw);
        if (Number.isFinite(n)) repeat = n;
        else err(p.line, `repeat:"${repeatRaw}" must be a number or infinite.`);
      }
    }
    return {
      durationMs: duration ?? 1000,
      ...(delay !== undefined ? { delayMs: delay } : {}),
      ...(repeat !== undefined ? { repeat } : {}),
      tracks,
    };
  };

  const animationFrom = (
    p: ParsedLine,
    presetRaw: string | undefined,
    get: (key: string) => string | undefined,
    keys: { delay: string; duration: string; easing: string; repeat: string; direction: string },
  ): ObjectAnimation | undefined => {
    if (presetRaw === undefined) return undefined;
    if (!PRESETS.includes(presetRaw)) {
      const near = didYouMean(presetRaw, PRESETS);
      err(p.line, `Unknown animation preset "${presetRaw}". Expected one of: ${PRESETS.join(', ')}.`,
        near ? `Did you mean "${near}"?` : undefined);
      return undefined;
    }
    const anim = defaultAnimation(presetRaw as AnimationPreset);
    const ms = (key: string): number | undefined => {
      const raw = get(key);
      if (raw === undefined) return undefined;
      const n = Number(raw);
      if (!Number.isFinite(n)) { err(p.line, `Prop "${key}:${raw}" is not a number.`); return undefined; }
      return n;
    };
    const delay = ms(keys.delay);
    const duration = ms(keys.duration);
    if (delay !== undefined) anim.delayMs = delay;
    if (duration !== undefined) anim.durationMs = duration;
    const easing = get(keys.easing);
    if (easing !== undefined) {
      if (EASINGS.includes(easing)) anim.easing = easing as EasingName;
      else {
        const near = didYouMean(easing, EASINGS);
        err(p.line, `Unknown easing "${easing}". Expected one of: ${EASINGS.join(', ')}.`,
          near ? `Did you mean "${near}"?` : undefined);
      }
    }
    const repeat = get(keys.repeat);
    if (repeat !== undefined) {
      if (repeat === 'infinite') anim.repeat = 'infinite';
      else if (Number.isFinite(Number(repeat))) anim.repeat = Number(repeat);
      else err(p.line, `repeat:"${repeat}" must be a number or infinite.`);
    }
    const direction = get(keys.direction);
    if (direction !== undefined) {
      if (DIRECTIONS.includes(direction)) anim.direction = direction as ObjectAnimation['direction'];
      else {
        const near = didYouMean(direction, DIRECTIONS);
        err(p.line, `Unknown direction "${direction}". Expected: left, right, up, down.`,
          near ? `Did you mean "${near}"?` : undefined);
      }
    }
    return anim;
  };

  /* ---- object creation ---- */
  const addObject = (
    p: ParsedLine,
    type: ObjectType,
    label: string | undefined,
    extraProps: (obj: StudioObject) => void,
  ): StudioObject => {
    const state = ensurePage(p.line);
    const defaults = OBJECT_DEFAULTS[type];
    const properties: ObjectProperties = { ...defaults.properties };
    if (label !== undefined) properties.text = label;
    const obj: StudioObject = {
      id: '',
      type,
      position: { x: 0, y: 0 },
      size: { ...defaults.size },
      properties,
      children: [],
      connections: [],
      groupId: null,
      visible: true,
      locked: false,
    };
    // id: explicit, else deterministic slug of the label
    const explicitId = str(p, 'id');
    if (explicitId) {
      if (state.objectIds.has(explicitId)) {
        const renamed = uniqueId(explicitId, state.objectIds);
        err(p.line, `Duplicate object id "${explicitId}" on page "${state.page.name}"; renamed to "${renamed}".`);
        obj.id = renamed;
      } else obj.id = explicitId;
    } else {
      obj.id = uniqueId(dommandSlug(label || type), state.objectIds);
    }
    state.objectIds.add(obj.id);

    const w = num(p, 'w') ?? num(p, 'width');
    const h = num(p, 'h') ?? num(p, 'height');
    if (w !== undefined) obj.size.width = w;
    if (h !== undefined) obj.size.height = h;
    const fill = str(p, 'fill');
    const color = str(p, 'color');
    const size = num(p, 'size') ?? num(p, 'font-size');
    if (fill !== undefined) properties.fill = fill;
    if (color !== undefined) properties.color = color;
    if (size !== undefined) properties.fontSize = size;
    const rotation = num(p, 'rotation');
    if (rotation !== undefined) properties.rotation = rotation;
    const visible = bool(p, 'visible');
    const locked = bool(p, 'locked');
    if (visible !== undefined) obj.visible = visible;
    if (locked !== undefined) obj.locked = locked;
    const codeTrigger = choice(p, 'code-trigger', CODE_TRIGGERS, 'code trigger');
    if (codeTrigger) properties.codeTrigger = codeTrigger as CodeTrigger;

    const anim = animationFrom(p, str(p, 'animate'), (k) => str(p, k), {
      delay: 'anim-delay', duration: 'anim-duration', easing: 'anim-easing',
      repeat: 'anim-repeat', direction: 'anim-direction',
    });
    if (anim) properties.animation = anim;

    extraProps(obj);

    const exploded = jsonProp(p, 'exploded-from');
    if (exploded) properties.explodedFrom = exploded as unknown as ObjectProperties['explodedFrom'];
    const propsJson = jsonProp(p, 'props-json');
    if (propsJson) Object.assign(properties, propsJson);
    const objJson = jsonProp(p, 'obj-json');
    if (objJson) {
      const { connections, ...rest } = objJson;
      Object.assign(obj, rest);
      if (connections !== undefined) connectionOverrides.set(obj, connections);
      obj.id = obj.id; // id already registered; obj-json never carries it
    }

    // placement intent
    const placement: Placement = {};
    const x = num(p, 'x');
    const y = num(p, 'y');
    if (x !== undefined) placement.explicitX = x;
    if (y !== undefined) placement.explicitY = y;
    const gap = num(p, 'gap') ?? 40;
    for (const kind of ['right-of', 'left-of', 'below', 'above'] as const) {
      const ref = str(p, kind);
      if (ref !== undefined) {
        if (placement.relative) warn(p.line, `Multiple relative placements; using ${kind}:${ref}.`);
        placement.relative = { kind, ref, gap, line: p.line };
      }
    }
    state.placements.set(obj.id, placement);

    const childrenRaw = str(p, 'children');
    if (childrenRaw !== undefined) {
      const refs = list(childrenRaw);
      deferred.push(() => {
        obj.children = refs.map((ref) => resolveObject(state, ref, p.line, 'child object')?.id ?? ref);
      });
    }
    const groupRef = str(p, 'group');
    const groupIdRef = str(p, 'group-id');
    if (groupIdRef !== undefined) {
      obj.groupId = groupIdRef;
    } else if (groupRef !== undefined) {
      deferred.push(() => {
        let group = state.page.groups.find((g) => g.id === groupRef || g.name === groupRef);
        if (!group) {
          const taken = new Set(state.page.groups.map((g) => g.id));
          group = {
            id: uniqueId(dommandSlug(groupRef), taken),
            name: groupRef, visible: true, locked: false,
          };
          state.page.groups.push(group);
        }
        obj.groupId = group.id;
      });
    }

    state.page.objects.push(obj);
    return obj;
  };

  const labelOf = (p: ParsedLine, argIndex = 0): string | undefined => {
    if (p.block !== undefined) return p.block;
    const textProp = str(p, 'text') ?? str(p, 'label');
    if (textProp !== undefined) return textProp;
    const arg = p.args[argIndex];
    if (!arg) return undefined;
    if (arg.kind === 'string') return arg.value;
    // Bare words join into a label: rect Web Server
    const words = p.args.slice(argIndex).filter((a) => a.kind !== 'arrow').map((a) => a.value);
    return words.length > 0 ? words.join(' ') : undefined;
  };

  const structureFrom = (p: ParsedLine): void => {
    const kindRaw = p.args[0]?.value;
    const state = ensurePage(p.line);
    if (!kindRaw || !(STRUCTURE_KINDS as string[]).includes(kindRaw)) {
      const near = kindRaw ? didYouMean(kindRaw, STRUCTURE_KINDS) : undefined;
      err(p.line,
        kindRaw
          ? `Unknown structure kind "${kindRaw}". Expected one of: ${STRUCTURE_KINDS.join(', ')}.`
          : `structure needs a kind: structure <${STRUCTURE_KINDS.join('|')}> "Title".`,
        near ? `Did you mean "${near}"?` : undefined);
      lastStructure = null;
      return;
    }
    const kind = kindRaw as StructureKind;
    const titleArg = p.args[1];
    const title = (titleArg?.kind === 'string' ? titleArg.value
      : p.args.slice(1).map((a) => a.value).join(' ') || undefined)
      ?? STRUCTURE_META[kind].label;

    const structureJson = jsonProp(p, 'structure-json');
    let config: StructureConfig;
    if (structureJson) {
      config = structureJson as unknown as StructureConfig;
    } else {
      const items: StructureItem[] = [];
      const itemsRaw = str(p, 'items');
      if (itemsRaw) {
        for (const segment of itemsRaw.split('|').map((s) => s.trim()).filter(Boolean)) {
          const colon = segment.indexOf(':');
          const itemLabel = (colon >= 0 ? segment.slice(0, colon) : segment).trim();
          const children = colon >= 0
            ? segment.slice(colon + 1).split(',').map((s) => s.trim()).filter(Boolean)
            : [];
          if (!itemLabel) continue;
          items.push({
            id: '',
            label: itemLabel,
            ...(children.length > 0 ? { children } : {}),
          });
        }
      }
      const options: StructureConfig['options'] = {};
      const direction = choice(p, 'direction', ['horizontal', 'vertical'], 'direction');
      if (direction) options.direction = direction as 'horizontal' | 'vertical';
      const variant = str(p, 'variant');
      if (variant !== undefined) {
        const allowed = STRUCTURE_META[kind].variants?.map((v) => v.value);
        if (allowed && !allowed.includes(variant)) {
          const near = didYouMean(variant, allowed);
          err(p.line, `Unknown variant "${variant}" for ${kind}. Expected: ${allowed.join(', ')}.`,
            near ? `Did you mean "${near}"?` : undefined);
        } else options.variant = variant;
      }
      const accent = str(p, 'accent');
      if (accent !== undefined) options.accent = accent;
      const center = str(p, 'center');
      if (center !== undefined) options.centerLabel = center;
      const showTitle = bool(p, 'show-title');
      if (showTitle !== undefined) options.showTitle = showTitle;

      let reveal: StructureConfig['reveal'];
      const revealRaw = str(p, 'reveal');
      // Python/MCP exporter splits the canonical reveal:stagger:250:fade
      // into reveal:<mode> reveal-ms:<ms> reveal-effect:<effect>; those
      // props also stand alone, defaulting the mode to stagger (as the
      // Python parser does).
      const revealMs = num(p, 'reveal-ms');
      const revealEffect = choice(
        p, 'reveal-effect', ['fade', 'pop', 'slide', 'draw'], 'reveal effect',
      );
      const revealOrder = choice(p, 'reveal-order', ['forward', 'reverse'], 'reveal order');
      if (revealRaw !== undefined || revealMs !== undefined
        || revealEffect !== undefined || revealOrder !== undefined) {
        const parts = revealRaw !== undefined ? revealRaw.split(':') : ['stagger'];
        const mode = parts[0];
        if (!['all', 'stagger', 'click-steps'].includes(mode)) {
          const near = didYouMean(mode, ['all', 'stagger', 'click-steps']);
          err(p.line, `Unknown reveal mode "${mode}". Expected all, stagger, or click-steps.`,
            near ? `Did you mean "${near}"?` : undefined);
        } else if (mode === 'all') {
          reveal = { mode: 'all' };
        } else {
          // Absent stagger/effect stay absent (renderer defaults: 250ms, fade),
          // so a serialized reveal round-trips exactly.
          reveal = { mode: mode as 'stagger' | 'click-steps' };
          for (const part of parts.slice(1)) {
            if (/^\d+$/.test(part)) reveal.staggerMs = Number(part);
            else if (['fade', 'pop', 'slide', 'draw'].includes(part)) {
              reveal.effect = part as NonNullable<StructureConfig['reveal']>['effect'];
            } else {
              const near = didYouMean(part, ['fade', 'pop', 'slide', 'draw']);
              err(p.line, `Unknown reveal effect "${part}". Expected fade, pop, slide, or draw.`,
                near ? `Did you mean "${near}"?` : undefined);
            }
          }
          // Explicit reveal-ms:/reveal-effect: win over the inline spec.
          if (revealMs !== undefined) reveal.staggerMs = revealMs;
          if (revealEffect !== undefined) {
            reveal.effect = revealEffect as NonNullable<StructureConfig['reveal']>['effect'];
          }
        }
        if (reveal && revealOrder === 'reverse') reveal.order = 'reverse';
        else if (reveal && revealOrder === 'forward' && reveal.mode !== 'all') reveal.order = 'forward';
      }
      config = {
        kind,
        title,
        items,
        ...(Object.keys(options).length > 0 ? { options } : {}),
        ...(reveal ? { reveal } : {}),
      };
    }

    const obj = addObject(p, 'structure', str(p, 'text') ?? str(p, 'label') ?? config.title, (o) => {
      o.size = { ...STRUCTURE_META[kind].defaultSize };
      const w = num(p, 'w') ?? num(p, 'width');
      const h = num(p, 'h') ?? num(p, 'height');
      if (w !== undefined) o.size.width = w;
      if (h !== undefined) o.size.height = h;
      o.properties.structure = config;
    });
    void state;
    lastStructure = { state: ensurePage(p.line), object: obj, line: p.line };
  };

  const itemFrom = (p: ParsedLine): void => {
    if (!lastStructure) {
      err(p.line, `${p.command} line has no structure above it to attach to.`,
        'Put a structure line first, then its item lines.');
      return;
    }
    const config = lastStructure.object.properties.structure;
    if (!config) {
      err(p.line, 'The structure above carries structure-json; item lines cannot extend it.');
      return;
    }
    const label = (p.args.length > 0 ? p.args.map((a) => a.value).join(' ') : undefined) ?? str(p, 'label');
    if (!label) {
      err(p.line, `${p.command} needs a quoted label: ${p.command} "Label".`);
      return;
    }
    const item: StructureItem = { id: str(p, 'id') ?? '', label };
    const color = str(p, 'color');
    if (color !== undefined) item.color = color;
    const icon = str(p, 'icon');
    if (icon !== undefined) item.icon = icon;
    const desc = str(p, 'desc') ?? str(p, 'description');
    if (desc !== undefined) item.description = desc;
    const children = list(str(p, 'children'));
    if (children.length > 0) item.children = children;
    const contentType = choice(p, 'content-type', TOGGLE_CONTENT_TYPES, 'toggle content type');
    if (contentType) item.contentType = contentType as ToggleContentType;
    const content = p.block ?? str(p, 'content');
    if (content !== undefined) item.content = content;
    const stepsRaw = str(p, 'steps');
    if (stepsRaw !== undefined) {
      const steps = stepsRaw.trimStart().startsWith('[')
        ? list(stepsRaw)
        : stepsRaw.split('|').map((s) => s.trim()).filter(Boolean);
      if (steps.length > 0) item.steps = steps;
    }
    const itemJson = jsonProp(p, 'item-json');
    if (itemJson) Object.assign(item, itemJson);
    const pageRef = str(p, 'page');
    const pageIdRef = str(p, 'page-id');
    if (pageIdRef !== undefined) item.pageId = pageIdRef;
    else if (pageRef !== undefined) {
      deferred.push(() => {
        const page = resolvePage(pageRef, false, p.line);
        if (page) item.pageId = page.id;
      });
    }
    config.items.push(item);
  };

  /* ---- main command dispatch ---- */
  for (const p of lines) {
    if (!(DOMMAND_COMMANDS as readonly string[]).includes(p.command)) {
      const near = didYouMean(p.command, DOMMAND_COMMANDS);
      err(p.line, `Unknown command "${p.command}".`,
        near ? `Did you mean "${near}"?` : undefined);
      continue;
    }
    checkProps(p);
    if (p.command !== 'item' && p.command !== 'toggle-item' && p.command !== 'structure') {
      // item lines attach to the most recent structure; anything else ends it
      if (!['animate', 'keyframes', 'trigger', 'code', 'connect', 'step', 'group', 'portal'].includes(p.command)) {
        lastStructure = null;
      }
    }
    if (p.command !== 'state' && p.command !== 'equation') {
      // state lines attach to the most recent equation; anything else ends it
      if (!['animate', 'keyframes', 'trigger', 'code', 'connect', 'step', 'group', 'portal'].includes(p.command)) {
        lastEquation = null;
      }
    }

    switch (p.command) {
      case 'project': {
        if (sawProjectLine) warn(p.line, 'Second project line; its values win.');
        sawProjectLine = true;
        projectName = p.args[0]?.value ?? projectName;
        projectId = str(p, 'id') ?? projectId;
        createdAt = str(p, 'created') ?? createdAt;
        updatedAt = str(p, 'updated') ?? updatedAt;
        const v = num(p, 'version');
        if (v !== undefined) version = v;
        format = str(p, 'format') ?? format;
        const active = str(p, 'active');
        const activeId = str(p, 'active-id');
        if (activeId !== undefined) activeRef = { ref: activeId, byId: true, line: p.line };
        else if (active !== undefined) activeRef = { ref: active, byId: false, line: p.line };
        const extra = jsonProp(p, 'extra-json');
        if (extra) projectExtra = { ...projectExtra, ...extra };
        break;
      }

      case 'page-group': {
        const name = p.args[0]?.value;
        if (!name) { err(p.line, 'page-group needs a quoted name: page-group "Folder".'); break; }
        let id = str(p, 'id') ?? dommandSlug(name);
        if (pageGroupIds.has(id)) {
          const renamed = uniqueId(id, pageGroupIds);
          err(p.line, `Duplicate page-group id "${id}"; renamed to "${renamed}".`);
          id = renamed;
        }
        pageGroupIds.add(id);
        if (pageGroups.some((g) => g.name === name)) {
          warn(p.line, `Page group name "${name}" is already used; group:"${name}" references will be ambiguous.`);
        }
        const group: PageGroup = { id, name };
        const color = str(p, 'color');
        if (color !== undefined) group.color = color;
        const collapsed = bool(p, 'collapsed');
        if (collapsed !== undefined) group.collapsed = collapsed;
        const extra = jsonProp(p, 'extra-json');
        if (extra) Object.assign(group, extra);
        pageGroups.push(group);
        break;
      }

      case 'page': {
        const name = p.args[0]?.value ?? `Page ${pageStates.length + 1}`;
        if (!p.args[0]) warn(p.line, `page without a name; called it "${name}".`);
        let id = str(p, 'id') ?? dommandSlug(name);
        if (pageIds.has(id)) {
          const renamed = uniqueId(id, pageIds);
          if (str(p, 'id')) err(p.line, `Duplicate page id "${id}"; renamed to "${renamed}".`);
          id = renamed;
        }
        pageIds.add(id);
        if (pageStates.some((s) => s.page.name === name)) {
          warn(p.line, `Page name "${name}" is already used; name references will be ambiguous.`);
        }
        const kindRaw = str(p, 'kind');
        let kind: Page['kind'];
        if (kindRaw !== undefined) {
          if (kindRaw === 'note' || kindRaw === 'document') kind = 'document';
          else if (kindRaw === 'canvas') kind = 'canvas';
          else {
            const near = didYouMean(kindRaw, ['canvas', 'note', 'document']);
            err(p.line, `Unknown page kind "${kindRaw}". Expected canvas or note.`,
              near ? `Did you mean "${near}"?` : undefined);
          }
        }
        const page: Page = {
          id, name,
          objects: [], connections: [], groups: [], steps: [],
          ...(kind === 'document'
            ? { kind, markdown: p.block ?? str(p, 'markdown') ?? '' }
            : kind === 'canvas' ? { kind } : {}),
        };
        const background = backgroundFrom(p);
        if (background) page.background = background;
        const extra = jsonProp(p, 'extra-json');
        if (extra) Object.assign(page, extra);
        let layout: DommandLayout = 'flow';
        const layoutRaw = str(p, 'layout');
        if (layoutRaw !== undefined) {
          if ((DOMMAND_LAYOUTS as string[]).includes(layoutRaw)) layout = layoutRaw as DommandLayout;
          else {
            const near = didYouMean(layoutRaw, DOMMAND_LAYOUTS);
            err(p.line, `Unknown layout "${layoutRaw}". Expected flow, grid, or radial.`,
              near ? `Did you mean "${near}"?` : undefined);
          }
        }
        const state: PageState = { page, layout, placements: new Map(), objectIds: new Set() };
        const parent = str(p, 'parent');
        const parentId = str(p, 'parent-id');
        if (parentId !== undefined) state.parentRef = { ref: parentId, byId: true, line: p.line };
        else if (parent !== undefined) state.parentRef = { ref: parent, byId: false, line: p.line };
        const group = str(p, 'group');
        const groupId = str(p, 'group-id');
        if (groupId !== undefined) state.groupRef = { ref: groupId, byId: true, line: p.line };
        else if (group !== undefined) state.groupRef = { ref: group, byId: false, line: p.line };
        if (bool(p, 'active')) activeRef = { ref: id, byId: true, line: p.line };
        pageStates.push(state);
        current = state;
        break;
      }

      case 'background': {
        const state = ensurePage(p.line);
        const bg = backgroundFrom(p, state.page.background);
        if (bg) state.page.background = bg;
        else if (p.args[0]) {
          state.page.background = {
            color: p.args[0].value,
            pattern: state.page.background?.pattern ?? 'none',
          };
        } else warn(p.line, 'background line with no bg:/pattern:/gradient: props; nothing changed.');
        break;
      }

      case 'markdown': {
        const state = ensurePage(p.line);
        const content = p.block ?? str(p, 'text') ?? p.args[0]?.value ?? '';
        if (state.page.kind === 'document' || state.page.objects.length === 0) {
          state.page.kind = 'document';
          state.page.markdown = content;
        } else {
          err(p.line, `markdown block on canvas page "${state.page.name}" which already has objects; use a kind:note page.`);
        }
        break;
      }

      case 'text': addObject(p, 'text', labelOf(p) ?? 'Text', () => {}); break;
      case 'rect':
        addObject(p, 'shape', labelOf(p) ?? 'Block', (o) => { o.properties.shape = 'rect'; });
        break;
      case 'circle':
        addObject(p, 'shape', labelOf(p) ?? 'Block', (o) => { o.properties.shape = 'circle'; });
        break;
      case 'shape': {
        const shapeKind = choice(p, 'shape', ['rect', 'circle'], 'shape kind');
        addObject(p, 'shape', labelOf(p) ?? 'Block', (o) => {
          o.properties.shape = (shapeKind as 'rect' | 'circle' | undefined) ?? 'rect';
        });
        break;
      }
      case 'note': addObject(p, 'note', labelOf(p) ?? '', () => {}); break;
      case 'image':
        addObject(p, 'image', labelOf(p) ?? '', (o) => {
          const src = str(p, 'src');
          if (src !== undefined) o.properties.src = src;
          else warn(p.line, 'image without src:; it will render as an empty frame.');
          const alt = str(p, 'alt');
          if (alt !== undefined) o.properties.alt = alt;
        });
        break;
      case 'container': {
        const obj = addObject(p, 'container', labelOf(p) ?? 'Container', () => {});
        // portal:"Page Name" is the Python/MCP exporter's alias for
        // linked-page: (a page name, id, or slug — resolved like one).
        const linked = str(p, 'linked-page') ?? str(p, 'portal');
        const linkedId = str(p, 'linked-page-id');
        if (linkedId !== undefined || linked !== undefined) {
          const state = ensurePage(p.line);
          deferred.push(() => {
            const page = resolvePage(linkedId ?? linked!, linkedId !== undefined, p.line);
            if (page) {
              if (page.id === state.page.id) err(p.line, 'A portal cannot link to its own page.');
              else obj.properties.linkedPageId = page.id;
            }
          });
        }
        break;
      }
      case 'drawing':
        addObject(p, 'drawing', labelOf(p), (o) => {
          const pointsRaw = str(p, 'points');
          if (pointsRaw !== undefined) {
            const points: { x: number; y: number }[] = [];
            // Canonical points:"x,y;x,y"; the Python/MCP exporter
            // space-separates instead: points:"x,y x,y". Accept both.
            for (const pair of pointsRaw.split(/[\s;]+/).filter(Boolean)) {
              const m = /^(-?[\d.]+),(-?[\d.]+)$/.exec(pair);
              if (m) points.push({ x: Number(m[1]), y: Number(m[2]) });
              else err(p.line, `Drawing point "${pair}" is not in x,y form.`);
            }
            o.properties.points = points;
            if (str(p, 'w') === undefined && str(p, 'width') === undefined && points.length > 0) {
              o.size.width = Math.max(12, Math.max(...points.map((pt) => pt.x)));
            }
            if (str(p, 'h') === undefined && str(p, 'height') === undefined && points.length > 0) {
              o.size.height = Math.max(12, Math.max(...points.map((pt) => pt.y)));
            }
          }
          const stroke = str(p, 'stroke');
          if (stroke !== undefined) o.properties.stroke = stroke;
          const strokeWidth = num(p, 'stroke-width');
          if (strokeWidth !== undefined) o.properties.strokeWidth = strokeWidth;
        });
        break;
      case 'plugin':
        addObject(p, 'plugin', labelOf(p) ?? 'Plugin card', (o) => {
          const pluginId = str(p, 'plugin-id') ?? str(p, 'plugin');
          if (pluginId !== undefined) o.properties.pluginId = pluginId;
          const pluginType = str(p, 'plugin-type') ?? str(p, 'type');
          if (pluginType !== undefined) o.properties.pluginType = pluginType;
          const pluginTitle = str(p, 'plugin-title') ?? str(p, 'title');
          if (pluginTitle !== undefined) o.properties.pluginTitle = pluginTitle;
          const pluginIcon = str(p, 'plugin-icon') ?? str(p, 'icon');
          if (pluginIcon !== undefined) o.properties.pluginIcon = pluginIcon;
        });
        break;
      case 'structure': structureFrom(p); break;
      case 'item':
      case 'toggle-item': itemFrom(p); break;
      case 'quiz': {
        const question = p.block
          ?? (p.args.length > 0 ? p.args.map((a) => a.value).join(' ') : undefined);
        if (!question) {
          err(p.line, 'quiz needs a quoted question: quiz "Question?" answer:"Answer".');
          break;
        }
        const kindRaw = str(p, 'kind');
        const kind = choice(p, 'kind', QUIZ_KINDS, 'quiz kind') ?? 'flashcard';
        const kindValid = kindRaw === undefined || (QUIZ_KINDS as string[]).includes(kindRaw);
        const choicesRaw = str(p, 'choices');
        let choices: string[] | undefined;
        if (choicesRaw !== undefined) {
          if (choicesRaw.trimStart().startsWith('[')) {
            try {
              const parsed: unknown = JSON.parse(choicesRaw);
              if (Array.isArray(parsed)) {
                choices = parsed.filter((c): c is string => typeof c === 'string');
              } else err(p.line, 'choices: JSON form must be an array of strings.');
            } catch {
              err(p.line, 'choices: does not hold valid JSON.');
            }
          } else {
            choices = choicesRaw.split('|').map((c) => c.trim()).filter(Boolean);
          }
        }
        const answer = str(p, 'answer');
        if (answer === undefined) {
          err(p.line, 'quiz needs an answer: quiz "Question?" answer:"Answer".',
            kind === 'choice' ? 'For kind:choice also give choices:"a|b|c" containing the answer.' : undefined);
        }
        const warnings: string[] = [];
        const quiz: QuizConfig | undefined = answer === undefined || !kindValid
          ? undefined
          : normalizeQuiz(
              {
                question,
                kind,
                ...(choices ? { choices } : {}),
                answer,
                ...(str(p, 'hint') !== undefined ? { hint: str(p, 'hint') } : {}),
                ...(str(p, 'explanation') !== undefined
                  ? { explanation: str(p, 'explanation') }
                  : {}),
              },
              warnings,
              'quiz',
            );
        for (const message of warnings) {
          if (quiz) warn(p.line, message);
          else err(p.line, message);
        }
        const shapeKind = choice(p, 'shape', ['rect', 'circle'], 'shape kind');
        const label = str(p, 'text') ?? str(p, 'label') ?? question;
        addObject(p, shapeKind ? 'shape' : 'text', label, (o) => {
          if (shapeKind) o.properties.shape = shapeKind as 'rect' | 'circle';
          if (quiz) o.properties.quiz = quiz;
        });
        break;
      }

      case 'chart': {
        // Positional arg is the chart title; text: overrides only the
        // object's plain label (serializer emits both when they differ).
        const title = (p.args.length > 0
          ? p.args.map((a) => a.value).join(' ')
          : labelOf(p)) ?? 'Chart';
        let config: ChartConfig | undefined;
        const chartJson = jsonProp(p, 'chart-json');
        if (chartJson) {
          const error = chartConfigError(chartJson);
          if (error) err(p.line, `Invalid chart-json: ${error}`);
          else config = normalizeChart(chartJson)!;
        } else {
          const kindRaw = str(p, 'kind');
          const kind = choice(p, 'kind', CHART_KINDS, 'chart kind') ?? 'bar';
          let rows = defaultChart().rows;
          const dataRaw = str(p, 'data');
          let dataJson: unknown;
          if (str(p, 'data-json') !== undefined) {
            try {
              dataJson = JSON.parse(str(p, 'data-json')!);
            } catch {
              err(p.line, 'Prop "data-json:" does not hold valid JSON.');
            }
          }
          if (dataJson !== undefined) {
            const candidate = { kind, title, rows: dataJson };
            const error = chartConfigError(candidate);
            if (error) err(p.line, `Invalid data-json: ${error}`);
            else rows = normalizeChart(candidate)!.rows;
          } else if (dataRaw !== undefined) {
            const decoded = decodeChartData(dataRaw);
            if (decoded.error) err(p.line, decoded.error);
            else rows = decoded.rows;
          }
          const valuesRaw = str(p, 'values');
          const candidate: ChartConfig = {
            kind: kind as ChartConfig['kind'],
            title,
            rows,
            ...(str(p, 'x-label') !== undefined ? { xLabel: str(p, 'x-label') } : {}),
            ...(str(p, 'y-label') !== undefined ? { yLabel: str(p, 'y-label') } : {}),
            ...(valuesRaw === 'false' ? { showValues: false } : {}),
          };
          if (valuesRaw !== undefined && valuesRaw !== 'true' && valuesRaw !== 'false') {
            err(p.line, `values:"${valuesRaw}" must be true or false.`);
          }
          const error = kindRaw !== undefined && !(CHART_KINDS as string[]).includes(kindRaw)
            ? null
            : chartConfigError(candidate);
          if (error) err(p.line, `Invalid chart: ${error}`);
          else config = normalizeChart(candidate)!;
        }
        addObject(p, 'chart', str(p, 'text') ?? config?.title ?? title, (o) => {
          o.properties.chart = config ?? defaultChart();
        });
        break;
      }
      case 'slider': {
        const label = p.args.length > 0
          ? p.args.map((a) => a.value).join(' ')
          : labelOf(p);
        let config: SliderConfig | undefined;
        const sliderJson = jsonProp(p, 'slider-json');
        if (sliderJson) {
          const error = sliderConfigError(sliderJson);
          if (error) err(p.line, `Invalid slider-json: ${error}`);
          else config = normalizeSlider(sliderJson)!;
        } else {
          const name = str(p, 'name');
          if (!name) {
            err(p.line, 'slider needs a variable name: slider "Users" name:users value:120 min:0 max:500 step:10.');
          }
          const candidate: SliderConfig = {
            name: name ?? 'value',
            label: label ?? name ?? 'Value',
            value: num(p, 'value') ?? 50,
            min: num(p, 'min') ?? 0,
            max: num(p, 'max') ?? 100,
            step: num(p, 'step') ?? 1,
            ...(str(p, 'unit') !== undefined ? { unit: str(p, 'unit') } : {}),
          };
          const error = name ? sliderConfigError(candidate) : null;
          if (error) err(p.line, `Invalid slider: ${error}`);
          else if (name) config = normalizeSlider(candidate)!;
        }
        addObject(p, 'slider', str(p, 'text') ?? config?.label ?? label ?? 'Value', (o) => {
          o.properties.slider = config ?? defaultSlider();
        });
        break;
      }


      case 'equation': {
        const label = p.args.length > 0
          ? p.args.map((a) => a.value).join(' ')
          : undefined;
        let config: EquationConfig | undefined;
        const equationJson = jsonProp(p, 'equation-json');
        if (equationJson) {
          const error = equationConfigError(equationJson);
          if (error) err(p.line, `Invalid equation-json: ${error}`);
          else config = normalizeEquation(equationJson)!;
        } else {
          const statesRaw = str(p, 'states');
          const latexRaw = str(p, 'latex') ?? p.block;
          const states = statesRaw !== undefined
            ? statesRaw.split(';;').map((st) => st.trim()).filter(Boolean)
            : latexRaw !== undefined
              ? [latexRaw]
              : [];
          const alignRaw = str(p, 'align');
          const align = choice(p, 'align', EQUATION_ALIGNS, 'equation align');
          const display = bool(p, 'display');
          const stateIndex = num(p, 'state-index');
          // States may still arrive via following `state` lines, so an
          // empty states list is finalized after the whole script.
          config = {
            states,
            ...(stateIndex !== undefined ? { stateIndex } : {}),
            ...(display !== undefined ? { display } : {}),
            ...(align ? { align: align as EquationConfig['align'] } : {}),
          };
          if (alignRaw !== undefined && !align) config.align = undefined;
        }
        const hasStates = (config?.states.length ?? 0) > 0;
        const text = str(p, 'text') ?? label ?? 'Equation';
        const obj = addObject(p, 'equation', text, (o) => {
          const cfg: EquationConfig = config ?? defaultEquation();
          // color:/size: double as the equation color/font size (but
          // equation-json is verbatim — common props stay separate).
          if (!equationJson && typeof o.properties.color === 'string' && str(p, 'color') !== undefined) {
            cfg.color = o.properties.color;
          }
          if (!equationJson && typeof o.properties.fontSize === 'number' && (str(p, 'size') !== undefined || str(p, 'font-size') !== undefined)) {
            cfg.fontSize = o.properties.fontSize;
          }
          o.properties.equation = cfg;
        });
        // No states anywhere yet: the label itself is the LaTeX, unless
        // state lines follow (finalize decides once the script ends).
        if (!hasStates && !equationJson) {
          (obj.properties.equation as EquationConfig).states = [];
          obj.properties.text = text;
        }
        lastEquation = { object: obj, line: p.line };
        allEquations.push(lastEquation);
        break;
      }
      case 'state': {
        const latex = p.block
          ?? (p.args.length > 0 ? p.args.map((a) => a.value).join(' ') : undefined);
        if (!lastEquation) {
          err(p.line, 'state line without an equation above it.', 'Put an equation line first, then its state lines.');
          break;
        }
        if (!latex) {
          err(p.line, 'state needs quoted LaTeX: state "x^2 + 1 = 0".');
          break;
        }
        const cfg = lastEquation.object.properties.equation as EquationConfig;
        cfg.states = [...cfg.states, latex];
        break;
      }

      case 'connect': {
        const state = ensurePage(p.line);
        const refs = p.args.filter((a) => a.kind !== 'arrow');
        const fromRef = refs[0]?.value;
        const toRef = refs[1]?.value;
        const label = str(p, 'label') ?? refs[2]?.value;
        if (!fromRef || !toRef) {
          err(p.line, 'connect needs two objects: connect A -> B "label".');
          break;
        }
        const connId = str(p, 'id');
        const extra = jsonProp(p, 'extra-json');
        deferred.push(() => {
          const from = resolveObject(state, fromRef, p.line);
          const to = resolveObject(state, toRef, p.line);
          if (!from || !to) return;
          const taken = new Set(state.page.connections.map((c) => c.id));
          let id = connId ?? `conn-${from.id}-${to.id}`;
          if (taken.has(id)) {
            const renamed = uniqueId(id, taken);
            if (connId) err(p.line, `Duplicate connection id "${id}"; renamed to "${renamed}".`);
            id = renamed;
          }
          const connection: Connection = {
            id, fromId: from.id, toId: to.id,
            ...(label !== undefined ? { label } : {}),
          };
          if (extra) Object.assign(connection, extra);
          state.page.connections.push(connection);
          if (!from.connections.includes(id)) from.connections.push(id);
          if (!to.connections.includes(id)) to.connections.push(id);
        });
        break;
      }

      case 'group': {
        const state = ensurePage(p.line);
        const name = p.args[0]?.value;
        if (!name) { err(p.line, 'group needs a quoted name: group "Name" members:A,B.'); break; }
        const members = list(str(p, 'members'));
        const groupId = str(p, 'id');
        const visible = bool(p, 'visible');
        const locked = bool(p, 'locked');
        const exploded = jsonProp(p, 'exploded-from');
        const extra = jsonProp(p, 'extra-json');
        deferred.push(() => {
          let group = groupId
            ? state.page.groups.find((g) => g.id === groupId)
            : state.page.groups.find((g) => g.name === name);
          if (!group) {
            const taken = new Set(state.page.groups.map((g) => g.id));
            let id = groupId ?? dommandSlug(name);
            if (taken.has(id)) {
              const renamed = uniqueId(id, taken);
              if (groupId) err(p.line, `Duplicate group id "${id}"; renamed to "${renamed}".`);
              id = renamed;
            }
            group = { id, name, visible: true, locked: false };
            state.page.groups.push(group);
          }
          group.name = name;
          if (visible !== undefined) group.visible = visible;
          if (locked !== undefined) group.locked = locked;
          if (exploded) group.explodedFrom = exploded as unknown as Group['explodedFrom'];
          if (extra) Object.assign(group, extra);
          let memberCount = 0;
          for (const ref of members) {
            const obj = resolveObject(state, ref, p.line, 'group member');
            if (obj) { obj.groupId = group.id; memberCount += 1; }
          }
          if (memberCount < 2) {
            warn(p.line, `Group "${name}" has ${memberCount} member(s); groups with fewer than two members are dissolved on import.`);
          }
        });
        break;
      }

      case 'step': {
        const state = ensurePage(p.line);
        const title = p.args[0]?.value ?? `Step ${state.page.steps!.length + 1}`;
        const refs = list(str(p, 'objects'));
        const note = str(p, 'note');
        const cameraRaw = str(p, 'camera');
        let camera: PresentationStep['camera'];
        if (cameraRaw !== undefined) {
          const parts = cameraRaw.split(',').map((s) => Number(s.trim()));
          if (parts.length === 3 && parts.every(Number.isFinite)) {
            camera = { x: parts[0], y: parts[1], zoom: parts[2] };
          } else err(p.line, `camera:"${cameraRaw}" must be x,y,zoom numbers.`);
        }
        const stepId = str(p, 'id');
        const extra = jsonProp(p, 'extra-json');
        deferred.push(() => {
          const taken = new Set(state.page.steps!.map((s) => s.id));
          let id = stepId ?? dommandSlug(title);
          if (taken.has(id)) {
            const renamed = uniqueId(id, taken);
            if (stepId) err(p.line, `Duplicate step id "${id}"; renamed to "${renamed}".`);
            id = renamed;
          }
          const objectIds: string[] = [];
          for (const ref of refs) {
            const obj = resolveObject(state, ref, p.line, 'step object');
            if (obj) objectIds.push(obj.id);
          }
          const step: PresentationStep = {
            id, title, objectIds,
            ...(camera ? { camera } : {}),
            ...(note !== undefined ? { note } : {}),
          };
          if (extra) Object.assign(step, extra);
          state.page.steps!.push(step);
        });
        break;
      }

      case 'portal': {
        const state = ensurePage(p.line);
        const refs = p.args.filter((a) => a.kind !== 'arrow');
        const fromRef = refs[0]?.value;
        const pageRef = str(p, 'page') ?? refs[1]?.value;
        const pageIdRef = str(p, 'page-id');
        if (!fromRef || (pageRef === undefined && pageIdRef === undefined)) {
          err(p.line, 'portal needs an object and a page: portal A -> "Page Name".');
          break;
        }
        deferred.push(() => {
          const obj = resolveObject(state, fromRef, p.line, 'portal object');
          const page = resolvePage(pageIdRef ?? pageRef!, pageIdRef !== undefined, p.line);
          if (!obj || !page) return;
          if (page.id === state.page.id) {
            err(p.line, 'A portal cannot link to its own page.');
            return;
          }
          obj.properties.linkedPageId = page.id;
        });
        break;
      }

      case 'animate': {
        const state = ensurePage(p.line);
        const ref = p.args[0]?.value;
        if (!ref) { err(p.line, 'animate needs an object: animate A preset:pop.'); break; }
        // preset:pop canonical; bare preset word (animate A pop) is the
        // Python/MCP exporter's form.
        const presetRaw = str(p, 'preset') ?? p.args[1]?.value;
        if (!presetRaw) { err(p.line, 'animate needs a preset: animate A preset:pop.'); break; }
        const anim = animationFrom(p, presetRaw, (k) => str(p, k), {
          delay: 'delay', duration: 'duration', easing: 'easing',
          repeat: 'repeat', direction: 'direction',
        });
        if (anim) {
          deferred.push(() => {
            const obj = resolveObject(state, ref, p.line);
            if (obj) obj.properties.animation = anim;
          });
        }
        break;
      }

      case 'keyframes': {
        const state = ensurePage(p.line);
        const ref = p.args[0]?.value;
        if (!ref) { err(p.line, 'keyframes needs an object: keyframes A duration:1000 opacity:"0@0,1@1".'); break; }
        const kf = parseKeyframesSpec(p, (k) => str(p, k), '');
        if (!kf) {
          err(p.line, 'keyframes line has no tracks; add e.g. opacity:"0@0,1@1".');
          break;
        }
        deferred.push(() => {
          const obj = resolveObject(state, ref, p.line);
          if (obj) obj.properties.keyframes = kf;
        });
        break;
      }

      case 'trigger': {
        const state = ensurePage(p.line);
        const ref = p.args[0]?.value;
        if (!ref) { err(p.line, 'trigger needs a source object: trigger A event:click target:B preset:pop.'); break; }
        // Canonical props, plus the Python/MCP exporter's bare form:
        // trigger A click -> B pulse (bare event, arrow target, bare
        // preset; each part optional, props win when both are given).
        let bareEvent: string | undefined;
        let bareTarget: string | undefined;
        let barePreset: string | undefined;
        let bareMalformed = false;
        const rest = p.args.slice(1);
        for (let i = 0; i < rest.length; i += 1) {
          const token = rest[i];
          if (token.kind === 'arrow') {
            const target = rest[i + 1];
            if (!target || target.kind === 'arrow') {
              err(p.line, 'trigger -> needs a target object: trigger A click -> B pulse.');
              bareMalformed = true;
              break;
            }
            bareTarget = target.value;
            i += 1;
          } else if (bareEvent === undefined && barePreset === undefined
            && TRIGGER_EVENT_NAMES.includes(token.value)) {
            bareEvent = token.value;
          } else if (barePreset === undefined) {
            barePreset = token.value;
          } else {
            err(p.line, `Unexpected "${token.value}" on trigger line.`,
              'Form: trigger A event:click target:B preset:pop');
            bareMalformed = true;
            break;
          }
        }
        if (bareMalformed) break;
        const eventRaw = str(p, 'event') ?? bareEvent ?? 'click';
        if (!TRIGGER_EVENT_NAMES.includes(eventRaw)) {
          const near = didYouMean(eventRaw, TRIGGER_EVENT_NAMES);
          err(p.line, `Unknown trigger event "${eventRaw}". Expected: ${TRIGGER_EVENT_NAMES.join(', ')}.`,
            near ? `Did you mean "${near}"?` : undefined);
          break;
        }
        const presetRaw = str(p, 'preset') ?? barePreset;
        if (presetRaw !== undefined && !PRESETS.includes(presetRaw)) {
          const near = didYouMean(presetRaw, PRESETS);
          err(p.line, `Unknown animation preset "${presetRaw}".`,
            near ? `Did you mean "${near}"?` : undefined);
          break;
        }
        const kf = parseKeyframesSpec(p, (k) => str(p, k), 'kf-');
        const targetRef = str(p, 'target') ?? bareTarget;
        const delay = num(p, 'delay');
        const triggerId = str(p, 'id');
        deferred.push(() => {
          const source = resolveObject(state, ref, p.line, 'trigger source');
          if (!source) return;
          let targetId: string | undefined;
          if (targetRef !== undefined) {
            const target = resolveObject(state, targetRef, p.line, 'trigger target');
            if (!target) return;
            if (target.id !== source.id) targetId = target.id;
          }
          const existing = source.properties.triggers ?? [];
          const taken = new Set(existing.map((t) => t.id));
          let id = triggerId ?? `${source.id}-trigger-${existing.length + 1}`;
          if (taken.has(id)) {
            const renamed = uniqueId(id, taken);
            if (triggerId) err(p.line, `Duplicate trigger id "${id}"; renamed to "${renamed}".`);
            id = renamed;
          }
          const trigger: AnimationTrigger = {
            id,
            event: eventRaw as TriggerEvent,
            ...(delay !== undefined ? { delayMs: delay } : {}),
            action: {
              type: 'animate',
              ...(targetId ? { targetId } : {}),
              ...(presetRaw ? { preset: presetRaw as AnimationPreset } : {}),
              ...(kf ? { keyframes: kf } : {}),
            },
          };
          source.properties.triggers = [...existing, trigger];
        });
        break;
      }

      case 'trigger-json': {
        const state = ensurePage(p.line);
        const ref = p.args[0]?.value;
        const raw = p.args[1]?.value ?? p.block;
        if (!ref || raw === undefined) {
          err(p.line, 'trigger-json needs an object and a JSON string: trigger-json A "{…}".');
          break;
        }
        let parsed: unknown;
        try { parsed = JSON.parse(raw); } catch {
          err(p.line, 'trigger-json value is not valid JSON.');
          break;
        }
        deferred.push(() => {
          const obj = resolveObject(state, ref, p.line, 'trigger source');
          if (!obj) return;
          obj.properties.triggers = [
            ...(obj.properties.triggers ?? []),
            parsed as AnimationTrigger,
          ];
        });
        break;
      }

      case 'code': {
        const target = p.args[0]?.value;
        // Canonical trigger:click prop; the Python/MCP exporter writes
        // the trigger as a bare word: code A click """ … """.
        const rest = p.args.slice(1);
        let bareTrigger: string | undefined;
        if (rest[0]?.kind === 'word' && CODE_TRIGGERS.includes(rest[0].value)) {
          bareTrigger = rest[0].value;
          rest.shift();
        } else if (p.block !== undefined && rest[0]?.kind === 'word') {
          const near = didYouMean(rest[0].value, CODE_TRIGGERS);
          err(p.line, `Unknown code trigger "${rest[0].value}". Expected: ${CODE_TRIGGERS.join(', ')}.`,
            near ? `Did you mean "${near}"?` : undefined);
          rest.shift();
        }
        const code = p.block ?? rest[0]?.value;
        if (!target || code === undefined) {
          err(p.line, 'code needs a target and a """ block: code project """ … """ or code A """ … """.');
          break;
        }
        if (target === 'project') {
          projectCode = code;
        } else {
          const state = ensurePage(p.line);
          const trigger = choice(p, 'trigger', CODE_TRIGGERS, 'code trigger')
            ?? choice(p, 'code-trigger', CODE_TRIGGERS, 'code trigger')
            ?? bareTrigger;
          deferred.push(() => {
            const obj = resolveObject(state, target, p.line, 'code target');
            if (!obj) return;
            obj.properties.code = code;
            if (trigger) obj.properties.codeTrigger = trigger as CodeTrigger;
          });
        }
        break;
      }

      default:
        break;
    }
  }

  /* ---- deferred reference resolution ---- */
  for (const run of deferred) run();
  // Equation finalize: no states from props/state lines means the label
  // was the LaTeX. Then strict-validate; invalid configs are errors and
  // fall back to the repaired normalize (dangerous commands stripped).
  for (const { object, line } of allEquations) {
    const cfg = object.properties.equation as EquationConfig | undefined;
    if (!cfg) continue;
    if (!Array.isArray(cfg.states) || cfg.states.length === 0) {
      const label = typeof object.properties.text === 'string' && object.properties.text
        ? object.properties.text
        : 'E = mc^2';
      cfg.states = [label];
    }
    const error = equationConfigError(cfg);
    if (error) {
      err(line, `Invalid equation: ${error}`);
      object.properties.equation = normalizeEquation(cfg) ?? defaultEquation();
    } else {
      object.properties.equation = normalizeEquation(cfg)!;
    }
  }
  for (const [obj, connections] of connectionOverrides) {
    (obj as unknown as Record<string, unknown>).connections = connections;
  }

  if (pageStates.length === 0) {
    ensurePage(1);
  }

  // Page parent/group references (pages may be declared in any order).
  for (const state of pageStates) {
    if (state.parentRef) {
      const parent = resolvePage(state.parentRef.ref, state.parentRef.byId, state.parentRef.line);
      if (parent) {
        if (parent.id === state.page.id) {
          err(state.parentRef.line, `Page "${state.page.name}" cannot be its own parent.`);
        } else state.page.parentPageId = parent.id;
      }
    }
    if (state.groupRef) {
      const { ref, byId, line } = state.groupRef;
      const group = pageGroups.find((g) => g.id === ref)
        ?? (!byId ? pageGroups.find((g) => g.name === ref) : undefined)
        ?? (!byId ? pageGroups.find((g) => dommandSlug(g.name) === dommandSlug(ref)) : undefined);
      if (group) state.page.groupId = group.id;
      else {
        const near = didYouMean(ref, pageGroups.flatMap((g) => [g.id, g.name]));
        err(line, `No page-group "${ref}". Declare it with: page-group "${ref}".`,
          near ? `Did you mean "${near}"?` : undefined);
      }
    }
  }

  /* ---- structure item ids/colors/counts ---- */
  for (const state of pageStates) {
    for (const obj of state.page.objects) {
      const config = obj.properties.structure;
      if (obj.type !== 'structure' || !config || !Array.isArray(config.items)) continue;
      const meta = STRUCTURE_META[config.kind];
      if (meta && (config.items.length < meta.minItems || config.items.length > meta.maxItems)) {
        warn(1, `Structure "${config.title}" (${config.kind}) has ${config.items.length} item(s); ${config.kind} holds ${meta.minItems === meta.maxItems ? meta.minItems : `${meta.minItems}-${meta.maxItems}`}. It will be repaired on import.`);
      }
      const taken = new Set<string>();
      config.items.forEach((item, index) => {
        if (!item.id || taken.has(item.id)) {
          item.id = uniqueId(item.id || `${obj.id}-item-${index + 1}`, taken);
        }
        taken.add(item.id);
        if (!item.color) item.color = STRUCTURE_PALETTE[index % STRUCTURE_PALETTE.length];
        if (config.kind === 'toggles' && !item.contentType) item.contentType = 'explanation';
      });
    }
  }

  /* ---- auto-layout ---- */
  interface Rect { x: number; y: number; w: number; h: number }
  const rectOf = (o: StudioObject): Rect => ({
    x: o.position.x, y: o.position.y, w: o.size.width, h: o.size.height,
  });
  const overlaps = (a: Rect, b: Rect, pad = 0): boolean =>
    a.x - pad < b.x + b.w && a.x + a.w + pad > b.x
    && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;

  for (const state of pageStates) {
    const objects = state.page.objects;
    const placed: Rect[] = [];
    const auto: StudioObject[] = [];
    const relative: StudioObject[] = [];
    for (const obj of objects) {
      const placement = state.placements.get(obj.id) ?? {};
      if (placement.relative) { relative.push(obj); continue; }
      if (placement.explicitX !== undefined && placement.explicitY !== undefined) {
        obj.position = { x: placement.explicitX, y: placement.explicitY };
        placed.push(rectOf(obj));
      } else auto.push(obj);
    }

    const findFree = (obj: StudioObject, startX: number, startY: number): { x: number; y: number } => {
      // Deterministic scan for a non-overlapping spot near the candidate.
      for (let row = 0; row < 200; row += 1) {
        for (let col = 0; col < 60; col += 1) {
          const candidate = {
            x: startX + col * 20, y: startY + row * 20,
            w: obj.size.width, h: obj.size.height,
          };
          if (candidate.x + candidate.w > 2400 && col > 0) break;
          if (!placed.some((r) => overlaps(candidate, r, 12))) {
            return { x: candidate.x, y: candidate.y };
          }
        }
      }
      return { x: startX, y: startY + placed.length * 20 };
    };

    if (state.layout === 'grid' && auto.length > 0) {
      const cellW = Math.max(...auto.map((o) => o.size.width)) + 40;
      const cellH = Math.max(...auto.map((o) => o.size.height)) + 40;
      const cols = Math.max(1, Math.min(4, Math.floor(1240 / cellW)));
      let index = 0;
      for (const obj of auto) {
        let spot: { x: number; y: number } | undefined;
        while (!spot) {
          const candidate = {
            x: 60 + (index % cols) * cellW,
            y: 60 + Math.floor(index / cols) * cellH,
            w: obj.size.width, h: obj.size.height,
          };
          index += 1;
          if (!placed.some((r) => overlaps(candidate, r, 12))) spot = candidate;
          if (index > auto.length + placed.length + 100) {
            spot = findFree(obj, 60, 60 + Math.floor(index / cols) * cellH);
          }
        }
        obj.position = { x: spot.x, y: spot.y };
        placed.push(rectOf(obj));
      }
    } else if (state.layout === 'radial' && auto.length > 0) {
      if (auto.length === 1) {
        const spot = findFree(auto[0], 400, 280);
        auto[0].position = spot;
        placed.push(rectOf(auto[0]));
      } else {
        const maxDim = Math.max(...auto.map((o) => Math.max(o.size.width, o.size.height)));
        const radius = Math.max(
          280,
          (maxDim + 60) / (2 * Math.sin(Math.PI / auto.length)),
        );
        const cx = 60 + radius + maxDim / 2;
        const cy = 60 + radius + maxDim / 2;
        auto.forEach((obj, i) => {
          const angle = -Math.PI / 2 + (i / auto.length) * Math.PI * 2;
          obj.position = {
            x: Math.round(cx + Math.cos(angle) * radius - obj.size.width / 2),
            y: Math.round(cy + Math.sin(angle) * radius - obj.size.height / 2),
          };
        });
        // Deterministic separation pass (explicit objects are immovable).
        for (let iter = 0; iter < 300; iter += 1) {
          let moved = false;
          for (const obj of auto) {
            for (const obstacle of placed) {
              if (overlaps(rectOf(obj), obstacle, 12)) {
                const spot = findFree(obj, Math.max(60, obj.position.x), obj.position.y + obj.size.height + 40);
                obj.position = spot;
                moved = true;
              }
            }
          }
          for (let i = 0; i < auto.length; i += 1) {
            for (let j = i + 1; j < auto.length; j += 1) {
              const a = auto[i];
              const b = auto[j];
              if (!overlaps(rectOf(a), rectOf(b), 12)) continue;
              const dx = (b.position.x + b.size.width / 2) - (a.position.x + a.size.width / 2);
              const dy = (b.position.y + b.size.height / 2) - (a.position.y + a.size.height / 2);
              const dist = Math.hypot(dx, dy) || 1;
              const push = 24;
              a.position.x -= Math.round((dx / dist) * push);
              a.position.y -= Math.round((dy / dist) * push);
              b.position.x += Math.round((dx / dist) * push);
              b.position.y += Math.round((dy / dist) * push);
              moved = true;
            }
          }
          if (!moved) break;
        }
        for (const obj of auto) placed.push(rectOf(obj));
      }
    } else {
      // flow: left-to-right shelves
      let cursorX = 60;
      let cursorY = 60;
      let rowH = 0;
      for (const obj of auto) {
        let spot: { x: number; y: number } | undefined;
        let guard = 0;
        while (!spot && guard < 500) {
          guard += 1;
          if (cursorX + obj.size.width > 1260 && cursorX > 60) {
            cursorX = 60;
            cursorY += rowH + 40;
            rowH = 0;
          }
          const candidate = { x: cursorX, y: cursorY, w: obj.size.width, h: obj.size.height };
          const blocker = placed.find((r) => overlaps(candidate, r, 12));
          if (!blocker) spot = candidate;
          else if (blocker.x + blocker.w + 40 + obj.size.width <= 1260) {
            cursorX = blocker.x + blocker.w + 40;
          } else {
            cursorX = 60;
            cursorY = Math.max(cursorY + rowH + 40, blocker.y + blocker.h + 40);
            rowH = 0;
          }
        }
        if (!spot) spot = findFree(obj, 60, cursorY);
        obj.position = { x: spot.x, y: spot.y };
        placed.push(rectOf(obj));
        cursorX = spot.x + obj.size.width + 40;
        rowH = Math.max(rowH, obj.size.height);
      }
    }

    // Partial explicit coordinates override the auto placement.
    for (const obj of auto) {
      const placement = state.placements.get(obj.id) ?? {};
      if (placement.explicitX !== undefined) obj.position.x = placement.explicitX;
      if (placement.explicitY !== undefined) obj.position.y = placement.explicitY;
    }

    // Relative placement, resolving chains; cycles fall back to a free spot.
    const relativeSet = new Set(relative.map((o) => o.id));
    const done = new Set<string>();
    const placeRelative = (obj: StudioObject, stack: Set<string>): void => {
      if (done.has(obj.id)) return;
      const placement = state.placements.get(obj.id);
      if (!placement?.relative) { done.add(obj.id); return; }
      const { kind, ref, gap, line } = placement.relative;
      const target = resolveObject(state, ref, line, 'placement target');
      if (!target || target.id === obj.id) {
        if (target?.id === obj.id) err(line, `Object "${obj.id}" cannot be placed relative to itself.`);
        obj.position = findFree(obj, 60, 60);
        placed.push(rectOf(obj));
        done.add(obj.id);
        return;
      }
      if (relativeSet.has(target.id) && !done.has(target.id)) {
        if (stack.has(target.id)) {
          err(line, `Relative placement cycle involving "${target.id}"; placed it in a free spot instead.`);
          obj.position = findFree(obj, 60, 60);
          placed.push(rectOf(obj));
          done.add(obj.id);
          return;
        }
        placeRelative(target, new Set([...stack, obj.id]));
      }
      const t = target.position;
      const ts = target.size;
      if (kind === 'right-of') obj.position = { x: t.x + ts.width + gap, y: t.y };
      else if (kind === 'left-of') obj.position = { x: t.x - obj.size.width - gap, y: t.y };
      else if (kind === 'below') obj.position = { x: t.x, y: t.y + ts.height + gap };
      else obj.position = { x: t.x, y: t.y - obj.size.height - gap };
      if (placement.explicitX !== undefined) obj.position.x = placement.explicitX;
      if (placement.explicitY !== undefined) obj.position.y = placement.explicitY;
      placed.push(rectOf(obj));
      done.add(obj.id);
    };
    for (const obj of relative) placeRelative(obj, new Set());
  }

  /* ---- assemble ---- */
  const now = new Date().toISOString();
  const pages = pageStates.map((s) => s.page);
  let activePageId = pages[0].id;
  if (activeRef) {
    const active = resolvePage(activeRef.ref, activeRef.byId, activeRef.line);
    if (active) activePageId = active.id;
  }
  const name = projectName ?? pages[0].name;
  const project: Project = {
    format: format as Project['format'],
    version,
    id: projectId ?? `project-${dommandSlug(name)}`,
    name,
    createdAt: createdAt ?? now,
    updatedAt: updatedAt ?? createdAt ?? now,
    pages,
    ...(pageGroups.length > 0 ? { pageGroups } : {}),
    activePageId,
    ...(projectCode !== undefined ? { code: projectCode } : {}),
    ...projectExtra,
  } as Project;

  errors.sort((a, b) => a.line - b.line);
  warnings.sort((a, b) => a.line - b.line);
  return { project, errors, warnings };
}

/* ------------------------------------------------------------------ */
/* Serializer                                                          */
/* ------------------------------------------------------------------ */

const KNOWN_PROPERTY_KEYS = new Set([
  'text', 'points', 'stroke', 'strokeWidth', 'fill', 'color', 'fontSize',
  'shape', 'src', 'alt', 'animation', 'keyframes', 'rotation', 'code',
  'codeTrigger', 'triggers', 'linkedPageId', 'pluginId', 'pluginType',
  'pluginTitle', 'pluginIcon', 'structure', 'explodedFrom', 'quiz', 'chart', 'slider', 'equation',
]);

function blockSafe(content: string): boolean {
  return content.length > 0
    && !content.includes('\r')
    && !content.split('\n').some((l) => l.trim() === '"""');
}

/** Emit `head """` + raw block, or `head "<quoted>"` when a block is unsafe. */
function emitBlock(lines: string[], head: string, content: string): void {
  if (blockSafe(content)) {
    lines.push(`${head} """`);
    lines.push(...content.split('\n'));
    lines.push('"""');
  } else {
    lines.push(`${head} ${quote(content)}`);
  }
}

function keyframesSpec(kf: ObjectKeyframes): string[] {
  const parts: string[] = [prop('duration', fmtNum(kf.durationMs))];
  if (kf.delayMs !== undefined) parts.push(prop('delay', fmtNum(kf.delayMs)));
  if (kf.repeat !== undefined) parts.push(prop('repeat', String(kf.repeat)));
  for (const track of TRACK_NAMES) {
    const frames = kf.tracks?.[track];
    if (!frames || frames.length === 0) continue;
    const spec = frames
      .map((f) => `${fmtNum(f.value)}@${fmtNum(f.t)}${f.easing ? `:${f.easing}` : ''}`)
      .join(',');
    parts.push(`${track}:${quote(spec)}`);
  }
  return parts;
}

const extraKeys = (obj: Record<string, unknown>, known: string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!known.includes(key) && value !== undefined) out[key] = value;
  }
  return out;
};

export function projectToDommand(project: Project): string {
  const lines: string[] = [
    '# DOMMAND — Leklaro project script.',
    '# One command per line; see DOMMAND_GRAMMAR_REFERENCE for the grammar.',
    '',
  ];
  const pageNameCount = new Map<string, number>();
  for (const page of project.pages) {
    pageNameCount.set(page.name, (pageNameCount.get(page.name) ?? 0) + 1);
  }
  const pageById = new Map(project.pages.map((p) => [p.id, p]));
  /** Name reference when unambiguous, else exact -id reference. */
  const pageRef = (key: string, pageId: string): string => {
    const page = pageById.get(pageId);
    if (page && pageNameCount.get(page.name) === 1) return `${key}:${quote(page.name)}`;
    return `${key}-id:${idToken(pageId)}`;
  };

  /* project line */
  const projectParts = [`project ${quote(project.name)}`, idProp(project.id)];
  if (project.format !== PROJECT_FORMAT) projectParts.push(prop('format', String(project.format)));
  if (project.version !== PROJECT_FORMAT_VERSION) projectParts.push(prop('version', fmtNum(project.version)));
  if (project.createdAt) projectParts.push(prop('created', project.createdAt));
  if (project.updatedAt) projectParts.push(prop('updated', project.updatedAt));
  if (project.activePageId) projectParts.push(pageRef('active', project.activePageId));
  const projectExtra = extraKeys(project as unknown as Record<string, unknown>, [
    'format', 'version', 'id', 'name', 'createdAt', 'updatedAt', 'pages',
    'pageGroups', 'activePageId', 'code',
  ]);
  if (Object.keys(projectExtra).length > 0) {
    projectParts.push(`extra-json:${quote(JSON.stringify(projectExtra))}`);
  }
  lines.push(projectParts.join(' '));

  /* page groups */
  for (const group of project.pageGroups ?? []) {
    const parts = [`page-group ${quote(group.name)}`, idProp(group.id)];
    if (group.color !== undefined) parts.push(prop('color', group.color));
    if (group.collapsed !== undefined) parts.push(prop('collapsed', String(group.collapsed)));
    const extra = extraKeys(group as unknown as Record<string, unknown>, ['id', 'name', 'color', 'collapsed']);
    if (Object.keys(extra).length > 0) parts.push(`extra-json:${quote(JSON.stringify(extra))}`);
    lines.push(parts.join(' '));
  }

  for (const page of project.pages) {
    lines.push('');
    const parts = [`page ${quote(page.name)}`, idProp(page.id)];
    if (page.parentPageId) parts.push(pageRef('parent', page.parentPageId));
    if (page.groupId) {
      const group = (project.pageGroups ?? []).find((g) => g.id === page.groupId);
      const nameUnique = group
        && (project.pageGroups ?? []).filter((g) => g.name === group.name).length === 1;
      parts.push(nameUnique ? `group:${quote(group.name)}` : `group-id:${idToken(page.groupId)}`);
    }
    if (page.background) {
      const bg = page.background;
      parts.push(prop('bg', bg.color));
      parts.push(prop('pattern', bg.pattern));
      if (bg.patternColor !== undefined) parts.push(prop('pattern-color', bg.patternColor));
      if (bg.gradient) {
        const { from, to, angle } = bg.gradient;
        if (/^[^\s]+$/.test(from) && /^[^\s]+$/.test(to) && !from.includes('-')) {
          parts.push(prop('gradient', `${from}-${to}@${fmtNum(angle)}`));
        } else {
          parts.push(prop('gradient-from', from));
          parts.push(prop('gradient-to', to));
          parts.push(prop('gradient-angle', fmtNum(angle)));
        }
      }
    }
    if (page.kind === 'document') parts.push('kind:note');
    else if (page.kind === 'canvas') parts.push('kind:canvas');
    const pageExtra = extraKeys(page as unknown as Record<string, unknown>, [
      'id', 'name', 'parentPageId', 'groupId', 'background', 'kind',
      'markdown', 'objects', 'connections', 'groups', 'steps',
    ]);
    if (Object.keys(pageExtra).length > 0) {
      parts.push(`extra-json:${quote(JSON.stringify(pageExtra))}`);
    }
    lines.push(parts.join(' '));
    if (page.kind === 'document' && page.markdown) {
      emitBlock(lines, 'markdown', page.markdown);
    }

    /* objects */
    const followUps: string[] = []; // portals/connections/groups/steps/motion/code
    for (const obj of page.objects) {
      serializeObject(obj, page, pageRef, lines, followUps);
    }

    /* portals are emitted by serializeObject into followUps (first) */
    for (const connection of page.connections) {
      const parts = [
        `connect ${idToken(connection.fromId)} -> ${idToken(connection.toId)}`,
        idProp(connection.id),
      ];
      if (connection.label !== undefined) parts.push(`label:${quote(connection.label)}`);
      const extra = extraKeys(connection as unknown as Record<string, unknown>, ['id', 'fromId', 'toId', 'label']);
      if (Object.keys(extra).length > 0) parts.push(`extra-json:${quote(JSON.stringify(extra))}`);
      followUps.push(parts.join(' '));
    }
    for (const group of page.groups) {
      const members = page.objects.filter((o) => o.groupId === group.id).map((o) => o.id);
      const parts = [`group ${quote(group.name)}`, idProp(group.id)];
      if (members.length > 0) parts.push(`members:${listValue(members)}`);
      if (group.visible === false) parts.push('visible:false');
      else if (group.visible !== undefined && group.visible !== true) {
        // non-boolean: preserved via extra-json below
      }
      if (group.locked === true) parts.push('locked:true');
      if (group.explodedFrom !== undefined) {
        parts.push(`exploded-from:${quote(JSON.stringify(group.explodedFrom))}`);
      }
      const extra = extraKeys(group as unknown as Record<string, unknown>, [
        'id', 'name', 'explodedFrom',
        ...(group.visible === true || group.visible === false || group.visible === undefined ? ['visible'] : []),
        ...(group.locked === true || group.locked === false || group.locked === undefined ? ['locked'] : []),
      ]);
      if (Object.keys(extra).length > 0) parts.push(`extra-json:${quote(JSON.stringify(extra))}`);
      followUps.push(parts.join(' '));
    }
    for (const step of page.steps ?? []) {
      const parts = [`step ${quote(step.title)}`, idProp(step.id)];
      if (step.objectIds.length > 0) parts.push(`objects:${listValue(step.objectIds)}`);
      if (step.note !== undefined) parts.push(`note:${quote(step.note)}`);
      if (step.camera) {
        parts.push(prop('camera', `${fmtNum(step.camera.x)},${fmtNum(step.camera.y)},${fmtNum(step.camera.zoom)}`));
      }
      const extra = extraKeys(step as unknown as Record<string, unknown>, ['id', 'title', 'objectIds', 'camera', 'note']);
      if (Object.keys(extra).length > 0) parts.push(`extra-json:${quote(JSON.stringify(extra))}`);
      followUps.push(parts.join(' '));
    }
    lines.push(...followUps);
  }

  if (project.code !== undefined) {
    lines.push('');
    emitBlock(lines, 'code project', project.code);
  }
  return `${lines.join('\n')}\n`;
}

function serializeObject(
  obj: StudioObject,
  page: Page,
  pageRef: (key: string, pageId: string) => string,
  lines: string[],
  followUps: string[],
): void {
  const props = obj.properties ?? {};
  const propsJson: Record<string, unknown> = {};
  const stash = (key: string) => {
    if (props[key] !== undefined) propsJson[key] = props[key];
  };
  for (const key of Object.keys(props)) {
    if (!KNOWN_PROPERTY_KEYS.has(key) && props[key] !== undefined) propsJson[key] = props[key];
  }

  const parts: string[] = [];
  let command: string;
  let label: string | undefined;
  const textIsString = typeof props.text === 'string';
  if (!textIsString && props.text !== undefined) stash('text');

  // A valid authored quiz serializes as a native quiz line (any object
  // type; non-text/shape types ride in obj-json, type-specific props in
  // props-json). An invalid quiz config rides in props-json verbatim.
  const quizWarnings: string[] = [];
  const quizConfig = props.quiz !== undefined
    ? normalizeQuiz(props.quiz, quizWarnings)
    : undefined;
  const asQuiz = !!quizConfig && quizWarnings.length === 0;
  if (props.quiz !== undefined && !asQuiz) stash('quiz');

  const config = obj.type === 'structure' ? props.structure : undefined;
  const structureUsable = !!config && isRecord(config)
    && typeof config.kind === 'string'
    && (STRUCTURE_KINDS as string[]).includes(config.kind)
    && typeof config.title === 'string'
    && Array.isArray(config.items);

  // Chart/slider serialize natively when their config is strictly
  // valid; an invalid config rides in props-json verbatim (like quiz).
  const chartConfig = obj.type === 'chart' && !asQuiz && chartConfigError(props.chart) === null
    ? normalizeChart(props.chart)!
    : null;
  if (props.chart !== undefined && !chartConfig) stash('chart');
  const sliderConfig = obj.type === 'slider' && !asQuiz && sliderConfigError(props.slider) === null
    ? normalizeSlider(props.slider)!
    : null;
  if (props.slider !== undefined && !sliderConfig) stash('slider');
  const equationConfig = obj.type === 'equation' && !asQuiz && equationConfigError(props.equation) === null
    ? normalizeEquation(props.equation)!
    : null;
  if (props.equation !== undefined && !equationConfig) stash('equation');

  switch (obj.type) {
    case 'text': command = 'text'; label = textIsString ? props.text : undefined; break;
    case 'shape':
      if (props.shape === 'circle') { command = 'circle'; }
      else if (props.shape === 'rect' || props.shape === undefined) { command = 'rect'; }
      else { command = 'shape'; stash('shape'); }
      label = textIsString ? props.text : undefined;
      break;
    case 'note': command = 'note'; label = textIsString ? props.text : ''; break;
    case 'image': command = 'image'; label = textIsString && props.text ? props.text : undefined; break;
    case 'container': command = 'container'; label = textIsString ? props.text : undefined; break;
    case 'drawing': command = 'drawing'; label = textIsString && props.text ? props.text : undefined; break;
    case 'plugin': command = 'plugin'; label = textIsString ? props.text : undefined; break;
    case 'structure':
      command = structureUsable ? `structure ${config!.kind}` : 'structure cycle';
      label = structureUsable ? config!.title : (textIsString ? props.text : 'Structure');
      break;
    case 'chart':
      command = 'chart';
      label = chartConfig ? chartConfig.title : (textIsString ? props.text : 'Chart');
      break;
    case 'slider':
      command = 'slider';
      label = sliderConfig ? sliderConfig.label : (textIsString ? props.text : 'Value');
      break;
    case 'equation':
      command = 'equation';
      label = textIsString && props.text ? props.text : 'Equation';
      break;
    default:
      command = 'rect';
      label = textIsString ? props.text : undefined;
      break;
  }
  if (asQuiz) {
    command = 'quiz';
    label = quizConfig!.question;
  }
  parts.push(command);
  // Structure title is the label; a differing text prop rides along as text:.
  const useBlockLabel = label !== undefined
    && !asQuiz
    && (obj.type === 'note' || obj.type === 'text')
    && label.includes('\n')
    && blockSafe(label);
  if (label !== undefined && !useBlockLabel) parts.push(quote(label));
  if ((obj.type === 'structure' || obj.type === 'chart' || obj.type === 'slider' || obj.type === 'equation')
    && !asQuiz && textIsString && props.text !== label) {
    parts.push(`text:${quote(props.text as string)}`);
  }
  if (asQuiz) {
    const quiz = quizConfig!;
    parts.push(`answer:${quote(quiz.answer)}`);
    parts.push(prop('kind', quiz.kind));
    if (quiz.choices) {
      const simple = quiz.choices.every((c) => !c.includes('|'));
      parts.push(`choices:${quote(simple ? quiz.choices.join('|') : JSON.stringify(quiz.choices))}`);
    }
    if (quiz.hint !== undefined) parts.push(`hint:${quote(quiz.hint)}`);
    if (quiz.explanation !== undefined) parts.push(`explanation:${quote(quiz.explanation)}`);
    if (textIsString && props.text !== label) parts.push(`text:${quote(props.text as string)}`);
    if (!textIsString && props.text === undefined) parts.push(`text:${quote(label!)}`);
  }
  if (!asQuiz && obj.type === 'image' && textIsString && props.text === '') {
    parts.push(`text:${quote('')}`);
  }
  if (!asQuiz && obj.type === 'drawing' && textIsString && props.text === '') {
    parts.push(`text:${quote('')}`);
  }

  parts.push(idProp(obj.id));
  parts.push(prop('x', fmtNum(obj.position.x)));
  parts.push(prop('y', fmtNum(obj.position.y)));
  parts.push(prop('w', fmtNum(obj.size.width)));
  parts.push(prop('h', fmtNum(obj.size.height)));

  const stringProp = (key: string, propKey: string) => {
    const value = props[key];
    if (typeof value === 'string') parts.push(prop(propKey, value));
    else if (value !== undefined) stash(key);
  };
  const numberProp = (key: string, propKey: string) => {
    const value = props[key];
    if (typeof value === 'number' && Number.isFinite(value)) parts.push(prop(propKey, fmtNum(value)));
    else if (value !== undefined) stash(key);
  };

  if (!asQuiz && obj.type === 'image') { stringProp('src', 'src'); stringProp('alt', 'alt'); }
  if (!asQuiz && obj.type === 'drawing') {
    const points = props.points;
    if (Array.isArray(points)
      && points.every((pt) => isRecord(pt) && Number.isFinite(pt.x) && Number.isFinite(pt.y)
        && Object.keys(pt).every((k) => k === 'x' || k === 'y'))) {
      parts.push(`points:${quote(points.map((pt) => `${fmtNum(pt.x as number)},${fmtNum(pt.y as number)}`).join(';'))}`);
    } else if (points !== undefined) stash('points');
    stringProp('stroke', 'stroke');
    numberProp('strokeWidth', 'stroke-width');
  }
  if (!asQuiz && obj.type === 'plugin') {
    stringProp('pluginId', 'plugin-id');
    stringProp('pluginType', 'plugin-type');
    stringProp('pluginTitle', 'plugin-title');
    stringProp('pluginIcon', 'plugin-icon');
  }
  if (!asQuiz && chartConfig) {
    parts.push(prop('kind', chartConfig.kind));
    const encoded = encodeChartData(chartConfig.rows);
    if (encoded !== null) parts.push(`data:${quote(encoded)}`);
    else parts.push(`data-json:${quote(JSON.stringify(chartConfig.rows))}`);
    if (chartConfig.xLabel !== undefined) parts.push(`x-label:${quote(chartConfig.xLabel)}`);
    if (chartConfig.yLabel !== undefined) parts.push(`y-label:${quote(chartConfig.yLabel)}`);
    if (chartConfig.showValues === false) parts.push('values:false');
  }
  if (!asQuiz && sliderConfig) {
    parts.push(prop('name', sliderConfig.name));
    parts.push(prop('value', fmtNum(sliderConfig.value)));
    parts.push(prop('min', fmtNum(sliderConfig.min)));
    parts.push(prop('max', fmtNum(sliderConfig.max)));
    parts.push(prop('step', fmtNum(sliderConfig.step)));
    if (sliderConfig.unit !== undefined) parts.push(`unit:${quote(sliderConfig.unit)}`);
  }
  let equationStateLines: string[] = [];
  let suppressColor = false;
  let suppressSize = false;
  if (!asQuiz && equationConfig) {
    if (equationConfig.display === false) parts.push('display:false');
    if (equationConfig.align !== undefined && equationConfig.align !== 'center') {
      parts.push(prop('align', equationConfig.align));
    }
    if (equationConfig.stateIndex !== undefined && equationConfig.stateIndex !== 0) {
      parts.push(prop('state-index', fmtNum(equationConfig.stateIndex)));
    }
    // color/size ride the common props below; when the config value
    // differs from the common prop, equation-json keeps it exact.
    // color:/size: double as config color/fontSize on parse, so state
    // lines only round-trip exactly when config and common props agree
    // (or the common prop is the type default and can be suppressed).
    const colorDiffers = equationConfig.color !== undefined
      ? equationConfig.color !== props.color
      : typeof props.color === 'string' && props.color !== '#f4f4f8';
    const fontDiffers = equationConfig.fontSize !== undefined
      ? equationConfig.fontSize !== props.fontSize
      : typeof props.fontSize === 'number' && props.fontSize !== 28;
    suppressColor = equationConfig.color === undefined && props.color === '#f4f4f8';
    suppressSize = equationConfig.fontSize === undefined && props.fontSize === 28;
    if (colorDiffers || fontDiffers) {
      parts.push(`equation-json:${quote(JSON.stringify(equationConfig))}`);
      suppressColor = false;
      suppressSize = false;
    } else {
      equationStateLines = equationConfig.states.map(
        (state) => `state ${quote(state)}`,
      );
    }
  }
  if (asQuiz && obj.type === 'shape'
    && (props.shape === 'rect' || props.shape === 'circle')) {
    parts.push(prop('shape', props.shape));
  }
  stringProp('fill', 'fill');
  if (!suppressColor) stringProp('color', 'color');
  if (!suppressSize) numberProp('fontSize', 'size');
  numberProp('rotation', 'rotation');
  // Known keys that do not belong to this object type still round-trip.
  for (const key of ['src', 'alt', 'points', 'stroke', 'strokeWidth', 'pluginId', 'pluginType', 'pluginTitle', 'pluginIcon', 'shape']) {
    const handled = !asQuiz && ((obj.type === 'image' && (key === 'src' || key === 'alt'))
      || (obj.type === 'drawing' && ['points', 'stroke', 'strokeWidth'].includes(key))
      || (obj.type === 'plugin' && key.startsWith('plugin'))
      || (obj.type === 'shape' && key === 'shape'));
    if (!handled && props[key] !== undefined && !(key in propsJson)) {
      // shape on a rect/circle is implied by the command word
      if (!(obj.type === 'shape' && key === 'shape')) stash(key);
    }
  }
  if ((obj.type !== 'structure' || asQuiz) && props.structure !== undefined) stash('structure');
  if ((obj.type !== 'equation' || asQuiz) && props.equation !== undefined && !('equation' in propsJson)) stash('equation');
  if ((obj.type !== 'chart' || asQuiz) && props.chart !== undefined && !('chart' in propsJson)) stash('chart');
  if ((obj.type !== 'slider' || asQuiz) && props.slider !== undefined && !('slider' in propsJson)) stash('slider');

  if (obj.visible === false) parts.push('visible:false');
  if (obj.locked === true) parts.push('locked:true');
  if (Array.isArray(obj.children) && obj.children.length > 0) {
    parts.push(`children:${listValue(obj.children)}`);
  }
  const groupExists = obj.groupId != null && page.groups.some((g) => g.id === obj.groupId);
  if (obj.groupId != null && !groupExists && typeof obj.groupId === 'string') {
    parts.push(`group-id:${idToken(obj.groupId)}`);
  }
  if (props.explodedFrom !== undefined) {
    parts.push(`exploded-from:${quote(JSON.stringify(props.explodedFrom))}`);
  }

  /* structure config */
  let itemLines: string[] = [];
  if (obj.type === 'structure' && !asQuiz) {
    if (!structureUsable) {
      if (props.structure !== undefined) stash('structure');
    } else {
      const cfg = config!;
      const cfgExtra = extraKeys(cfg as unknown as Record<string, unknown>, ['kind', 'title', 'items', 'options', 'reveal']);
      const optExtra = cfg.options
        ? extraKeys(cfg.options as unknown as Record<string, unknown>, ['direction', 'variant', 'accent', 'showTitle', 'centerLabel'])
        : {};
      const revealExtra = cfg.reveal
        ? extraKeys(cfg.reveal as unknown as Record<string, unknown>, ['mode', 'staggerMs', 'effect', 'order'])
        : {};
      if (Object.keys(cfgExtra).length > 0 || Object.keys(optExtra).length > 0 || Object.keys(revealExtra).length > 0) {
        parts.push(`structure-json:${quote(JSON.stringify(cfg))}`);
      } else {
        if (cfg.options?.direction) parts.push(prop('direction', cfg.options.direction));
        if (cfg.options?.variant) parts.push(prop('variant', cfg.options.variant));
        if (cfg.options?.accent) parts.push(prop('accent', cfg.options.accent));
        if (cfg.options?.centerLabel) parts.push(`center:${quote(cfg.options.centerLabel)}`);
        if (cfg.options?.showTitle !== undefined) parts.push(prop('show-title', String(cfg.options.showTitle)));
        if (cfg.reveal) {
          const r = cfg.reveal;
          if (r.mode === 'all') parts.push('reveal:all');
          else {
            const spec = [r.mode, ...(r.staggerMs !== undefined ? [fmtNum(r.staggerMs)] : []), ...(r.effect ? [r.effect] : [])].join(':');
            parts.push(prop('reveal', spec));
          }
          if (r.order !== undefined) parts.push(prop('reveal-order', r.order));
        }
        itemLines = cfg.items.map((item) => serializeItem(item, cfg.kind, pageRef));
      }
    }
  }

  /* code trigger without code rides on the object line */
  const codeIsString = typeof props.code === 'string';
  if (props.code !== undefined && !codeIsString) stash('code');
  const triggerIsValid = typeof props.codeTrigger === 'string'
    && CODE_TRIGGERS.includes(props.codeTrigger);
  if (props.codeTrigger !== undefined && !triggerIsValid) stash('codeTrigger');
  if (triggerIsValid && !codeIsString) parts.push(prop('code-trigger', props.codeTrigger as string));


  /* motion/code fields with no native form ride in props-json */
  const anim = props.animation;
  const animNative = isRecord(anim)
    && typeof anim.preset === 'string' && PRESETS.includes(anim.preset)
    && ['delayMs', 'durationMs'].every((k) => anim[k] === undefined || Number.isFinite(anim[k]))
    && (anim.easing === undefined || (typeof anim.easing === 'string' && EASINGS.includes(anim.easing)))
    && (anim.repeat === undefined || anim.repeat === 'infinite' || Number.isFinite(anim.repeat))
    && (anim.direction === undefined || (typeof anim.direction === 'string' && DIRECTIONS.includes(anim.direction)))
    && Object.keys(extraKeys(anim, ['preset', 'delayMs', 'durationMs', 'easing', 'repeat', 'direction'])).length === 0;
  if (anim !== undefined && !animNative) stash('animation');
  const kf = props.keyframes;
  const kfNative = isRecord(kf) && isRecord(kf.tracks)
    && Number.isFinite(kf.durationMs)
    && Object.keys(extraKeys(kf, ['durationMs', 'delayMs', 'repeat', 'tracks'])).length === 0
    && Object.entries(kf.tracks).every(([track, frames]) =>
      (TRACK_NAMES as string[]).includes(track) && Array.isArray(frames)
      && frames.every((f) => isRecord(f) && Number.isFinite(f.t) && Number.isFinite(f.value)
        && Object.keys(extraKeys(f, ['t', 'value', 'easing'])).length === 0));
  if (kf !== undefined && !kfNative) stash('keyframes');
  if (props.triggers !== undefined && !Array.isArray(props.triggers)) stash('triggers');
  if (props.linkedPageId !== undefined && typeof props.linkedPageId !== 'string') stash('linkedPageId');

  /* top-level extras */
  const objExtra = extraKeys(obj as unknown as Record<string, unknown>, [
    'id', 'type', 'position', 'size', 'properties', 'children',
    'connections', 'groupId', 'visible', 'locked',
  ]);
  if (obj.visible !== undefined && typeof obj.visible !== 'boolean') objExtra.visible = obj.visible;
  if (obj.locked !== undefined && typeof obj.locked !== 'boolean') objExtra.locked = obj.locked;
  if (obj.groupId !== undefined && obj.groupId !== null && typeof obj.groupId !== 'string') {
    objExtra.groupId = obj.groupId;
  }
  if (!Array.isArray(obj.children)) objExtra.children = obj.children;
  if (asQuiz && obj.type !== 'text' && obj.type !== 'shape') objExtra.type = obj.type;
  const canonicalConnections = page.connections
    .filter((c) => c.fromId === obj.id || c.toId === obj.id)
    .map((c) => c.id);
  const actualConnections = Array.isArray(obj.connections) ? obj.connections : [];
  if (JSON.stringify(actualConnections) !== JSON.stringify(canonicalConnections)) {
    objExtra.connections = obj.connections;
  }
  if (Object.keys(objExtra).length > 0) {
    parts.push(`obj-json:${quote(JSON.stringify(objExtra))}`);
  }
  if (Object.keys(propsJson).length > 0) {
    parts.push(`props-json:${quote(JSON.stringify(propsJson))}`);
  }

  if (useBlockLabel) emitBlock(lines, parts.join(' '), label!);
  else lines.push(parts.join(' '));
  lines.push(...itemLines.flatMap((l) => l.split('\n')));
  lines.push(...equationStateLines);

  /* follow-ups: portal, animation, keyframes, triggers, code */
  if (typeof props.linkedPageId === 'string') {
    followUps.push(`portal ${idToken(obj.id)} ${pageRef('page', props.linkedPageId)}`);
  }
  if (anim !== undefined && animNative) {
    const a = anim as unknown as ObjectAnimation;
    const parts2 = [`animate ${idToken(obj.id)}`, prop('preset', a.preset)];
    if (a.delayMs !== undefined) parts2.push(prop('delay', fmtNum(a.delayMs)));
    if (a.durationMs !== undefined) parts2.push(prop('duration', fmtNum(a.durationMs)));
    if (a.easing !== undefined) parts2.push(prop('easing', a.easing));
    if (a.repeat !== undefined) parts2.push(prop('repeat', String(a.repeat)));
    if (a.direction !== undefined) parts2.push(prop('direction', a.direction));
    followUps.push(parts2.join(' '));
  }
  if (kf !== undefined && kfNative) {
    followUps.push(`keyframes ${idToken(obj.id)} ${keyframesSpec(kf as unknown as ObjectKeyframes).join(' ')}`);
  }
  if (Array.isArray(props.triggers)) {
    for (const trigger of props.triggers) {
      followUps.push(serializeTrigger(obj.id, trigger));
    }
  }
  if (codeIsString) {
    const head = `code ${idToken(obj.id)}${triggerIsValid ? ` trigger:${props.codeTrigger}` : ''}`;
    const blockLines: string[] = [];
    emitBlock(blockLines, head, props.code as string);
    followUps.push(...blockLines);
  }
}

function serializeItem(
  item: StructureItem,
  kind: StructureKind,
  pageRef: (key: string, pageId: string) => string,
): string {
  const command = kind === 'toggles' ? 'toggle-item' : 'item';
  const parts = [`${command} ${quote(item.label)}`, idProp(item.id)];
  if (item.color !== undefined) parts.push(prop('color', item.color));
  if (item.icon !== undefined) parts.push(`icon:${quote(item.icon)}`);
  if (item.description !== undefined) parts.push(`desc:${quote(item.description)}`);
  if (item.children && item.children.length > 0) {
    const simple = item.children.every((c) => !c.includes(','));
    parts.push(`children:${simple ? quote(item.children.join(',')) : quote(JSON.stringify(item.children))}`);
  }
  if (item.contentType !== undefined) parts.push(prop('content-type', item.contentType));
  if (item.pageId !== undefined) parts.push(pageRef('page', item.pageId));
  if (item.steps && item.steps.length > 0) {
    const simple = item.steps.every((s) => !s.includes('|'));
    parts.push(`steps:${simple ? quote(item.steps.join('|')) : quote(JSON.stringify(item.steps))}`);
  }
  const extra = extraKeys(item as unknown as Record<string, unknown>, [
    'id', 'label', 'description', 'color', 'icon', 'children',
    'contentType', 'content', 'pageId', 'steps',
  ]);
  if (Object.keys(extra).length > 0) parts.push(`item-json:${quote(JSON.stringify(extra))}`);
  if (item.content !== undefined) {
    if (item.content.includes('\n') && blockSafe(item.content)) {
      const blockLines: string[] = [];
      emitBlock(blockLines, `${parts.join(' ')} content:`, item.content);
      // emitBlock adds ' """' after head; head already ends with content:
      return blockLines.join('\n').replace('content: """', 'content:"""');
    }
    parts.push(`content:${quote(item.content)}`);
  }
  return parts.join(' ');
}

function serializeTrigger(objectId: string, trigger: AnimationTrigger): string {
  const raw = trigger as unknown as Record<string, unknown>;
  const action = isRecord(raw.action) ? raw.action : undefined;
  const native = isRecord(raw)
    && typeof raw.id === 'string'
    && typeof raw.event === 'string' && TRIGGER_EVENT_NAMES.includes(raw.event)
    && Object.keys(extraKeys(raw, ['id', 'event', 'delayMs', 'action'])).length === 0
    && action !== undefined && action.type === 'animate'
    && Object.keys(extraKeys(action, ['type', 'targetId', 'preset', 'keyframes'])).length === 0
    && (action.preset === undefined || (typeof action.preset === 'string' && PRESETS.includes(action.preset)))
    && (action.keyframes === undefined
      || (isRecord(action.keyframes) && isRecord(action.keyframes.tracks)
        && Object.keys(extraKeys(action.keyframes, ['durationMs', 'delayMs', 'repeat', 'tracks'])).length === 0));
  if (!native) {
    return `trigger-json ${idToken(objectId)} ${quote(JSON.stringify(trigger))}`;
  }
  const parts = [`trigger ${idToken(objectId)}`, idProp(trigger.id), prop('event', trigger.event)];
  if (trigger.delayMs !== undefined) parts.push(prop('delay', fmtNum(trigger.delayMs)));
  if (trigger.action.targetId !== undefined) parts.push(`target:${idToken(trigger.action.targetId)}`);
  if (trigger.action.preset !== undefined) parts.push(prop('preset', trigger.action.preset));
  if (trigger.action.keyframes) {
    for (const spec of keyframesSpec(trigger.action.keyframes)) {
      const [key, ...rest] = spec.split(':');
      parts.push(`kf-${key}:${rest.join(':')}`);
    }
  }
  return parts.join(' ');
}

/* ------------------------------------------------------------------ */
/* Examples (all parse cleanly — covered by tests)                     */
/* ------------------------------------------------------------------ */

export const DOMMAND_EXAMPLES: DommandExample[] = [
  {
    id: 'german-lesson',
    title: 'German lesson: sein und haben (A1)',
    description: 'A German A1 lesson page with a flow structure, toggles, a note page, steps, and Arabic explanations.',
    script: `project "Deutsch A1 — sein und haben"
page-group "Grammatik" color:#0ea47a

page "sein und haben" layout:flow bg:#0f172a pattern:dots group:"Grammatik"
text "sein und haben — الفعلان الأساسيان" id:title size:34 animate:fade-in
structure flow "Satzbau: Verb auf Position 2" id:satzbau direction:horizontal variant:chevron reveal:stagger:250:fade items:"Subjekt|Verb|Rest"
rect "Ich bin müde." id:beispiel1 fill:#4f6df5
rect "Du hast Zeit." id:beispiel2 fill:#7c5cff right-of:beispiel1
quiz "Ich ___ müde." answer:"bin" kind:choice choices:"bin|bist|ist" hint:"مع ich نستخدم bin." id:quiz1
note id:regel fill:#f7d774 """
## القاعدة

الفعل **sein** يعني «يكون»، والفعل **haben** يعني «يملك / عنده».

- ich **bin** — du **bist** — er/sie **ist**
- ich **habe** — du **hast** — er/sie **hat**
"""
structure toggles "Übungen" id:uebungen reveal:click-steps:pop
toggle-item "Ergänze: Ich ___ Student." content-type:explanation content:"Ich **bin** Student. — مع ich نستخدم bin من فعل sein."
toggle-item "Der Weg zum Satz" content-type:workflow steps:"Subjekt wählen|Verb konjugieren|Rest ergänzen"
toggle-item "Merkblatt öffnen" content-type:page page:"Merkblatt" content:"كل التصريفات في صفحة واحدة."
container "⤵ Merkblatt" id:portal fill:"rgba(14, 164, 122, 0.16)" color:#a7f3d0
connect beispiel1 -> beispiel2 "sein → haben"
portal portal -> "Merkblatt"
step "Die Regel" objects:title,satzbau note:"Zuerst die Satzstellung: Das Verb steht auf Position 2."
step "Beispiele" objects:beispiel1,beispiel2,regel note:"Dann zwei Beispielsätze und die Regel auf Arabisch."
step "Üben" objects:uebungen,portal note:"Zum Schluss üben und das Merkblatt öffnen."
trigger beispiel1 event:click target:beispiel2 preset:pop delay:150

page "Merkblatt" kind:note group:"Grammatik" parent:"sein und haben"
markdown """
# Merkblatt: sein und haben

| Person | sein | haben |
| --- | --- | --- |
| ich | bin | habe |
| du | bist | hast |
| er/sie/es | ist | hat |
| wir | sind | haben |
| ihr | seid | habt |
| sie/Sie | sind | haben |

> **Merke:** Das Verb steht im Aussagesatz auf **Position 2**.
"""
`,
  },
  {
    id: 'internet-diagram',
    title: 'Diagram: How the Internet Works',
    description: 'Shapes, connections, a group, keyframes, a trigger, object code, a drawing, and story steps.',
    script: `project "How the Internet Works"
page "The Journey of a Click" bg:#10121d pattern:dots pattern-color:"rgba(148, 163, 255, 0.20)" gradient:#171d38-#0c0f1e@135
text "How the Internet Works 🌐" id:title x:60 y:30 w:560 h:60 size:38 animate:fade-in
drawing id:swoosh x:60 y:96 w:482 h:16 points:"6,8;126,1;246,15;366,1;476,8" stroke:#ffb020 stroke-width:4 animate:draw-on
rect "🧭 Your Browser" id:browser x:60 y:170 fill:#4f6df5 animate:slide-in anim-direction:left
rect "📖 DNS (the phone book)" id:dns x:360 y:170 w:210 fill:#7c5cff animate:pop
rect "🖥️ Web Server" id:server x:680 y:170 fill:#0ea47a
circle "📦 Packets" id:packets x:360 y:400 w:170 h:170 fill:#f59e0b color:#231600
note id:note x:680 y:400 w:280 h:230 """
## Everything is an object

Notes speak **Markdown**.

- Drag me, resize me
- Connect me to something
"""
connect browser -> dns "where is example.com?"
connect dns -> server "IP address found"
connect browser -> packets "request split up"
connect packets -> server "reassembled"
connect server -> browser "the page comes back"
group "Journey" members:browser,dns,server,packets
step "A click begins" objects:title,swoosh,browser note:"You type an address and hit Enter."
step "Ask DNS" objects:dns note:"DNS translates the name into an IP address."
step "The server answers" objects:server,packets,note note:"The server builds the page and sends it back."
trigger browser event:hover preset:pulse
trigger browser event:click target:dns preset:pop
keyframes packets duration:1800 repeat:infinite x:"0@0:ease-in-out,46@0.5:ease-in-out,0@1" y:"0@0:ease-out,-42@0.25:ease-in,0@0.5"
code packets trigger:click """
const note = await studio.objects.create({
  type: 'note', text: 'Packets travel in pieces!', x: 90, y: 640,
});
return 'created ' + note.id;
"""
code project """
// Project script — runs from the Code Studio with the studio API.
return 'pages: ' + studio.project.pages.length;
"""
`,
  },
  {
    id: 'live-data',
    title: 'Live data: slider, chart, bindings',
    description: 'A slider variable drives bound text and a bar chart whose rows are expressions — drag it while presenting.',
    script: `project "Live Data Demo"
page "Audience" layout:flow
text "Live data 📊" id:title size:34 animate:fade-in
slider "Users" name:users value:120 min:0 max:500 step:10 unit:" users" id:users-slider
text "With {{users}} users, about {{round(users * 0.4)}} are active daily and {{round(users * 0.1)}} pay." id:summary size:22
chart "Audience by segment" kind:bar id:audience x-label:"Segment" y-label:"People" data:"Visitors:users|Active:round(users * 0.4)|Paying:round(users * 0.1)"
step "One variable" objects:title,users-slider note:"The slider defines {{users}}. Drag it — even while presenting."
step "Everything follows" objects:summary,audience note:"Text bindings and chart row expressions read the same variable."
`,
  },
  {
    id: 'math-derivation',
    title: 'Math: equation derivation + slider binding',
    description: 'A 4-state quadratic-formula derivation (click/advance while presenting) and an equation whose coefficient follows a slider.',
    script: `project "Math Demo"
page "Derivation" layout:flow
text "Math ∑" id:title size:34 animate:fade-in
equation "Quadratic formula derivation" id:quad size:32
state "ax^2 + bx + c = 0 \\quad (a \\ne 0)"
state "x^2 + \\\\frac{b}{a}x = -\\\\frac{c}{a}"
state "\\\\left(x + \\\\frac{b}{2a}\\\\right)^2 = \\\\highlight{\\\\frac{b^2 - 4ac}{4a^2}}"
state "x = \\\\frac{-b \\\\pm \\\\sqrt{\\\\highlight{b^2 - 4ac}}}{2a}"
slider "a" name:a value:2 min:1 max:5 step:1 id:a-slider
equation "Slider-bound equation" id:bound size:30 states:"f(x) = {{a}}x^2 + {{a * 3}}x + 1"
step "Derive it" objects:title,quad note:"Click the equation or press → to transform it state by state."
step "Bind it" objects:a-slider,bound note:"Drag a — the coefficients follow {{a}} live."
`,
  },
  {
    id: 'structures-showcase',
    title: 'Structures showcase',
    description: 'Cycle, kanban with children, comparison, and a radial mind map on auto-layout pages.',
    script: `project "Structures Showcase"

page "Loops and Boards" layout:grid
structure cycle "Learn Loop" id:loop center:"Iterate" accent:#ffb020 reveal:stagger:200:pop items:"Plan|Build|Test|Learn"
structure kanban "Board" id:board
item "To do" children:"Sketch the idea,Write the script"
item "Doing" children:"Build the page"
item "Done" children:"Share it"
structure comparison "A vs B" id:versus items:"Option A: Fast to start, Simple | Option B: Slower start, Scales well"
structure radial "German" id:mindmap center:"Deutsch"
item "Grammatik" children:"Artikel,Verben,Satzbau"
item "Wortschatz" children:"Alltag,Arbeit,Reisen"
item "Sprechen" children:"Dialoge,Aussprache"

page "Levels" layout:radial
structure pyramid "From Data to Wisdom" id:pyramid variant:pyramid
item "Wisdom" desc:"The peak"
item "Knowledge"
item "Information"
item "Data" desc:"The base"
structure staircase "Levels" id:stairs direction:horizontal variant:up items:"Beginner|Practicing|Confident|Expert"
structure matrix "SWOT" id:swot items:"Strengths: Strong team | Weaknesses: Small budget | Opportunities: New market | Threats: Competition"
structure timeline "Roadmap" id:roadmap direction:horizontal
item "Kickoff" desc:"Week 1"
item "Prototype" desc:"Week 3"
item "Beta" desc:"Week 6"
item "Launch" desc:"Week 10"
`,
  },
];
