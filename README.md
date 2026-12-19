# Leklaro

<img src="public/logo.svg" alt="Leklaro logo" width="96" height="96" />

**Ideas, unfolded.** *(formerly Visual Explanation Studio — project format,
storage keys, and `.ves.json` files are unchanged)*

A programmable, local-first visual workspace for creating beautiful, structured,
interactive explanations. Not just a whiteboard: users create **objects**,
organize them into pages and containers, connect them, and — in later phases —
animate them, extend them with code, and let AI agents inspect and modify
projects through documented APIs.

**Core principle: everything is an object.**

Full vision and phased roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md).
Agent specification: [`AGENT.md`](AGENT.md) (internal). External AIs: send them [`AGENTS.md`](AGENTS.md) — generated, downloadable in-app — and they can build projects blind via Dommand commands.

## Status: Phase 0/1 MVP + Phase 2 workspace (incl. nested workspaces) + Phase 3 start (drawing, markdown) + Phase 5 start (animation, presentation) + Phase 6 Code Studio (sandboxed JS) + Phase 7 plugins (sandboxed, permission-gated) + Phase 8 agent MCP server (stdio + authenticated HTTP, story/group tools) + frontend↔backend sync + search + Phase 9 start (import/export, backup, snapshots) + image upload & asset management + page design (backgrounds, page folders, note pages) + usability (dock/float/hide/resize panels, tablet touch, wheel/pinch zoom, command palette) + 🎨 Customization Structure Builder (13 diagram-in-one-object structures incl. interactive toggles) + 🎓 Quiz Mode (flashcards / choice / fill-blank, auto-generated cards, spaced repetition) + 📜 scrollytelling HTML export + 📊 live data objects (bar/line/pie charts, slider variables, {{bindings}}) + ∑ math/equation objects (LaTeX derivations, step transform, lazy KaTeX)

### 📖 In-app Docs

The toolbar **📖 Docs** tab (or `?`, or Ctrl/Cmd+K → *Docs: …*) opens a
built-in manual covering **every feature**: 20 categories, 65 articles,
each with how-to steps, an example, tips/limits, live interactive demos
(structures, toggles, animation presets, backgrounds, step-reveal), and
**▶ Try it** buttons that close the docs and perform/open the real feature.
Search inside docs with `/`. Content is data in `src/docs/content.ts`;
**every feature ships with a docs entry** — `FEATURE_CHECKLIST` there is
enforced by `tests/docs.test.ts`, so an undocumented feature fails tests.

### ◆ Themes

Three themes, switchable in **⋯ More → Theme** or via Ctrl/Cmd+K
(*Theme: Leklaro / Dark / Light*), persisted per browser
(`ves.theme.v1`) and applied before first paint:

- **Leklaro** (default) — deep navy `#07182e`, blue `#1288c9`, cyan
  `#22d3ee`, sampled from the logo (`public/logo.svg` — the exact artwork as an
  embedded-WebP SVG tile, so the repo stays text-only; `public/favicon.svg`
  is the small-size version).
- **Dark** — neutral dark grays.
- **Light** — white panels, dark text, blue accent.

Implementation is CSS variables under `data-theme` on `<html>`
(`src/core/theme.ts` is the registry); CodeMirror live-switches between
One Dark and a light highlight style. Themes restyle app chrome only —
page backgrounds and object colors are user content and never change.
The Leklaro theme is the default regardless of OS light/dark setting.

**◆ 3D spinning logo** — the mark is recreated as a real-time CSS-3D
object (nested folded planes, glowing core, orbiting dots; no WebGL, no
three.js) spinning around its Y axis in the sidebar and Docs header
(hover pauses it; `prefers-reduced-motion` shows the static tile). While
presenting it floats over the slide as a badge you can **drag anywhere**
(mouse or touch), **double-click to snap to the next corner**, resize
(scroll / `+` / `−` / bar buttons), and hide/show with **`L`** or the
◆ Logo button (also ⋯ More → *3D logo in presentation* and Ctrl/Cmd+K).
Only the badge's own bounds capture clicks, so slide advance, portals,
triggers, and toggles are untouched. Position (as stage fractions),
size, and visibility persist per browser in `ves.logo3d.v1`
(`src/core/logo3d.ts` + `src/components/Logo3D.tsx`).

This codebase is the small, stable core the roadmap asks for first: a working
workspace, a versioned project format, local persistence, undo/redo, and a
FastAPI + SQLite backend with agent-friendly endpoints, wired to the frontend as a project library with local-first sync.

### MVP criteria (roadmap §10) — where each lives

| # | MVP capability | Implementation |
|---|---|---|
| 1 | Create a new project | Toolbar → **New**; backend `POST /projects` |
| 2 | Open a workspace | Pan/zoom canvas with dotted grid (`src/App.tsx`) |
| 3 | Add Text, Shapes, Images | Left palette: Text, Block, Circle, Note, Image (by URL), Container |
| 4 | Move objects, edit properties | Drag, corner-handle resize, right inspector (text, fill, color, font size, x/y, w/h, layer order, duplicate, delete) |
| 5 | Multiple pages | Sidebar page list: add / rename / delete / switch |
| 6 | Connect two objects | Inspector → **Connect**, click target; SVG arrows with labels follow objects |
| 7 | Save locally, reopen without data loss | localStorage autosave + **Save**; Export/Import project JSON; autosync to the backend SQLite library when it is running |
| 8 | Undo / redo | Toolbar + Ctrl/Cmd+Z, Ctrl+Shift+Z / Ctrl+Y (history in `src/core/store.ts`) |

First open loads a sample project, *How the Internet Works*, across five pages
(a connected diagram + a pyramid of blocks, a nested *Inside DNS* page
behind a portal container — double-click **⤵ Dive inside DNS** to dive in —
a 📊 *Live data* page where a Users slider drives bound text and a chart,
and a ∑ *Math* page with a quadratic-formula derivation and a slider-bound
equation)
so the studio is alive immediately.
The pyramid blocks are pre-grouped to showcase grouping; page 1 has a
markdown note and a hand-drawn underline to showcase notes + drawing.
Page 1 also has animations and a 4-step story — hit **▶ Present**. It also
showcases page design: a subtle indigo-gradient + dots background, and all
five pages filed in a **Story** sidebar folder (see *Page design* below).

### Multi-select, grouping & layers

- **Multi-select:** Shift/Ctrl/Cmd+click toggles objects; **Shift+drag** on
  empty canvas draws a marquee (plain drag still pans); Ctrl/Cmd+A selects all
  visible. Dragging any selected object moves the whole selection; Delete and
  Ctrl/Cmd+D act on all of it (duplicate remaps internal connections and
  copies a group as a new group when all members are duplicated). The
  inspector switches to bulk actions for 2+ objects: group/ungroup, duplicate,
  delete, align left/top, distribute horizontally.
- **Grouping:** Ctrl/Cmd+G (or toolbar/inspector) groups the selection;
  Ctrl/Cmd+Shift+G ungroups. Clicking a grouped object selects the whole
  group; **double-click enters** the group so members select individually;
  Esc exits (keeping the group selected). Model: each object carries an
  optional `groupId`, and the page carries `groups: {id, name, visible?,
  locked?}[]`. Members are kept contiguous in z-order. These are additive
  optional fields — format stays **version 1** and pre-grouping exports load
  unchanged (dangling/singleton groups are normalized away on import).
- **Layers panel** (right side, above the inspector): current page objects,
  topmost first, groups as collapsible units with indented members. Click to
  select (Shift+click multi), drag rows (or ↑/↓) to reorder z-order, 👁 hides
  (object + its connections leave the canvas), 🔒 locks (no drag/edit/delete
  until unlocked). Group eye/lock applies to all members; double-click a
  group row to rename it. Objects carry optional `visible`/`locked` booleans.
- Undo/redo covers multi-move, group/ungroup, bulk delete/duplicate, layer
  reorder, visibility/lock toggles, and align/distribute.
- **Collapsible panels:** Pages / Add object / Plugin tools (left) and
  Layers / Story steps / Inspector (right, incl. Properties, Animation,
  Triggers, Code, Portal, Connections inside the inspector) collapse via
  their chevron headers (keyboard-focusable buttons, `aria-expanded`).
  Choices persist per browser (`ves.ui.sections.v1`); untouched sections
  follow context (Story steps open when steps exist, Triggers/Code/Portal/
  Connections open when the object has them). Selecting a different object
  re-opens a collapsed Inspector. Collapsing Layers preserves its scroll
  position and virtualized windowing.
- **Spawn placement:** palette adds, plugin object types, and image
  insert/paste/drop land near the viewport center (or drop point) in the
  least-overlapping nearby spot (`src/core/spawn.ts`) instead of stacking
  exactly on each other; repeated duplicates cascade past previous copies.
  The new object is selected, so it is never viewport-culled. Script- and
  agent-created objects keep their specified positions.
- **Toolbar:** buttons pack into two rows at 1440px; less-used project
  actions (Load sample, New) live under **⋯ More**. Export / More /
  animation-library menus close on outside click or Esc.

### Freehand drawing & markdown notes

- **Drawing:** toolbar **✏️ Draw** (or `P`) toggles draw mode — drag on the
  canvas (even over objects) to sketch a stroke with live preview; preset
  pen colors + custom color + width slider appear in the toolbar. Esc or the
  tool button exits; you stay in draw mode between strokes. Points are
  thinned while capturing and accidental clicks are discarded. A stroke
  becomes a `drawing` object: selectable (fat invisible hit-stroke),
  draggable, groupable, layerable (✏️ in layers), connectable, duplicable;
  the inspector edits stroke color/width, and resizing scales the stroke.
  Model: `properties.points` are relative to the object's bounding-box
  top-left, rendered via an SVG viewBox of the object size. Additive type —
  format stays **version 1**.
- **Markdown notes:** note `properties.text` is Markdown source, rendered
  formatted on the canvas. Double-click a note to edit the source in the
  inspector (typing coalesces into one undo step). Supported: `#`–`######`
  headings, **bold**, *italic*, `code`, fenced code blocks, bullet/numbered
  lists, `- [ ]` task lists (checkboxes toggle on the canvas and write back
  to the source), blockquotes, links, horizontal rules, strikethrough.
  Rendering is a small safe renderer (`src/core/markdown.ts`): source HTML is
  escaped before any transform, so raw HTML/scripts can never execute, and
  only http/https/mailto links become anchors. Layers show the first line
  as plain text.

### Animation & presentation / story mode

- **Per-object animation:** select an object → inspector **🎬 Animation**
  section: preset (fade-in, slide-in from a side, pop, pulse, float, spin,
  draw-on for drawings), delay/duration sliders, easing (linear, ease,
  ease-in/out, ease-in-out, bounce), repeat (once/2/3/infinite), and a
  **▶ Preview** button that plays it on the canvas. Model:
  `properties.animation = {preset, delayMs, durationMs, easing, repeat,
  direction?}` — additive, format stays **version 1**; import sanitizes it
  (bad presets dropped, values clamped). `draw-on` animates a drawing's
  stroke via dash offset and degrades to fade-in on other types.
- **Runtime:** dependency-light by design — a small rAF sampler with named
  easings in `src/core/animation.ts` instead of GSAP. The model is the
  contract, so GSAP/a timeline engine can replace the runtime later without
  changing saved projects. (Roadmap Phase 5 says "integrate GSAP"; this
  slice deliberately validates animation properties + story mode first,
  per the roadmap's small-core guideline.)
- **Story steps:** right panel **🎬 Story steps** — select objects, then
  **＋ Step from selection** to create a step that reveals them. Rename
  steps, add speaker notes, reorder ↑/↓, delete, and ▶-preview a step in
  the editor (camera frames the reveal, later objects dim, entrances play).
  Model: `page.steps = [{id, title, objectIds, camera?, note?}]`; objects
  in no step are visible from the start. Deleting objects prunes them from
  steps; import drops dangling ids.
- **Presentation:** toolbar **▶ Present** opens a read-only fullscreen-ish
  overlay (real fullscreen when available, graceful fallback). The camera
  tweens smoothly between steps (auto-framing revealed objects, or the
  step's stored camera), entering objects animate in staggered by delay,
  not-yet-revealed objects are hidden, and connections appear once both
  endpoints are revealed. Controls: ←/→/Space/PageUp/PageDown, Home/End,
  click to advance, progress bar, step counter/title, speaker note, Esc
  exits. After a page's last step, Next flows into the next page (pages
  without steps present as one implicit step). Exiting restores the editor
  camera and selection exactly as they were. Hidden (👁) objects stay
  hidden while presenting.
- **Keyframe timeline (multi-object + curve editor):** toolbar **🎬 Timeline**
  (or inspector 🎬 Animation → Open timeline) opens a bottom drawer listing
  **every keyframed object on the page** (plus the canvas selection and
  anything pinned via **＋ Add object…**), grouped per object with
  collapsible track lanes (**Opacity, X/Y offset, Scale, Rotation**; rows
  auto-collapse beyond 8, capped at 60). One **shared absolute playhead**
  (ms from reveal) scrubs/plays **all poses at once**, honoring each
  object's delay/repeat — lane spans are offset by delay, so choreography
  is visible; timeline length is the latest object end (infinite repeats
  count one iteration) and preview has a **Loop** toggle. Clicking a row
  selects it on canvas (Shift+click adds); canvas selection highlights and
  scrolls to its row. The active row gets duration/delay/repeat controls,
  **◆ Keyframe pose**, preset conversion, and **Clear keyframes** (confirm;
  collapsing with ▾ just hides lanes). Check rows and use **Apply stagger**
  (+N ms delay each, in row order, keeping the first object's base delay)
  or **Align starts** (all delays → 0) — one undo step. Click a lane to
  add a keyframe, drag ◆ diamonds to retime, select one to edit its
  time/value/easing-to-next (with a mini easing-curve preview), Space
  plays, ←/→ nudge. **📈 Graph** switches to a curve editor for the active
  object's selected track: the true eased curve (hold segments included)
  plotted value-vs-local-time with axis labels, click the curve to add a
  keyframe, drag points in **both time and value** (clamped per track).
  Scrubbing previews poses live on the canvas without mutating the model,
  and timeline objects stay mounted under viewport culling while scrubbing. Model:
  `properties.keyframes = {durationMs, delayMs?, repeat?, tracks:
  {opacity|x|y|scale|rotation: [{t, value, easing?}]}}` where `t` is
  normalized 0..1 (resizing duration stretches the timeline), x/y are
  world-unit offsets from the resting position, scale is a multiplier, and
  rotation is degrees added to the static `rotation` property (also
  editable in the inspector and exported in SVG/PNG). A keyframe's easing
  shapes the segment starting at it; tracks hold their nearest value
  outside their range, and a finished finite timeline holds its final pose.
  Keyframes **override** the preset when both exist (the UI keeps them
  mutually exclusive); **Convert to keyframes** turns any preset except
  draw-on into editable keyframes. The sample 📦 Packets hops on a
  keyframed loop — open the timeline, convert 🧭 Your Browser, stagger
  the two, then scrub them together or graph Packets' Y curve. Caps: 64 keyframes/track, 160
  total; import/script/agent writes are validated and clamped.
- **Event-triggered animations:** inspector **⚡ Triggers** section — add up
  to 8 triggers per object: an **event** (`click`, `hover`, `step-enter`,
  `after-delay`), an optional delay, a **target** (itself or another object
  on the same page), and a **motion** (a preset, custom keyframes set via
  code/agents, or "use target's keyframes" to replay the target's own
  motion). Objects with triggers wear a **⚡ count** badge in the editor,
  and each trigger has a **▶ Test** button. Model:
  `properties.triggers = [{id, event, delayMs?, action: {type: 'animate',
  targetId?, preset?, keyframes?}}]` — additive v1; dangling targets are
  pruned on import/delete, duplicates remap targets inside the copied set.
  Triggers fire in **presentation mode** (hover never fires while editing):
  click/hover replay on every click/re-enter, `step-enter` fires on reveal,
  `after-delay` fires `delayMs` after reveal (a step change cancels a
  pending one). Triggered playback temporarily overrides the target's
  resting/ambient motion, then releases (ambient repeats are capped).
  **Click precedence: 🎚️ slider track > code script > portal > ∑ equation
  state > ⚡ animation trigger > advance** — an unplayable trigger (missing target / no motion to replay)
  falls through so the story never feels stuck. Sample: hover 🧭 Your
  Browser to pulse it; once DNS is revealed, click the browser to pop DNS.
- **Copy/paste animations + animation library:** **⧉ Copy animation**
  (timeline, inspector, or **Ctrl/Cmd+Shift+C** on an animated object;
  presets convert to keyframes) and **⎘ Paste animation**
  (**Ctrl/Cmd+Shift+V**) move a keyframed animation between objects —
  paste replaces the target's animation and clears its preset. Copying a
  single **track** (⧉ beside a timeline lane) pastes as a **merge**: only
  that track is replaced, the target's other tracks and its
  duration/delay/repeat are kept. Pasting onto a multi-selection applies
  to every selected object as one undo step, with an optional **paste
  stagger** (each successive object delayed a step more). Copy also
  writes a `ves-keyframes` JSON payload to the **system clipboard**, so
  animations paste across projects and tabs; paste prefers a valid
  system-clipboard payload and ignores anything else on the clipboard
  (payloads are always re-validated/clamped — never trusted). **💾 Save
  to library** stores the active object's keyframes under a name in the
  per-browser **📚 Animation library** (localStorage, 100 entries),
  alongside built-ins (✦ Bounce in, Wiggle, Heartbeat, Float up + fade,
  Shake); apply replaces the selection's animation (stagger applies to
  multi-selections), entries can be renamed/deleted, and the user
  library exports/imports as one `ves-animation-library` JSON file.
  **⇋ Flip X / ⇵ Flip Y** mirror an animation (negating the axis offsets
  and rotation) and **◀ Reverse** plays it backwards (t → 1−t, easings
  invert; bounce segments keep `bounce` — no reversed-bounce easing
  exists).
- Undo/redo covers animation/keyframe/trigger edits and step add/delete/reorder/rename/note.

### Backend sync & project library (local-first)

The frontend and backend are wired together, local-first:

- **Always works offline.** Your project autosaves to `localStorage` on every
  edit. If the backend is not running, everything still works; the toolbar
  shows `⚠ Backend offline — saved locally` and sync resumes automatically
  when the backend comes back (health is polled every ~15s while offline,
  then pending changes flush).
- **Autosync when online.** Edits sync to the SQLite library after a ~1.5s
  debounce. The first sync auto-creates the project in the library — but
  only after you actually edit (or press **Save**); merely opening the app
  creates nothing. Toolbar/status bar shows `⟳ Syncing…`,
  `✓ Saved to library HH:MM`, or `● Local only`.
- **Never silently overwrite.** The app remembers the content signature and
  backend timestamp from the last successful sync. If the library version
  changed since then (another tab, an agent via the API, …) *and* you also
  changed your local copy — or the contents differ with no sync base — 
  autosync pauses and a banner lets you choose **Load library version** or
  **Keep mine (overwrite library)**. If only the library changed, you are
  offered the newer version the same way.
- **📚 Library** (toolbar) lists backend projects with page/object counts and
  updated times: **Open**, **Delete** (confirmed; deleting the open project
  keeps your local copy), **Save copy as new**, **New project**. The current
  project is marked. Offline, the library explains itself and Export/Import
  remain available. Switching projects resets undo history.
- API base URL defaults to `http://localhost:8000`; override with
  `VITE_API_URL` (see `.env.example`).

### Search (Ctrl/Cmd+K)

- **🔍 Search** (toolbar) or **Ctrl/Cmd+K** opens a command-palette overlay
  with two scopes. **In this project** searches object text/Markdown, object
  types, page names, step titles + speaker notes, connection labels, and
  group names — locally and instantly, so it works offline. Multi-word
  queries require every word to match; title matches rank above body
  matches; results are grouped by page with highlighted snippets.
  ↑/↓ + Enter (or click) jumps: page switches if needed, the object/step is
  selected, the camera glides to frame it, and it pulses briefly. Hidden
  (👁) objects are findable and marked, but stay hidden — search never
  silently unhides. Esc closes the overlay before any other Esc behavior.
- **In library** searches every project stored in the backend
  (`GET /search?q=…`, capped at 20 projects × 5 matches) and jumps into the
  matched project/object, respecting the unsynced-changes confirmation.
  Offline, that scope explains itself; project search keeps working.

### Nested workspaces & portals

Pages form a **tree**: any page can contain nested pages, up to 8 levels deep.

- **Sidebar page tree** — nested pages indent under their parent with
  collapse/expand chevrons. Hover a page for its actions: **＋** add a nested
  page inside it, **⇥** nest it under the previous sibling, **⇤** move it one
  level out, **×** delete. Deleting a page never deletes its subtree: nested
  pages move up to the deleted page's parent, portals linking to it are
  unlinked, and the confirm dialog says so first.
- **Portals** — a container can be a doorway into another page. Select a
  container and use the inspector's **⤵ Portal** section: *Link to page*
  (any page except the container's own page or one of its ancestors, so
  dive-in navigation can never loop), **＋ Create nested page inside**
  (creates a child page of the current page and links the container to it in
  one undoable step), **Open**, or **Unlink**. A linked container shows a
  **⤵ page name** pill; **double-click it to dive in** (in presentation mode,
  a single click jumps to that page's first step — a click-trigger script on
  the same object takes precedence). SVG/PNG page export includes the
  ⤵ label too.
- **Breadcrumbs + Back** — the bar above the canvas shows
  Project / Parent / … / Current; click any crumb to jump. **← Back** (or
  **Alt+←**) returns through visited pages, and **each page remembers its own
  camera** (pan/zoom) for the session. Navigation memory is UI state only —
  it is deliberately not stored in the project file.
- Everywhere else respects the tree: search results show the page path
  (*Journey / Inside DNS*) and jump across nesting; presentation flows in
  depth-first tree order (a page's nested pages present right after it);
  Code Studio's `pages.list()` / `page.current()` include `parentPageId`,
  `path`, and `depth`; backend `/pages`, `/objects`, and `/search` include
  page paths. Page create/delete/reparent and portal link/unlink are all
  undoable. Import validation repairs dangling/cyclic/over-deep hierarchies
  and invalid portal links, reporting each fix.

### Page design: backgrounds, page folders & note pages

Three additive format-v1 page features (`src/core/pageFeatures.ts`); pages
without them behave exactly as before.

- **Page backgrounds** — click empty canvas (nothing selected) and the
  inspector becomes **Page settings**: name, sidebar folder, and background
  design — color swatches + custom color, pattern (`dots` / `grid` /
  `lines` (horizontal) / `vertical-lines` / `none`) with its own color,
  and an optional gradient (from/to/angle; Dommand:
  `pattern:vertical-lines`). Backgrounds render on the editor canvas (the
  pattern pans/zooms with the world), on the presentation stage, behind
  note pages, and in SVG/PNG export (gradient + pattern defs). No background set = the classic dark
  dotted look, unchanged. Edits are undoable and coalesce while picking.
- **Page folders (groups)** — 🗂 above the page list creates a folder;
  headers carry a color dot (click to recolor), collapse chevron, page
  count, double-click rename, and × delete (**deleting a folder ungroups
  its pages, never deletes them**). File a page via the 🗂 menu on its row
  (or the folder select in Page settings); unfiled pages collect under
  **Ungrouped**. Folders are *organizational only and orthogonal to
  nesting*: a page has at most one folder and at most one parent, neither
  implies the other, and **presentation/search order is always the
  depth-first page order**, never folder order. In the sidebar every page
  appears exactly once, in its own folder's section; nesting indent is
  preserved, and a page whose parent lives in another folder is promoted
  to its section's top level keeping its depth indent. All folder
  operations are undoable. (Moving pages between folders is menu-based,
  not drag-and-drop — the tree's ⇥/⇤ reparenting is likewise buttons.)
- **Note (document) pages** — **＋** above the page list offers *Canvas
  page* or *📝 Note page* (the per-page ＋ still adds a nested canvas page;
  note pages can be nested and filed like any page). A note page replaces
  the canvas with a Markdown editor (CodeMirror) + rendered preview
  (Edit / Split / Preview), title field, word/character count, and the
  same autosave/undo as canvas edits; its page background paints behind
  the sheet. Canvas-only tools (palette, draw, group, timeline, assets,
  zoom) disable contextually with an explanatory hint, and Layers/Steps
  panels hide. In presentation a note page is one readable, scrollable
  slide: **clicks on the text sheet select text and never advance** —
  click the margins, use →/Space, or the Next button. Search indexes the
  full Markdown (and folder names); **Export → Download note as Markdown
  (.md)** is the faithful export, while SVG/PNG export a clearly-labeled
  rendered-text picture. Kind is chosen at creation — there is no
  canvas↔note conversion — and note pages keep objects/connections/steps
  empty (import drops stray canvas content with a warning). Markdown is
  capped at 200,000 chars.

Agents get the same surface: MCP `create_page` takes
`kind`/`markdown`/`background`/`group_id`, `get_page`/`update_page` read
and patch them, and `list_page_groups`/`create_page_group`/
`update_page_group`/`delete_page_group` manage folders (write scope;
delete is admin + confirm). Code Studio `pages.list()`/`page.current()`
expose `kind`, `groupId`/`groupName`, `background`, and capped read-only
`markdown`; scripts cannot create objects on note pages.

### Import, export, backup & snapshots (Phase 9)

- **Import** (toolbar, or **drag-and-drop** a `.json` file anywhere on the
  app): every file gets a validation report before anything changes. Hard
  errors (not JSON, wrong format, format version from the future, no pages)
  change nothing and say why. Recoverable problems are repaired and listed
  as warnings: unknown object types skipped, dangling
  connections/groups/steps pruned, duplicate ids renamed, missing fields
  defaulted. If the project's id already exists here or in the library,
  **Import as copy** (new id, “ (copy)” name) is the recommended default;
  replacing with the same id is an explicit, separate choice. Importing
  over unsynced changes asks first, and a snapshot is taken either way.
- **⬇ Export** menu: project JSON with a dated, slugified filename
  (`how-the-internet-works-2026-12-15.ves.json`, pretty-printed); the
  current page as **SVG** or **PNG** (objects, connections, drawings, and
  text on the studio background; hidden objects omitted; text wrapping is
  approximate and Markdown notes export as plain text);
  **📜 Scrollytelling HTML** (below); and **⬇ Backup library**.
- **📜 Scrollytelling export:** ⬇ Export → **Scrollytelling HTML** (or
  Ctrl/Cmd+K → *Export scrollytelling HTML*) writes the whole project as
  **one self-contained `.html` file** (`<slug>-scrolly-<date>.html`): a
  sticky stage renders each page (the SVG export renderer, tagged per
  object/connection) while story cards scroll beside it. Scrolling drives
  step reveal (objects/connections appear as their story step arrives,
  unstepped objects from the page's first beat), camera framing (the stage
  viewBox tweens to frame revealed objects, or a step's stored camera,
  approximated), and a simplified structure stagger (a structure eases in
  as a whole, duration scaled by item count). Cards come from step
  titles/speaker notes (falling back to revealed-object labels), implicit
  whole-page beats for step-less pages, and note pages as full Markdown
  cards beside an outline sheet; pages flow depth-first, nested included.
  Progress bar, Prev/Next buttons, arrow/PageUp/PageDown/Home/End keys,
  `#step-N` deep links, a `prefers-reduced-motion` mode (everything
  visible, no animation), a print stylesheet (all pages + steps stacked),
  and a no-JS fallback are built in. **No external requests:** images embed
  as data URIs when fetchable (`asset:` refs via the backend, external
  URLs attempted; failures become labeled placeholders and are reported),
  Markdown links flatten to plain text, a strict CSP meta
  (`default-src 'none'`; inline style/script + `data:` images only) locks
  the file down, and all content is escaped / safe-Markdown rendered —
  project code, triggers, keyframes, and quiz cards never run in the
  export (portals/toggles show labels/expanded text; equations show a
  styled plain-text snapshot of their current state — no KaTeX fonts in
  the single file). Generator:
  `src/core/scrolly.ts` (pure, Node-tested in `tests/scrolly.test.ts`).
- **Library backup bundle:** one JSON file
  (`ves-library-backup-YYYY-MM-DD.json`,
  `{kind: "ves-library-backup", version: 1, exportedAt, projects: [...],
  assets: [...]}` — no zip needed; uploaded images travel inside as
  base64 asset entries, see below). With
  the backend running it contains every library project, merging in your
  current project's latest local edits; offline it contains just the
  current project and says so. **Restore** by importing the bundle (or
  📚 Library → **⬆ Restore backup…**): projects are created in the
  library, id collisions become copies, bad entries are skipped and
  reported — nothing existing is ever overwritten. The backend speaks the
  same format (`GET /backup`, `POST /restore`), so bundles move between
  machines and tools.
- **🕐 Local snapshots:** the last 5 states of the open project are kept in
  `localStorage`, captured automatically every ~2 minutes when changed and
  explicitly before imports, restores, opening another project, conflict
  resolution, loading the sample, and starting a new project. Manage them
  in 📚 Library → **🕐 Local snapshots**: restore (current state is
  snapshotted first, so you can come back) or delete. Quota errors shed
  the oldest snapshots instead of failing.

### ⌨️ Dommand, PDF/HTML import & AGENTS.md for any AI

- **Dommand 😂 — build by commands:** toolbar **⌨️ Dommand** opens a panel
  where a line-based command language builds whole projects:
  `project "My Lesson"`, `page "Intro" layout:flow bg:#0f172a`,
  `circle "Start" id:start`, `rect "Idea" right-of:start gap:60`,
  `connect start -> idea "becomes"`,
  `structure cycle "Plan" items:"Learn|Build|Present"`,
  `step "Beat" objects:start,idea` — plus toggles, groups, portals, note
  pages, backgrounds, page folders, animation/keyframes/triggers, and
  code blocks. Omit `x:`/`y:` and **auto-layout** (flow/grid/radial +
  `right-of:`/`below:`) places objects without overlap, so nobody has to
  compute coordinates. Validate shows line-numbered errors with
  did-you-mean (click to jump); Build as new project / add pages to
  current / replace (snapshot first). Examples included (German A1 lesson,
  internet diagram, structures showcase). Parser/serializer:
  `src/core/dommand.ts` (+ Python mirror `backend/app/dommand.py` for MCP).
- **Export command.txt:** ⬇ Export → **⌨️ Dommand command.txt** writes any
  project as a faithful `.dommand.txt`; re-importing (Import button,
  drag-and-drop, or the Dommand panel) rebuilds it — pages, structures,
  steps, animation, triggers, code, drawings, plugin cards, unknown
  properties via a documented `props-json` escape hatch. Uploaded images
  stay `asset:<id>` references into your library.
- **🤖 AGENTS.md for AI:** ⬇ Export → **Download AGENTS.md for AI** (also in
  the Dommand panel / Ctrl+K). Send it to any AI and it can build a
  complete project **without seeing the screen**: full Dommand grammar
  (generated from the parser's own reference, so it cannot drift), a
  complete example script (test-proven to build), project JSON summary,
  and MCP setup. It replies with one `.dommand.txt` you import — or, with
  MCP connected, builds directly via `build_from_dommand`. Repo-root
  `AGENTS.md` is the same generated file
  (`node scripts/generate-agents-md.mjs`, `--check` guards staleness);
  `AGENT.md` (singular) remains the internal contributor guide.
- **📕 PDF import:** drag a `.pdf` anywhere or use Import. Pages render via
  pdf.js (lazy chunk, never in the main bundle) as a **grid** on one canvas
  page, **one studio page per PDF page**, or **text-only**; the text layer
  can also extract into a Markdown note page. Quality + max-pages (default
  cap 50) options, progress + cancel. Page images go to the asset library
  when the backend runs; offline they embed as data URLs with a size
  warning. Scanned PDFs (no text layer) import as images and say so.
  Embedded PDF scripts never run.
- **🌐 HTML import:** `.html`/`.htm` converts to a Markdown note page
  (headings, lists, links, code, quotes, tables) with an optional images
  page. A pure-TS sanitizing parser strips scripts/styles/forms/handlers
  and allowlists URLs — imported HTML **never executes**; layout/CSS
  fidelity is intentionally not preserved.
- Both add pages to the current project as **one undoable step**, or open
  as a new project (snapshot first), with a summary report.

### Images & assets

Images are first-class library assets, not just URLs:

- **Add an image** three ways: **drag-and-drop** image files onto the
  canvas (the object lands at the drop point, sized to the natural aspect
  ratio, capped), **paste** from the clipboard (Ctrl/Cmd+V when not
  typing), or the palette **Image** button / toolbar **🖼 Assets**, which
  open the asset manager (upload, insert from the library, or use a URL).
  Multiple files insert as a cascade in one undo step.
- **🖼 Assets manager:** thumbnail grid with filename, dimensions, size,
  upload date, and how many objects/projects reference each asset.
  Insert into the page, copy the `asset:<id>` reference, upload more, or
  delete (with a warning when projects still reference it). The image
  **inspector** can replace an image by upload/pick/URL and edit its
  **alt text**.
- **Storage:** bytes live backend-side as content-addressed files
  (`backend/assets/<sha256>.<ext>`, or `$VES_ASSETS_DIR`; by default an
  `assets/` folder beside the SQLite DB) with a metadata table
  (id, filename, mime, size, width/height, sha256, created_at).
  Uploading the same image twice dedupes to one asset. Projects store
  only the reference — `properties.src: "asset:asset-<16 hex>"` — so
  project JSON stays small and portable within the library; the app
  resolves it to `GET /assets/<id>` at render time. If the backend is
  offline or the asset was deleted, the object shows a labeled
  placeholder with its alt text and asset id instead of a broken icon.
- **Validation & security:** PNG/JPEG/GIF/WebP only, 10 MiB cap,
  magic-byte sniffing (the declared type must match the bytes),
  dimensions parsed from the file header (20,000 px/side and
  100-megapixel caps), filenames sanitized, ids generated server-side so
  path traversal is impossible, and bytes are served with the sniffed
  content type, `X-Content-Type-Options: nosniff`, a `sandbox` CSP, and
  immutable caching (ETag = sha256). **SVG uploads are rejected**: SVG is
  scriptable XML, and sanitizing it honestly needs a real XML sanitizer —
  convert to PNG/WebP, or reference a hosted SVG by URL (rendered via
  `<img>`, where scripts don't run). Uploads are rate-limited per client;
  the REST API itself remains local-first/unauthenticated, so don't
  expose it beyond your machine (MCP asset deletion requires the admin
  scope + confirm).
- **Portability:** page **SVG/PNG export embeds** asset (and fetchable
  external) images as data URIs, so exports are self-contained; anything
  unfetchable exports as a labeled placeholder/reference with a note.
  Project JSON export keeps `asset:` references (small, library-scoped);
  the **library backup bundle includes the asset bytes** (optional
  `assets` array, base64 — older bundles without it still restore).
  Restore preserves asset ids when free; if an id is taken by different
  content, the asset is re-minted and the restored projects' references
  are rewritten. Caps: 200 assets / 64 MiB of asset bytes per bundle.
  Code Studio scripts, plugins, and MCP agents can all create image
  objects with `asset:` references (validated format; see AGENT.md).

### Code Studio — sandboxed JavaScript (Phase 6)

Every explanation can be *programmed*. **</> Code** (toolbar) opens a bottom
drawer with a monospace editor (line numbers, Tab inserts spaces,
Ctrl/Cmd+Enter runs), a target selector (**Project script** or an object's
script), an examples menu, and a console showing logs, errors, and a change
summary (“created 3, updated 1 — one undo step”). Objects with a script wear
a `</>` badge on canvas and in the inspector, where **Edit code** / **▶ Run
code** live. Try it in the sample: open **</> Code** and Run the project
script (it builds three labeled blocks), or press **▶ Present**, advance to
the Packets step, and **click 📦 Packets** — its click-trigger script logs a
message and pulses. (Clicking a `</>` code object in presentation runs its
script *instead of advancing*; click anywhere else, or use →, to move on.)

Scripts get a small, versioned, async API (top-level `await` works):

```js
studio.log('hello');                       // console panel (console.log too)
studio.self                                // this object (object scripts)
const objs = await studio.objects.list();  // current page; {pageId} / {all:true}
await studio.objects.get(id);
const block = await studio.objects.create({ type: 'shape', text: 'New', x: 120, y: 200, fill: '#0ea47a' });
await studio.objects.update(block.id, { text: 'Renamed', x: 300 });
await studio.objects.remove(block.id);
await studio.page.current();               // {id, name, objectCount, ...}
await studio.pages.list();  await studio.pages.rename(pageId, 'Intro');
await studio.selection();                  // selected object ids
await studio.animate(block.id, 'pulse', { durationMs: 800 });
await studio.sleep(300);
```

Object scripts have a **trigger**: `manual` (Run buttons only), `click`
(clicked during presentation), or `present-step` (its story step is
revealed; stepping back and revealing again re-runs it; several revealed
together run sequentially). Scripts are stored as data in the project
(`project.code`, `properties.code` + `properties.codeTrigger`, format v1,
50k-char cap enforced on import with a warning) and travel with
export/backup/sync like everything else.

**Security model — the design center.** User/agent JavaScript **never runs
in the app's page**. Each run creates a fresh hidden iframe with
`sandbox="allow-scripts"` and deliberately **no** `allow-same-origin`
(opaque origin: no parent DOM, no localStorage/cookies, no app state), a
`srcdoc` bootstrap locked down by CSP (`default-src 'none'`,
`connect-src 'none'`, `img-src 'none'`, `worker-src 'none'`, … — no
network, images, or workers from inside), and postMessage as the only
channel. The host accepts messages only from that exact frame, validates
every message's shape/nonce/run id/method against an allowlist, and treats
mutations as *requests*: each create/update/remove is validated (types,
finite clamped coordinates, text/color/URL rules, locked objects refused,
scripts cannot rewrite `id`/`type`/`code`) and capped (**100 mutations,
500 API calls, 100 log lines, 2s** per run; Stop/timeout destroys the
frame, so an infinite loop cannot wedge the app). Changes apply to a
working copy during the run and commit as **one undo step only on
success** — an error discards them and the console says so. Honest limits:
the CSP needs `'unsafe-eval'` *inside the throwaway sandbox document* so
scripts can be compiled with top-level `await` (it grants nothing outside
that opaque-origin frame); a script can read its own bootstrap/nonce, but
that buys nothing — every request is still validated and capped host-side;
and a tight synchronous loop relies on the host timer + frame removal,
which browsers isolate well but which is ultimately the browser's sandbox
doing the work. The editor is **CodeMirror 6** (JavaScript highlighting,
line numbers, bracket matching/closing, in-editor search with Ctrl/Cmd+F,
Ctrl/Cmd+Enter to run, Tab indent), lazy-loaded as its own chunk so the
main bundle stays lean, with a plain-textarea fallback if the chunk fails
to load. It knows the `studio` API: typing `studio.` (or Ctrl/Cmd+Space)
opens autocomplete with signatures and docs for every method, context-aware
property completion inside `objects.create({…})` / `update` / `animate`
option literals (already-present keys and type-irrelevant properties are
filtered out), enum values for object types, shapes and animation presets,
and snippets (`createShape`, `forObjects`, `createRow`, …) with tab stops.
Hovering a `studio.*` call shows its documentation. The same editor
(Markdown mode) edits notes in the inspector, and a read-only instance
shows plugin source in the plugin manager — there, hover docs cover the
`plugin` API too (the editor takes an `apiMode: 'studio' | 'plugin' |
'none'` prop; plugin-entry autocomplete activates wherever that mode is
used in an editable editor). API metadata lives in `src/core/apiDocs.ts`
as the single source for completion/hover, tested against the sandbox
bootstraps so it can't silently drift from the implementation.

### Plugins — sandboxed extensions (Phase 7)

**🧩 Plugins** (toolbar) opens the plugin manager, with **Installed** and
**Marketplace** tabs: installed plugins with permission badges,
enable/disable, uninstall, install from a `.vesplugin.json` file or pasted
JSON, a marketplace of registries (below), and a plugin console.
Installing is two-step: the manifest is validated and shown with its
requested permissions, and nothing runs until you click **Install &
enable**. Updating shows a permission diff — newly requested permissions
are highlighted and need an explicit extra approval checkbox before
**Approve new permissions & update** unlocks. Enabled plugins add their
tools and custom object types to the sidebar palette (labeled by plugin;
disabled plugins' tools/types vanish).

**Execution model — stateless re-runs.** A plugin never gets a persistent
frame. Enabling/installing runs its entry once in a fresh sandbox to
collect tool/object-type registrations; clicking a tool creates another
fresh sandbox, re-runs the entry so handlers register, then invokes the
handler with `{toolId, selection, pageId}`. Tradeoff: top-level code
re-runs per click and in-memory state does not survive between clicks (use
`plugin.storage`), in exchange for no idle frames, no accumulated state,
and crash isolation — every run is time-capped (2s registration, 5s tool)
and the frame is destroyed afterwards. Registration is declaration-only:
data APIs are refused at top level; do work inside tool handlers.

**Security model.** Plugins are untrusted code and reuse the Code Studio
isolation exactly: hidden iframe, `sandbox="allow-scripts"` with **no**
`allow-same-origin` (opaque origin), CSP-locked `srcdoc`
(`default-src 'none'`, `connect-src 'none'`, …), postMessage only, host
checks `event.source` and validates every message's nonce/run id/method
against an allowlist. On top of that, every API call is **permission-gated
against the manifest** — a denied call returns an error to the plugin and
a warning in the plugin console. Mutations go through the same validation
and caps as Code Studio (100 mutations, 500 API calls, 100 log lines per
run; locked objects refused) and commit as **one undo step only on
success**. Plugins never receive DOM, network, or browser-storage access,
and custom object types are rendered by the **host** as a styled card from
data (icon + title + text) — a plugin can never supply DOM or HTML.
Plugin identity is host-stamped: a plugin can only create its own
registered types, and identity fields cannot be patched afterwards.

**Plugin format** — one JSON file, `.vesplugin.json`:

```json
{
  "kind": "ves-plugin",
  "manifestVersion": 1,
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "author": "Ada",
  "description": "What it does, in one line.",
  "permissions": ["objects:read", "objects:write", "log"],
  "entry": "<JavaScript source string, max 100k chars>"
}
```

Manifest validation is strict (kebab-case id, semver-ish version, known
permissions only, entry cap); invalid files install nothing and list every
problem. Permissions: `objects:read` (list/get/selection), `objects:write`
(create/update/remove), `pages:read` (current/list), `pages:write`
(rename), `animate`, `storage` (host-held key-value, JSON only, ~64KB /
100 keys per plugin), `log` (always allowed; declared for transparency).

**Plugin API** (inside `entry`; top-level `await` works in handlers):

```js
plugin.id; plugin.version;                  // identity, API version
plugin.log('hi'); plugin.warn('…');         // plugin console + toast
plugin.registerTool({ id: 'go', title: 'Go', icon: '▶',
  async run(ctx) { /* ctx: {toolId, selection, pageId} */ } });
plugin.registerObjectType({ id: 'card', title: 'Card', icon: '🃏',
  defaults: { text: '…', fill: '#2a2e45', color: '#f4f4f8',
              width: 220, height: 150, fontSize: 16 } });
plugin.onTool(async (ctx) => { /* fallback handler */ });
await plugin.storage.get('key');            // needs 'storage'
await plugin.storage.set('key', { any: 'JSON' });
await plugin.storage.remove('key');
// plus the Code Studio `studio` API, permission-gated per method:
const objs = await studio.objects.list({ all: true });
await studio.objects.create({ type: 'plugin', pluginType: 'card', x: 120, y: 200 });
await studio.animate(id, 'pop');
```

Created custom objects are `type: 'plugin'` with `pluginId` /
`pluginType` / `pluginTitle` / `pluginIcon` properties (format v1,
additive). **Installed plugins live in this browser's localStorage, not in
the project file** — and sync to the backend when it is reachable
(`GET/POST/PUT/DELETE /plugins`): localStorage is written first and is
always the immediate source of truth, backend writes are fire-and-forget,
and on load the two merge last-writer-wins per plugin on `updatedAt`
(offline uninstalls leave a tombstone so the backend copy is deleted on
the next sync, unless a newer remote change resurrects it). The manager
shows the sync state (synced / local / offline) and never blocks on the
backend. A project opened without its plugin keeps those objects as
readable, movable, deletable, exportable cards labeled with the plugin id
and “plugin not enabled”, in the editor, presentation, search, layers,
and SVG/PNG export.

Built-in examples (in the Marketplace's bundled catalog, source visible):
**🔺 Pyramid Builder** (tool), **🟨 Sticky Note Pro** (custom object type +
add tool), **📊 Project Stats** (read/write/pages/storage),
**🧠 Mind Map Builder** (radial topic + branches from an editable list),
**🎨 Color Palette** (swatch object type + harmony generator cycling via
storage), **🗂️ Task Board** (checklist board type + selected-notes-to-
checklist tool), **🎲 Idea Dice** (random prompt card, rolls counted in
storage). Plugin logs and errors land in the manager's plugin console, with
a toast in the editor.

**Marketplace (groundwork).** The Marketplace tab browses *registries* —
JSON documents `{kind: "ves-plugin-registry", version: 1, name, plugins:
[{id, name, version, author?, description, permissions, tags, icon?,
homepage?, sha256, manifest? | downloadUrl?}]}`. The **bundled catalog**
(the seven examples) comes from the backend (`GET /plugins/catalog`) and
falls back to a client-generated copy when the backend is offline, so the
tab always works. You can also add a registry by URL (https only, or
`http://localhost` for local development; saved + cached in this browser)
or import a registry file for the session, search and filter by tag, and
see installed / update-available badges (semver compare). Registries are
untrusted input: entries are strictly validated (≤200 entries, ≤10 tags,
https/localhost URLs, duplicate ids rejected), embedded manifests must
match the listing metadata, and the package's **sha256 over its canonical
JSON** (recursively sorted keys, compact, UTF-8) must match the listing —
for `downloadUrl` entries the package is fetched at install time (≤256
KiB) and verified the same way before review. A checksum proves the
package is the one the registry listed; it is **not a signature** and
does not make a plugin trustworthy — the sandbox and permission review
remain the boundary. Installed-from-marketplace plugins carry a source
badge (registry name + checksum). **Publishing:** every installed or
catalog plugin has **Export package** (downloads
`<id>-<version>.vesplugin.json`) and **Create registry entry** (generates
the entry JSON with its sha256, editable tags, copy/download) to drop into
your own registry document; the tab can also ask the backend to validate
a registry (`POST /plugins/catalog/import` — validation only, it installs
nothing server-side).

Limitations: no persistent/background plugin state, no custom plugin UI
beyond host-rendered cards and palette buttons, no network access by
design, and no signing/publisher identity yet — a registry you add is
only as trustworthy as whoever hosts it, so only install plugins whose
permissions you accept.

### Agent MCP server (Phase 8)

An AI agent can work with your library directly over the
[Model Context Protocol](https://modelcontextprotocol.io):
`backend/mcp_server.py` (official `mcp` Python SDK) shares the **same
SQLite library** as the FastAPI backend, so projects an agent creates
appear in the app's 📚 Library, and if a project is open in the UI while
an agent edits it you get the usual conflict banner instead of a silent
overwrite. Two transports: **stdio** (default, trusted local) and
**streamable HTTP** (bearer-token auth with scopes).

**50 tools**, grouped: guide (`get_studio_guide`), projects
(list/get/create/rename/delete), pages (list/get/create/update/rename/
delete, nesting, backgrounds, note pages included), page folders
(list/create/update/delete — delete ungroups, admin + confirm), objects (list/get/create/update/delete), batch
building (`create_objects`, and `create_diagram` — objects + connections
+ story steps + groups with temp ids, validated all-or-nothing, so an
agent can ship a full presentation in one call), connections, story
steps (`list_steps`/`create_step`/`update_step`/`delete_step`/
`reorder_steps`), groups (`list_groups`/`create_group`/`rename_group`/
`update_group`/`ungroup` — grouping merges existing groups like the app;
ungroup is non-destructive, no confirm), `search_library`,
`export_project`, `backup_library`, `restore_backup`, and assets
(`list_assets`, `upload_asset` — base64 in, same validation/dedupe as
the UI; `delete_asset` — admin + confirm, reports references first), and plugins
(`list_plugins`, `install_plugin`, `set_plugin_enabled`,
`uninstall_plugin` — admin + confirm; installed records + the bundled
marketplace catalog, same validation/checksums as the UI), and Dommand (`validate_dommand`, `build_from_dommand` — whole project from a command script in one call; `export_dommand` — project back to editable .dommand.txt).
Resources:
`studio://guide`, `studio://projects`, `studio://projects/{id}`.
`get_project` summaries include step/group counts.

Safety, both transports: destructive tools do nothing without
`confirm=true`; writes are validated with the app's own rules (types,
caps, colors, image-src, locked objects/groups, portal rules, step/group
membership) and fail with actionable messages; project/plugin code is
never executed by the server.

**Stdio** is trusted-local — whoever can launch the process has the
library file — but `--scope read` (or `VES_MCP_SCOPE=read`) narrows one
agent to read-only. Install and connect (Claude Desktop example — adjust
the paths to your checkout; Muse and other MCP clients take the
same command/args):

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-mcp.txt   # + requirements.txt for the HTTP API
```

```json
{
  "mcpServers": {
    "leklaro": {
      "command": "/absolute/path/to/Creatvity-space/backend/.venv/bin/python",
      "args": ["/absolute/path/to/Creatvity-space/backend/mcp_server.py"],
      "env": { "VES_DB_PATH": "/absolute/path/to/Creatvity-space/backend/studio.db" }
    }
  }
}
```

**HTTP** serves streamable HTTP at `/mcp` (plus an unauthenticated,
data-free `GET /health`) and **refuses to start without tokens**:

```bash
export VES_MCP_TOKENS='{
  "<long-random-token-1>": {"name": "reader",  "scopes": ["read"]},
  "<long-random-token-2>": {"name": "builder", "scopes": ["write"]},
  "<long-random-token-3>": {"name": "boss",    "scopes": ["admin"]}
}'
python backend/mcp_server.py --transport http            # 127.0.0.1:8765
python backend/mcp_server.py --transport http --host 0.0.0.0 --port 8765
```

Generate tokens with
`python -c "import secrets; print(secrets.token_urlsafe(32))"`.
Single-token shortcut: `VES_MCP_TOKEN` (+ optional `VES_MCP_SCOPES`,
default `read,write,admin`). Scopes are hierarchical:

| Scope | Allows |
|---|---|
| `read` | guide, list/get, search, export, backup, resources |
| `write` | read + create/update/rename/reorder/ungroup |
| `admin` | write + deletes and restore (still `confirm=true`-gated) |

Clients send `Authorization: Bearer <token>`; missing/invalid tokens get
401, insufficient scope returns a tool error naming the required scope.
Tokens are compared constant-time and never logged. Built-in per-token
rate limiting (`VES_MCP_RATE_LIMIT`, requests/minute, default 300, 0
disables) and restrictive CORS (no cross-origin access unless origins
are allowlisted in `VES_MCP_CORS_ORIGINS`; `VES_MCP_ALLOWED_HOSTS`
enables DNS-rebinding host checks behind a proxy). For local-only
experiments, `--allow-unauthenticated-localhost` serves loopback without
tokens — it is refused for non-loopback binds. **Do not expose the port
to the internet raw**: bind loopback and terminate TLS at a reverse
proxy (or use a tunnel/VPN), keep tokens secret, and prefer `read`/
`write` tokens for everyday agents.

`VES_DB_PATH` is optional (defaults to `backend/studio.db`, the same file
the HTTP backend uses); `--db PATH` overrides it. Then ask your agent
e.g. *"Use the studio tools to create a project explaining
photosynthesis as a connected diagram with story steps."* Tests:
`pip install -r requirements-dev.txt && python -m pytest tests/ -q`
(protocol-level MCP tests spawn the real server over stdio and HTTP;
HTTP regression tests pin the FastAPI behavior).

### Panels, tablet touch, zoom & command palette (usability)

- **Panels you can rearrange:** the left (pages & objects) and right
  (layers & inspector) panels each have a header grip (⠿). **Drag the
  header** to a screen edge to dock there (either panel can dock either
  side; a drop zone highlights), or drop it in the middle to **float** it
  as a draggable overlay window. Header buttons dock left/right,
  float/dock, and hide; the canvas-facing edge is a **resize handle**
  (200–540px). **Hide/show** with the header ×, the toolbar ◧/◨ buttons,
  **`[` / `]`**, or **Ctrl/Cmd+\** for both; hidden panels leave a
  vertical **edge tab** to reopen them. Layout (dock/float/position/
  width/visibility) persists per browser (`ves.ui.panels.v1`);
  **⋯ More → Reset panel layout** restores defaults. Collapsible
  sections keep working in every mode. Pure state logic:
  `src/core/panelLayout.ts`.
- **Tablet/narrow (≤1024px):** panels stop squeezing the canvas — they
  start as edge tabs and open as **overlay drawers**; tapping the canvas
  closes them. The toolbar scrolls horizontally, modals/drawers go
  near-full-width, and coarse pointers get ≥44px targets (buttons,
  palette, page rows, resize handles, pen swatches) via
  `@media (pointer: coarse)`.
- **Touch:** one finger pans the background, drags/resizes objects, and
  taps to select; **double-tap** an object for the double-click actions
  (enter group / edit note / dive through portal) and double-tap the
  background to zoom in. **Long-press** (550ms) an object toggles it in
  the multi-selection — the touch Shift+click — with a highlight pulse +
  toast (moving or lifting cancels). The draw tool works with finger or
  stylus; pen pressure shapes the live stroke and the finished stroke
  takes the mean pressure-scaled width (the model stores one
  `strokeWidth`, so per-point width variation is not saved).
- **Zoom:** plain **wheel zooms to the cursor**, **Shift+wheel** pans
  horizontally, **Ctrl/Cmd+wheel** (trackpad pinch) zooms faster,
  **two-finger pinch** zooms+pans around the midpoint (a second finger
  cancels any in-progress drag, reverting it), **double-click/tap**
  background zooms in a step, **Alt+double-click** zooms out. Toolbar
  − / % / ＋ / **Fit** / **100%** remain; every path clamps to
  15%–300%. Math: `src/core/viewport.ts` (`zoomAtPoint`, `pinchView`,
  `wheelGesture`). On **note (document) pages** wheel/pinch are left to
  the browser, so the document scrolls/zooms naturally.
- **Command palette:** Ctrl/Cmd+K is now search **and** commands. Type
  **`>`** for commands only (recent commands first when the query is
  empty), or just type — matching commands appear as a section above
  project search results. ~40 commands cover add
  text/block/circle/note/container/image, draw, new canvas/note/nested
  page, present, export JSON/SVG/PNG/Markdown, backup, library/assets/
  plugins/Code Studio/timeline, panel toggles + reset layout, zoom
  fit/100/in/out, group/ungroup, align, distribute, duplicate, delete,
  select-all, undo/redo, save, import, search. Fuzzy subsequence
  matching with shortcut hints; commands that can't run right now
  (note page, no selection, nothing to undo…) stay visible, disabled,
  with the reason. Recents persist (`ves.ui.recentCommands.v1`). Touch
  users get a toolbar **⌘ Commands** button. Registry + ranking:
  `src/core/commands.ts`.

### 🎨 Customization — Structure Builder

**Customization** (toolbar, sidebar **🎨 Structure…**, or Ctrl/Cmd+K →
*Open Customization*) opens a **small movable window** (drag by header —
mouse or touch — resize from the corner, minimize/close) for building a
whole diagram as **one object**. Pick from the gallery (live mini
previews), edit in the same window — title, items (add/remove/reorder,
label + optional icon/description/color, sub-points where relevant),
kind options (direction, variant, center label, accent, show title) —
with a **live preview** beside the form. **Done** drops it on the page
as a single `structure` object (move/resize/group/layer/animate/
keyframe/trigger/connect/search/export like any object);
**Save as reusable** stores it in a per-browser library
(`ves.structureLibrary.v1`, **Saved** tab: insert independent copies,
edit, rename, delete, export/import JSON). **Double-click** a structure
(or Inspector → **🎨 Edit structure…**) reopens the builder; Done
updates it in place.

Structures (7 requested + 6 creative additions):

| Kind | What it shows |
|---|---|
| 🔄 Cycle | Items in a ring with arc arrows around a center label |
| ➡️ Flow | Steps with arrows (horizontal/vertical) or chevrons |
| 🔺 Pyramid | Stacked trapezoid layers (or inverted) |
| 🌳 Radial Tree | Center topic, branches radiating with sub-points |
| 🧅 Nested Layers | Concentric onion layers, outer → core |
| ⚖️ Comparison | 2–3 columns of points, VS badge for two |
| 🎛️ Toggles | Accordion: each title expands to a big block — **explanation** text, **markdown** (safe renderer), **page link** (Open jumps to the page), or **workflow** mini-flow steps |
| 🕰️ Timeline | Milestones on a line (horizontal/vertical) |
| 🫗 Funnel | Wide top narrowing down — conversion/drop-off |
| 🪟 Matrix 2×2 | Four quadrants (SWOT-ready) |
| 📋 Kanban | Columns with cards |
| ⭕ Venn | 2–3 overlapping circles with traits |
| 🪜 Staircase | Ascending (or descending) steps |

- **🎬 Item step-reveal:** every structure has a reveal mode (builder
  **🎬 Reveal in presentation** controls, or Inspector quick toggle +
  **▶ Preview**): **All at once**, **Stagger in** (items animate in
  sequentially — title/center first, then items in reading order,
  arrows after their endpoints; stagger ms + fade/pop/slide/draw
  effect), or **Click-steps** (each Next/→/stage click reveals one more
  item before the story advances; the presentation bar shows
  `🎛️ Title items 3/6`, Prev unreveals). Multiple click-step structures
  in one step queue in reading order. Going backward or jumping
  (Home/End/portal) lands fully revealed; going forward again replays.
  Code/portal/trigger/toggle clicks keep their precedence and never
  consume a reveal. New builder structures default to stagger 250ms;
  structures saved before this feature have no `reveal` config and show
  all at once. The sample's **Explore DNS** toggles use click-steps.
- **Toggles interaction:** in presentation (and builder preview) click a
  title to expand/collapse in place — it never advances the story;
  page-link toggles jump to that page's first frame. In the editor the
  chevron expands (so the title bar still drags/selects the object) and
  **Open** navigates. The sample's *Inside DNS* page carries an
  **Explore DNS** toggles object (explanation + workflow + page link).
- **Everywhere else:** search indexes title + item labels + sub-points +
  toggle content; SVG/PNG export renders the resting pose (toggles
  expanded as text); Code Studio/plugins can create/patch structures
  with a validated `structure` config (snapshot exposes it); MCP
  `create_object`/`update_object` accept the same config (backend
  validates strictly — see `AGENT.md` → Structures). Import repairs
  invalid configs with warnings instead of dropping the object.
- **Caps:** per-kind item counts (e.g. cycle 3–10, matrix exactly 4),
  title ≤120, labels ≤80, toggle content ≤4000 chars. Format stays
  additive v1. Saved library is per-browser (export/import to move it).
  Core: `src/core/structures.ts`; renderer
  `src/components/StructureView.tsx`; builder
  `src/components/StructureBuilder.tsx`.
- **💥 Explode ⇄ 🎨 implode:** Inspector → **💥 Explode into objects**
  (or Ctrl/Cmd+K → *Explode structure into objects*) replaces a structure
  with native editable objects in its exact bounds — shapes/notes/
  containers positioned and colored from the layout, connections where
  the structure had arrows (cycle/flow/radial/timeline/staircase),
  toggle page-links become portal containers, comparison/kanban/matrix
  become column containers with rows/cards, nested layers become
  concentric containers, venn becomes translucent overlapping circles.
  The pieces arrive **grouped** (named after the structure) so they move
  together; ungroup to edit freely. External connections/triggers
  retarget to the representative title/center object, and story steps
  expand to the whole group. One undo step.
  **Convert back:** select the group (or any objects) → Inspector /
  layers group row / Ctrl/Cmd+K → **🎨 Convert to structure…** opens the
  builder prefilled by inference (labels/colors in reading order,
  containers become columns, title-bar+note pairs fold back into
  toggles); picking another kind re-infers. Done replaces the selection
  with one structure at the selection bounds. Because explode stores an
  `explodedFrom` snapshot (config + bounds) on the group and its
  representative object, **↩ Restore original structure** brings back the
  exact original — even after moving pieces around, and after ungrouping
  as long as the representative survives. Core:
  `src/core/structureConvert.ts`.

### 🎓 Quiz Mode — learn from your own pages

**🎓 Quiz** (toolbar, with a due-count badge; Ctrl/Cmd+K → *Open quiz
mode* / *Review due quiz cards* / *Load German A1 sample quiz*) turns a
project into a study session. Any object can carry a card in
`properties.quiz` — `{question, kind: 'flashcard' | 'choice' |
'fill-blank', choices?, answer, explanation?, hint?}` — authored in the
Inspector **🎓 Quiz** section, so the card travels with the object it
tests. Cards also **auto-generate** with zero setup: toggles items become
title→content flashcards, structures yield hide-one / which-belongs
choice cards, multi-state equations yield derivation-recall flashcards
(state shown → next state), and note-page / note headings become
flashcards.

- **Session overlay:** scope page or whole project, deck All / Review
  due / New, optional shuffle; flip flashcards, choice cards with
  instant feedback, fill-blank typed answers checked tolerantly (case
  and diacritics ignored, ä=ae ö=oe ü=ue ß=ss, alternatives separated by
  `|`), on-demand hint, explanation after answering, wrong answers
  re-queue inside the session, score summary at the end. Keys: `1`–`4`
  choose, `Space` flips, `Enter` checks, `Esc` exits.
- **Spaced repetition:** grade each card Again / Hard / Good / Easy to
  schedule its next review on a ladder — default **1 / 3 / 7 / 14 / 30
  days**, adjustable on the quiz start screen — through states New →
  Learning → Review → Mastered. **Honest limit:** SRS progress is
  per-browser (`localStorage` `ves.quizSrs.v1`, keyed per project +
  card), **not** in the project file — exporting/sharing a project
  shares its cards, not your review history, and another browser/device
  starts fresh.
- **German A1 sample quiz:** a ready-made project (sein/haben,
  Akkusativ, articles, modal verbs; German content, Arabic hints)
  loadable from the quiz empty state, Ctrl/Cmd+K, or the Docs try-it.
- **Everywhere else:** Dommand `quiz "Q" answer:"A" kind:choice
  choices:"x|y" hint:".." explanation:".."` creates a text object
  carrying the card and export round-trips it; MCP
  `create_object`/`update_object` accept a `quiz` param (tool count
  unchanged: 50); Code Studio snapshots expose `quiz` and create/update
  accept it. See `AGENT.md` → Quiz Mode.

### 📊 Live data — charts, sliders & {{bindings}}

**📊 Chart** and **🎚️ Slider** are first-class object types (palette, or
Ctrl/Cmd+K → *Add chart* / *Add slider variable* / *Insert live data
example*). A slider defines a **project-wide variable**
`properties.slider` — `{name, label, value, min, max, step, unit?}` —
and a chart is one object holding data `properties.chart` —
`{kind: 'bar'|'line'|'pie', title, rows: [{label, value, valueExpr?,
color?}], xLabel?, yLabel?, showValues?}` (max 50 rows). The sample
project's **Live data** page shows the trio: a `users` slider, bound
text, and a bar chart whose rows are expressions.

- **Bindings:** text/shape/container/note labels, structure item
  labels, chart titles/row labels, and connection labels embed
  `{{name}}` or `{{expression}}`; chart rows use `valueExpr`. The
  evaluator (`src/core/liveData.ts`) is a hand-written parser — numbers,
  variables, `+ - * / %`, parentheses, unary minus, and
  `min/max/round/floor/ceil/abs` (≤200 chars). **No `eval`/`Function`**;
  injection attempts are parse errors. Unknown variables render as
  `{{?name}}` placeholders with an inspector warning, never a crash; a
  failing `valueExpr` falls back to the row's stored `value`.
  `\{{x}}` escapes to a literal. Duplicate slider names: the first in
  page order wins, later ones are flagged ⚠.
- **Chart data entry:** inspector row table (label ·
  value-or-expression · color), paste CSV/TSV (delimiter auto-detected,
  header row skipped, `=expr` values, optional color column), or
  **⬆ Import CSV file**. Bar/line get axes, ticks, value labels, and a
  zero baseline for negatives; pie shows percentages + legend
  (negatives count as 0).
- **Presenting:** drag a slider track (pointer/touch) or focus it and
  use ←/→, PageUp/PageDown, Home/End — bound text/charts update live
  and the story **never advances**. Click precedence: **slider track >
  code script > portal > ∑ equation state > ⚡ trigger > advance**
  (clicking the card
  outside the track follows the normal rules). Editor dragging works
  the same way; the value persists in the project, one undo step per
  drag. SVG/PNG and 📜 scrollytelling exports snapshot current values.
- **Everywhere else:** Dommand `slider "Users" name:users value:120
  min:0 max:500 step:10` and `chart "Audience" kind:bar
  data:"Visitors:users|Active:round(users * 0.4)"` (TS + Python
  round-trip; `data-json:` escape for labels with `|`/`:`); MCP
  `create_object`/`update_object` accept `chart`/`slider` configs
  (tool count unchanged: 50); Code Studio snapshots expose them and
  create/update validate strictly; search indexes chart labels and
  slider names. Import normalization repairs bad configs with warnings.
  See `AGENT.md` → Live data.

### ∑ Math — equations & derivations

**∑ Equation** is a first-class object type (palette, or Ctrl/Cmd+K →
*Add equation* / *Insert quadratic derivation example*). It holds
`properties.equation` — `{states: [LaTeX…] (1–12, each ≤1000 chars),
stateIndex?, display?, color?, fontSize?, align?}` — so one object can
be a whole **derivation**: while presenting, clicking the equation (or
Next/→) transforms it to the next state with a fade/morph **before**
the story advances, and Prev un-advances (landing forward shows state
1, backward/jump the last state; equations and click-step structures
share one sub-step queue). `\highlight{...}` accents a key term, and
terms changed vs the previous state auto-highlight. States may embed
slider bindings — `f(x) = {{a}}x^2 + {{a * 3}}x + 1` follows the `a`
slider live. The sample project's **Math** page shows both: the
4-state quadratic-formula derivation and the slider-bound equation.

- **Editor:** inspector LaTeX textarea per state with add / remove /
  reorder / duplicate, live preview, a symbol palette (fractions, sqrt,
  Greek, operators, highlight), align + display/inline, and the
  quadratic-derivation example button.
- **Renderer decision — lazy KaTeX:** KaTeX loads on demand only when
  an equation first renders (projects without math pay nothing),
  rendered with `trust: false` and one custom `\highlight` macro;
  dangerous commands (`\href`, `\includegraphics`, `\html…`,
  `\newcommand`, …) are rejected in strict paths and stripped with a
  warning on import. SVG/PNG/scrolly exports use a styled plain-text
  snapshot of the current state instead, since KaTeX CSS/fonts would
  break the self-contained export.
- **Everywhere else:** Dommand `equation "Label"` + `state "…"` lines
  (escape backslashes: `\\frac`; TS + Python round-trip); MCP
  `create_object`/`update_object` accept an `equation` config (tool
  count unchanged: 50); Code Studio snapshots expose it and
  create/update validate strictly; search indexes the LaTeX and its
  plain-text form. See `AGENT.md` → Math.

### Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl/Cmd+K | Search + command palette (`>` = commands only; ↑↓ + Enter) |
| `[` · `]` · Ctrl/Cmd+\ | Toggle left panel · right panel · both panels |
| Ctrl/Cmd+Z · Ctrl+Shift+Z / Ctrl+Y | Undo · redo |
| Shift/Ctrl/Cmd+click | Toggle object in selection |
| Shift+drag (empty canvas) | Marquee select |
| Ctrl/Cmd+A | Select all visible |
| Ctrl/Cmd+G · Ctrl+Shift+G | Group · ungroup |
| Double-click group · Esc | Enter group · exit / clear |
| Double-click portal container · Alt+← | Dive into linked page · back to previous page |
| Double-click 🎨 structure | Reopen Structure Builder to edit it in place |
| Ctrl/Cmd+D | Duplicate selection |
| P · Esc | Toggle draw mode · exit draw/connect/group/step-preview |
| ▶ Present: ←/→/Space · Home/End · Esc | Prev/next step · first/last · exit (clicking a `</>` object runs its script instead of advancing) |
| ▶ Present: L · + / − | Show/hide floating 3D logo · resize it (drag to move, double-click snaps to a corner) |
| 🎓 Quiz: 1–4 · Space · Enter · Esc | Pick a choice · flip flashcard · check typed answer · exit quiz |
| Code Studio: Ctrl/Cmd+Enter · Tab | Run script in sandbox · insert spaces |
| Delete / Backspace | Delete selection (locked objects are kept) |
| Space+drag / drag background · wheel | Pan · zoom to cursor (Shift+wheel pans, Ctrl+wheel = trackpad pinch) |
| Pinch (2 fingers) · double-click/tap background · Alt+double-click | Zoom+pan · zoom in step · zoom out |
| Long-press object (touch) | Toggle object in multi-selection |
| Esc (menu open) | Close Export / More / animation-library menu |

## Architecture

```text
src/
  core/
    types.ts     Object model: Project / Page / StudioObject / Connection
    project.ts   Create, sample, serialize, detailed validation, import/export
    drawing.ts   Stroke thinning / length / smooth SVG path
    animation.ts Easing, animation sampling, story reveal, camera fit/tween
    triggers.ts  Event-triggered animations: validation, resolution, precedence
    markdown.ts  Safe Markdown renderer for notes (escape-first)
    store.ts     State + undo/redo history + localStorage autosave
    api.ts       Typed backend client (offline vs HTTP errors, timeouts)
    sync.ts      Pure sync-decision logic (divergence detection)
    search.ts    In-project search index, ranking, snippets
    pageFeatures.ts Page backgrounds, page folders, note pages (pure logic)
    backup.ts    Backup bundles, filenames, snapshot rotation (pure logic)
    exportPage.ts Page → standalone SVG (PNG renders from the SVG)
    code.ts      Code Studio: protocol, mutation validation, sandbox srcdoc, examples
    useCodeRunner.ts Sandboxed-iframe runner (timeout, caps, transactional commit)
    plugins.ts   Plugin manifest/permissions/registrations/storage, sandbox srcdoc, examples
    marketplace.ts Registries: canonical JSON + sha256, validation, semver, sync merge (pure)
    usePlugins.ts Plugin host: registry, registration/invocation runs, gated API, backend sync
    useSnapshots.ts Rotating local snapshots in localStorage
    useBackendSync.ts Local-first autosync, conflict state, library ops
    spawn.ts     Spawn placement: least-overlap spot near center/drop point
    culling.ts   Viewport culling geometry (large-page DOM cap)
  components/
    Sidebar.tsx    Project name, pages + folders, object palette
    PageSettings.tsx Inspector page settings (name, folder, background)
    DocumentPage.tsx Note-page Markdown editor + preview
    Inspector.tsx  Single-object properties / multi-selection bulk actions
    LayersPanel.tsx Layers: reorder, visibility, lock, groups
    StepsPanel.tsx  Story steps: add/rename/note/reorder/preview
    Presentation.tsx Read-only story mode: reveal, camera tween, controls, code triggers
    CodeStudio.tsx  Code drawer: CodeMirror 6 editor, examples, console
    CodeEditor.tsx  Lazy CM6 wrapper (textarea fallback); CmEditor.tsx is the chunk
    PluginsModal.tsx Plugin manager: Installed + Marketplace tabs, install review, console
    LibraryModal.tsx Library: open/delete/save-copy/new, backup/restore, snapshots
    ImportModal.tsx Import validation report / restore summary
    ObjectView.tsx DOM renderer for one object (isolated rendering layer)
    CollapsibleSection.tsx Persisted collapsible panel sections (aria-expanded)
    useDismiss.ts  Outside-click / Esc dismissal for menus
  App.tsx        Workspace: pan/zoom canvas, drag/resize, connections, toolbar
backend/
  app/main.py    FastAPI front door (HTTP API for the web UI)
  app/store.py   Shared library storage/search/backup (SQLite, stdlib only)
  app/objects.py Shared object/page validation + batch/diagram logic
  mcp_server.py  MCP server (stdio + streamable HTTP) — agent front door onto the same library
  tests/         Protocol-level MCP tests + HTTP regression tests
scripts/         One-command setup+start: start.sh (Linux/macOS), start.ps1/.bat (Windows)
docs/ROADMAP.md  Vision, architecture, phased roadmap
docs/KONVA-EVALUATION.md  Renderer benchmarks + Konva decision/triggers
AGENT.md         How AI agents should read/modify projects safely
```

The object model is independent of rendering. The renderer is an SVG/DOM
hybrid (DOM objects + SVG connectors) — **no Konva or React Flow**, by
measured decision: `docs/KONVA-EVALUATION.md` benchmarks 100–2,000-object
projects (60 fps pan/zoom/drag to ~1,000 objects; viewport culling +
layers-panel virtualization cap DOM nodes by screen size on large pages —
515 nodes at both 1,000 and 2,000 objects) and lists the trigger conditions for a future Konva
hybrid behind `ObjectView`/the connections layer, without changing saved
projects. Styling is
hand-written CSS (dark studio theme) rather than Tailwind for the same reason:
light install, obvious design tokens; Tailwind remains an option in Phase 1+.

## Run it

**One command** (prerequisites: Python 3.10+ and Node.js 18+). The start
script creates `backend/.venv`, installs backend/frontend dependencies on
first run (repeat runs skip installs while `backend/requirements.txt` and
`package-lock.json` are unchanged), starts both servers, waits until they
answer, prints the URLs, opens your browser, and stops both on Ctrl+C:

```bash
# Linux / macOS
./scripts/start.sh

# Windows (PowerShell; start.bat is the same thing for cmd.exe / double-click)
.\scripts\start.ps1
scripts\start.bat
```

Options: `--setup-only` / `-SetupOnly` (install, don't start), `--no-open` /
`-NoOpen`, `--backend-port` / `-BackendPort`, `--frontend-port` /
`-FrontendPort`, `--help` / `-Help`. The scripts work from any directory and
honor `VES_DB_PATH` (backend SQLite location, default `backend/studio.db`).
Note the backend CORS allowlist covers frontend ports 5173/4173 only, so a
custom frontend port runs local-only (no library sync).

**Manual (two terminals)** — backend first (optional but recommended;
without it the app runs local-only and syncs when the backend appears):

```bash
# Terminal 1 — backend (FastAPI + SQLite library)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000   # health: /health, docs: /docs

# Terminal 2 — frontend
npm install
npm run dev        # http://localhost:5173
```

Other scripts: `npm run build` (typecheck + production build),
`npm run typecheck`, `npm run preview` (http://localhost:4173; CORS allows
both dev and preview ports). To point the frontend at a backend elsewhere,
copy `.env.example` to `.env.local` and set `VITE_API_URL`.

## Project format (version 1)

Projects are versioned JSON documents. Stable ids, no embedded binaries
(images are URLs/asset references), unknown properties preserved.

```json
{
  "format": "visual-explanation-studio",
  "version": 1,
  "id": "project-a1b2c3d4",
  "name": "How the Internet Works",
  "createdAt": "2026-12-15T00:00:00.000Z",
  "updatedAt": "2026-12-15T00:00:00.000Z",
  "activePageId": "page-…",
  "pages": [
    {
      "id": "page-…",
      "name": "The Journey of a Click",
      "objects": [
        {
          "id": "shape-…",
          "type": "shape",
          "position": { "x": 60, "y": 170 },
          "size": { "width": 200, "height": 120 },
          "properties": { "text": "🧭 Your Browser", "shape": "rect", "fill": "#4f6df5", "color": "#ffffff", "fontSize": 19 },
          "children": [],
          "connections": []
        }
      ],
      "connections": [
        { "id": "conn-…", "fromId": "shape-…", "toId": "shape-…", "label": "where is example.com?" }
      ]
    }
  ]
}
```

Pages may also carry `background`
(`{color, pattern: dots|grid|lines|vertical-lines|none, patternColor?, gradient?: {from, to, angle}}`),
`groupId` (sidebar folder; folders live in `project.pageGroups`:
`{id, name, color?, collapsed?}` — organizational only, orthogonal to
`parentPageId` nesting), `kind: "document"` + `markdown` (note pages;
canvas is the default), and `steps` (story beats: `{id, title, objectIds, camera?, note?}`),
objects may carry `properties.animation` (`{preset, delayMs, durationMs,
easing, repeat, direction?}`), `properties.keyframes`, and
`properties.triggers` (event-triggered animations), and code lives in `project.code` /
`properties.code` (+ `properties.codeTrigger`: `manual`|`click`|`present-step`).
All are additive/optional; code is inert data until run in the sandbox.

Object types: `text`, `shape` (`rect`/`circle`), `note` (Markdown source in
`properties.text`), `image`, `container`, `plugin` (host-rendered card;
`properties.pluginId`/`pluginType`/`pluginTitle`/`pluginIcon`), `drawing`
(`properties.points`
relative to the bounding box, plus `stroke`/`strokeWidth`). Objects may also carry `groupId` (grouping), `visible`, and
`locked`; pages carry a `groups` array. All are additive and optional, so
older v1 files remain valid. The model already carries `children` (nesting)
and `connections` so later phases extend rather than break the format. See
`AGENT.md` for the full schema and safe-modification rules.

Known limitations of this slice: no nested groups (grouping a selection that
contains groups merges them into one), containers are visual frames or portal
doorways (objects are not parented into them; `children` remains modeled, not
yet interactive), reparenting pages uses ⇥/⇤ buttons rather than drag-and-drop,
per-page cameras/back history are session-only, and portals cannot link to
the container's own page or an ancestor page (by design, to prevent loops), layer drag-reorder uses HTML5
drag events (↑/↓ buttons are the precise alternative), drawing is one stroke
per object (no eraser/multi-stroke objects yet), and Markdown is a safe
subset (no raw HTML, images, tables, or nested lists), triggered
animations target same-page objects only and are not exported to SVG/PNG
(resting pose is), and presentation auto-frames revealed objects unless a step
stores an explicit camera.

## Roadmap summary

0. **Prototype** — validate concepts/rendering (this MVP's SVG/DOM hybrid).
1. **Foundation & Project Core** — object model, format, state, history, FastAPI/SQLite. ← *this codebase*
2. Workspace engine — grouping ✓, layers panel ✓, multi-select ✓, nested pages/workspaces (page tree + portals) ✓, page backgrounds + page folders ✓, dock/float/hide/resize panels + tablet touch + wheel/pinch zoom + command palette ✓.
3. Basic objects & content — drawing ✓, markdown notes ✓, note (document) pages ✓, image upload & asset management ✓.
4. Connections & advanced structures — flowcharts, composite structures, custom nodes.
5. Animation & interactive explanation — presets + keyframe timeline editor + event-triggered animations + story/presentation mode ✓ (rAF runtime; GSAP not needed).
6. Code Studio — sandboxed JavaScript per object/project ✓ (studio API v1; CodeMirror 6 editor, lazy chunk).
7. Plugin system — manifest, permissions, isolated runtime ✓.
8. Agent integration — AGENT.md + OpenAPI + MCP server (stdio + streamable HTTP, token scopes, story/group tools, confirm-gated destructives) ✓.
9. Import/export & reliability — migrations, backups, tests.

## Intentionally deferred

Konva/React Flow renderers (evaluated 2026-12-15 — DOM/SVG stays until a
trigger in `docs/KONVA-EVALUATION.md` fires), Tailwind, GSAP (runtime is a
small rAF sampler behind the same animation model),
authentication, cloud/multi-user/PostgreSQL, real-time sync, 3D, GSAP, and a plugin
marketplace. Each waits until the core it depends on is stable — per the
roadmap's guideline: *build a small, stable core first; add capabilities one
at a time.*
