#!/usr/bin/env python3
"""MCP server for Visual Explanation Studio (Phase 8 — Agent Integration).

Lets an AI agent (Claude Desktop, Muse, any MCP client) work with the
studio library over the Model Context Protocol, stdio transport:

    python backend/mcp_server.py            # speaks MCP on stdin/stdout
    VES_DB_PATH=/path/to/studio.db python backend/mcp_server.py

It shares the exact SQLite library and domain logic with the FastAPI
backend (``app.store`` + ``app.objects``), so projects an agent creates
here appear in the web app's library and vice versa. If a project is open
in the UI while an agent edits it, the app shows its usual conflict banner
rather than silently overwriting either side.

Safety model:
- **Local only.** Stdio transport, no network listener. Whoever can launch
  this process has full library access — the same trust boundary as the
  local backend today. Authentication is future hosted/multi-user work.
- **Destructive tools are confirm-gated.** delete_project / delete_page /
  delete_object / delete_connection / restore_backup do nothing unless
  called with ``confirm=true``; without it they explain what would happen.
- **Validated writes.** Object creation/update mirrors the app's own
  mutation rules (types, caps, colors, image-src, locked objects, portal
  rules); invalid calls fail with an actionable message and change nothing.
  Batch/diagram creation validates everything before applying anything.
- **Code is data.** Project/object scripts and plugin code are never
  executed by this server; they only run in the app's sandbox at the
  user's request.

Install: ``pip install -r backend/requirements-mcp.txt`` (official ``mcp``
SDK). See README.md / AGENT.md for client configuration examples.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Annotated, Any, Callable

# Allow `python backend/mcp_server.py` from the repo root as well as
# `python mcp_server.py` inside backend/.
sys.path.insert(0, str(Path(__file__).resolve().parent))

from pydantic import Field  # noqa: E402  (bundled with the mcp SDK)

try:  # mcp SDK 2.x
    from mcp.server.mcpserver import MCPServer
    from mcp.server.mcpserver.exceptions import ToolError
except ImportError:  # mcp SDK 1.x (FastMCP was renamed to MCPServer in 2.0)
    from mcp.server.fastmcp import FastMCP as MCPServer  # type: ignore[no-redef]
    from mcp.server.fastmcp.exceptions import ToolError  # type: ignore[no-redef]

from mcp.types import ToolAnnotations  # noqa: E402

from app import objects as domain  # noqa: E402
from app import store  # noqa: E402
from app.store import StudioError  # noqa: E402

GUIDE = """\
# Visual Explanation Studio — agent guide (MCP)

Everything is an object. A **Project** contains **Pages** arranged in a tree
(nested workspaces, max depth 8); a Page contains **Objects** placed freely
on a 2D workspace (position = top-left corner, workspace units) plus
**Connections** (labeled arrows between objects on the same page). A
`container` object with `linkedPageId` is a **portal**: double-clicking it
in the app dives into that page (never its own page or an ancestor).

## Object types you can create
- `text` — title/label (default 260x64, fontSize 24)
- `shape` — diagram block, `shape`: "rect" | "circle" (default 200x120)
- `note` — Markdown in `text` (headings, lists, - [ ] tasks; raw HTML is escaped)
- `image` — `src` is an http(s) URL, relative path, or data:image/ URL; never binary
- `container` — frame / portal doorway (default 420x300)
- `drawing` — freehand stroke: `points` are {x, y} relative to position
Existing `plugin` objects are host-stamped cards: preserve them, you cannot
create new ones.

## Layout sense
Default block ≈ 200x120; leave ≥40 units between objects; titles at the
top (y≈40); flow left→right or top→bottom with ~300-unit column spacing.
Colors are CSS colors ("#4f6df5", "rgba(124, 92, 255, 0.08)", "tomato").
Text ≤ 5000 chars per object. Coordinates clamp to ±100000, sizes to ≤10000.

## Animation & scripts (data, never executed by this server)
`animation`: a preset name (fade-in, slide-in, pop, pulse, float, spin,
draw-on) or {preset, delayMs, durationMs, easing, repeat, direction}.
`code` + `codeTrigger` (manual|click|present-step) attach a Code Studio
script; it only runs in the app's sandbox when the user runs/triggers it.
Inside, the async `studio` API offers objects.create/update/remove/list,
pages.list/rename, animate, log. Keep scripts small; never assume DOM or
network access.

## Workflow
1. `list_projects` / `search_library` to find relevant work.
2. `get_project` for structure, `list_objects` for content and layout.
3. Build with `create_diagram` (objects + connections, temp ids) or
   `create_objects` — both validate everything before applying anything.
4. Verify with `get_project` / `list_objects` and report what changed.
Destructive tools need `confirm=true` — ask the user first. Respect locked
objects. If the project is open in the app, the user may see a conflict
banner; coordinate large edits with them.
"""

server = MCPServer(
    name="visual-explanation-studio",
    version="0.1.0",
    title="Visual Explanation Studio",
    description=(
        "Create and edit visual explanations — projects, nested pages, "
        "objects, and connected diagrams — in the user's local studio library."
    ),
    instructions=(
        "You are connected to the user's Visual Explanation Studio library. "
        "Call get_studio_guide first if you have not seen the object model. "
        "Prefer create_diagram for building connected diagrams in one call. "
        "Destructive tools require confirm=true; ask the user before using it."
    ),
)

READ_ONLY = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
WRITE = ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False)
DESTRUCTIVE = ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False)

ProjectId = Annotated[str, Field(description="Project id, e.g. 'project-1a2b3c4d' (see list_projects).")]
PageId = Annotated[str, Field(description="Page id within the project (see list_pages).")]
ObjectId = Annotated[str, Field(description="Object id within the project (see list_objects).")]
Confirm = Annotated[
    bool,
    Field(
        description=(
            "Must be true to actually perform this destructive action. "
            "Without it, nothing happens and the result explains what would. "
            "Only pass true after the user has agreed."
        )
    ),
]


# --- plumbing ---------------------------------------------------------------


def _load(conn, project_id: str) -> dict[str, Any]:
    project = store.load_project(conn, project_id)
    if project is None:
        raise ToolError(
            f'Project "{project_id}" not found. Call list_projects to see '
            "the library, or create_project to start a new one."
        )
    return project


def _run(fn: Callable[[], Any]) -> Any:
    """Translate domain errors into MCP tool errors with their message."""
    try:
        return fn()
    except StudioError as err:
        raise ToolError(str(err)) from err


def _mutate(project_id: str, fn: Callable[[dict[str, Any]], Any]) -> Any:
    """Load a project, apply fn(project), save, return fn's result.

    If fn raises, nothing is saved — failed calls never half-apply.
    """

    def work() -> Any:
        with store.connect() as conn:
            project = _load(conn, project_id)
            result = fn(project)
            store.save_project(conn, project)
            return result

    return _run(work)


def _read(project_id: str, fn: Callable[[dict[str, Any]], Any]) -> Any:
    def work() -> Any:
        with store.connect() as conn:
            return fn(_load(conn, project_id))

    return _run(work)


def _confirm_needed(action: str, detail: str) -> dict[str, Any]:
    return {
        "performed": False,
        "requiresConfirmation": True,
        "message": (
            f"Not done: {action} is destructive. {detail} "
            "Ask the user, then call again with confirm=true to proceed."
        ),
    }


def _object_spec(params: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in params.items() if v is not None}


# --- guide ------------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def get_studio_guide() -> dict[str, Any]:
    """The object model, layout rules, and safe workflow for this studio.

    Call this first in a session if you have not seen the guide. The same
    text is available as the studio://guide resource.
    """
    return {"guide": GUIDE}


# --- projects ---------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_projects() -> dict[str, Any]:
    """List every project in the library (newest first) with page/object counts."""
    with store.connect() as conn:
        projects = store.list_project_summaries(conn)
    return {"projects": projects, "count": len(projects)}


@server.tool(annotations=READ_ONLY)
def get_project(
    project_id: ProjectId,
    full: Annotated[
        bool,
        Field(description="True returns the complete project JSON document; false (default) a summary with the page tree."),
    ] = False,
) -> dict[str, Any]:
    """Inspect one project: summary + page tree, or the full document with full=true."""
    return _read(project_id, lambda p: p if full else domain.project_summary(p))


@server.tool(annotations=WRITE)
def create_project(
    name: Annotated[str, Field(description="Project name, e.g. 'How Photosynthesis Works'.")],
    template: Annotated[
        str,
        Field(description="'blank' (one empty page) or 'starter' (title, three connected blocks, a note, two story steps)."),
    ] = "blank",
) -> dict[str, Any]:
    """Create a new project in the library and return its summary (including ids)."""

    def work() -> dict[str, Any]:
        project = domain.new_project(name, template)
        with store.connect() as conn:
            store.save_project(conn, project)
        return domain.project_summary(project)

    return _run(work)


@server.tool(annotations=WRITE)
def rename_project(
    project_id: ProjectId,
    name: Annotated[str, Field(description="New project name.")],
) -> dict[str, Any]:
    """Rename a project."""

    def work(project: dict[str, Any]) -> dict[str, Any]:
        project["name"] = domain.validate_name(name, "project name")
        return {"id": project["id"], "name": project["name"]}

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_project(project_id: ProjectId, confirm: Confirm = False) -> dict[str, Any]:
    """Delete a whole project from the library. Requires confirm=true."""
    summary = _read(project_id, domain.project_summary)
    if not confirm:
        return _confirm_needed(
            f'deleting project "{summary["name"]}"',
            f'It contains {summary["pageCount"]} page(s) and '
            f'{summary["objectCount"]} object(s) and cannot be undone '
            "(suggest backup_library first).",
        )

    def work() -> dict[str, Any]:
        with store.connect() as conn:
            _load(conn, project_id)
            store.delete_project(conn, project_id)
        return {"performed": True, "deletedProjectId": project_id, "name": summary["name"]}

    return _run(work)


# --- pages ------------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_pages(project_id: ProjectId) -> dict[str, Any]:
    """List a project's pages in depth-first (reading) order with breadcrumb paths."""
    return _read(project_id, lambda p: {"pages": domain.page_summaries(p)})


@server.tool(annotations=WRITE)
def create_page(
    project_id: ProjectId,
    name: Annotated[str, Field(description="Page name.")],
    parent_page_id: Annotated[
        str | None,
        Field(description="Optional: nest the new page inside this page (nested workspace, max depth 8)."),
    ] = None,
) -> dict[str, Any]:
    """Add a page, optionally nested inside another page.

    Tip: to make it discoverable, also add a container portal on the parent
    page (create_object type='container' with linked_page_id set to the new
    page id).
    """

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.create_page(project, name, parent_page_id)
        return next(s for s in domain.page_summaries(project) if s["id"] == page["id"])

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def rename_page(
    project_id: ProjectId,
    page_id: PageId,
    name: Annotated[str, Field(description="New page name.")],
) -> dict[str, Any]:
    """Rename a page."""

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        page["name"] = domain.validate_name(name, "page name")
        return next(s for s in domain.page_summaries(project) if s["id"] == page_id)

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_page(project_id: ProjectId, page_id: PageId, confirm: Confirm = False) -> dict[str, Any]:
    """Delete a page. Requires confirm=true.

    Nested pages are NOT deleted: they move up to the deleted page's parent,
    and portals pointing at the page are unlinked. The project's only page
    cannot be deleted.
    """

    def describe(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        children = [
            p for p in domain.pages_of(project) if p.get("parentPageId") == page_id
        ]
        return {
            "name": page.get("name"),
            "objectCount": len(page.get("objects", []) or []),
            "childCount": len(children),
        }

    info = _read(project_id, describe)
    if not confirm:
        return _confirm_needed(
            f'deleting page "{info["name"]}"',
            f'Its {info["objectCount"]} object(s) would be deleted; its '
            f'{info["childCount"]} nested page(s) would move up a level.',
        )

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        result = domain.delete_page(project, page)
        return {"performed": True, "deletedPageId": page_id, "name": info["name"], **result}

    return _mutate(project_id, work)


# --- objects ----------------------------------------------------------------

_OBJECT_PARAMS_DOC = (
    "Object properties: text (Markdown for notes), x/y position (top-left), "
    "width/height, fill/color CSS colors, font_size, shape rect|circle, "
    "src for images, stroke/stroke_width/points for drawings, animation "
    "preset name or object, code + code_trigger for a Code Studio script "
    "(inert data), linked_page_id to make a container a portal."
)


@server.tool(annotations=READ_ONLY)
def list_objects(
    project_id: ProjectId,
    page_id: Annotated[
        str | None, Field(description="Optional: only objects on this page. Default: all pages.")
    ] = None,
) -> dict[str, Any]:
    """List objects (summary form: script source replaced by hasCode).

    Each object carries pageId/pagePath context. Use get_object for one
    object's full stored form.
    """

    def work(project: dict[str, Any]) -> dict[str, Any]:
        pages = domain.pages_of(project)
        if page_id:
            pages = [domain.find_page(project, page_id)]
        views = [
            domain.object_view(project, page, obj)
            for page in pages
            for obj in page.get("objects", []) or []
            if isinstance(obj, dict)
        ]
        return {"objects": views, "count": len(views)}

    return _read(project_id, work)


@server.tool(annotations=READ_ONLY)
def get_object(project_id: ProjectId, object_id: ObjectId) -> dict[str, Any]:
    """One object exactly as stored (including any script source), with page context."""

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page, obj = domain.find_object(project, object_id)
        return domain.object_view(project, page, obj, full=True)

    return _read(project_id, work)


@server.tool(
    annotations=WRITE,
    description=(
        "Create one object on a page. " + _OBJECT_PARAMS_DOC + " For building "
        "several objects at once, prefer create_objects or create_diagram "
        "(validated as a batch, connections included)."
    ),
)
def create_object(
    project_id: ProjectId,
    page_id: PageId,
    type: Annotated[
        str,
        Field(description="Object type: text, shape, note, image, container, or drawing."),
    ],
    text: str | None = None,
    x: float | None = None,
    y: float | None = None,
    width: float | None = None,
    height: float | None = None,
    fill: str | None = None,
    color: str | None = None,
    font_size: float | None = None,
    shape: str | None = None,
    src: str | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    points: list[dict[str, Any]] | None = None,
    visible: bool | None = None,
    locked: bool | None = None,
    animation: Any | None = None,
    code: str | None = None,
    code_trigger: str | None = None,
    linked_page_id: str | None = None,
) -> dict[str, Any]:
    spec = _object_spec(
        {
            "type": type, "text": text, "x": x, "y": y, "width": width,
            "height": height, "fill": fill, "color": color,
            "fontSize": font_size, "shape": shape, "src": src,
            "stroke": stroke, "strokeWidth": stroke_width, "points": points,
            "visible": visible, "locked": locked, "animation": animation,
            "code": code, "codeTrigger": code_trigger,
            "linkedPageId": linked_page_id,
        }
    )

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        obj = domain.add_object(project, page, spec)
        return domain.object_view(project, page, obj)

    return _mutate(project_id, work)


@server.tool(
    annotations=WRITE,
    description=(
        "Update properties of an existing object; omitted fields stay "
        "unchanged. " + _OBJECT_PARAMS_DOC + " Type and id cannot change. "
        "Locked objects refuse updates except locked=false. Use "
        "clear_animation / clear_code / clear_linked_page to remove those "
        "properties."
    ),
)
def update_object(
    project_id: ProjectId,
    object_id: ObjectId,
    text: str | None = None,
    x: float | None = None,
    y: float | None = None,
    width: float | None = None,
    height: float | None = None,
    fill: str | None = None,
    color: str | None = None,
    font_size: float | None = None,
    shape: str | None = None,
    src: str | None = None,
    stroke: str | None = None,
    stroke_width: float | None = None,
    points: list[dict[str, Any]] | None = None,
    visible: bool | None = None,
    locked: bool | None = None,
    animation: Any | None = None,
    code: str | None = None,
    code_trigger: str | None = None,
    linked_page_id: str | None = None,
    clear_animation: bool = False,
    clear_code: bool = False,
    clear_linked_page: bool = False,
) -> dict[str, Any]:
    spec = _object_spec(
        {
            "text": text, "x": x, "y": y, "width": width, "height": height,
            "fill": fill, "color": color, "fontSize": font_size,
            "shape": shape, "src": src, "stroke": stroke,
            "strokeWidth": stroke_width, "points": points,
            "visible": visible, "locked": locked, "animation": animation,
            "code": code, "codeTrigger": code_trigger,
            "linkedPageId": linked_page_id,
        }
    )
    clear = tuple(
        key
        for key, flag in (
            ("animation", clear_animation),
            ("code", clear_code),
            ("linkedPageId", clear_linked_page),
        )
        if flag
    )
    if not spec and not clear:
        raise ToolError(
            "Nothing to update: pass at least one property to change "
            "(or a clear_* flag)."
        )

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page, obj = domain.find_object(project, object_id)
        domain.apply_object_patch(project, page, obj, spec, clear=clear)
        return domain.object_view(project, page, obj)

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_object(
    project_id: ProjectId, object_id: ObjectId, confirm: Confirm = False
) -> dict[str, Any]:
    """Delete one object (its connections and story-step references go too).

    Requires confirm=true. Locked objects cannot be deleted.
    """

    def describe(project: dict[str, Any]) -> dict[str, Any]:
        page, obj = domain.find_object(project, object_id)
        props = obj.get("properties") or {}
        return {
            "type": obj.get("type"),
            "text": str(props.get("text") or "")[:80],
            "pageName": page.get("name"),
            "locked": bool(obj.get("locked")),
        }

    info = _read(project_id, describe)
    if not confirm:
        return _confirm_needed(
            f'deleting {info["type"]} object "{info["text"]}" on page "{info["pageName"]}"',
            "Its connections would be removed too.",
        )

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page, obj = domain.find_object(project, object_id)
        domain.delete_object(project, page, obj)
        return {"performed": True, "deletedObjectId": object_id, **info}

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def create_objects(
    project_id: ProjectId,
    page_id: PageId,
    objects: Annotated[
        list[dict[str, Any]],
        Field(
            description=(
                "Array of object specs, each {type, text?, x?, y?, width?, "
                "height?, fill?, color?, fontSize?, shape?, src?, ...} "
                "(snake_case keys like font_size also accepted). Max 100. "
                "All specs are validated before any object is created."
            )
        ),
    ],
) -> dict[str, Any]:
    """Create many objects on a page atomically (all-or-nothing)."""

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        created = domain.add_objects_batch(project, page, objects)
        return {
            "created": [domain.object_view(project, page, o) for o in created],
            "count": len(created),
        }

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def create_diagram(
    project_id: ProjectId,
    page_id: PageId,
    objects: Annotated[
        list[dict[str, Any]],
        Field(
            description=(
                "Object specs as in create_objects, each optionally with a "
                "temp_id you invent (e.g. 'browser') so connections can "
                "reference it before real ids exist. Max 100."
            )
        ),
    ],
    connections: Annotated[
        list[dict[str, Any]] | None,
        Field(
            description=(
                "Array of {from_temp_id|from_id, to_temp_id|to_id, label?}. "
                "temp ids reference objects in this call; plain ids reference "
                "existing objects on the page. Max 200."
            )
        ),
    ] = None,
) -> dict[str, Any]:
    """Build a connected diagram in one atomic call — the main building tool.

    Example: objects=[{temp_id:'a',type:'shape',text:'Browser',x:60,y:170},
    {temp_id:'b',type:'shape',text:'Server',x:420,y:170}],
    connections=[{from_temp_id:'a',to_temp_id:'b',label:'request'}].
    Everything is validated first; on any error nothing is created and the
    message lists every problem. Returns created objects/connections and
    the tempIdMap (your temp ids -> real ids).
    """

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        result = domain.add_diagram(project, page, objects, connections)
        return {
            "createdObjects": [
                domain.object_view(project, page, o) for o in result["objects"]
            ],
            "createdConnections": result["connections"],
            "tempIdMap": result["tempIdMap"],
        }

    return _mutate(project_id, work)


# --- connections ------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_connections(
    project_id: ProjectId,
    page_id: Annotated[
        str | None, Field(description="Optional: only connections on this page.")
    ] = None,
) -> dict[str, Any]:
    """List connections with endpoint labels, for understanding a diagram."""

    def work(project: dict[str, Any]) -> dict[str, Any]:
        pages = domain.pages_of(project)
        if page_id:
            pages = [domain.find_page(project, page_id)]
        result = []
        for page in pages:
            by_id = {
                o.get("id"): o
                for o in page.get("objects", []) or []
                if isinstance(o, dict)
            }

            def label_of(object_id: Any) -> str:
                obj = by_id.get(object_id) or {}
                return str((obj.get("properties") or {}).get("text") or "")[:60]

            for conn in page.get("connections", []) or []:
                if isinstance(conn, dict):
                    result.append(
                        {
                            **conn,
                            "pageId": page.get("id"),
                            "pageName": page.get("name"),
                            "fromText": label_of(conn.get("fromId")),
                            "toText": label_of(conn.get("toId")),
                        }
                    )
        return {"connections": result, "count": len(result)}

    return _read(project_id, work)


@server.tool(annotations=WRITE)
def create_connection(
    project_id: ProjectId,
    page_id: PageId,
    from_id: Annotated[str, Field(description="Source object id (on this page).")],
    to_id: Annotated[str, Field(description="Target object id (on this page).")],
    label: Annotated[str | None, Field(description="Optional arrow label.")] = None,
) -> dict[str, Any]:
    """Connect two existing objects on the same page with a labeled arrow."""

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        return domain.add_connection(page, from_id, to_id, label)

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_connection(
    project_id: ProjectId,
    page_id: PageId,
    connection_id: Annotated[str, Field(description="Connection id (see list_connections).")],
    confirm: Confirm = False,
) -> dict[str, Any]:
    """Remove one connection. Requires confirm=true."""
    if not confirm:
        return _confirm_needed(f'deleting connection "{connection_id}"', "")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        removed = domain.delete_connection(page, connection_id)
        return {"performed": True, "deletedConnection": removed}

    return _mutate(project_id, work)


# --- search / export / backup ----------------------------------------------


@server.tool(annotations=READ_ONLY)
def search_library(
    query: Annotated[
        str,
        Field(description="Search terms; multi-word means AND (every term must appear)."),
    ],
) -> dict[str, Any]:
    """Search all projects by name and content (objects, pages, steps, connections).

    Returns up to 20 projects with up to 5 matches each, including page
    paths for nested pages.
    """

    def work() -> dict[str, Any]:
        if len(query) > 500:
            raise ToolError("Query is too long (max 500 chars).")
        with store.connect() as conn:
            results = store.search_projects(conn, query)
        return {"results": results, "count": len(results)}

    return _run(work)


@server.tool(annotations=READ_ONLY)
def export_project(project_id: ProjectId) -> dict[str, Any]:
    """Export one project as its portable JSON document (with a filename).

    The same document the app downloads as .ves.json; it can be dropped
    back onto the app or restored later.
    """

    def work(project: dict[str, Any]) -> dict[str, Any]:
        filename = f"{store.slugify(str(project.get('name') or 'project'))}.ves.json"
        return {"filename": filename, "project": project}

    return _read(project_id, work)


@server.tool(annotations=READ_ONLY)
def backup_library() -> dict[str, Any]:
    """Back up the whole library as one bundle ({kind, version, projects}).

    Same format the app and HTTP API use; restore with restore_backup or by
    dropping the file onto the app. Note the bundle contains every project,
    so it can be large.
    """
    with store.connect() as conn:
        return store.backup_bundle(conn)


@server.tool(annotations=DESTRUCTIVE)
def restore_backup(
    bundle: Annotated[
        dict[str, Any],
        Field(description="A backup bundle from backup_library / the app ({kind:'ves-library-backup', version:1, projects:[...]})."),
    ],
    confirm: Confirm = False,
) -> dict[str, Any]:
    """Restore a backup bundle into the library. Requires confirm=true.

    Never overwrites: projects whose id already exists are created as
    copies; bad entries are skipped and reported.
    """
    if not confirm:
        count = len(bundle.get("projects", [])) if isinstance(bundle, dict) else 0
        return _confirm_needed(
            "restoring a backup bundle",
            f"It would add up to {count} project(s) to the library "
            "(existing projects are kept; collisions become copies).",
        )

    def work() -> dict[str, Any]:
        encoded = json.dumps(bundle)
        if len(encoded.encode("utf-8")) > store.RESTORE_MAX_BYTES:
            raise ToolError("Backup bundle is too large (max 32 MiB).")
        with store.connect() as conn:
            return {"performed": True, **store.restore_bundle(conn, bundle)}

    return _run(work)


# --- resources --------------------------------------------------------------


@server.resource("studio://guide", mime_type="text/markdown")
def guide_resource() -> str:
    """Agent guide: object model, layout rules, safe workflow."""
    return GUIDE


@server.resource("studio://projects", mime_type="application/json")
def projects_resource() -> str:
    """Library listing (same data as list_projects)."""
    with store.connect() as conn:
        return json.dumps({"projects": store.list_project_summaries(conn)}, indent=2)


@server.resource("studio://projects/{project_id}", mime_type="application/json")
def project_resource(project_id: str) -> str:
    """One project's full JSON document."""
    with store.connect() as conn:
        project = store.load_project(conn, project_id)
    if project is None:
        raise ToolError(f'Project "{project_id}" not found.')
    return json.dumps(project, indent=2)


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Visual Explanation Studio MCP server (stdio transport)."
    )
    parser.add_argument(
        "--db",
        metavar="PATH",
        help="SQLite library path (default: backend/studio.db, or $VES_DB_PATH).",
    )
    args = parser.parse_args(argv)
    if args.db:
        os.environ["VES_DB_PATH"] = args.db
    # Stdio transport: stdout is the protocol channel — never print to it.
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
