# Visual Explanation Studio

A programmable, local-first visual workspace for creating beautiful, structured,
interactive explanations. Not just a whiteboard: users create **objects**,
organize them into pages and containers, connect them, and — in later phases —
animate them, extend them with code, and let AI agents inspect and modify
projects through documented APIs.

**Core principle: everything is an object.**

Full vision and phased roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md).
Agent specification: [`AGENT.md`](AGENT.md).

## Status: Phase 0/1 MVP foundation

This codebase is the small, stable core the roadmap asks for first: a working
workspace, a versioned project format, local persistence, undo/redo, and a
FastAPI + SQLite backend skeleton with agent-friendly endpoints.

### MVP criteria (roadmap §10) — where each lives

| # | MVP capability | Implementation |
|---|---|---|
| 1 | Create a new project | Toolbar → **New**; backend `POST /projects` |
| 2 | Open a workspace | Pan/zoom canvas with dotted grid (`src/App.tsx`) |
| 3 | Add Text, Shapes, Images | Left palette: Text, Block, Circle, Note, Image (by URL), Container |
| 4 | Move objects, edit properties | Drag, corner-handle resize, right inspector (text, fill, color, font size, x/y, w/h, layer order, duplicate, delete) |
| 5 | Multiple pages | Sidebar page list: add / rename / delete / switch |
| 6 | Connect two objects | Inspector → **Connect**, click target; SVG arrows with labels follow objects |
| 7 | Save locally, reopen without data loss | localStorage autosave + **Save**; Export/Import project JSON; backend SQLite storage |
| 8 | Undo / redo | Toolbar + Ctrl/Cmd+Z, Ctrl+Shift+Z / Ctrl+Y (history in `src/core/store.ts`) |

First open loads a sample project, *How the Internet Works*, across two pages
(a connected diagram + a pyramid of blocks) so the studio is alive immediately.

## Architecture

```text
src/
  core/
    types.ts     Object model: Project / Page / StudioObject / Connection
    project.ts   Create, sample, serialize, validate-lite, import/export
    store.ts     State + undo/redo history + localStorage autosave
  components/
    Sidebar.tsx    Project name, pages, object palette
    Inspector.tsx  Selected-object properties + connections
    ObjectView.tsx DOM renderer for one object (isolated rendering layer)
  App.tsx        Workspace: pan/zoom canvas, drag/resize, connections, toolbar
backend/
  app/main.py    FastAPI + SQLite (stdlib sqlite3), agent-friendly endpoints
docs/ROADMAP.md  Vision, architecture, phased roadmap
AGENT.md         How AI agents should read/modify projects safely
```

The object model is independent of rendering. Phase 0 validates the core with
an SVG/DOM hybrid (DOM objects + SVG connectors), so dependencies stay minimal
— **no Konva or React Flow yet**. When freeform canvas performance or
node-diagram features demand it, those renderers slot in behind
`ObjectView`/the connections layer without changing saved projects. Styling is
hand-written CSS (dark studio theme) rather than Tailwind for the same reason:
light install, obvious design tokens; Tailwind remains an option in Phase 1+.

## Run it

Frontend:

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm run typecheck
```

Backend (optional for the MVP UI, which is local-first in the browser):

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000   # docs at /docs
```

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

Object types in the MVP: `text`, `shape` (`rect`/`circle`), `note`, `image`,
`container`. The model already carries `children` (nesting) and `connections`
so later phases extend rather than break the format. See `AGENT.md` for the
full schema and safe-modification rules.

## Roadmap summary

0. **Prototype** — validate concepts/rendering (this MVP's SVG/DOM hybrid).
1. **Foundation & Project Core** — object model, format, state, history, FastAPI/SQLite. ← *this codebase*
2. Workspace engine — grouping, layers panel, nested pages/workspaces, performance.
3. Basic objects & content — drawing, markdown notes, asset management.
4. Connections & advanced structures — flowcharts, composite structures, custom nodes.
5. Animation & interactive explanation — GSAP timeline, story mode.
6. Code Studio — sandboxed JavaScript per object/project.
7. Plugin system — manifest, permissions, isolated runtime.
8. Agent integration — permissions, OpenAPI, MCP evaluation.
9. Import/export & reliability — migrations, backups, tests.

## Intentionally deferred

Konva/React Flow renderers, Tailwind, GSAP animation, CodeMirror, plugins,
authentication, cloud/multi-user/PostgreSQL, real-time sync, 3D, and a plugin
marketplace. Each waits until the core it depends on is stable — per the
roadmap's guideline: *build a small, stable core first; add capabilities one
at a time.*
