# Konva evaluation — should the renderer move to canvas?

**Date:** 2026-12-15 · **Verdict: not yet.** The current DOM/SVG renderer
holds 60 fps pan/zoom/drag up to ~1,000 mixed objects on this machine and
~59 fps at 2,000 after one cheap memoization fix (landed with this
evaluation). Canvas (Konva) would win at much larger shape counts or for
effects we don't have yet, and it would cost us the rich DOM content that
is this product's differentiator (Markdown notes, plugin cards, text
editing, accessibility). Revisit when a trigger below fires; the phased
sketch at the end keeps that migration incremental.

The roadmap originally proposed a hybrid (Konva for freeform objects,
React Flow for diagrams, DOM for rich content). The model was built
renderer-independent for exactly this decision: `StudioObject`/`Page`
carry no rendering assumptions, `ObjectView` isolates per-object
rendering, and connections are one SVG layer. Nothing in saved projects
changes whichever way this goes.

## Measurements (current DOM/SVG renderer)

Method: production build (`vite preview`), Chrome Headless Shell 159 via
playwright-core, viewport 1440×900, projects seeded into localStorage.
Objects are a realistic mix per 10: 4 shapes (rect/circle with labels),
2 text, 2 Markdown notes, 1 container, 1 freehand drawing (24 points),
plus ~0.5 connections/object with some labels, laid out on a grid.
Frame stats from a `requestAnimationFrame` sampler during scripted
interactions (~2.2 s each): space+drag pan, wheel zoom, object drag.
"Pan (fit)" = zoomed out to 26% so nearly everything is on screen, then
panning — the worst case for paint. Load = navigation → object count
rendered + 2 frames. Heap via `performance.memory` (precise-info flag).

### Before memoization (baseline, 2026-12-15)

| Objects | Load | DOM nodes | Heap | Pan fps | Zoom fps | Drag fps | Pan (fit) fps / p95 | Select-all |
|--------:|-----:|----------:|-----:|--------:|---------:|---------:|--------------------:|-----------:|
| 100 | ~0.45 s | 1,534 | 5 MB | 59 | 60 | 60 | — | — |
| 300 | ~0.33 s | 4,374 | 7 MB | 58 | 60 | 60 | — | — |
| 500 | ~0.41 s | 7,214 | 9 MB | 58 | 60 | 60 | 58 / 16.8 ms | 121 ms |
| 1,000 | ~0.60 s | 14,314 | 17 MB | 58 | 60 | 60 | 58 / 16.8 ms | 135 ms |
| 1,000 (4× CPU throttle) | ~1.9 s | 14,314 | 24 MB | — | — | — | **17 / 183 ms** | 448 ms |
| 2,000 | ~1.1 s | 28,524 | 70 MB | — | — | — | **40 / 50 ms** | 1,000 ms |

Why pan is cheap at 100% but degrades zoomed-out/throttled: the world is
one CSS `transform` on a container, so pan/zoom mostly composites. The
real cost was React: `App` re-renders on every view change and **no
component was memoized**, so every pan frame re-rendered every object
(and Markdown notes re-ran the Markdown renderer), plus connection
endpoint lookup was `objects.find` per connection — O(objects ×
connections) per frame.

### After memoization (landed with this doc)

Fixes: `ObjectView` wrapped in `React.memo` with stable handler
identities (latest-closure ref pattern in `App`), and a memoized
`objectsById` map for connection endpoints. No behavior change;
drag/portal/presentation regression-tested in the browser.

| Objects | Load | Heap | Pan (fit) fps / p95 / jank>33 ms | Select-all |
|--------:|-----:|-----:|----------------------------------:|-----------:|
| 500 | ~0.58 s | 9 MB | 58 / 16.8 ms / 3% | 99 ms |
| 1,000 | ~0.51 s | 30 MB | 60 / 16.8 ms / 1% | 120 ms |
| 1,000 (4× CPU throttle) | ~2.0 s | 34 MB | **28 / 83 ms / 30%** | 411 ms |
| 2,000 | ~1.1 s | 29 MB | **59 / 16.7 ms / 2%** | **243 ms** |

Pan/zoom/drag at 100% remain 58–60 fps at every size up to 1,000
(p95 frame 16.8 ms, jank ≤4%).

Caveats: headless shell on a shared-CPU VM — absolute numbers are
indicative, not a lab benchmark; a real GPU browser will composite
better, a low-end laptop worse (the 4× throttle row approximates that).
Heap readings vary run to run (GC timing). Synthetic grid ≠ a real
explanation page, but the mix (notes/drawings/labels) is deliberately
heavier per object than typical shapes-only diagrams. Single run per
cell after warm-up; treat ±10% as noise. Load times include the whole
app bundle parse, not just object rendering.

Remaining DOM costs, in order: (1) the rest of the App tree re-renders
per pan frame — sidebar, layers panel (one row per object!), steps,
inspector; (2) compositing/painting 14–28k DOM nodes when zoomed out;
(3) select-all / marquee state updates touching every object. All three
have DOM-side fixes cheaper than a renderer swap (below).

### After viewport culling + layers virtualization (landed 2026-12-15)

Steps 2–3 of the recommendation below, implemented: pages over 150
objects mount only objects intersecting the visible world rect + 35%
margin (plus a keep-set: selection, active drag/resize, connect source,
animation playback, search highlight; connections mount when an endpoint
is mounted or their curve bbox crosses the viewport; presentation mode
culls the same way, keeping animated entering objects). The layers panel
is memoized and windowed above 100 rows (19 rows mounted at any list
size; drag-reorder with edge auto-scroll preserved). Same method/mix as
above; "at 100%" = initial camera, "fit" = zoomed to 26%.

| Objects | Load before → after | DOM nodes @100% before → after | Mounted objects @100% | Pan @100% fps before → after | Pan (fit) fps before → after |
|--------:|--------------------:|-------------------------------:|----------------------:|-----------------------------:|------------------------------:|
| 1,000 | 0.71 s → 0.59 s | 14,314 → **515** | 42 | 59 → 57 | 60 → 57 |
| 2,000 | 0.97 s → 0.61 s | 28,514 → **515** | 42 | 58 → 59 | 58 → 57 |
| 1,000 (4× CPU throttle) | 1.95 s → **1.28 s** | 14,314 → **515** | 42 | **29 → 60** | **26 → 55** |

DOM size is now capped by the screen, not the project: identical 515
nodes at 1,000 and 2,000 objects (42 mounted objects, 19 layer rows, 23
connections). The weak-CPU case is transformed — throttled pan at 100%
goes from 29 fps (p95 83 ms) to 60 fps (p95 16.8 ms). Honest tradeoffs:
unthrottled pan (fit) dips 58–60 → 57 fps with p95 up to ~33 ms from
mount/unmount churn while panning zoomed-out (still smooth; the margin
keeps it bounded), and select-all costs more (118 → 235 ms at 1,000)
because the whole selection is kept mounted by design — deselecting
restores culling immediately. Small pages (≤150 objects) skip culling
and ≤100-row layer lists render in full: zero behavior change at
explanation scale.

## Options compared

### Stay DOM/SVG (current)
- **Rich content is free:** Markdown notes with live checkboxes, plugin
  cards, portal pills, code badges, text wrapping/ellipsis, images —
  all real DOM. In canvas each becomes custom text layout or an HTML
  overlay you must sync with pan/zoom (the classic canvas-editor tax).
- **Accessibility & text:** selectable text, screen-reader structure,
  native focus, find-in-page. Canvas gives pixels; a11y must be rebuilt
  as a parallel DOM.
- **Export:** page SVG export already serializes the same model;
  DOM makes WYSIWYG checks easy.
- **Costs:** per-object DOM nodes (~14 nodes/object here incl. layers
  row), React render discipline required, paint cost when zoomed out
  over thousands of objects, no cheap per-pixel effects (blur, blend,
  particle trails), text measurement is the browser's (a feature until
  you need deterministic layout).

### Konva + react-konva
- **Wins:** thousands of shapes/drawings on one canvas, hit detection,
  transformers, filters/effects, drag performance independent of DOM
  size; mature, React bindings exist (react-konva 19.x). Bundle:
  konva 10.x is ~2.0 MB unpacked (roughly 300 kB min / ~90–100 kB gzip
  by typical reports — verify at adoption), react-konva ~100 kB unpacked.
- **Costs here:** notes/plugin cards/text editing become HTML overlays
  positioned over canvas (doable — that's the roadmap's hybrid — but
  every overlay must track camera, selection, animation, presentation
  reveals); Markdown checkbox toggling, portal pills, code badges all
  re-implemented as canvas drawing or overlays; accessibility rebuilt;
  SVG export stays model-driven (fine); two rendering systems to keep
  pixel-consistent (editor canvas vs presentation vs export).
- **Migration risk:** medium-high. Interaction layer (drag, marquee,
  resize, group enter, double-tap, connect mode, draw tool) is
  currently DOM-event based and battle-tested; Konva re-implements all
  of it. The model/API/plugin/code layers are untouched, which bounds
  the blast radius to `ObjectView` + canvas + connections.

### React Flow (@xyflow/react)
- **Wins:** node-diagram UX out of the box (handles, edges, minimap,
  selection) — but it is itself DOM/SVG under the hood, so it does not
  solve the many-objects paint problem; it solves diagram ergonomics we
  mostly already built (connections, labels, marquee, grouping).
- **Costs:** adopting its node/edge model as a second source of truth
  alongside pages/groups/steps/portals; freeform objects (drawings,
  containers, notes as spatial content) fight its graph assumptions.
  ~1.3 MB unpacked. **Not recommended** for this product shape; our
  diagrams are spatial explanations, not pure node graphs.

## Recommendation

**Stay DOM/SVG now; spend the next performance effort on DOM fixes, in
this order:**

1. ✅ Memoize `ObjectView` + stable handlers + O(1) connection lookup
   (done, numbers above).
2. ✅ Memoize/virtualize the layers panel (done 2026-12-15; sidebar/
   steps/inspector memoization still open, lower value now).
3. ✅ Viewport culling (done 2026-12-15, numbers above). DOM nodes are
   capped by screen, not project size.
4. Only then re-measure; if a real project still janks, go hybrid.
   Next DOM levers if needed: memoize sidebar/steps/inspector, reduce
   mount churn when panning zoomed-out (larger margin / hysteresis).

**Trigger conditions to start the Konva hybrid** (any one):
- Typical user projects exceed ~1,500–2,000 objects on a page *and*
  culling (step 3) doesn't restore 60 fps pan on mid hardware.
- A feature needs canvas-native rendering: freehand ink at scale
  (thousands of strokes), image filters/blend modes, particle/ambient
  effects, or pixel-level animation of many objects at once.
- Presentation mode needs effects DOM can't composite smoothly
  (full-screen transitions over dense pages).

**Phased migration sketch (when triggered):**
1. Introduce a `Renderer` seam: `ObjectView` splits into
   `DomObjectView` (notes, plugin cards, text, containers, images) and
   a Konva layer beneath for shapes + drawings + connections.
2. Camera becomes shared state consumed by both layers (CSS transform
   for DOM, stage transform for Konva) — one source of truth.
3. Port interactions shape-first (drag/resize/select on Konva),
   keeping DOM objects' existing handlers; unify selection model.
4. Presentation reuses the same two layers read-only; SVG/PNG export
   stays model-serialized (already renderer-independent).
5. Delete the SVG connections layer once Konva owns edges; keep DOM
   overlay only for rich content. Each phase ships independently and
   is reversible until phase 5.

## Bottom line

At explanation scale (tens to a few hundred objects — the product's
center of gravity) DOM is not the bottleneck and buys the features
that make the studio distinctive. The measured cliff is ~2,000 objects
unthrottled / ~1,000 on weak CPUs, and memoization already moved it.
Konva remains the right *eventual* answer for the shapes/drawings
layer — behind the seam that already exists — when a trigger fires,
not before.
