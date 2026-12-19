# AGENTS.md — Build Leklaro projects (for AI agents)

You are an AI agent. A human gave you this file so you can build a project
for **Leklaro**: a programmable, local-first workspace for
beautiful, structured, interactive explanations. Everything is an object —
text, shapes, Markdown notes, images, drawings, containers/portals, and
whole diagrams ("structures") — organized into pages (which can nest),
connected with arrows, grouped, animated, revealed step by step in a
presentation, and extendable with sandboxed code and plugins.

**You do not need to see the screen.** There are exactly two ways to deliver:

1. **Dommand script (preferred, works with any AI):** output ONE complete
   Dommand script in a single code block, and tell the user to save it as
   `something.dommand.txt` (or `command.txt`) and import it in Leklaro
   (Import button, drag-and-drop, or ⌨️ Dommand → Import file / paste →
   Build). Output ONLY the script when asked for a project — no prose
   inside the code block except `#` comments.
2. **MCP server (if you have tools):** if Leklaro's MCP server is
   connected, call `build_from_dommand` with the same script, or use the
   granular tools listed near the end. Verify afterwards with
   `export_dommand` / `get_project` and report what you built.

## Rules for building blind (read first)

- **Prefer auto-layout.** Start each canvas page with
  `layout:flow`, `layout:grid`, or `layout:radial` and omit `x:`/`y:`
  unless placement truly matters. The studio places objects without
  overlap; your guessed coordinates are the #1 cause of ugly results.
  Use `right-of:<id> gap:40` / `below:<id>` for deliberate adjacency.
- **Name everything you reference.** Give objects short `id:` names
  (kebab-case, no spaces) and reference those ids in `connect`, `step`,
  `group`, `trigger`, `animate`, and relative placement.
- **Prefer structures for known diagram shapes.** A `structure cycle/flow/
  pyramid/radial/nested/comparison/toggles/timeline/funnel/matrix/kanban/
  venn/staircase` is one polished object instead of hand-placed boxes.
  Use `toggles` for "title that expands to explanation/Markdown/workflow/
  page link" content (great for lessons and FAQs).
- **Live data for "what if" explanations.** Add a `slider "Users"
  name:users value:120 min:0 max:500 step:10`, a `chart "Audience"
  kind:bar data:"Visitors:users|Active:round(users * 0.4)"`, and text
  with `{{users}}` / `{{round(users * 0.4)}}` bindings — dragging the
  slider (even while presenting) updates everything bound. Expressions
  are safe arithmetic only (see grammar). Prefer this over static
  numbers when a quantity drives the explanation.
- **Math derivations as equation objects.** For formulas, add an
  `equation "Derivation"` line followed by one `state "…"` line per
  LaTeX step (escape backslashes in quoted strings: `\\frac{b}{a}`).
  Clicking the equation while presenting advances one state at a time;
  `\highlight{…}` accents the key term, changed terms auto-highlight,
  and slider bindings (`{{a}}`, `{{a * 3}}`) substitute live values
  into the LaTeX. Dangerous commands (`\href`, `\includegraphics`,
  `\html…`, `\newcommand`, …) are rejected — math typesetting only.
- **Quiz cards for learning projects.** Add `quiz "Question" answer:"A"`
  lines (kind:choice with choices:"a|b|c", kind:fill-blank, or plain
  flashcard) so 🎓 Quiz Mode can test the learner; toggles, structures,
  and note-page headings also become cards automatically.
- **Tell a story.** Add `step` lines so Present reveals the explanation
  beat by beat. Objects in no step are visible from the start (good for
  titles). Add `animate … preset:pop` sparingly for emphasis.
- **Design for contrast.** Default background is dark (`#10121d` + dots).
  Light text (`#f4f4f8`) on dark fills; if you set a light `bg:`, use dark
  text everywhere on that page.
- **Sizes:** title text `size:40`+, body `size:18-24`; shape blocks about
  `w:220 h:120`; leave gaps ≥ 40. Structures: `w:640 h:440` or larger.
- **Text limits:** labels ≤ 80 chars (structure items), object text
  ≤ 5000 chars, note-page Markdown ≤ 200000 chars. Split long content
  across toggles / note pages instead of one giant object.
- **Never invent asset ids or plugin ids.** Images need a real `src:`
  URL (https) or an `asset:<id>` the user gave you. Plugin objects can
  only be preserved, not created fresh.
- **Code is data.** `code` blocks run only inside the studio's sandbox
  (no DOM, no network) when the user triggers them. Keep them small.
- **Check your script mentally line by line** before outputting: every
  referenced id exists, quotes are closed, `"""` blocks are closed,
  structure item counts are in range (see grammar).

## Dommand grammar reference

# DOMMAND grammar reference

DOMMAND is a line-based language for building a Leklaro
project. One command per line. Lines starting with `#` are comments; blank
lines are ignored. Strings are double-quoted with JSON-style escapes
(\" \\ \n \t \uXXXX). Props are `key:value` pairs; a value may be bare
(`fill:#4f6df5`, `x:120`, `src:https://example.com/a.png`) or quoted when it
contains spaces (`fill:"rgba(124, 92, 255, 0.16)"`). A line ending in
`"""` opens a raw block that runs until a line containing only `"""` —
use blocks for code, Markdown, and long text. `key:"""` also works: the
block becomes that prop's value.

## References and ids

Every object/page/group/step/connection may carry `id:name`. Ids made of
letters, digits, `_` and `-` (not starting with a digit) are written bare;
any other id is written quoted: `id:"my id!"` and referenced quoted too.
Without `id:`, an object gets a deterministic slug id from its label
(`rect "Web Server"` -> id `web-server`). Commands that reference an
object (connect, step objects:, trigger, animate, keyframes, code, portal,
right-of: etc.) accept its id, its exact label, or its label slug.
Page references (parent:, group:, active:, portal target, toggle page:)
accept a page name or id; the `-id` forms (parent-id:, group-id:,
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

- `project` is optional; without it the project is named from the first
  page. Objects before any `page` line land on an implicit first page.
- `layout` chooses auto-placement for objects without x/y on that page
  (default flow). See "Layout" below.
- Background: `bg` is the base color, `pattern` overlays dots/grid/lines (horizontal) / vertical-lines,
  `gradient:#from-#to@angle` (angle in degrees, 90 = to the right)
  replaces the flat fill. Colors with spaces must be quoted; gradients
  with such colors use gradient-from:/gradient-to:/gradient-angle:.
- `kind:note` (alias kind:document) makes a Markdown note page; give its
  body with a following `markdown """` block or markdown:"...".
- `parent:` nests the page inside another page; `group:` files it in a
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
structure sizes. A note/text line ending in `"""` takes its text from the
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
  state "x^2 + \\frac{b}{a}x = -\\frac{c}{a}"
  state "x = \\frac{-b \\pm \\sqrt{\\highlight{b^2 - 4ac}}}{2a}"
  equation "E = mc^2"                 # one state: the label IS the LaTeX
  equation "Bound" states:"f(x) = {{a}}x^2 ;; f'(x) = 2{{a}}x"

An equation holds 1-12 LaTeX states (each ≤1000 chars) forming a step
transform: while presenting, clicking the equation (or advancing)
moves to the next state before the story advances; Prev un-advances.
Landing forward shows the first state, backward/jump the last.
\highlight{...} accents a term; terms changed vs the previous state
accent automatically. {{name}} slider bindings substitute before
rendering. Remember JSON escaping in quoted strings: write \\frac for
\frac. Blocked commands (\href, \includegraphics, \htmlClass,
macro definitions like \newcommand) are errors — equations render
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
replays the target's own motion. `animate:pop` on an object line is the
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

## Complete example project (copy this shape)

The script between the fences is a full, valid Dommand project. Adapt its
structure: title page with auto-layout, a structure, toggles for detail, a
note page, connections, and story steps.

```dommand
project "Deutsch A1 — sein und haben"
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
```

## Project JSON format (summary, for reference)

Dommand compiles to the studio's versioned project JSON
(`format: "visual-explanation-studio", version: 1`). You rarely need raw
JSON — prefer Dommand — but the shape is:
`{format, version, id, name, createdAt, updatedAt, activePageId, code?,
pageGroups?: [{id, name, color?, collapsed?}], pages: [{id, name,
parentPageId?, groupId?, kind?: "canvas"|"document", markdown?,
background?: {color, pattern, patternColor?, gradient?}, objects:
[{id, type, position:{x,y}, size:{width,height}, properties:{…},
children, connections, groupId?, visible?, locked?}], connections:
[{id, fromId, toId, label?}], groups: [{id, name, visible?, locked?}],
steps?: [{id, title, objectIds, camera?, note?}]}]}`.
Object types: `text | shape (rect|circle) | note | image | container |
drawing | plugin | structure | chart | slider | equation`. Chart objects carry
`properties.chart = {kind, title, rows: [{label, value, valueExpr?,
color?}], xLabel?, yLabel?, showValues?}`; sliders carry
`properties.slider = {name, label, value, min, max, step, unit?}` and
define {{name}} binding variables. Equation objects carry
`properties.equation = {states: [LaTeX…] (1-12, ≤1000 chars each),
stateIndex?, display?, color?, fontSize?, align?}` — multiple states are
a click-advanced derivation. Any object may carry
`properties.quiz = {question, kind, choices?, answer, hint?, explanation?}`
(an authored 🎓 Quiz Mode card; prefer the Dommand `quiz` line). Exporting any project as
`.dommand.txt` and re-importing it round-trips this model.

## MCP server (if connected)

Setup (the user runs this; you just call the tools):
`cd backend && pip install -r requirements-mcp.txt`, then point the MCP
client at `backend/mcp_server.py` (stdio, trusted-local) or run
`--transport http` with bearer tokens + scopes (`read < write < admin`;
destructive tools also need `confirm=true` — ask the user first).

50 tools: `get_studio_guide`, `list_projects`, `get_project`, `create_project`, `rename_project`, `delete_project`, `list_pages`, `create_page`, `get_page`, `update_page`, `rename_page`, `delete_page`, `list_page_groups`, `create_page_group`, `update_page_group`, `delete_page_group`, `list_objects`, `get_object`, `create_object`, `update_object`, `delete_object`, `create_objects`, `create_diagram`, `list_connections`, `create_connection`, `delete_connection`, `list_steps`, `create_step`, `update_step`, `delete_step`, `reorder_steps`, `list_groups`, `create_group`, `rename_group`, `update_group`, `ungroup`, `list_assets`, `upload_asset`, `delete_asset`, `list_plugins`, `install_plugin`, `uninstall_plugin`, `set_plugin_enabled`, `search_library`, `export_project`, `backup_library`, `restore_backup`, `build_from_dommand`, `export_dommand`, `validate_dommand`.

Fastest path: `validate_dommand` your script, fix any line errors, then
`build_from_dommand` to create the project in the library in one call.
Use `export_dommand` to read an existing project back as a script you can
edit and rebuild. Granular tools (`create_diagram` etc.) suit small edits
to existing projects; respect locked objects and the user's open-project
conflict banner.

## Output contract

When the user asks you to build something: reply with a one-line summary,
then ONE ```dommand code block containing the complete script, then one
line telling them to save/import it as `.dommand.txt` (or that you built
it via MCP). Nothing else. The script must be complete and self-contained:
`project` line first, every page/object it references defined inside it.
