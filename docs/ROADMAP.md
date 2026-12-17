# Visual Explanation Studio
## Project Vision, Architecture & Development Roadmap

> **Status:** Initial project concept  
> **Initial deployment:** Local-first application  
> **Initial database:** SQLite  
> **Future option:** PostgreSQL may be considered if the project evolves into a hosted, multi-user platform.

---

## 1. Project Vision

Visual Explanation Studio is a programmable visual workspace for creating beautiful, structured, and interactive explanations.

It is not simply a whiteboard or a presentation editor. The idea is to give users a flexible workspace where they can create objects, organize them into nested spaces, connect them, animate them, and extend their behavior with code.

The application should also be designed to work with AI Agents. An agent should be able to understand a project's structure and, through documented APIs and permissions, create or modify its content.

**Core principle: Everything is an Object.**

Everything inside a project is represented as an object with its own properties, structure, and possibly behavior.

### Examples of what users could create

- A visual explanation of a scientific or technical topic.
- A pyramid made of editable blocks.
- A large workspace containing nested pages and sub-workspaces.
- A diagram with connected objects and relationships.
- An animated explanation with interactive elements.
- A custom object powered by JavaScript.
- A project that an AI Agent can inspect and modify through the application's APIs.

---

## 2. Core Principles

1. **Object-based:** Every element is represented by an object with a defined type and properties.
2. **Nested Workspaces:** Workspaces can contain pages, containers, and other workspaces.
3. **Visual-first:** Users build explanations visually while retaining support for text, code, and interactive content.
4. **Programmable:** JavaScript can be used to define custom behavior.
5. **Extensible:** Developers can create custom extensions and plugins.
6. **Agent-friendly:** The application exposes documented interfaces that allow compatible AI Agents to understand and manipulate projects.
7. **Local-first:** The initial application runs locally and stores project data on the user's device.
8. **Structured Projects:** Each project follows an organized, versioned format that can be exported and backed up.

---

## 3. Main Systems & Capabilities

### 3.1 Workspace Engine

The workspace is the main environment in which users create and organize content.

Planned capabilities:

- A large, navigable workspace with pan and zoom.
- Free placement and arrangement of objects.
- Nested pages and workspaces.
- Navigation between spaces while preserving their individual states.
- Layers, selection, and grouping.
- Undo and redo.
- A scalable foundation for large projects.

### 3.2 Object System

A unified system for defining and managing all objects in a project.

A basic object may contain:

- `id`: A unique identifier.
- `type`: The object's type.
- `position`: Its position in the workspace.
- `size`: Its dimensions.
- `properties`: Object-specific properties.
- `children`: Nested objects, when applicable.
- `connections`: Relationships with other objects.
- `events`: Events the object can respond to.
- `animations`: Animations associated with the object.

Possible object types:

- Text
- Image
- Shape
- Drawing
- Container
- Diagram Node
- Code Block
- Note
- Custom Component

> This is an initial conceptual model, not a finalized schema. The detailed object structure will be designed during the Core development phase.

### 3.3 Visual Elements & Drawing

- Ready-made geometric shapes.
- Freehand drawing.
- Image and media insertion.
- Editable colors, borders, backgrounds, and dimensions.
- Object grouping and ordering.
- Composite structures such as pyramids and blocks.

### 3.4 Connections & Diagrams

- Connections between objects.
- Arrows and relationship lines.
- Flowcharts and node diagrams.
- Hierarchical and branching structures.
- Custom diagram nodes.

### 3.5 Animation & Interaction

- Object animations.
- Transitions between states.
- A timeline for controlling animations.
- Keyframes.
- Event-driven animations.
- Interactive playback.
- A possible Story or Presentation Mode.

### 3.6 Notes & Knowledge

- Notes inside projects.
- Organized knowledge across pages and nested spaces.
- Links between notes and related objects.
- Search across project content.
- Markdown support for notes and text-based content.

### 3.7 Code Studio

A dedicated area for writing JavaScript and connecting custom logic to the project.

Planned capabilities:

- A built-in JavaScript editor.
- Code associated with a specific object or the entire project.
- Access to selected application APIs.
- The ability to send code or project context to a chatbot or AI Agent.
- Clear execution results and error reporting.

### 3.8 Extensions & Plugins

The application should eventually support custom extensions written in JavaScript.

An extension may be able to:

- Register new object types.
- Add tools to the application interface.
- Define custom behavior and interactions.
- Access project data through authorized APIs.
- Render custom interfaces or visual components.

**Security requirement:** Untrusted plugin code must not execute directly inside the application's main context. Plugins should run in an isolated environment with explicit permissions and a controlled API.

### 3.9 Agent Integration

The application should provide a clear integration layer for AI Agents.

Depending on granted permissions, an agent should be able to:

- Read project information.
- Understand pages, objects, and relationships.
- Search project content.
- Create new objects.
- Modify object properties.
- Add notes and other content.
- Perform supported operations through a Project API.

The project will include an **Agent Specification**, initially documented in an `AGENT.md` file. Users should be able to provide this file to a compatible AI Agent so it can understand the project's structure and interaction rules.

Not every AI tool will automatically support every capability. Integrations will rely on documented APIs and adapters. MCP and OpenAPI can be considered as the integration layer matures.

---

## 4. Proposed Technology Stack

These are initial technology choices. They may be adjusted after building prototypes and testing performance.

| Area | Proposed Technology | Purpose |
|---|---|---|
| Frontend | React + TypeScript | Application UI and component architecture |
| Build Tool | Vite | Development and production builds |
| Styling | Tailwind CSS | UI styling |
| 2D Canvas | Konva + React-Konva | Freeform workspace and 2D objects |
| Diagrams | React Flow | Node-based diagrams and connections |
| Vector Graphics | SVG | Vector shapes, lines, and connectors |
| Rich Content | DOM / React | Text, editors, and interactive components |
| Animation | GSAP | Animation runtime and timeline logic |
| Code Editor | CodeMirror 6 | Embedded JavaScript editor |
| Backend | Python + FastAPI | Local services and project APIs |
| Database | SQLite | Local structured data |
| Browser Storage | IndexedDB, if needed | Browser-side local data and caching |
| Validation | Zod + JSON Schema | Data validation and schema definitions |
| Agent APIs | REST / OpenAPI, with MCP later | AI Agent integration |
| Plugin Isolation | Sandboxed iframe / Web Worker, depending on plugin type | Isolated plugin execution |

### 4.1 Rendering Strategy

The application should not force every type of content into a single Canvas implementation.

Instead, it should use a hybrid rendering architecture:

- **Konva Canvas:** Freeform objects that need dragging, selection, and canvas-style interaction.
- **React Flow:** Diagrams and connected nodes.
- **DOM / React:** Rich text, editors, and interactive components.
- **SVG:** Vector graphics, connectors, and suitable shapes.

This approach provides more flexibility than relying on one rendering technology for the entire application.

### 4.2 Database Strategy

- Use **SQLite** for the initial local version.
- Use JSON files to store project structure and page content where appropriate.
- Use SQLite for data that benefits from structured queries, such as metadata, indexing, and application settings.
- PostgreSQL is not required for the initial architecture.
- Consider PostgreSQL later only if the application evolves into a hosted, multi-user platform or requires centralized services.

### 4.3 Plugin Security

- Plugins must not receive unrestricted access to application data or local files.
- Each plugin should receive only the permissions it needs.
- Plugins should communicate with the Core through a controlled Plugin API.
- Plugin inputs and outputs should be validated.
- Start development with trusted plugins, then implement isolation and permission controls before supporting third-party plugins.

---

## 5. Project Structure & Storage Format

Each project should have an organized directory. The following is a preliminary example:

```text
My-Explanation/
├── project.json
├── pages/
│   ├── introduction.json
│   ├── databases.json
│   └── indexing.json
├── assets/
│   ├── images/
│   └── media/
├── plugins/
├── notes/
└── animations/
```

### File Responsibilities

- `project.json`: Project metadata, settings, and format version.
- `pages/`: Page definitions and their objects.
- `assets/`: Images, media, and attached files.
- `plugins/`: Project-specific plugins, when applicable.
- `notes/`: Notes and standalone text content.
- `animations/`: Animation and timeline data, when needed.

### Storage Rules

- Use stable identifiers for objects and pages.
- Do not embed image binaries directly in JSON; store file references or paths instead.
- Version the project format.
- Validate project files when opening a project.
- Support import, export, and backup.
- Keep the internal project model independent from the rendering implementation.

---

## 6. High-Level Architecture

```text
Frontend (React + TypeScript)
│
├── Workspace UI
│   ├── Sidebar
│   ├── Toolbar
│   ├── Panels
│   └── Navigation
│
├── Rendering Layer
│   ├── Konva Renderer
│   ├── React Flow Renderer
│   ├── DOM Renderer
│   └── SVG Renderer
│
└── Core System
    ├── Object Engine
    ├── Workspace Engine
    ├── Project Manager
    ├── State Manager
    ├── Event System
    ├── History / Undo-Redo
    └── Plugin API
          │
          ├── Plugin Runtime
          └── Agent API
                 │
                 ▼
          Local Backend (FastAPI)
                 │
                 ├── Project Services
                 ├── File Services
                 ├── Agent Integration
                 └── SQLite
```

This is a conceptual architecture, not a finalized codebase or folder structure.

---

# 7. Development Roadmap

The main strategy is to build a small, reliable foundation and expand it gradually. Agent integrations and third-party plugins should not be the first priority; they depend on a stable Core and Project Model.

## Phase 0 — Product Definition & Technical Prototype

**Goal:** Clarify the product and validate the main technologies before building the full system.

Tasks:

- Define the main concepts: Project, Workspace, Page, and Object.
- Sketch an initial UI layout.
- Build a small Konva workspace prototype.
- Build a small React Flow diagram prototype.
- Test saving and loading a collection of objects.
- Test combining Canvas and DOM content.
- Define a preliminary project file format.

**Deliverable:** A small prototype that validates the proposed technical direction.

## Phase 1 — Foundation & Project Core

**Goal:** Build the foundation that all future features will depend on.

Tasks:

- Initialize the application with React, TypeScript, and Vite.
- Configure Tailwind CSS.
- Design the first version of the Object Model.
- Implement the Project Manager.
- Add state management.
- Implement a basic Event System.
- Support selection and basic object operations.
- Add initial Undo / Redo support.
- Define a versioned Project Format.
- Set up FastAPI and SQLite for essential local services.

**Deliverable:** An application that can create a project, save basic objects, and load them again.

## Phase 2 — Workspace Engine

**Goal:** Build the main workspace environment.

Tasks:

- Infinite Canvas.
- Pan and Zoom.
- Object creation, movement, and selection.
- Grouping and Layers.
- Containers.
- Nested Pages and Workspaces.
- Navigation between pages and spaces.
- Workspace state persistence.
- Performance improvements for larger object collections.

**Deliverable:** A functional workspace where users can create and organize content.

**Status:** Implemented — infinite canvas, pan/zoom, objects, grouping +
layers, containers, **nested pages/workspaces** (page tree via
`parentPageId`, portal containers, breadcrumbs + Back history, per-page
session cameras, depth-first presentation), persistence (local-first +
backend library), undo/redo. Performance: measured 2026-12-15 (see
`docs/KONVA-EVALUATION.md`) — DOM/SVG renderer with ObjectView
memoization, viewport culling (>150-object pages), and layers-panel
virtualization (>100 rows); DOM nodes capped by screen size (515 at
1,000–2,000 objects, 60 fps throttled pan at 100%). Konva hybrid
deferred until a documented trigger fires. Page design (2026-12-15):
designed page backgrounds (color/pattern/gradient, editor + presentation
+ SVG/PNG export) and sidebar page folders (`project.pageGroups`,
organizational only, orthogonal to nesting — presentation order stays
depth-first). Usability (2026-12-15): left/right panels hide/show
(`[`/`]`/Ctrl+\, edge tabs), drag-header dock-left/right or float as
overlay windows, width resize, persisted layout + reset; tablet
(≤1024px) overlay drawers, coarse-pointer targets, horizontally
scrolling toolbar, one-finger pan, touch drag/resize/tap/double-tap,
long-press multi-select toggle, stylus-pressure draw width (mean);
wheel zoom-to-cursor, Shift+wheel pan, Ctrl+wheel trackpad pinch,
two-finger pinch zoom+pan, double-click/Alt+double-click zoom steps,
Fit/100%; Ctrl/Cmd+K command palette (`>` prefix, fuzzy ranking,
recents, disabled reasons, toolbar ⌘ button) over the existing search.
Remaining: drag-to-reparent in the page tree and drag-to-file pages
into folders (menus/buttons today).

## Phase 3 — Basic Objects & Content Tools

**Goal:** Provide the essential tools for creating visual explanations.

Tasks:

- Text Objects.
- Image Objects.
- Basic Shapes.
- Freehand Drawing.
- Containers and Blocks.
- Shape, size, color, and border properties.
- Notes.
- Markdown support for notes.
- Image and attachment management.
- Improved selection and editing experience.

**Deliverable:** Users can create basic visual explanations using text, images, shapes, and drawings.

**Status:** Implemented. Text/shape/container/note (Markdown subset)/
drawing objects, and image + asset management: drag-drop/paste/picker
upload to a backend asset library (content-addressed files + SQLite
metadata, sha256 dedupe, PNG/JPEG/GIF/WebP with magic-byte sniffing;
SVG uploads rejected as scriptable XML), `asset:<id>` references in
project JSON, 🖼 Assets manager (thumbnails, reference counts, insert/
copy/delete), inspector replace + alt text, graceful placeholder when
an asset is missing/offline. See README “Images & assets”. Note
(document) pages (2026-12-15): full-page Markdown (`kind: "document"`)
with editor/preview split, presentation slide, search indexing, and
.md export — knowledge pages beside canvas pages, nestable/fileable
like any page. See README “Page design”.

## Phase 4 — Connections & Advanced Structures

**Goal:** Allow objects to represent more complex ideas and relationships.

Tasks:

- Connections between objects.
- Arrows and Connectors.
- Nodes and Edges.
- Flowcharts.
- Hierarchical Structures.
- Composite structures such as Pyramids and Blocks.
- Custom Node Types.
- Reusable Components.

**Deliverable:** Users can build connected diagrams and structured visual systems.

**Status:** Implemented. Connections/arrows ✓; composite structures ✓
via 🎨 Customization Structure Builder (2026-12-16): 13 diagram-in-one-
object structures (cycle, flow, pyramid, radial tree, nested layers,
comparison, toggles, timeline, funnel, matrix, kanban, venn, staircase)
built in a movable window, reusable library, interactive toggles in
presentation, validated in frontend/code/plugins/backend/MCP. Custom
node types ✓ via plugins. Reusable components: saved-structure library
(per-browser) ✓; project-level components still future.

## Phase 5 — Animation & Interactive Explanation

**Goal:** Turn static explanations into animated and interactive experiences.

Tasks:

- Integrate GSAP. *(Deliberately not: a small rAF sampler behind the same
  model — see README. GSAP can still slot in later.)*
- Define animation properties. ✓ (presets + keyframes)
- Build a Timeline. ✓ (🎬 multi-object Timeline drawer: shared absolute
  playhead, grouped/collapsible rows, stagger/align choreography,
  📈 curve/graph editor with time+value point dragging)
- Support Keyframes. ✓ (opacity/x/y/scale/rotation tracks, per-segment
  easing, preset→keyframe conversion)
- Add Transitions. *(Camera tweening between steps ✓; object transitions
  are keyframes.)*
- Support event-driven animations. ✓ (⚡ click/hover/step-enter/after-delay
  animation triggers on self or same-page targets, plus click/present-step
  script triggers; click precedence code > portal > trigger > advance)
- Implement playback controls. ✓ (editor preview, timeline transport,
  presentation controls)
- Create an initial Story / Presentation Mode. ✓

**Deliverable:** Users can create explanations with motion and interaction.

**Status:** Implemented (2026-12-15). Presets + multi-object keyframe
timeline with curve editor +
event-triggered animations + story/presentation mode on a dependency-light
rAF runtime; keyframes override presets, static `rotation` composes
underneath, triggered overrides release back to ambient motion. See README
“Animation & presentation / story mode”.

## Phase 6 — Code Studio

**Goal:** Allow users to add custom logic and behavior.

Tasks:

- Integrate CodeMirror 6.
- Build the JavaScript editor.
- Connect code to project objects.
- Design a limited API for interacting with objects.
- Display execution results and errors.
- Run code in an isolated environment.
- Define execution limits and permissions.

**Deliverable:** Users can write JavaScript to add custom behavior to their projects.

**Status:** Implemented (studio API v1 + CodeMirror 6, 2026-12-15). The
editor is lazy-loaded as its own chunk (main bundle +~2 kB) with a
textarea fallback; Markdown notes and the plugin source viewer reuse it. Scripts run only in a sandboxed iframe (`allow-scripts`, no
`allow-same-origin`, CSP-locked srcdoc, postMessage-only, validated/capped
host mutations, 2s timeout). See README “Code Studio” and `AGENT.md`.

## Phase 7 — Plugin System

**Goal:** Make the application extensible.

Tasks:

- Define a Plugin Manifest.
- Design the Plugin API.
- Define plugin permissions.
- Build an isolated Plugin Runtime.
- Support Custom Objects.
- Support Custom Tools.
- Support custom plugin interfaces.
- Add plugin installation and disabling.
- Validate plugin compatibility with application versions.

**Deliverable:** An initial plugin system that developers can extend safely.

**Status:** Implemented (plugin API v1). Single-file `.vesplugin.json`
manifests with strict validation and explicit install approval; stateless
sandboxed execution (fresh opaque-origin iframe per registration/tool run,
no persistent frames); per-method permission gating over the Code Studio
`studio` API plus host-held `plugin.storage`; custom tools and host-rendered
custom object types (`type: 'plugin'`, graceful labeled cards when the
plugin is absent); enable/disable/uninstall; seven built-in examples.
Deliberately not yet: custom plugin interfaces beyond host-rendered cards,
backend/marketplace plugin storage (plugins are per-browser localStorage),
signing. See README “Plugins” and `AGENT.md`.

## Phase 8 — Agent Integration

**Goal:** Make projects understandable and manageable through compatible AI Agents.

Tasks:

- Design a readable and writable Project API.
- Support searching within projects.
- Expose clear context about pages, objects, and relationships.
- Define which operations agents are allowed to perform.
- Add permissions and confirmation for sensitive operations.
- Create `AGENT.md` or a complete Agent Specification.
- Provide OpenAPI documentation.
- Evaluate an MCP Server.
- Test integration with multiple AI Agents.

**Deliverable:** An AI Agent can understand a project and perform supported operations through documented interfaces.

**Status:** Implemented. `AGENT.md` agent specification; REST/OpenAPI
backend (`/docs`); library search; and an MCP server
(`backend/mcp_server.py`, official `mcp` SDK) with 37 tools —
projects, nested pages, objects, atomic batch/diagram creation (temp-id
connections, story steps, and groups in one call), story-step and group
management, search, export, backup/restore, and asset tools
(`list_assets`/`upload_asset`/`delete_asset`) — plus `studio://guide` /
`studio://projects` resources. Sensitive operations are confirm-gated
(`confirm=true`), writes reuse the app's validation rules, and
project/plugin code is never executed server-side. The MCP server and
HTTP API share one SQLite library via `backend/app/store.py`.
Transports: stdio (trusted local, optional `--scope` session narrowing)
and streamable HTTP (`/mcp`, bearer tokens with hierarchical
read/write/admin scopes, refuses unauthenticated startup except explicit
loopback opt-in, per-token rate limiting, restrictive CORS). The REST
backend itself remains unauthenticated local-first. Deliberately not
yet: OAuth/hosted multi-user auth, and testing against multiple
third-party agents beyond the SDK client + raw JSON-RPC protocol tests
in `backend/tests/`. See README “Agent MCP server” and `AGENT.md`.

## Phase 9 — Import, Export & Reliability

**Goal:** Prepare the application for serious everyday use.

Tasks:

- Project Import and Export.
- Backup and Restore.
- Project file integrity validation.
- Migrations between older Project Format versions.
- Search and indexing improvements.
- Missing-file handling.
- Performance and memory optimization.
- Core and Project Format tests.
- Documentation for plugin development and integrations.

**Deliverable:** A more reliable local application with portable projects and backup support.

**Status:** Largely implemented. Validated import with repair report,
project JSON + page SVG/PNG export (images embedded as data URIs when
fetchable, labeled placeholders otherwise), library backup bundles
including base64 asset bytes with id-preserving/remapping restore,
rotating local snapshots, in-project + library search, viewport
culling/layers virtualization. Remaining: format-version migrations
(still v1) and FTS indexing if library scale demands it.

---

## 8. Features Deferred Beyond the Initial Versions

To prevent early scope expansion, the following features are intentionally postponed:

- PostgreSQL.
- Cloud Hosting.
- Multi-user Collaboration.
- Real-time Synchronization.
- A public Plugin Marketplace.
- User accounts and authentication.
- A 3D Workspace.
- Cross-device synchronization.
- Advanced Agent Automation.

These can be reconsidered after the Core architecture has been validated.

---

## 9. Future Technical Options

These technologies and capabilities are worth evaluating later, but they are not requirements for the first version:

- **Yjs:** Real-time collaboration and synchronization, if needed.
- **PostgreSQL:** A hosted, multi-user backend, if the product needs one.
- **MCP:** Integration with compatible AI Agents.
- **Advanced Plugin SDK:** Better tools for developing and distributing plugins.
- **3D Rendering:** Three-dimensional objects or workspaces, if the product direction requires them.
- **Desktop Wrapper:** A desktop version may be evaluated later. The initial direction is a local web application.

---

## 10. Minimum Viable Product (MVP)

The first usable version should not be considered complete just because the interface looks good. It must support a complete basic workflow.

The MVP should allow users to:

1. Create a new project.
2. Open a workspace.
3. Add Text, Shapes, and Images.
4. Move objects and edit their properties.
5. Create multiple pages.
6. Connect two objects.
7. Save a project locally and reopen it without losing data.
8. Undo and redo basic operations.

Once these capabilities work reliably, development can move on to animations, Code Studio, plugins, and Agent integrations.

---

## 11. Open Questions & Decisions

- The final project name has not been decided.
- The UI layout and interaction model need further design and testing.
- The Object Model needs detailed design before it can be finalized.
- Konva and React Flow should be tested together in a prototype.
- The local project-opening and folder-management workflow needs an implementation decision.
- The responsibilities of FastAPI versus the frontend need to be defined.
- The final `AGENT.md` format should be written after the Project API becomes stable.

---

## 12. Development Guideline

**Build a small, stable Core first. Add capabilities one at a time.**

Do not start by collecting dozens of tools before establishing:

- A clear Object Model.
- A stable and extensible Project Format.
- A reliable Workspace Engine.
- A dependable save-and-load workflow.

This foundation will help prevent the project from becoming a collection of disconnected features.


## Dommand, file import & AGENTS.md (landed)

Dommand command language (build by commands, command.txt round-trip export), PDF/HTML import, downloadable AGENTS.md for external AIs, and MCP Dommand tools (50 tools total) have landed. See README section “⌨️ Dommand, PDF/HTML import & AGENTS.md for any AI”.
