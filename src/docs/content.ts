/**
 * In-app Docs content registry (📖 Docs tab).
 *
 * RULE: every feature ships with a docs entry here. `FEATURE_CHECKLIST`
 * below is the contract — tests/docs.test.ts fails if a checklist id has
 * no article, so adding a feature without documenting it breaks the suite.
 *
 * Content is data, not JSX: articles carry summary / steps / example /
 * tips / optional code + table, an optional live `demo`, and an optional
 * `tryIt` action id that App wires to the real feature.
 */

export type DocsDemoKind = 'structures' | 'toggles' | 'animation' | 'backgrounds' | 'reveal' | 'logo3d';

export type TryItActionId =
  | 'load-sample'
  | 'present'
  | 'add-text'
  | 'draw'
  | 'add-note-page'
  | 'add-canvas-page'
  | 'open-customization'
  | 'insert-cycle'
  | 'insert-toggles'
  | 'open-timeline'
  | 'open-assets'
  | 'search'
  | 'commands'
  | 'open-code'
  | 'open-plugins'
  | 'open-marketplace'
  | 'open-library'
  | 'export-json'
  | 'export-scrolly'
  | 'backup'
  | 'import'
  | 'zoom-fit'
  | 'open-dommand'
  | 'download-agents'
  | 'reset-layout'
  | 'theme-leklaro'
  | 'theme-dark'
  | 'theme-light'
  | 'present-logo'
  | 'open-quiz'
  | 'load-quiz-sample'
  | 'add-chart'
  | 'insert-live-data'
  | 'add-equation'
  | 'insert-equation-example';

export const TRY_IT_ACTIONS: TryItActionId[] = [
  'load-sample', 'present', 'add-text', 'draw', 'add-note-page', 'add-canvas-page',
  'open-customization', 'insert-cycle', 'insert-toggles', 'open-timeline',
  'open-assets', 'search', 'commands', 'open-code', 'open-plugins',
  'open-marketplace', 'open-library', 'export-json', 'export-scrolly', 'backup', 'import',
  'zoom-fit', 'open-dommand', 'download-agents', 'reset-layout',
  'theme-leklaro', 'theme-dark', 'theme-light', 'present-logo',
  'open-quiz', 'load-quiz-sample', 'add-chart', 'insert-live-data',
  'add-equation', 'insert-equation-example',
];

export interface DocsCategory {
  id: string;
  icon: string;
  title: string;
  blurb: string;
}

export interface DocsArticle {
  id: string;
  category: string;
  title: string;
  icon?: string;
  keywords: string;
  summary: string;
  steps: string[];
  example: string;
  tips?: string[];
  code?: string;
  table?: { head: string[]; rows: string[][] };
  demo?: DocsDemoKind;
  tryIt?: { action: TryItActionId; label: string };
  related?: string[];
}

export const DOCS_CATEGORIES: DocsCategory[] = [
  { id: 'getting-started', icon: '🚀', title: 'Getting started', blurb: 'Run it, tour the sample, learn the interface.' },
  { id: 'canvas-objects', icon: '🧱', title: 'Canvas & objects', blurb: 'Add, select, group, layer and arrange objects.' },
  { id: 'pages', icon: '📄', title: 'Pages & nesting', blurb: 'Pages, note pages, folders, portals, backgrounds.' },
  { id: 'drawing-notes', icon: '✏️', title: 'Drawing & notes', blurb: 'Freehand strokes and Markdown notes.' },
  { id: 'connections', icon: '➡️', title: 'Connections', blurb: 'Arrows that follow your objects.' },
  { id: 'structures', icon: '🎨', title: 'Structures & Customization', blurb: '13 diagram-in-one-object structures and toggles.' },
  { id: 'animation', icon: '🎬', title: 'Animation & presentation', blurb: 'Presets, keyframes, triggers, story steps, presenting.' },
  { id: 'quiz', icon: '🎓', title: 'Quiz & learning', blurb: 'Flashcards, choice & fill-blank cards, spaced repetition.' },
  { id: 'live-data', icon: '📊', title: 'Live data — charts & sliders', blurb: 'Charts, slider variables, and {{bindings}} that update live.' },
  { id: 'math', icon: '∑', title: 'Math — equations & derivations', blurb: 'LaTeX equations with step-by-step state transforms.' },
  { id: 'assets', icon: '🖼', title: 'Images & assets', blurb: 'Upload, drop, paste and manage images.' },
  { id: 'search-commands', icon: '⌘', title: 'Search & command palette', blurb: 'Find anything; run any action by typing.' },
  { id: 'code', icon: '💻', title: 'Code Studio', blurb: 'Sandboxed JavaScript and the studio API.' },
  { id: 'plugins', icon: '🧩', title: 'Plugins & marketplace', blurb: 'Install, update, publish sandboxed extensions.' },
  { id: 'library', icon: '📚', title: 'Library, sync & files', blurb: 'Local-first sync, import/export, backup, snapshots.' },
  { id: 'panels-tablet', icon: '📱', title: 'Panels, tablet & zoom', blurb: 'Dock/float panels, touch, pinch and wheel zoom.' },
  { id: 'dommand', icon: '⌨️', title: 'Dommand & file import', blurb: 'Build by commands; import PDF/HTML; AGENTS.md for any AI.' },
  { id: 'agents-mcp', icon: '🤖', title: 'Agents & MCP', blurb: 'Let an AI agent build in your library.' },
  { id: 'shortcuts', icon: '⌨️', title: 'Keyboard shortcuts', blurb: 'Every shortcut, one table.' },
  { id: 'troubleshooting', icon: '🛟', title: 'Troubleshooting & FAQ', blurb: 'Offline backend, conflicts, placeholders, resets.' },
];

/**
 * The completeness contract: every feature id here MUST have an article
 * with the same id. Add your feature id + article in the same slice.
 */
export const FEATURE_CHECKLIST: string[] = [
  'welcome-tour', 'run-scripts', 'interface-map', 'themes-brand', 'logo-3d', 'sample-project',
  'add-objects', 'select-move-resize', 'multi-select-marquee', 'grouping',
  'layers-lock-hide', 'align-duplicate-spawn', 'inspector-properties',
  'pages-basics', 'nested-portals', 'note-pages', 'page-folders', 'backgrounds',
  'draw-tool', 'markdown-notes', 'connections',
  'customization-builder', 'structure-kinds', 'toggles', 'explode-implode',
  'structure-reveal', 'saved-structures',
  'animation-presets', 'story-steps-present', 'keyframe-timeline', 'curve-editor',
  'animation-copy-library', 'event-triggers',
  'quiz-mode', 'quiz-authoring', 'quiz-srs',
  'charts', 'sliders-bindings',
  'equations', 'equation-derivations',
  'images-assets', 'search', 'command-palette',
  'code-studio', 'studio-api', 'code-triggers-security',
  'plugins-basics', 'marketplace', 'publish-plugin', 'plugin-examples',
  'sync-library', 'import-export', 'scrollytelling-export', 'backup-snapshots', 'pdf-html-import',
  'dommand-commands', 'dommand-export', 'agents-md-download',
  'panels', 'tablet-touch', 'zoom-gestures',
  'mcp-connect', 'mcp-tools-scopes', 'keyboard-shortcuts', 'faq',
];

type A = DocsArticle;
const a = (x: A): A => x;

export const DOCS_ARTICLES: DocsArticle[] = [
  /* ---------------- Getting started ---------------- */
  a({ id: 'welcome-tour', category: 'getting-started', icon: '👋', title: 'Welcome — what is Leklaro?',
    keywords: 'intro overview everything is an object explanation workspace',
    summary: 'Leklaro — ideas, unfolded — is a programmable, local-first workspace for building beautiful, structured, interactive explanations. Everything is an object: text, shapes, notes, images, drawings, structures — organized into pages, connected, animated, presented, and extendable with code, plugins, and AI agents.',
    steps: ['Explore the sample project that loads on first open.', 'Press ▶ Present to see it as a story.', 'Double-click the ⤵ Dive inside DNS portal to enter a nested page.', 'Open 🎨 Customization and build a diagram as one object.', 'Press 🎓 Quiz to turn your pages into flashcards with spaced repetition.', 'Press Ctrl/Cmd+K and type > to see every action as a command.'],
    example: 'The sample “How the Internet Works” uses connections, a grouped pyramid, a markdown note, drawing, animation, story steps, a portal, toggles, and a designed background — a tour of the whole app in one project.',
    tips: ['Leklaro was formerly called Visual Explanation Studio; your projects, storage keys, and file format are unchanged.', 'Your work autosaves locally on every edit, even with no backend running.', 'Press ? anywhere (outside a text field) to reopen these docs.'],
    tryIt: { action: 'present', label: '▶ Present the sample' }, related: ['sample-project', 'interface-map'] }),
  a({ id: 'run-scripts', category: 'getting-started', icon: '▶️', title: 'Run the studio (one command)',
    keywords: 'start install setup linux mac windows backend frontend scripts',
    summary: 'One script installs requirements (only when they change) and boots both the backend library and the frontend, on Linux, macOS, and Windows.',
    steps: ['Linux/macOS: ./scripts/start.sh', 'Windows: scripts\\start.bat (or scripts\\start.ps1 in PowerShell).', 'Open http://localhost:5173 — the backend library runs on :8000.', 'Ctrl+C stops both servers. Flags: --help, --setup-only, --open, --backend-port, --frontend-port.'],
    example: 'First run creates backend/.venv, installs Python requirements, runs npm install, then prints both URLs once healthy. Repeat runs skip installs via a hash stamp and boot in seconds.',
    tips: ['Needs Python ≥ 3.10 and Node ≥ 18; the script prints install hints if missing.', 'No backend? The app still works local-only — see Troubleshooting.'],
    code: './scripts/start.sh          # Linux / macOS\nscripts\\start.bat           # Windows\n# manual alternative:\n#   backend:  uvicorn app.main:app --reload --port 8000\n#   frontend: npm install && npm run dev' }),
  a({ id: 'interface-map', category: 'getting-started', icon: '🗺️', title: 'Interface map',
    keywords: 'toolbar sidebar inspector panels layout where buttons',
    summary: 'Toolbar on top (actions), left panel (pages + add objects + plugin tools), canvas in the middle, right panel (layers, story steps, inspector), status bar at the bottom. Panels can dock, float, hide, and resize.',
    steps: ['Left panel: switch/add pages, add objects, run plugin tools.', 'Right panel: reorder layers, build story steps, edit the selected object — or page settings when nothing is selected.', 'Toolbar: undo/redo, group, draw, panels, search/commands, Code, Timeline, Customization, 🎓 Quiz (badge = cards due), Plugins, Assets, Present, zoom, Library, Save, Export, Import, Docs.', 'Bottom drawers: Code Studio and the keyframe Timeline.'],
    example: 'Select any object and watch the right panel become its inspector; click empty canvas and it becomes Page settings (background, folder).',
    tips: ['Sections collapse via their chevrons and remember your choice.', 'On tablets panels become edge-tab drawers so the canvas gets the screen.'],
    related: ['panels', 'tablet-touch'] }),
  a({ id: 'themes-brand', category: 'getting-started', icon: '◆', title: 'Themes & the Leklaro brand',
    keywords: 'theme leklaro dark light appearance color mode logo brand default navy cyan',
    summary: 'Leklaro ships three themes: Leklaro (default — deep navy, blue and cyan sampled from the folded-planes logo), Dark (neutral grays), and Light (clean light panels, dark text, blue accent). The logo is just its square tile in the favicon and README, and a real-time 3D spinning version of the mark in the sidebar and Docs header — see the 3D logo article.',
    steps: ['Open ⋯ More in the toolbar → Theme → Leklaro / Dark / Light (✓ marks the current one).', 'Or press Ctrl/Cmd+K and run “Theme: Light” (or Dark / Leklaro).', 'The choice is remembered in this browser (localStorage ves.theme.v1) and applied before first paint on reload.', 'Panels, modals, Docs, menus, the timeline, toasts, scrollbars, and the code editor all follow the theme — CodeMirror switches between One Dark and a light highlight style live, without losing your place.'],
    example: 'Switch to Light while the Code Studio is open: the editor, console, and autocomplete retheme instantly and your cursor and undo history stay put. Switch back to Leklaro for the navy/cyan logo look.',
    tips: ['Leklaro is the default for everyone until you pick another theme — your operating system light/dark setting is intentionally not consulted, so the brand theme is what you first see.', 'Themes restyle app chrome only. Page backgrounds and object/structure colors are your content and are never changed by a theme switch — a dark-designed page stays dark in Light theme.', 'Formerly Visual Explanation Studio: internal identifiers (ves.* storage keys, the project format id, .ves.json) keep their old names so existing projects and settings keep working.'],
    tryIt: { action: 'theme-light', label: '☀️ Try the Light theme' }, related: ['logo-3d', 'interface-map', 'welcome-tour'] }),
  a({ id: 'logo-3d', category: 'getting-started', icon: '◆', title: 'The 3D spinning logo — movable while presenting',
    keywords: 'logo 3d spin rotate floating badge presentation drag move corner resize hide show brand',
    summary: 'The Leklaro mark is recreated as a real-time CSS-3D object — nested folded planes around a glowing core with orbiting dots — spinning around its Y axis in the sidebar and Docs header. While presenting it becomes a floating badge you can drag anywhere over the slide.',
    steps: ['▶ Present: the badge floats over the slide (bottom-right by default). Drag it with mouse or finger to move it — only its own bounds capture clicks, so slide advance, portals, triggers, and toggles elsewhere work as always.', 'Double-click / double-tap the badge to snap it to the next corner. Scroll over it, press + / −, or use the − / ＋ buttons in the presentation bar to resize.', 'Press L or the ◆ Logo button in the presentation bar to hide/show it. In the editor, ⋯ More → “3D logo in presentation” and Ctrl/Cmd+K commands toggle it too.', 'Position, size, and visibility are remembered per browser (localStorage ves.logo3d.v1) — re-present and it is exactly where you left it, at any window size.'],
    example: 'Present the sample, drag the spinning badge to the top-left while you talk, double-click to snap it bottom-left for the next slide, then press L to hide it for a clean close.',
    tips: ['Pure CSS 3D — no WebGL and no extra library, so it costs almost nothing and pauses when the tab is hidden or (in the sidebar/Docs) while you hover it.', 'If your system prefers reduced motion, the static logo tile is shown instead of the spin.', 'The badge is presentation chrome only: it never enters your project, exports, or Dommand scripts.'],
    demo: 'logo3d',
    tryIt: { action: 'present-logo', label: '◆ Present with the floating 3D logo' }, related: ['themes-brand', 'story-steps-present'] }),
  a({ id: 'sample-project', category: 'getting-started', icon: '🌐', title: 'The sample project tour',
    keywords: 'how the internet works demo example dns packets',
    summary: '“How the Internet Works” ships as a living demo: five pages in a Story folder (including a 📊 Live data page where a Users slider drives bound text and a chart, and a ∑ Math page with a quadratic-formula derivation), a connected diagram, grouped pyramid, markdown note, hand-drawn underline, animations, a 4-step story, a portal to a nested Inside DNS page with Explore DNS toggles, and a click-script on 📦 Packets.',
    steps: ['▶ Present and step through page 1.', 'Click 📦 Packets while presenting — its script runs instead of advancing.', 'Double-click ⤵ Dive inside DNS in the editor to enter the nested page.', 'Open 🎬 Timeline with Packets selected to see its keyframed hop.'],
    example: 'Hover 🧭 Your Browser while presenting (pulse trigger), then click it once DNS is revealed — DNS pops. That is an event-triggered animation.',
    tryIt: { action: 'load-sample', label: '↺ Reload the sample project' }, related: ['story-steps-present', 'nested-portals', 'toggles'] }),

  /* ---------------- Canvas & objects ---------------- */
  a({ id: 'add-objects', category: 'canvas-objects', icon: '➕', title: 'Add objects',
    keywords: 'text block circle shape note container image insert create palette',
    summary: 'The left palette adds Text, Block, Circle, Note, Image, Container, 📊 Chart, 🎚️ Slider, and ∑ Equation objects. 🎨 Customization adds whole structures; 🖼 Assets adds images; plugins can add their own types.',
    steps: ['Click a palette item — the object lands near the viewport center in a free spot, already selected.', 'Type to edit its text in the inspector (or double-click notes).', 'Drag to position; corner handle resizes.'],
    example: 'Add a Circle, rename it “Idea”, then add a Block and connect them — a two-node diagram in seconds.',
    tips: ['New objects never stack exactly on each other (spawn placement).', 'Ctrl/Cmd+K → “add …” inserts without the palette.'],
    tryIt: { action: 'add-text', label: '➕ Add a text object now' }, related: ['connections', 'customization-builder'] }),
  a({ id: 'select-move-resize', category: 'canvas-objects', icon: '🖱️', title: 'Select, move, resize',
    keywords: 'drag click resize handle rotate position size',
    summary: 'Click to select, drag to move, drag the corner handle to resize. The inspector edits exact position/size and rotation numerically.',
    steps: ['Click an object to select it.', 'Drag its body to move; drag the corner handle to resize.', 'Use inspector X/Y/W/H fields for precision; rotation is in Properties.', 'Click empty canvas to deselect (inspector becomes Page settings).'],
    example: 'Select the sample pyramid group and drag — all blocks move together because they are grouped.',
    tips: ['Locked objects cannot be dragged, edited, or deleted until unlocked.', 'Double-click has special meanings: enter group, edit note, dive portal, edit structure.'],
    related: ['grouping', 'layers-lock-hide'] }),
  a({ id: 'multi-select-marquee', category: 'canvas-objects', icon: '⬚', title: 'Multi-select & marquee',
    keywords: 'shift click marquee select all bulk long press',
    summary: 'Shift/Ctrl/Cmd+click toggles objects in the selection; Shift+drag on empty canvas draws a marquee; Ctrl/Cmd+A selects all visible; long-press does the same on touch.',
    steps: ['Shift+click several objects, or Shift+drag a box around them.', 'Drag any selected object to move them all; Delete / Ctrl+D act on all.', 'The inspector switches to bulk actions: group, align, distribute, duplicate, delete.'],
    example: 'Marquee-select the pyramid blocks, then Align left — or group them with Ctrl+G.',
    tips: ['Plain background drag pans; marquee needs Shift so the two never fight.', 'Hidden objects are not marquee-selected.'],
    related: ['grouping', 'align-duplicate-spawn'] }),
  a({ id: 'grouping', category: 'canvas-objects', icon: '⧉', title: 'Grouping',
    keywords: 'group ungroup ctrl g enter group members',
    summary: 'Groups move, duplicate, hide, and lock as one unit. Click selects the whole group; double-click enters it to edit members individually; Esc exits.',
    steps: ['Select 2+ objects → Ctrl/Cmd+G (or toolbar ⧉ Group).', 'Click any member to select the group; drag to move it all.', 'Double-click to enter; click members individually; Esc to exit.', 'Ctrl/Cmd+Shift+G ungroups.'],
    example: 'The sample pyramid is pre-grouped as “Pyramid” — double-click a block to edit just that block.',
    tips: ['Duplicating a whole group copies it as a new group with its internal connections remapped.', 'Group eye/lock in Layers applies to every member.'],
    related: ['layers-lock-hide', 'explode-implode'] }),
  a({ id: 'layers-lock-hide', category: 'canvas-objects', icon: '🗂️', title: 'Layers, hide & lock',
    keywords: 'layers z-order reorder visibility eye lock rename group',
    summary: 'The Layers panel lists page objects topmost-first. Drag rows (or ↑/↓) to reorder, 👁 hides, 🔒 locks. Big pages virtualize the list so it stays fast.',
    steps: ['Click a row to select (Shift+click for multi).', 'Drag a row to change stacking order.', '👁 hides the object and its connections; 🔒 prevents drag/edit/delete.', 'Double-click a group row to rename the group.'],
    example: 'Hide the hand-drawn underline in the sample, present, then unhide — hidden objects stay hidden while presenting.',
    tips: ['Search still finds hidden objects (marked), but never unhides them silently.', 'Selecting on canvas scrolls its layer row into view.'],
    related: ['search', 'grouping'] }),
  a({ id: 'align-duplicate-spawn', category: 'canvas-objects', icon: '📐', title: 'Align, distribute, duplicate, spawn',
    keywords: 'align distribute duplicate copy cascade spawn placement tidy',
    summary: 'Bulk inspector actions align selections left/top and distribute 3+ objects horizontally. Duplicates cascade instead of stacking; new objects spawn in the least-overlapping nearby spot.',
    steps: ['Select 2+ objects → Align left / Align top in the inspector.', 'Select 3+ → Distribute horizontally for even spacing.', 'Ctrl/Cmd+D duplicates; repeat to cascade copies.'],
    example: 'Add three blocks, select all, distribute — instant even row, ready to connect as a flow.',
    tips: ['Everything here is one undo step (Ctrl+Z).'],
    related: ['multi-select-marquee'] }),
  a({ id: 'inspector-properties', category: 'canvas-objects', icon: '🎛️', title: 'Inspector & object properties',
    keywords: 'properties text fill color font size rotation inspector edit',
    summary: 'The inspector edits the selection: text, fill, text color, font size, position, size, rotation, layer order — plus Animation, Triggers, Code, Portal, and Connections sections when relevant.',
    steps: ['Select an object; edit fields in Properties.', 'Sections collapse; Triggers/Code/Portal open automatically when the object has them.', 'Nothing selected? The inspector becomes Page settings.'],
    example: 'Select a shape, change its fill and font size, rotate it 15° — rotation also exports to SVG/PNG.',
    related: ['backgrounds', 'animation-presets'] }),

  /* ---------------- Pages ---------------- */
  a({ id: 'pages-basics', category: 'pages', icon: '📄', title: 'Pages: add, rename, reorder, delete',
    keywords: 'page add rename delete switch slide',
    summary: 'Projects have multiple pages (canvas or note). The sidebar lists them as a tree; presentation flows through them in depth-first order.',
    steps: ['＋ above the page list adds a canvas or note page.', 'Click a page to switch; each page remembers its camera.', 'Hover a page row for nested-add, nest/outdent, and delete.', 'Deleting a page reparents its nested pages — it never deletes the subtree.'],
    example: 'Add a page “Appendix” after the story; presenting flows into it after the last step of the previous page.',
    tryIt: { action: 'add-canvas-page', label: '➕ Add a canvas page' }, related: ['nested-portals', 'note-pages'] }),
  a({ id: 'nested-portals', category: 'pages', icon: '⤵', title: 'Nested pages & portals',
    keywords: 'nested workspace portal container dive breadcrumb back child page',
    summary: 'Pages nest up to 8 levels. A container can become a portal — a doorway showing a ⤵ page-name pill; double-click dives in. Breadcrumbs and Alt+← bring you back.',
    steps: ['Hover a page → ＋ adds a nested page inside it; ⇥/⇤ reparent.', 'Select a container → inspector ⤵ Portal → Link to page, or ＋ Create nested page inside.', 'Double-click the portal to dive; breadcrumbs/← Back to return.', 'In presentation, clicking a portal jumps to that page’s first step.'],
    example: 'Sample: double-click ⤵ Dive inside DNS on page 1 — a whole nested page lives inside the diagram.',
    tips: ['Portals cannot link to their own page or an ancestor, so navigation can never loop.', 'A click-script on the same object takes precedence over the portal in presentation.'],
    related: ['pages-basics', 'code-triggers-security'] }),
  a({ id: 'note-pages', category: 'pages', icon: '📝', title: 'Note (Markdown) pages',
    keywords: 'document markdown page write notes preview word count',
    summary: 'A note page is a full Markdown document instead of a canvas: CodeMirror editor with Edit/Split/Preview, title, word count, autosave and undo. It presents as one readable slide.',
    steps: ['＋ → 📝 Note page.', 'Write Markdown; toggle Edit / Split / Preview; checkboxes toggle in preview.', 'Present: clicks on the text select text and never advance — use margins, →, or Next.', 'Export → Download note as Markdown (.md) for the faithful file.'],
    example: 'Write speaker notes as a note page filed after the diagram it explains; search indexes its full text.',
    tips: ['Kind is chosen at creation — no canvas↔note conversion.', 'Canvas tools disable on note pages with an explanatory hint.'],
    tryIt: { action: 'add-note-page', label: '📝 Add a note page' }, related: ['markdown-notes', 'search'] }),
  a({ id: 'page-folders', category: 'pages', icon: '🗂', title: 'Page folders (groups)',
    keywords: 'folder group pages organize sidebar color collapse',
    summary: 'Folders organize the sidebar without changing nesting or presentation order. A page has at most one folder and one parent; the two are independent.',
    steps: ['🗂 above the page list creates a folder; click its color dot to recolor, double-click to rename.', 'File a page via the 🗂 menu on its row or Page settings.', 'Deleting a folder ungroups its pages — never deletes them.'],
    example: 'The sample pages live in a “Story” folder; collapse it to tidy the sidebar.',
    tips: ['Presentation/search order is always depth-first page order, never folder order.'],
    related: ['pages-basics'] }),
  a({ id: 'backgrounds', category: 'pages', icon: '🎨', title: 'Page backgrounds & design',
    keywords: 'background color pattern dots grid lines vertical-lines vertical gradient design page settings',
    summary: 'Each page can have its own background: color, pattern (dots/grid/lines/vertical-lines/none — lines are horizontal, vertical-lines run top-to-bottom) with its own color, and an optional gradient. It renders in editor, presentation, note pages, and SVG/PNG export.',
    steps: ['Click empty canvas so nothing is selected → Page settings.', 'Pick a swatch or custom color; choose a pattern (Dots, Grid, Lines, Vertical lines, or None) and its color; toggle gradient and set from/to/angle.', 'In Dommand: pattern:vertical-lines (pattern-color: sets the line color). Reset to classic restores the default dark dotted look.'],
    example: 'Sample page 1 uses an indigo gradient with dots. Try the live swatches below — including Vertical lines on Leklaro navy — then apply one to your page. The pattern shows in editor, presentation, note-page backdrop, and SVG/PNG export.',
    demo: 'backgrounds', related: ['inspector-properties', 'import-export'] }),

  /* ---------------- Drawing & notes ---------------- */
  a({ id: 'draw-tool', category: 'drawing-notes', icon: '✏️', title: 'Freehand drawing',
    keywords: 'draw pen sketch stroke pencil pressure',
    summary: '✏️ Draw (or P) sketches strokes that become real objects: selectable, draggable, groupable, connectable, animatable with draw-on.',
    steps: ['Press P or ✏️ Draw; pick pen color/width in the toolbar.', 'Drag on the canvas — even over objects. You stay in draw mode between strokes.', 'Esc exits. Select a stroke to edit color/width; resizing scales it.'],
    example: 'Underline a title by hand like the sample, then give the stroke a draw-on animation so it draws itself while presenting.',
    tips: ['Finger/stylus work; pen pressure shapes the stroke (mean width is stored).', 'Accidental tiny clicks are discarded.'],
    tryIt: { action: 'draw', label: '✏️ Turn on the draw tool' }, related: ['animation-presets'] }),
  a({ id: 'markdown-notes', category: 'drawing-notes', icon: '🗒', title: 'Markdown notes',
    keywords: 'note markdown checkbox task list heading bold code quote link',
    summary: 'Note objects render Markdown on the canvas: headings, bold/italic, code, lists, task checkboxes that toggle in place, quotes, links, rules. Rendering is escape-first safe — raw HTML never executes.',
    steps: ['Add a Note from the palette; double-click to edit its source in the inspector.', 'Use - [ ] for tasks; click checkboxes on the canvas to toggle them.', 'Only http/https/mailto links become clickable.'],
    example: 'A note with “## Checklist” and three - [ ] items becomes a living checklist on your diagram.',
    tips: ['For long-form writing, use a note page instead of a note object.'],
    related: ['note-pages'] }),
  a({ id: 'connections', category: 'connections', icon: '➡️', title: 'Connections (arrows)',
    keywords: 'connect arrow label link from to relationship',
    summary: 'Connections are labeled arrows between objects that follow them as they move, resize, group, or get duplicated (internal arrows remap).',
    steps: ['Select an object → inspector Connections → Connect, then click the target.', 'Edit the label in the inspector; delete from the same section.', 'Arrows appear in presentation once both endpoints are revealed.'],
    example: 'Connect Browser → DNS → Server like the sample; drag DNS and both arrows follow.',
    tips: ['Exploding a structure creates real connections where it had arrows.', 'Hidden endpoints hide their connections too.'],
    related: ['explode-implode', 'story-steps-present'] }),

  /* ---------------- Structures ---------------- */
  a({ id: 'customization-builder', category: 'structures', icon: '🎨', title: 'Customization — Structure Builder',
    keywords: 'customization builder structure diagram one object movable window gallery',
    summary: '🎨 Customization opens a small movable window: pick a structure from the gallery, edit title/items/options with a live preview, then Done drops it on the page as ONE object — or save it as reusable.',
    steps: ['Toolbar 🎨 Customization (or sidebar 🎨 Structure…, or Ctrl+K → Open Customization).', 'Drag the window by its header; resize from the corner; minimize/close anytime.', 'Pick a structure, edit items (add/remove/reorder, icon/label/color/description/sub-points).', 'Done adds it; double-click it later to re-edit in place.'],
    example: 'Build a Cycle of Plan → Do → Check → Act in under a minute; it moves, groups, animates, and exports as a single object.',
    tryIt: { action: 'open-customization', label: '🎨 Open Customization' }, related: ['structure-kinds', 'saved-structures'] }),
  a({ id: 'structure-kinds', category: 'structures', icon: '🧩', title: 'The 13 structures',
    keywords: 'cycle flow pyramid radial nested comparison toggles timeline funnel matrix kanban venn staircase kinds',
    summary: 'Seven requested structures plus six creative additions. Each has sensible defaults, per-kind item caps, and options like direction, variant, center label, and accent color.',
    steps: ['🔄 Cycle — ring with arc arrows. ➡️ Flow — steps/chevrons. 🔺 Pyramid — layers (invertible).', '🌳 Radial Tree — center + branches + sub-points. 🧅 Nested Layers — onion outer→core.', '⚖️ Comparison — 2–3 columns + VS badge. 🎛️ Toggles — expanding title blocks.', '🕰️ Timeline · 🫗 Funnel · 🪟 Matrix 2×2 · 📋 Kanban · ⭕ Venn · 🪜 Staircase.'],
    example: 'Live previews below are the real renderer. Insert a Cycle now, then double-click it to make it yours.',
    demo: 'structures',
    tryIt: { action: 'insert-cycle', label: '🔄 Insert a Cycle example' }, related: ['toggles', 'structure-reveal'] }),
  a({ id: 'toggles', category: 'structures', icon: '🎛️', title: 'Toggles — expanding title blocks',
    keywords: 'toggles accordion expand collapse markdown page link workflow explanation',
    summary: 'Each toggle is a title bar that expands to a big block: explanation text, Markdown, a page link (Open jumps there), or a workflow mini-flow. In presentation, clicking expands in place and never advances the story.',
    steps: ['Customization → 🎛️ Toggles; per toggle choose content type in the editor.', 'Page-link toggles pick a target page; Open navigates to it.', 'Editor: chevron expands (title bar still drags). Presentation: whole title expands.'],
    example: 'Try the live demo below — click the titles. The sample Inside DNS page has an Explore DNS toggles object.',
    demo: 'toggles',
    tryIt: { action: 'insert-toggles', label: '🎛️ Insert a Toggles example' }, related: ['nested-portals', 'structure-reveal'] }),
  a({ id: 'explode-implode', category: 'structures', icon: '💥', title: 'Explode ⇄ implode structures',
    keywords: 'explode implode convert editable objects restore round trip',
    summary: '💥 Explode replaces a structure with native editable objects (grouped, with real connections). 🎨 Convert to structure implodes any selection back — and exploded groups restore their exact original in one click.',
    steps: ['Select a structure → Inspector 💥 Explode into objects (or Ctrl+K).', 'Ungroup and edit pieces freely; toggle page-links become portals.', 'Select objects/group → 🎨 Convert to structure…; builder prefills by inference.', '↩ Restore original structure brings back the exact config + bounds.'],
    example: 'Explode a Cycle, drag one node away, then Restore — the perfect ring returns.',
    tips: ['Fidelity is a faithful approximation: pyramid layers become rectangles, toggles explode fully expanded.'],
    related: ['grouping', 'connections'] }),
  a({ id: 'structure-reveal', category: 'structures', icon: '🎬', title: 'Structure item step-reveal',
    keywords: 'reveal stagger click steps items animate presentation one by one',
    summary: 'Structures can reveal item by item while presenting: All at once, Stagger in (sequential, timed), or Click-steps (each Next reveals one more). Effects: fade, pop, slide, draw.',
    steps: ['Builder 🎬 Reveal in presentation controls, or Inspector quick toggle + ▶ Preview.', 'New structures default to stagger 250ms; older ones show all at once.', 'Click-steps shows “items 3/6” in the presentation bar; Prev unreveals.'],
    example: 'Watch the demo below stagger in, then present the sample: Explore DNS toggles reveal per click.',
    demo: 'reveal', related: ['toggles', 'story-steps-present'] }),
  a({ id: 'saved-structures', category: 'structures', icon: '💾', title: 'Saved structures library',
    keywords: 'save reusable library export import structure template',
    summary: 'Save as reusable stores a structure in a per-browser library. The Saved tab inserts independent copies and supports edit, rename, delete, and export/import JSON to move libraries between browsers.',
    steps: ['In the builder, Save as reusable and name it.', 'Customization → Saved tab → Insert, Edit, Rename, Delete.', 'Export/import the whole library as one JSON file.'],
    example: 'Save your team’s standard comparison layout once; insert it into every project.',
    tips: ['Inserted copies are independent — editing one never changes the library entry.'],
    related: ['customization-builder'] }),

  /* ---------------- Animation & presentation ---------------- */
  a({ id: 'animation-presets', category: 'animation', icon: '✨', title: 'Animation presets',
    keywords: 'preset fade slide pop pulse float spin draw-on easing repeat preview',
    summary: 'Per-object entrance/ambient presets with delay, duration, easing, and repeat. Preview plays on canvas; presentation plays entrances as objects reveal.',
    steps: ['Select an object → Inspector 🎬 Animation → pick a preset.', 'Tune delay/duration/easing/repeat; ▶ Preview.', 'Draw-on animates drawing strokes; on other types it degrades to fade.'],
    example: 'Click the presets in the live demo below. Then give the sample title a pop.',
    demo: 'animation', related: ['keyframe-timeline', 'story-steps-present'] }),
  a({ id: 'story-steps-present', category: 'animation', icon: '▶', title: 'Story steps & presenting',
    keywords: 'present presentation story steps speaker notes fullscreen advance reveal',
    summary: 'Story steps reveal objects in beats with speaker notes and camera framing. ▶ Present plays the whole project page by page, depth-first through nesting.',
    steps: ['Select objects → Story steps panel → ＋ Step from selection; rename, add notes, reorder.', '▶ Present: →/Space/click advances, ← back, Home/End jump, Esc exits.', 'Slider tracks, code objects, portals, triggers, and toggles intercept clicks before advancing — dragging a slider never advances.', 'Note pages present as readable slides; text clicks never advance.', 'The floating 3D Leklaro badge can be dragged anywhere mid-talk — L hides/shows it (see the 3D logo article).'],
    example: 'Present the sample: four steps on page 1, then it flows into Inside DNS.',
    tryIt: { action: 'present', label: '▶ Start presenting' }, related: ['logo-3d', 'structure-reveal', 'event-triggers'] }),
  a({ id: 'keyframe-timeline', category: 'animation', icon: '🎬', title: 'Keyframe timeline (multi-object)',
    keywords: 'keyframes timeline tracks opacity position scale rotation scrub stagger align',
    summary: 'The 🎬 Timeline drawer lists every keyframed object with track lanes (Opacity, X/Y, Scale, Rotation) on one shared playhead. Scrub poses everything at once; stagger/align choreograph delays.',
    steps: ['🎬 Timeline → ＋ Add object… or select an object; click a lane to add a keyframe.', 'Drag ◆ to retime; select one to edit time/value/easing; Space plays, ←/→ nudge.', 'Check rows → Apply stagger or Align starts (one undo step).', 'Convert to keyframes turns presets (except draw-on) into editable tracks.'],
    example: 'Sample 📦 Packets hops on keyframes — open the timeline, convert 🧭 Your Browser, stagger them, scrub together.',
    tryIt: { action: 'open-timeline', label: '🎬 Open the timeline' }, related: ['curve-editor', 'animation-copy-library'] }),
  a({ id: 'curve-editor', category: 'animation', icon: '📈', title: 'Curve (graph) editor',
    keywords: 'graph curve editor easing value time drag points',
    summary: '📈 Graph plots one track’s true eased curve, value vs local time. Drag points in both time and value; click the curve to add a keyframe.',
    steps: ['In the timeline, select an object + track → 📈 Graph (or click a lane label).', 'Drag points diagonally; values clamp per track (opacity 0–1, etc.).', 'Click empty curve to add a keyframe there.'],
    example: 'Graph Packets’ Y track and deepen the hop by dragging the middle point down.',
    related: ['keyframe-timeline'] }),
  a({ id: 'animation-copy-library', category: 'animation', icon: '⧉', title: 'Copy/paste animations & library',
    keywords: 'copy paste animation clipboard library flip reverse heartbeat wiggle',
    summary: 'Ctrl+Shift+C/V copies an animation between objects (whole or single-track merge), via the system clipboard so it travels across projects. The 📚 Animation library saves named motions with built-ins like Wiggle and Heartbeat.',
    steps: ['Select animated object → Ctrl/Cmd+Shift+C; select targets → Ctrl/Cmd+Shift+V.', 'Track copy (⧉ beside a lane) pastes as a merge keeping other tracks/timing.', 'Multi-select paste can stagger each successive object.', '💾 Save to library; 📚 apply/rename/delete; export/import library JSON; ⇋ Flip, ◀ Reverse.'],
    example: 'Copy Packets’ hop onto Browser, DNS, and Server with 150ms stagger — instant cascade.',
    tips: ['Clipboard payloads are always re-validated and clamped — never trusted.'],
    related: ['keyframe-timeline'] }),
  a({ id: 'event-triggers', category: 'animation', icon: '⚡', title: 'Event-triggered animations',
    keywords: 'trigger click hover step-enter after-delay animate target precedence',
    summary: 'Up to 8 triggers per object: click, hover, step-enter, or after-delay plays a preset/keyframes on itself or another object — in presentation.',
    steps: ['Inspector ⚡ Triggers → add: event, delay, target, motion.', '▶ Test fires it in the editor; ⚡ badge shows the count.', 'Click precedence: 🎚️ slider track > code script > portal > ∑ equation state > ⚡ trigger > advance.'],
    example: 'Sample: hover 🧭 Your Browser to pulse it; click it once DNS is revealed to pop DNS.',
    tips: ['Hover never fires while editing. Unplayable triggers fall through so the story never sticks.'],
    related: ['story-steps-present', 'code-triggers-security'] }),

  /* ---------------- Live data ---------------- */
  a({ id: 'charts', category: 'live-data', icon: '📊', title: 'Charts — bar, line & pie from your data',
    keywords: 'chart graph bar line pie data csv tsv import paste rows values axis plot statistics',
    summary: 'A 📊 Chart is one object holding data rows (label + value). Add it from the palette, then edit rows in the inspector table, paste CSV/TSV, or import a .csv file. Row values can be expressions over slider variables, so the chart redraws live as sliders move — including mid-presentation.',
    steps: ['Palette → 📊 Chart (or Ctrl/Cmd+K → Add chart). It lands selected with sample rows.', 'Inspector: pick bar/line/pie, set the title and axis labels, toggle value labels.', 'Edit the row table (label · value-or-expression · color), ＋ Add row (max 50), ✕ removes.', 'Or paste CSV/TSV — "Jan, 10" per line, optional third color column, header row skipped — then Apply pasted data. ⬆ Import CSV file does the same from disk.', 'A value starting with = or any expression (users * 0.4) binds the row to slider variables; the stored number is the fallback if it cannot evaluate.'],
    example: 'Paste "Visitors, =users" / "Active, =round(users * 0.4)" / "Paying, 12" into a bar chart next to a Users slider — two bars follow the slider, one stays fixed.',
    tips: ['CSV delimiters (comma/tab/semicolon) are auto-detected; quoted labels, currency symbols, and thousands commas are handled.', 'Pie slices show percentages and a legend; negative values count as 0 in a pie.', 'SVG/PNG and scrollytelling exports snapshot the chart at current slider values.', 'Dommand: chart "Audience" kind:bar data:"Visitors:users|Active:round(users * 0.4)". Agents/MCP and Code Studio pass a chart config on create/update.'],
    tryIt: { action: 'add-chart', label: '📊 Add a chart now' }, related: ['sliders-bindings', 'add-objects'] }),
  a({ id: 'sliders-bindings', category: 'live-data', icon: '🎚️', title: 'Sliders & {{bindings}} — live variables',
    keywords: 'slider variable binding live data parameter expression formula users drag presentation interactive',
    summary: 'A 🎚️ Slider defines a project-wide variable (name, label, value, min, max, step, unit). Text, shapes, notes, structure labels, chart titles/rows, connection labels, and ∑ equation LaTeX reference it with {{name}} or {{expression}} — drag the slider and everything bound updates instantly, in the editor and while presenting.',
    steps: ['Palette → 🎚️ Slider. Inspector: set the variable name (e.g. users), label, value/min/max/step/unit.', 'In any text object write {{users}} or {{round(users * 0.4)}}. The inspector lists available variables and warns about unknown ones (they render as {{?name}} placeholders, never crash).', 'Chart rows accept the same expressions as values, so one slider can drive a sentence and a chart together.', 'Present: drag the slider track (mouse or touch) or focus it and use ←/→, PageUp/PageDown, Home/End. It never advances the story.', 'Try the sample project’s Live data page, or insert the ready-made trio below.'],
    example: 'Slider users = 120. Text: "With {{users}} users, {{round(users * 0.4)}} are active daily." Drag to 300 while presenting — the sentence and the Audience chart follow; the story stays put.',
    tips: ['Expressions are safe arithmetic only: + - * / %, parentheses, unary minus, min/max/round/floor/ceil/abs. No code ever runs; anything else is a friendly error.', 'Duplicate variable names: the first slider in page order wins and later ones are flagged ⚠ — rename to make them live.', 'Click precedence while presenting: slider track > code script > portal > ∑ equation state > ⚡ trigger > advance. Clicking the slider card outside its track follows the normal rules.', 'The dragged value is saved in the project (one undo step per drag). Exports snapshot current values. Dommand: slider "Users" name:users value:120 min:0 max:500 step:10.'],
    code: 'slider "Users" name:users value:120 min:0 max:500 step:10 unit:" users"\ntext "With {{users}} users, {{round(users * 0.4)}} are active daily."\nchart "Audience" kind:bar data:"Visitors:users|Active:round(users * 0.4)|Paying:round(users * 0.1)"',
    tryIt: { action: 'insert-live-data', label: '📊 Insert slider + chart + bound text' }, related: ['charts', 'story-steps-present'] }),


  /* ---------------- Math ---------------- */
  a({ id: 'equations', category: 'math', icon: '∑', title: 'Equations — LaTeX math as an object',
    keywords: 'equation math latex katex formula fraction sqrt greek symbol palette algebra calculus physics render typeset',
    summary: 'A ∑ Equation is one object holding LaTeX, rendered beautifully with KaTeX (lazy-loaded only when an equation appears, so other projects never pay for it). Edit states in the inspector with a live preview and a symbol palette; bad LaTeX shows in red instead of crashing, and links/HTML/macros can never execute (KaTeX trust:false).',
    steps: ['Palette → ∑ Equation (or Ctrl/Cmd+K → Add equation). It lands selected with E = mc².', 'Inspector: type LaTeX per state — \\frac{a}{b}, \\sqrt{x}, x^{2}, \\alpha, \\sum_{i=1}^{n} — and watch the live preview.', 'Use the symbol palette to insert fractions, roots, Greek letters, operators, and \\highlight{...} at the cursor.', 'Set label, align (left/center/right), display vs inline style, color and font size (Properties).', 'Slider bindings work inside LaTeX: f(x) = {{a}}x^2 follows the a slider live, even while presenting.'],
    example: 'Insert the quadratic derivation below, or try the sample project’s Math page: a 4-state derivation plus an equation whose coefficient follows a slider.',
    tips: ['Caps: 1–12 states, each ≤1000 chars. Blocked commands (\\href, \\includegraphics, \\htmlClass, \\newcommand…) are rejected for agents/code and stripped on import — plain math plus \\highlight only.', 'Search finds equations by label, LaTeX source, and readable plain text (try searching “sqrt” or “b²”).', 'SVG/PNG/scrolly exports show a styled plain-text snapshot of the current state with bindings substituted — KaTeX fonts would break single-file export; the app always renders full KaTeX.', 'Dommand: equation "E = mc^2" for one state, or equation + state lines for a derivation (escape backslashes: \\\\frac). Code Studio/MCP pass an equation config on create/update.'],
    code: 'equation "Quadratic formula derivation" id:quad size:32\nstate "ax^2 + bx + c = 0"\nstate "x = \\\\frac{-b \\\\pm \\\\sqrt{\\\\highlight{b^2 - 4ac}}}{2a}"',
    tryIt: { action: 'add-equation', label: '∑ Add an equation now' }, related: ['equation-derivations', 'sliders-bindings'] }),
  a({ id: 'equation-derivations', category: 'math', icon: '➡️', title: 'Derivations — equations that transform step by step',
    keywords: 'derivation states step transform advance presentation highlight changed term quadratic proof algebra walkthrough',
    summary: 'Give an equation several LaTeX states and it becomes a derivation: while presenting, clicking the equation (or pressing → / Next) transforms it to the next state — with a fade/rise transition and the changed terms highlighted — before the story moves on. Prev un-advances one state at a time.',
    steps: ['Inspector: ＋ Add state (duplicates the last state to edit), reorder with ↑/↓, duplicate ⧉, remove ✕. Click a state number to preview it on the canvas.', 'Wrap the term to accent in \\highlight{...}; terms that changed vs the previous state are accented automatically.', '▶ Present: the equation lands on its first state. Click it or advance — each press is one state (the bar shows ∑ state 2/4 and “Next state →”); only after the last state does the story move.', '← Prev steps back through states before leaving the step. Landing backward or jumping (Home/End/portal) shows the last state, like click-step structures.', 'Multi-state equations also become 🎓 Quiz flashcards automatically: “state 2/4: … — what is the next state?”'],
    example: 'The quadratic derivation: ax²+bx+c=0 → divide by a → complete the square (the discriminant b²−4ac appears, highlighted) → the formula. Four clicks, one story beat.',
    tips: ['Click precedence while presenting: 🎚️ slider track > code script > portal > ∑ equation state > ⚡ trigger > advance. A click script on the equation still wins; at the last state, clicks fall through to triggers/story.', 'Equations and click-step structures share one sub-step queue in reading order, so a derivation and a diagram can interleave in the same step.', 'The editor/export state is the one you preview in the inspector (stateIndex); presentation always starts derivations from state 1 going forward.'],
    tryIt: { action: 'insert-equation-example', label: '∑ Insert quadratic derivation (4 states)' }, related: ['equations', 'story-steps-present', 'quiz-authoring'] }),

  /* ---------------- Quiz & learning ---------------- */
  a({ id: 'quiz-mode', category: 'quiz', icon: '🎓', title: 'Quiz Mode — learn from your own pages',
    keywords: 'quiz flashcards flashcard choice multiple fill blank fill-in session review due shuffle score hint explanation grading german sample study learn test',
    summary: '🎓 Quiz turns a project into a study session: flashcards you flip, multiple-choice cards with instant feedback, and fill-blank cards you type the answer into — authored on objects or auto-generated from toggles, structures, and note headings. A badge on the toolbar button counts cards due for review.',
    steps: ['Toolbar 🎓 Quiz (or Ctrl/Cmd+K → Open quiz mode; Review due quiz cards jumps straight to what is due). The badge is your due count.', 'On the start screen pick scope (this page or the whole project), deck (All / Review due / New), and shuffle on or off — then start.', 'Flashcards: recall first, then flip to check. Choice: pick an option for instant right/wrong feedback. Fill-blank: type the missing word and check it.', 'Stuck? Take the hint before answering; after answering, read the explanation if the card has one.', 'Grade yourself Again / Hard / Good / Easy — that sets when the card comes back (see Spaced repetition). Wrong answers re-queue inside the same session, so you meet them again before you finish.', 'The end screen scores the session. Esc exits at any point; grades you already gave are kept.'],
    example: 'No cards yet? The empty state offers Load German A1 sample quiz — sein/haben, Akkusativ, articles, and modal verbs, German content with Arabic hints (also a Ctrl/Cmd+K command). Load it, flip through it, then author cards on your own lesson pages the same way.',
    tips: ['Keys: 1–4 pick a choice, Space flips a flashcard, Enter checks a typed answer, Esc exits.', 'Fill-blank checking is forgiving: case and diacritics are ignored, ä/ö/ü/ß also accept ae/oe/ue/ss, and a card can list alternatives separated by | — so “schon”, “schön”, and “schoen” can all pass.', 'Cards come from the project itself, so a lesson you present today is the deck you revise tomorrow — no separate flashcard app to keep in sync.'],
    table: { head: ['Card kind', 'You do', 'Feedback'], rows: [
      ['Flashcard', 'Recall, then flip (Space)', 'Answer + explanation, then grade yourself'],
      ['Choice', 'Pick 1 of the options (keys 1–4)', 'Instant right/wrong, correct option shown'],
      ['Fill-blank', 'Type the missing word (Enter checks)', 'Tolerant match: case/diacritics, ä=ae, alternatives with |'],
    ] },
    tryIt: { action: 'open-quiz', label: '🎓 Open Quiz Mode' }, related: ['quiz-authoring', 'quiz-srs'] }),
  a({ id: 'quiz-authoring', category: 'quiz', icon: '✍️', title: 'Author quiz cards (+ auto-generated ones)',
    keywords: 'author create quiz card inspector question answer choices hint explanation dommand mcp code studio auto generate toggles structures headings flashcards',
    summary: 'Any object can carry a quiz card — question, kind (flashcard / choice / fill-blank), choices, answer, optional hint and explanation — authored in the Inspector 🎓 Quiz section. You do not have to write every card by hand: toggles, structures, and note headings generate cards automatically.',
    steps: ['Select an object → Inspector 🎓 Quiz → add a card: write the question, pick the kind, give the answer (plus choices for choice cards), and optionally a hint and an explanation.', 'Flashcard: question on the front, answer on the back. Choice: list the options, mark the answer. Fill-blank: the question has the gap, the answer is what belongs in it — separate accepted alternatives with |.', 'Hints are shown on demand during a session; explanations appear after answering, so write the “why” there, not in the question.', 'Nothing to author? Open 🎓 Quiz anyway — auto-generated cards (table below) are collected from the page/project alongside your authored ones.', 'Agents and scripts can author too: Dommand has a quiz command (below), MCP create_object/update_object accept a quiz param, and Code Studio snapshots expose quiz while create/update accept it.'],
    example: 'Put a fill-blank card on the sentence object “Ich ___ Student.” with answer “bin”, an Arabic hint, and the explanation “Ich bin Student.” — present the lesson, then quiz it from the same page.',
    tips: ['One card per object keeps cards attached to the content they test — move, group, duplicate, or export the object and its card travels with it, including Dommand export round-trips.', 'Auto-generated cards need no setup, but authored cards test exactly what you intend; mix both and use scope/deck filters to study one page at a time.', 'Keep questions answerable from memory: a good card has one clear answer, and the hint nudges without giving it away.'],
    code: 'quiz "Ich ___ Student." answer:"bin" kind:fill-blank hint:"sein — مع ich" explanation:"Ich bin Student. — مع ich نستخدم bin."\nquiz "Welcher Artikel? ___ Hund" answer:"der" kind:choice choices:"der|die|das" hint:"Hund ist maskulin." explanation:"der Hund"\nquiz "Wie heißt du?" answer:"Ich heiße …" kind:flashcard hint:"الاسم بعد heiße"',
    table: { head: ['Auto-generated from', 'Card you get'], rows: [
      ['Toggles item', 'Flashcard: title asks, its content answers'],
      ['Structure items', 'Choice cards: hide-one (which item is missing?) and which-belongs (which item fits this structure?)'],
      ['Note-page / note headings', 'Flashcard: heading asks, the text under it answers'],
      ['Object with 🎓 Quiz card', 'Your authored flashcard / choice / fill-blank, exactly as written'],
    ] },
    related: ['quiz-mode', 'toggles', 'dommand-commands'] }),
  a({ id: 'quiz-srs', category: 'quiz', icon: '🗓️', title: 'Spaced repetition (SRS) & the review ladder',
    keywords: 'srs spaced repetition review due ladder interval days again hard good easy grading new learning review mastered retention memory schedule german a1 sample',
    summary: 'Grading a card schedules its next review on an adjustable ladder — by default 1, 3, 7, 14, then 30 days — so cards you know return rarely and cards you miss return soon. Cards move through New → Learning → Review → Mastered, and the 🎓 toolbar badge counts what is due today.',
    steps: ['After each card, grade honestly: Again (forgot it), Hard (barely), Good (recalled), Easy (instant). Wrong answers also re-queue within the session.', 'Again brings the card back at the shortest step; Hard advances slowly; Good climbs the ladder; Easy climbs fastest toward Mastered.', 'Adjust the ladder intervals on the quiz start screen if 1/3/7/14/30 days does not match your pace — shorter for exam week, longer for maintenance.', 'Start a session with Review due (start screen, or Ctrl/Cmd+K → Review due quiz cards) to clear today’s queue; New studies only unseen cards; All mixes everything.', 'Check the badge before you close the app: zero due means today’s revision is done.'],
    example: 'Load the German A1 sample quiz, grade “Ich ___ Student.” Good on day one, and it returns in 1 day, then 3, 7, 14, 30 — each successful recall stretches the gap, while an Again drops it back to frequent review until it sticks.',
    tips: ['Honest limit: SRS progress is per-browser, not in the project file. It lives in this browser’s localStorage (ves.quizSrs.v1, keyed per project + card), so sharing or exporting a project shares its cards but not your review history, and another browser/device starts fresh.', 'Grade for recall, not recognition: if you only knew it after flipping or seeing the choices, that is Hard at best.', 'Small daily Review-due sessions beat one long cram — the ladder only works if due cards actually get reviewed.'],
    table: { head: ['Ladder step (default)', 'Meaning'], rows: [
      ['1 day', 'First review after learning a card'],
      ['3 days', 'Still fragile — confirm it stuck'],
      ['7 days', 'One week: real retention check'],
      ['14 days', 'Two weeks: moving toward long-term memory'],
      ['30 days', 'Monthly maintenance; sustained success = Mastered'],
    ] },
    tryIt: { action: 'load-quiz-sample', label: '🎓 Load German A1 sample quiz' }, related: ['quiz-mode', 'quiz-authoring'] }),

  /* ---------------- Assets ---------------- */
  a({ id: 'images-assets', category: 'assets', icon: '🖼', title: 'Images & asset manager',
    keywords: 'image upload drop paste asset alt replace dedupe placeholder svg rejected',
    summary: 'Drag-drop, paste, or upload images into a content-addressed asset library (duplicates dedupe). Projects store small asset: references; exports embed the bytes.',
    steps: ['Drop image files on the canvas, Ctrl/Cmd+V paste, or 🖼 Assets to upload/insert.', 'Inspector replaces an image (upload/pick/URL) and edits alt text.', 'Assets manager shows dimensions/size/reference counts; delete warns when in use.', 'Offline or deleted asset → labeled placeholder with alt + id; re-uploading heals it.'],
    example: 'Drop a screenshot onto a page; it lands at the drop point at natural aspect. Export PNG and it is embedded.',
    tips: ['PNG/JPEG/GIF/WebP up to 10 MiB. SVG uploads are rejected (scriptable) — use a hosted SVG URL instead.'],
    tryIt: { action: 'open-assets', label: '🖼 Open Assets' }, related: ['backup-snapshots', 'import-export'] }),

  /* ---------------- Search & commands ---------------- */
  a({ id: 'search', category: 'search-commands', icon: '🔍', title: 'Search everything (Ctrl+K)',
    keywords: 'search find jump library project text notes steps groups',
    summary: 'Ctrl/Cmd+K searches object text/Markdown, types, page names, step titles/notes, connection labels, group names, structure labels, and note-page Markdown — in this project instantly, or across the whole library.',
    steps: ['Ctrl/Cmd+K, type words (all must match), ↑/↓ + Enter to jump.', 'Toggle “In library” to search every backend project.', 'Jumping selects, frames, and pulses the target; hidden objects stay hidden.'],
    example: 'Search “DNS” in the sample — page paths like Journey / Inside DNS show where each hit lives.',
    tryIt: { action: 'search', label: '🔍 Open search' }, related: ['command-palette'] }),
  a({ id: 'command-palette', category: 'search-commands', icon: '⌘', title: 'Command palette',
    keywords: 'command palette actions fuzzy recents gt shortcuts type commands docs',
    summary: 'Type > in Ctrl+K for ~40 commands: add objects/pages, present, export, open every panel, zoom, group, undo… Fuzzy matching, recents first, shortcut hints, disabled reasons shown. Docs articles are commands too (“Docs: Plugins”).',
    steps: ['Ctrl/Cmd+K → > → type “exp png” → Enter.', 'Plain typing shows matching commands above search results.', 'Touch: toolbar ⌘ Commands button.'],
    example: 'Try “>docs tog” to jump straight to the Toggles article.',
    tryIt: { action: 'commands', label: '⌘ Open command palette' }, related: ['search', 'keyboard-shortcuts'] }),

  /* ---------------- Code ---------------- */
  a({ id: 'code-studio', category: 'code', icon: '</>', title: 'Code Studio',
    keywords: 'code studio javascript editor codemirror run console examples autocomplete',
    summary: '</> Code opens a bottom drawer: CodeMirror editor with studio-API autocomplete, snippets, hover docs, examples menu, and a console. Run with Ctrl/Cmd+Enter; changes commit as one undo step, only on success.',
    steps: ['Pick target: Project script or a selected object’s script.', 'Type studio. for autocomplete; Ctrl+Space anytime; hover calls for docs.', '▶ Run (Ctrl/Cmd+Enter); read logs + change summary in the console; Ctrl+Z undoes a run.'],
    example: 'Run the sample project script — it builds three labeled blocks. Or insert the createRow snippet.',
    tryIt: { action: 'open-code', label: '</> Open Code Studio' }, related: ['studio-api', 'code-triggers-security'] }),
  a({ id: 'studio-api', category: 'code', icon: '🧬', title: 'The studio API',
    keywords: 'studio api objects create update remove pages selection animate sleep self log',
    summary: 'A small async API (top-level await): objects list/get/create/update/remove, page/pages, selection, animate, sleep, log, and studio.self for object scripts. Snapshots expose data, never other scripts’ source.',
    steps: ['await studio.objects.create({type, text, x, y, fill}) returns the new object.', 'update(id, patch) / remove(id); list() current page, {all:true} everywhere.', 'studio.animate(id, presetOrKeyframes, opts); studio.selection() for selected ids.'],
    example: 'Create a row of three circles in a loop — the createRow snippet in the editor does exactly this.',
    code: "const title = await studio.objects.create({\n  type: 'text', text: 'Built by code ✨', x: 140, y: 60, fontSize: 30,\n});\nfor (let i = 0; i < 3; i++) {\n  await studio.objects.create({\n    type: 'shape', shape: 'circle', text: `Step ${i + 1}`,\n    x: 140 + i * 220, y: 180, width: 160, height: 160,\n    fill: ['#4f6df5', '#7c5cff', '#0ea47a'][i], color: '#ffffff',\n  });\n}\nawait studio.animate(title.id, 'pop');\nstudio.log('Done — Ctrl+Z undoes all of it at once.');",
    related: ['code-studio'] }),
  a({ id: 'code-triggers-security', category: 'code', icon: '🛡️', title: 'Script triggers & sandbox security',
    keywords: 'trigger click present-step manual sandbox security iframe csp caps timeout',
    summary: 'Object scripts run manually, on presentation click, or when their step is revealed. Scripts never run in the app page: fresh opaque-origin sandboxed iframe, CSP with no network, validated/capped mutations, 2s timeout.',
    steps: ['Select object → Inspector Code → Edit code; set trigger manual/click/present-step.', 'Click-trigger objects wear </> and run instead of advancing while presenting.', 'Errors discard the run’s changes and say so in the console.'],
    example: 'Click 📦 Packets while presenting: it logs and pulses. An infinite loop would be killed at 2s with the app unharmed.',
    tips: ['Caps per run: 100 mutations, 500 API calls, 100 log lines. Locked objects refuse script edits.', 'Nothing auto-runs on load or import — by design.'],
    related: ['event-triggers', 'plugins-basics'] }),

  /* ---------------- Plugins ---------------- */
  a({ id: 'plugins-basics', category: 'plugins', icon: '🧩', title: 'Plugins: install & permissions',
    keywords: 'plugin install permissions enable disable uninstall sandbox tools object types storage',
    summary: 'Plugins add palette tools and custom object types, running in the same sandbox as Code Studio with per-method permission gating. Install is two-step: review the manifest + permissions, then Install & enable.',
    steps: ['🧩 Plugins → Marketplace or install a .vesplugin.json file / pasted JSON.', 'Review requested permissions (objects/pages read/write, animate, storage, log).', 'Enabled tools/types appear in the left palette, labeled by plugin; disable hides them instantly.', 'Objects from a disabled plugin stay readable cards labeled “plugin not enabled”.'],
    example: 'Install 🔺 Pyramid Builder and click its palette tool — a pyramid appears as one undo step.',
    tryIt: { action: 'open-plugins', label: '🧩 Open Plugins' }, related: ['marketplace', 'plugin-examples'] }),
  a({ id: 'marketplace', category: 'plugins', icon: '🛒', title: 'Plugin marketplace & registries',
    keywords: 'marketplace registry catalog update checksum sha256 custom registry search tags',
    summary: 'The Marketplace tab browses registries (bundled catalog of 7 examples, your own by URL, or an imported file) with search, tags, installed/update badges, and sha256-verified packages.',
    steps: ['🧩 Plugins → Marketplace; search or filter by tag.', 'Review & install shows permissions + the sha256-verified note.', 'Updates show a permission diff; expanded permissions need explicit re-approval.', 'Add registry by https URL (or localhost) or import a registry file.'],
    example: 'A checksum proves the package matches the listing — not who published it. The sandbox + permission review remain the boundary.',
    tryIt: { action: 'open-marketplace', label: '🛒 Open Marketplace' }, related: ['publish-plugin'] }),
  a({ id: 'publish-plugin', category: 'plugins', icon: '📦', title: 'Publish a plugin / registry',
    keywords: 'publish export package registry entry host your own vesplugin manifest author',
    summary: 'A plugin is one JSON file: kind, id, name, version, permissions, and an entry JS string registering tools/object types. Export package + Create registry entry generate publishable artifacts with checksums.',
    steps: ['Write a .vesplugin.json (strict manifest validation lists every problem).', 'Install it locally, test its tools, then Export package.', 'Create registry entry → drop the snippet into your registry JSON, host it over https with CORS.', 'Users add your registry URL in the Marketplace tab.'],
    example: 'plugin.registerTool({id, title, icon, run}) + the permission-gated studio API; plugin.storage persists small JSON between clicks.',
    code: '{\n  "kind": "ves-plugin", "manifestVersion": 1,\n  "id": "my-plugin", "name": "My Plugin", "version": "1.0.0",\n  "description": "What it does, in one line.",\n  "permissions": ["objects:read", "objects:write", "log"],\n  "entry": "<JavaScript source string>"\n}',
    related: ['marketplace', 'plugins-basics'] }),
  a({ id: 'plugin-examples', category: 'plugins', icon: '✨', title: 'Built-in example plugins',
    keywords: 'examples pyramid sticky stats mind map color palette task board idea dice',
    summary: 'Seven source-visible examples cover tools, custom types, and storage: 🔺 Pyramid Builder, 🟨 Sticky Note Pro, 📊 Project Stats, 🧠 Mind Map Builder, 🎨 Color Palette, 🗂️ Task Board, 🎲 Idea Dice.',
    steps: ['Marketplace tab → install any example (review its permissions first).', 'Use its buttons in the sidebar Plugin tools section.', 'Open its source in the manager to learn the API by reading.'],
    example: 'Run 📊 Project Stats twice — its storage counter remembers between clicks.',
    tryIt: { action: 'open-marketplace', label: '✨ Browse example plugins' }, related: ['plugins-basics'] }),

  /* ---------------- Library ---------------- */
  a({ id: 'sync-library', category: 'library', icon: '📚', title: 'Library & local-first sync',
    keywords: 'library sync backend offline conflict save open delete copy autosave',
    summary: 'Projects autosave locally always, and autosync to the backend SQLite library when it runs. Divergence pauses sync with a choice — never a silent overwrite.',
    steps: ['Edit anything: status shows Syncing → ✓ Saved to library, or ⚠ Backend offline — saved locally.', '📚 Library: open, delete, save copy as new, new project.', 'Conflict banner: Load library version or Keep mine (overwrite library).'],
    example: 'Stop the backend, keep editing, restart it — pending changes flush automatically.',
    tryIt: { action: 'open-library', label: '📚 Open Library' }, related: ['backup-snapshots', 'faq'] }),
  a({ id: 'import-export', category: 'library', icon: '⬇', title: 'Import & export',
    keywords: 'import export json svg png markdown scrollytelling scroll html pdf dommand command txt drag drop validation report copy replace',
    summary: 'Export project JSON (dated filename), a 📜 scrollytelling HTML scroll story, page SVG/PNG (images embedded), note Markdown, or a full library backup. Import validates first and reports every repair; collisions default to Import as copy.',
    steps: ['⬇ Export menu picks the format.', 'Import via toolbar or drag a .json anywhere onto the app.', 'Read the validation report; hard errors change nothing.'],
    example: 'Re-import your own export: the collision flow offers a copy instead of overwriting.',
    tips: ['SVG/PNG text wrapping is approximate; markdown notes export as plain text in images.'],
    tryIt: { action: 'export-json', label: '⬇ Export this project as JSON' }, related: ['scrollytelling-export', 'backup-snapshots'] }),
  a({ id: 'scrollytelling-export', category: 'library', icon: '📜', title: 'Scrollytelling export — a scroll-driven story page',
    keywords: 'scrollytelling scroll story html export share publish webpage article blog offline self contained sticky stage reveal camera progress print reduced motion',
    summary: '⬇ Export → 📜 Scrollytelling HTML turns the whole project into ONE self-contained .html file: a sticky stage showing your pages while story cards scroll beside it. Scrolling reveals each step’s objects, frames the camera on them, and walks pages in presentation order (nested pages included). Open it in any browser — it works offline, with no external requests.',
    steps: ['Build the story first: story steps with titles and speaker notes become the scroll cards; pages without steps appear as one whole-page card, and note pages become full Markdown cards beside an outline sheet.', '⬇ Export → 📜 Scrollytelling HTML (or Ctrl/Cmd+K → “Export scrollytelling HTML”). Images embed into the file when fetchable — uploaded assets via the backend, external URLs attempted; anything unfetchable becomes a labeled placeholder and the app tells you how many.', 'Send the single .html file anywhere (email, chat, static hosting) and open it: scroll, use ←/→/PageUp/PageDown/Home/End, or the Prev/Next bar; the top bar tracks progress and the counter tracks steps. Deep-link a beat with #step-3.', 'Print it (or save as PDF) for a stacked all-steps version; readers who prefer reduced motion get everything visible with no animation.'],
    example: 'Export the sample “How the Internet Works”: eleven scroll beats — four on The Journey of a Click, two inside the nested Inside DNS page (its Explore DNS toggles ease in as one structure), the Pyramid of Blocks page, two Live data beats, and two Math beats (the equation shows as a plain-text snapshot) — each card carrying the step’s speaker note while the diagram builds up beside it.',
    tips: ['Honest limits: this is a reading edition, not the studio. Entrances are simplified fades/staggers (structures ease in as a whole, scaled by item count); keyframe timelines, triggers, Code Studio scripts, quiz cards, and portal clicks do not run — portals and toggles show their labels/expanded text. A step’s stored camera is approximated; otherwise the camera auto-frames revealed objects like Present does.', 'Safety: the file carries a strict Content-Security-Policy, makes zero external requests (Markdown links become plain text), and all titles/notes/Markdown are escaped or rendered through the safe renderer — project code never executes.', 'Tip: write speaker notes as reader-facing card text before exporting; steps without notes fall back to listing the objects they reveal.'],
    tryIt: { action: 'export-scrolly', label: '📜 Download this project as scrollytelling HTML' }, related: ['import-export', 'story-steps-present', 'images-assets'] }),
  a({ id: 'backup-snapshots', category: 'library', icon: '🕐', title: 'Backup bundles & snapshots',
    keywords: 'backup restore bundle snapshots rollback history assets included',
    summary: 'One JSON bundle backs up every library project plus asset bytes; restore never overwrites (collisions become copies, asset ids remap). Local snapshots keep your last 5 states for rollback.',
    steps: ['⬇ Export → Backup library; restore by importing the bundle or 📚 → Restore backup.', 'Snapshots capture every ~2 min when changed and before destructive actions.', '📚 Library → 🕐 Local snapshots → Restore/Delete.'],
    example: 'Restore a backup on another machine: projects and images arrive together, references rewritten if ids collided.',
    tryIt: { action: 'backup', label: '⬇ Download a library backup' }, related: ['sync-library', 'images-assets'] }),

  /* ---------------- Panels / tablet / zoom ---------------- */
  a({ id: 'panels', category: 'panels-tablet', icon: '◧', title: 'Panels: dock, float, hide, resize',
    keywords: 'panel dock float hide resize drag header layout reset edge tab',
    summary: 'Drag a panel header to an edge to dock it there (either panel, either side) or drop it mid-screen to float. Resize from the canvas-facing edge; hide via ×, ◧/◨, [ ], or Ctrl+\\.',
    steps: ['Drag ⠿ header; drop zones highlight at the edges.', 'Header buttons dock left/right, float/dock, hide; edge tabs reopen.', '⋯ More → Reset panel layout restores defaults. Layout persists per browser.'],
    example: 'Float the Inspector over the canvas while tuning animation, then dock it back right.',
    tryIt: { action: 'reset-layout', label: '▦ Reset panel layout' }, related: ['tablet-touch', 'interface-map'] }),
  a({ id: 'tablet-touch', category: 'panels-tablet', icon: '📱', title: 'Tablet & touch',
    keywords: 'tablet touch finger stylus long press drawer coarse pointer tap',
    summary: 'One finger pans/drags, double-tap acts like double-click, long-press multi-selects, pinch zooms. At ≤1024px panels become edge-tab drawers; coarse pointers get 44px targets.',
    steps: ['Tap select; drag move; double-tap group/note/portal/structure.', 'Long-press (550ms) toggles multi-selection with a pulse.', 'Open panels from edge tabs; tap canvas to close drawers.', 'Draw with finger or stylus; pen pressure shapes strokes.'],
    example: 'On a tablet, long-press three blocks, then Group from the toolbar — no keyboard needed; ⌘ Commands covers the rest.',
    related: ['zoom-gestures', 'panels'] }),
  a({ id: 'zoom-gestures', category: 'panels-tablet', icon: '🔍', title: 'Zoom & pan gestures',
    keywords: 'zoom wheel pinch two finger double click fit 100 pan trackpad',
    summary: 'Wheel zooms to the cursor, Shift+wheel pans, Ctrl+wheel/trackpad pinch zooms faster, two-finger pinch zooms+pans, double-click background zooms in (Alt+double-click out). Range 15–300%.',
    steps: ['Scroll over the spot you want to inspect — zoom anchors there.', 'Pinch with two fingers; a second finger safely cancels an in-progress drag.', 'Toolbar −/%/＋/Fit/100% always available.'],
    example: 'Pinch into the DNS portal, double-tap it to dive, Alt+← (or breadcrumb) to return.',
    tryIt: { action: 'zoom-fit', label: '⛶ Zoom to fit' }, related: ['tablet-touch'] }),


  /* ---------------- Dommand & file import ---------------- */
  a({ id: 'pdf-html-import', category: 'dommand', icon: '📕', title: 'Import PDF & HTML files',
    keywords: 'pdf html htm import document pages text layer scan convert markdown',
    summary: 'Drop a .pdf or .html anywhere (or use Import): PDFs render page images via pdf.js with grid / page-per-page / text-only modes plus optional text-layer extraction to a note page; HTML converts safely to a Markdown note page with scripts stripped — imported files never execute.',
    steps: ['Drag a .pdf/.html onto the app, or Import and pick it.', 'PDF: choose grid, one studio page per PDF page, or text-only; set quality and max pages (default cap 50); watch progress, cancel any time.', 'HTML: optionally also place its images as image objects.', 'Pages add to the current project as one undoable step, or open as a new project.'],
    example: 'Import a 12-page lecture PDF as a grid, keep the extracted text note beside it, then draw annotations over the page images and present.',
    tips: ['Scanned PDFs have no text layer — they import as images only, and the summary says so.', 'Offline, PDF page images embed as data URLs; long PDFs make big projects. With the backend up they live in the asset library.', 'HTML layout/CSS is not preserved — content becomes clean Markdown.'],
    tryIt: { action: 'import', label: '⬆ Import a PDF / HTML file' }, related: ['import-export', 'note-pages'] }),
  a({ id: 'dommand-commands', category: 'dommand', icon: '⌨️', title: 'Dommand — build by commands 😂',
    keywords: 'dommand commands dsl script build text circle rect structure connect step layout auto',
    summary: 'Dommand is a friendly line-based command language that builds whole projects: project/page/object/structure/connect/step lines, # comments, quoted labels, key:value props — and auto-layout (layout:flow/grid/radial, right-of:/below:) so nobody, human or AI, must compute coordinates.',
    steps: ['Toolbar ⌨️ Dommand (or Ctrl+K → Open Dommand). Load an example to see the shape.', 'Write commands; Validate shows line-numbered errors with did-you-mean — click an error to jump to its line.', 'Build as a new project, add pages to the current one, or replace it (snapshot first). Ctrl/Cmd+Enter builds.', 'Import a .dommand.txt / command.txt file from the panel, the Import button, or drag-and-drop.'],
    example: 'page "Intro" layout:flow, then circle "Start" id:start, rect "Idea" right-of:start, connect start -> idea — a connected diagram with zero coordinates.',
    code: 'project "My Lesson"\npage "Intro" layout:flow bg:#0f172a pattern:dots\ntext "Hello!" id:title size:44\ncircle "Start" id:start fill:#2563eb\nrect "Idea" id:idea right-of:start gap:60\nconnect start -> idea "becomes"\nstructure cycle "Plan" items:"Learn|Build|Present"\nstep "The idea" objects:title,start,idea',
    tips: ['Name objects with id: and reference ids everywhere (connect/step/group/trigger).', 'Structures, toggles, animation, keyframes, triggers, code blocks, portals, note pages, backgrounds, and page folders all have commands — see AGENTS.md for the full grammar.'],
    tryIt: { action: 'open-dommand', label: '⌨️ Open Dommand' }, related: ['dommand-export', 'agents-md-download'] }),
  a({ id: 'dommand-export', category: 'dommand', icon: '⬇', title: 'Export command.txt (Dommand round-trip)',
    keywords: 'dommand export command txt round trip serialize script download',
    summary: 'Any project exports as a faithful .dommand.txt (command.txt): pages, nesting, folders, backgrounds, objects, drawings, structures, connections, groups, steps, animation, triggers, code, and note pages — re-importing rebuilds the same project.',
    steps: ['⬇ Export → Dommand command.txt, or ⌨️ Dommand → Export command.txt.', 'Edit the text anywhere, or send it to an AI to modify.', 'Re-import via Import, drag-and-drop, or the Dommand panel; build as new/add/replace.'],
    example: 'Export the sample project, change one label in a text editor, re-import as a new project — everything else, including story steps and toggles, survives.',
    tips: ['Uploaded images export as asset:<id> references — they resolve against your asset library, not inside the text file.', 'Unknown object properties ride along in a props-json escape hatch so nothing is silently lost.'],
    tryIt: { action: 'open-dommand', label: '⌨️ Open Dommand to export' }, related: ['dommand-commands', 'import-export'] }),
  a({ id: 'agents-md-download', category: 'dommand', icon: '🤖', title: 'AGENTS.md — send it to any AI',
    keywords: 'agents md ai download chatgpt claude gemini blind build dommand instructions',
    summary: 'Download AGENTS.md and send it to any AI: it teaches the full Dommand grammar with a complete example, the project JSON shape, and MCP setup — so the AI can build a whole project without seeing your screen and hand you back a .dommand.txt to import.',
    steps: ['⬇ Export → Download AGENTS.md for AI (also in ⌨️ Dommand and Ctrl+K).', 'Send the file to your AI and describe the project you want.', 'Save its reply script as something.dommand.txt and import it — or, with MCP connected, it builds directly via build_from_dommand.'],
    example: '“Here is AGENTS.md. Build a German A1 lesson on sein/haben with toggles and a quiz step.” → one Dommand script → Import → Present.',
    tips: ['AGENTS.md is generated from the same grammar the parser uses, and its embedded example is test-proven to build — it cannot drift.', 'Repo root AGENTS.md is the same file; AGENT.md (singular) is the internal contributor guide.'],
    tryIt: { action: 'download-agents', label: '🤖 Download AGENTS.md' }, related: ['dommand-commands', 'mcp-connect'] }),

  /* ---------------- Agents & MCP ---------------- */
  a({ id: 'mcp-connect', category: 'agents-mcp', icon: '🤖', title: 'Connect an AI agent (MCP)',
    keywords: 'mcp agent claude connect stdio config model context protocol',
    summary: 'backend/mcp_server.py exposes the library over the Model Context Protocol — stdio for local agents, authenticated HTTP for remote ones. Agent-created projects appear in 📚 Library.',
    steps: ['cd backend && pip install -r requirements-mcp.txt', 'Point your MCP client at backend/.venv/bin/python + backend/mcp_server.py (config below).', 'Ask: “Use the studio tools to create a project explaining photosynthesis as a connected diagram with story steps.”'],
    example: 'create_diagram builds objects + connections + steps + groups atomically — a full presentation in one call.',
    code: '{\n  "mcpServers": {\n    "leklaro": {\n      "command": "/absolute/path/to/Creatvity-space/backend/.venv/bin/python",\n      "args": ["/absolute/path/to/Creatvity-space/backend/mcp_server.py"]\n    }\n  }\n}',
    related: ['mcp-tools-scopes'] }),
  a({ id: 'mcp-tools-scopes', category: 'agents-mcp', icon: '🔐', title: 'MCP tools, scopes & HTTP auth',
    keywords: 'mcp tools scopes read write admin token http bearer rate limit confirm delete',
    summary: '50 tools: projects, pages/folders, objects, diagrams, connections, steps, groups, search, export/backup, assets, plugins, Dommand build/export/validate. Destructive tools need confirm=true; HTTP needs bearer tokens with read < write < admin scopes.',
    steps: ['Stdio is trusted-local; --scope read narrows one agent to read-only.', 'HTTP: set VES_MCP_TOKENS, run --transport http; it refuses to start without tokens.', 'Clients send Authorization: Bearer <token>; insufficient scope errors name the required scope.'],
    example: 'Give a research agent a read token, a builder agent write, keep admin for yourself. Never expose the port raw — TLS at a proxy.',
    table: { head: ['Scope', 'Allows'], rows: [
      ['read', 'guide, list/get, search, export, backup, resources'],
      ['write', 'read + create/update/rename/reorder/ungroup'],
      ['admin', 'write + deletes and restore (still confirm-gated)'],
    ] },
    related: ['mcp-connect'] }),

  /* ---------------- Shortcuts ---------------- */
  a({ id: 'keyboard-shortcuts', category: 'shortcuts', icon: '⌨️', title: 'Keyboard shortcuts — complete table',
    keywords: 'keyboard shortcuts hotkeys keys ctrl cmd shift alt esc space',
    summary: 'Every shortcut in the studio. The command palette (Ctrl+K, then >) runs all of these by name if you forget one.',
    steps: ['Ctrl/Cmd+K — search + commands (> = commands only). ? — open these docs.', 'Ctrl+Z / Ctrl+Shift+Z — undo/redo. Ctrl+G / Ctrl+Shift+G — group/ungroup.', 'P — draw. [ ] — panels. Alt+← — back a page. Esc — close/exit layer by layer.'],
    example: 'In presentation: →/Space next, ← prev, Home/End jump, L toggles the floating 3D logo (+/− resizes it), Esc exit. In Quiz Mode: 1–4 choose, Space flips, Enter checks, Esc exits.',
    table: { head: ['Keys', 'Action'], rows: [
      ['Ctrl/Cmd+K', 'Search + command palette (> = commands only; ↑↓ + Enter)'],
      ['?', 'Open Docs (this tab)'],
      ['/ (in Docs)', 'Focus docs search'],
      ['[ · ] · Ctrl/Cmd+\\', 'Toggle left panel · right panel · both'],
      ['Ctrl/Cmd+Z · Ctrl+Shift+Z / Ctrl+Y', 'Undo · redo'],
      ['Shift/Ctrl/Cmd+click', 'Toggle object in selection'],
      ['Shift+drag (empty canvas)', 'Marquee select'],
      ['Ctrl/Cmd+A', 'Select all visible'],
      ['Ctrl/Cmd+G · Ctrl+Shift+G', 'Group · ungroup'],
      ['Double-click group · Esc', 'Enter group · exit / clear'],
      ['Double-click portal · Alt+←', 'Dive into linked page · back'],
      ['Double-click 🎨 structure', 'Reopen Structure Builder'],
      ['Ctrl/Cmd+D', 'Duplicate selection'],
      ['Ctrl/Cmd+Shift+C / V', 'Copy / paste animation'],
      ['P · Esc', 'Draw mode · exit draw/connect/group/preview'],
      ['Present: ←/→/Space · Home/End · Esc', 'Prev/next · first/last · exit'],
      ['Present: L · + / −', 'Show/hide floating 3D logo · resize it (drag to move, double-click snaps to a corner)'],
      ['Quiz: 1–4 · Space · Enter · Esc', 'Pick a choice · flip flashcard · check typed answer · exit quiz'],
      ['Code Studio: Ctrl/Cmd+Enter · Tab', 'Run script · indent'],
      ['Timeline: Space · ←/→ · Del', 'Play/pause · nudge playhead · delete keyframe'],
      ['Delete / Backspace', 'Delete selection (locked kept)'],
      ['Wheel · Shift+wheel · Ctrl+wheel', 'Zoom to cursor · pan · trackpad pinch zoom'],
      ['Pinch · double-click bg · Alt+double-click', 'Zoom+pan · zoom in · zoom out'],
      ['Long-press (touch)', 'Toggle multi-selection'],
      ['Esc (menu/docs open)', 'Close menu / Docs'],
    ] },
    related: ['command-palette'] }),

  /* ---------------- Troubleshooting ---------------- */
  a({ id: 'faq', category: 'troubleshooting', icon: '🛟', title: 'Troubleshooting & FAQ',
    keywords: 'faq offline backend conflict placeholder reset layout broken help problem',
    summary: 'The common snags and their fixes. Short version: your work is autosaved locally, nothing overwrites silently, and most states have an explicit recovery path.',
    steps: ['“Backend offline” — editing still works local-only; start ./scripts/start.sh and sync resumes + flushes.', 'Conflict banner — the library changed elsewhere; choose Load library version or Keep mine. A snapshot is taken either way.', 'Image placeholder — backend offline or asset deleted; re-upload the same file and references heal (content-derived ids).', 'Panels lost — ⋯ More → Reset panel layout, or press [ and ].', 'Object won’t move/delete — it is locked (🔒 in Layers); unlock it.'],
    example: 'Imported a file and something looks repaired? The import report listed every fix; Ctrl+Z or 🕐 Snapshots roll back.',
    tips: ['SVG upload rejected? Convert to PNG/WebP or reference a hosted SVG by URL.', 'Plugin object shows “plugin not enabled”? Install/enable that plugin; the card stays readable meanwhile.', 'Still stuck? Export project JSON first — it is your portable safety copy.'],
    tryIt: { action: 'reset-layout', label: '▦ Reset panel layout' }, related: ['sync-library', 'backup-snapshots'] }),
];

/* ---------- registry helpers (pure, Node-testable) ---------- */

export function docsArticleById(id: string): DocsArticle | undefined {
  return DOCS_ARTICLES.find((x) => x.id === id);
}

export function docsByCategory(categoryId: string): DocsArticle[] {
  return DOCS_ARTICLES.filter((x) => x.category === categoryId);
}

function articleText(x: DocsArticle): string {
  return [
    x.title, x.keywords, x.summary, x.example,
    ...x.steps, ...(x.tips ?? []), x.code ?? '',
    ...(x.table?.rows.flat() ?? []),
  ].join(' ').toLowerCase();
}

/** Multi-word AND search over title/keywords/body; title hits rank first. */
export function searchDocs(query: string): DocsArticle[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { article: DocsArticle; score: number; index: number }[] = [];
  DOCS_ARTICLES.forEach((article, index) => {
    const text = articleText(article);
    if (!words.every((w) => text.includes(w))) return;
    let score = 0;
    const title = article.title.toLowerCase();
    const keywords = article.keywords.toLowerCase();
    for (const w of words) {
      if (title.includes(w)) score += 10;
      if (keywords.includes(w)) score += 5;
      score += 1;
    }
    scored.push({ article, score, index });
  });
  return scored.sort((p, q) => q.score - p.score || p.index - q.index).map((s) => s.article);
}

/** Previous/next article in registry order (for footer navigation). */
export function docsNeighbors(id: string): { prev?: DocsArticle; next?: DocsArticle } {
  const i = DOCS_ARTICLES.findIndex((x) => x.id === id);
  if (i < 0) return {};
  return { prev: DOCS_ARTICLES[i - 1], next: DOCS_ARTICLES[i + 1] };
}
