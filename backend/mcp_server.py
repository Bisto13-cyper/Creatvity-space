#!/usr/bin/env python3
"""MCP server for Leklaro (Phase 8 — Agent Integration).

Lets an AI agent (Claude Desktop, Muse, any MCP client) work with the
studio library over the Model Context Protocol, over stdio (default) or
streamable HTTP:

    python backend/mcp_server.py            # stdio: MCP on stdin/stdout
    VES_MCP_TOKEN=... python backend/mcp_server.py --transport http
    VES_DB_PATH=/path/to/studio.db python backend/mcp_server.py

It shares the exact SQLite library and domain logic with the FastAPI
backend (``app.store`` + ``app.objects``), so projects an agent creates
here appear in the web app's library and vice versa. If a project is open
in the UI while an agent edits it, the app shows its usual conflict banner
rather than silently overwriting either side.

Safety model:
- **Stdio is trusted-local.** Whoever can launch this process has the
  library file anyway, so no token is checked; ``--scope read`` (or
  ``VES_MCP_SCOPE``) can still narrow one agent to read-only.
- **HTTP requires bearer tokens** with hierarchical scopes
  (``read`` < ``write`` < ``admin``; deletes/restore need ``admin`` and
  still confirm). It refuses to start unauthenticated unless explicitly
  serving loopback only (``--allow-unauthenticated-localhost``). Tokens
  come from ``VES_MCP_TOKENS`` / ``VES_MCP_TOKEN`` (see ``app.mcp_auth``),
  are compared constant-time, and are never logged. Per-token rate
  limiting and restrictive CORS are built in; terminate TLS at a reverse
  proxy rather than exposing this port raw.
- **Destructive tools are confirm-gated.** delete_project / delete_page /
  delete_object / delete_connection / delete_asset / uninstall_plugin /
  restore_backup do nothing unless called with ``confirm=true``; without
  it they explain what would happen. Installing a plugin (write scope)
  stores its manifest for the app to run in its sandbox — surface the
  declared permissions to the user first.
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
import base64
import binascii
import ipaddress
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

from app import assets as asset_store  # noqa: E402
from app import dommand as dommand_lang  # noqa: E402
from app import mcp_auth  # noqa: E402
from app import objects as domain  # noqa: E402
from app import plugins as plugin_store  # noqa: E402
from app import store  # noqa: E402
from app.store import StudioError  # noqa: E402

GUIDE = """\
# Leklaro — agent guide (MCP)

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
- `image` — `src` is an `asset:<id>` reference to an uploaded image
  (see `list_assets` / `upload_asset`), an http(s) URL, a relative path, or
  a data:image/ URL; never raw binary in the project. Set `alt` text.
- `container` — frame / portal doorway (default 420x300)
- `drawing` — freehand stroke: `points` are {x, y} relative to position
- `structure` — a whole diagram as ONE object (see Structures below)
- `chart` — 📊 data chart as ONE object (see Live data below)
- `slider` — 🎚️ variable slider as ONE object (see Live data below)
- `equation` — ∑ LaTeX equation / derivation as ONE object (see Math below)
Existing `plugin` objects are host-stamped cards: preserve them, you cannot
create new ones.

## Structures (diagram-in-one-object)
Prefer a `structure` over hand-placing boxes when the content is a known
diagram shape. Create with `create_object` type="structure" plus a
`structure` config (also works in `create_objects`/`create_diagram` specs);
replace the whole config via `update_object` `structure` (no partial item
edits). There is deliberately no dedicated create_structure tool — the
config param keeps one object-creation path. Shape:
{kind, title (≤120), items: [{id?, label (≤80, required), description?
(≤240), color?, icon?, children? (≤8 strings ≤80 — sub-branches/points/
cards/traits)}], options?: {direction: horizontal|vertical, variant?,
accent?, showTitle?, centerLabel?}, reveal?: {mode: all|stagger|click-steps,
staggerMs? (0-5000), effect?: fade|pop|slide|draw, order?: forward|reverse}
— how items appear in presentation (absent = all at once; stagger animates
in sequentially, click-steps reveals one item per advance)}. Kinds and item counts: cycle 3-10,
flow 2-8 (variant arrow|chevron), pyramid 2-8 (pyramid|inverted), radial
2-8 (children = sub-branches), nested 2-7, comparison 2-3 (children =
points), toggles 1-10, timeline 2-8, funnel 2-7, matrix exactly 4
(children = points), kanban 2-5 (children = cards), venn 2-3 (children =
traits), staircase 2-8 (up|down). Missing item colors get palette colors;
`text` mirrors the title unless you pass text explicitly. Default size is
per kind; pass width/height to override. Invalid configs (unknown kind,
wrong item count, missing/oversize label, bad color) are rejected with a
message saying how to fix the call — nothing is silently trimmed.
**Toggles** items additionally carry contentType:
markdown|page|explanation|workflow (default explanation), `content`
(≤4000 chars; Markdown or explanation text), `pageId` (page to open), and
`steps` (≤10 strings ≤80; workflow mini-flow). Those keys are rejected on
other kinds. Structure title/labels/children/toggle content are searchable
via `search_library`.

## Live data (📊 charts, 🎚️ sliders, {{bindings}})
A `slider` defines a project-wide variable: create with type="slider" plus
a `slider` config {name (/^[A-Za-z_][A-Za-z0-9_]{0,31}$/, never
min/max/round/floor/ceil/abs), label (≤80), value, min, max, step (>0),
unit? (≤24)} (default 340x110). Duplicate names: the first slider in page
order wins; later ones are flagged. A `chart` is one object: type="chart"
plus a `chart` config {kind: bar|line|pie, title (≤120), rows: 1-50 of
{label (≤80), value, valueExpr?, color?}, xLabel?, yLabel?, showValues?}
(default 460x320). `text` mirrors the chart title / slider label unless
passed explicitly. Both configs also work in create_objects/create_diagram
specs and replace wholesale via update_object (no partial row edits; they
cannot be cleared — delete the object instead). No dedicated tools, like
structures.
**Bindings:** text/shape/container/note labels, structure item labels,
chart titles/labels, and connection labels may embed {{name}} or
{{expression}}; chart rows use valueExpr. Expressions are SAFE arithmetic
only — numbers, variables, + - * / %, parentheses, unary minus, and
min/max/round/floor/ceil/abs (≤200 chars) — parsed, never executed as
code. Unknown variables render as a {{?name}} placeholder with a warning,
never an error; a failing valueExpr falls back to the row's stored value.
Dragging a slider in the editor or presentation updates bound text/charts
live and never advances the story (presentation click precedence: slider
track > code script > portal > equation next state > animation trigger >
advance). SVG/scrolly exports snapshot current values. Chart
labels/expressions and slider name/label are searchable. To build an
interactive explanation: add a slider, a chart whose rows are expressions
over it, and a text object with {{bindings}}, then reveal them in story
steps.

## Math (∑ equations & derivations)
An `equation` is one object: type="equation" plus an `equation` config
{states: [LaTeX, ...] (1-12, each ≤1000 chars), stateIndex?, display?
(default true; false = inline), color?, fontSize? (8-96), align?:
left|center|right} (default 520x160; `text` is the label). Multiple
states are a derivation: in presentation, clicking the equation (or
Next/→) advances one state with a fade/morph before the story advances;
Prev un-advances. Landing forward shows state 1, landing backward/jumping
shows the last state; the authored stateIndex is the editor/export state.
`\\highlight{...}` renders a term with an accent box, and terms that
changed vs the previous state are auto-highlighted. States may embed
slider bindings {{a}} / {{a * 3}} (substituted before rendering; unknown
names show a placeholder). Dangerous LaTeX commands (\\href, \\url,
\\includegraphics, \\htmlClass/\\htmlId/\\htmlStyle/\\htmlData,
\\class/\\id/\\style/\\data, \\input/\\include, \\def/\\newcommand
family, \\catcode, \\csname, ...) are rejected with a fix-it message —
the app renders with KaTeX trust:false, so only math typesetting is
possible. The config also works in create_objects/create_diagram specs
and replaces wholesale via update_object (cannot be cleared — delete the
object instead). LaTeX and plain-text forms are searchable; multi-state
equations auto-generate derivation-recall quiz cards. SVG/PNG/scrolly
export a styled plain-text snapshot of the current state (no KaTeX
fonts in self-contained files). Dommand: `equation "Label"` followed by
`state "ax^2 + bx + c = 0"` lines (escape backslashes: \\\\frac), or
inline `states:"x^2=1;; x=1"`.

## Quiz cards (🎓 Quiz Mode)
Any object may carry an authored `quiz` card: {question (≤500), kind:
flashcard|choice|fill-blank (default flashcard), answer (≤500; fill-blank
alternatives separated by | or /), choices? (choice only: 2-6 distinct
options ≤200, answer must be one of them), hint? (≤500), explanation?
(≤2000)}. Pass it as the `quiz` param on create_object/update_object (or
in create_objects/create_diagram specs); clear it with clear_quiz=true on
update_object (in batch specs, quiz: null also clears). Quiz Mode also
auto-builds cards from toggles, structures, and note-page headings, so
author quiz cards for the questions that matter most — e.g. a text/shape
object whose text is the question. Invalid configs are rejected with a
fix-it message, like structures.

## Layout sense
Default block ≈ 200x120; leave ≥40 units between objects; titles at the
top (y≈40); flow left→right or top→bottom with ~300-unit column spacing.
Colors are CSS colors ("#4f6df5", "rgba(124, 92, 255, 0.08)", "tomato").
Text ≤ 5000 chars per object. Coordinates clamp to ±100000, sizes to ≤10000.

## Animation & scripts (data, never executed by this server)
`animation`: a preset name (fade-in, slide-in, pop, pulse, float, spin,
draw-on) or {preset, delayMs, durationMs, easing, repeat, direction}.
`keyframes`: a timeline animation {durationMs, delayMs?, repeat?, tracks:
{opacity|x|y|scale|rotation: [{t: 0..1, value, easing?}]}} — t is
normalized, x/y are world-unit offsets from the resting position, scale a
multiplier, rotation degrees added to the static `rotation` property.
Keyframes override `animation` when both are present; a finished finite
timeline holds its final pose. Author them in the app's 🎬 Timeline drawer
or pass them here / in create_diagram object specs.
`triggers`: event-triggered animations (max 8) [{id?, event:
click|hover|step-enter|after-delay, delayMs?, action: {type: "animate",
targetId?, preset?, keyframes?}}] — clicking/hovering/revealing the source
plays motion on itself or a same-page target (omit preset+keyframes to
replay the target's own motion; in create_diagram use
action.target_temp_id for new objects). Presentation click precedence:
slider track (drag/keyboard) > code script > portal > equation next
state > animation trigger > advance. Hover fires in
presentation only.
`code` + `codeTrigger` (manual|click|present-step) attach a Code Studio
script; it only runs in the app's sandbox when the user runs/triggers it.
Inside, the async `studio` API offers objects.create/update/remove/list,
pages.list/rename, animate, log. Keep scripts small; never assume DOM or
network access.

## Story steps & groups
A page's **steps** are its presentation beats: each step reveals a set of
objects (objects in no step show from the start). Build the story with
`create_step` / `update_step` / `reorder_steps`, or pass `steps` to
`create_diagram` to ship objects + connections + story in one call.
**Groups** bundle objects that select/move/layer as one unit (no nesting:
grouping already-grouped objects merges their groups). Use
`create_group` / `update_group` / `ungroup`, or `groups` in
`create_diagram`.

## Page design, folders & note pages
Pages may carry a designed **background** {color, pattern:
dots|grid|lines|vertical-lines|none, patternColor?, gradient?: {from, to, angle}} — set
it via `create_page`/`update_page` (background=null clears to the classic
dark dotted look). It renders in the editor, presentation, and SVG/PNG
export. Keep text contrast in mind on light backgrounds.
**Page groups** are sidebar folders (`create_page_group`, then
`create_page`/`update_page` with `group_id`): organizational only,
orthogonal to nesting — presentation/search order never changes, and
deleting a folder ungroups its pages instead of deleting them.
**Document (note) pages** (`create_page` kind="document" + `markdown`,
max 200k chars) hold Markdown instead of objects: they present as a
readable slide, export as .md, and are full-text searchable. Read/edit
with `get_page` / `update_page` (markdown). Objects, connections, steps,
and object groups cannot be added to them, and page kind cannot convert.

## Plugins
Installed plugins add tools/object types to the app; their code runs only
in the app's sandbox, gated by declared permissions (objects:read/write,
pages:read/write, animate, storage, log) — this server stores manifests
as data and never executes them. `list_plugins` shows what is installed
(summaries, no entry code). `install_plugin` installs from the bundled
catalog by `catalog_id` (e.g. "pyramid-builder", "sticky-note-pro",
"project-stats", "mind-map-builder", "color-palette", "task-board",
"idea-dice") or from a full `manifest` dict you were given; checksums are
verified. Installing enables code in the user's app: show the user the
permission summary from the result (or before installing) and get their
agreement, especially when an update expands permissions
(`permissionChanges.added`). `set_plugin_enabled` toggles without
uninstalling; `uninstall_plugin` needs admin scope + confirm=true.
Plugin objects on pages survive uninstall as readable cards.

## Dommand — build by commands (⌨️)
Dommand is the studio's line-based command language (.dommand.txt /
command.txt): `project "Name"`, `page "Intro" layout:flow bg:#0f172a`,
`circle "Start" id:start`, `rect "Idea" right-of:start`,
`connect start -> idea "becomes"`, `structure cycle "Plan"
items:"A|B|C"`, `step "Beat" objects:start,idea`, toggles, animation,
triggers, code blocks, note pages, quiz cards
(`quiz "Ich ___ müde." answer:"bin" kind:choice choices:"bin|bist|ist"`),
live data (`slider "Users" name:users value:120 min:0 max:500 step:10`,
`chart "Audience" kind:bar data:"Visitors:users|Active:round(users * 0.4)"`,
text with {{users}} bindings), and math (`equation "Derivation"` +
`state "ax^2 + bx + c = 0"` lines). Omit x:/y: and auto-layout
(flow/grid/radial) places objects without overlap — prefer that when
building blind. Fastest whole-project path: `validate_dommand` the
script, fix line errors, then `build_from_dommand` creates it in the
library in one call. `export_dommand` reads any project back as an
editable script (round-trips). The user can also download AGENTS.md
from the app (Export menu) and send it to any AI: it teaches the full
Dommand grammar + a complete example, so an AI with no MCP access can
reply with a .dommand.txt the user imports.

## Workflow
1. `list_projects` / `search_library` to find relevant work.
2. `get_project` for structure, `list_objects` for content and layout.
3. Build with `create_diagram` (objects + connections + steps + groups,
   temp ids) or `create_objects` — all validate before applying anything.
4. Verify with `get_project` / `list_objects` / `list_steps` and report
   what changed.
Destructive tools need `confirm=true` — ask the user first. Respect locked
objects. If the project is open in the app, the user may see a conflict
banner; coordinate large edits with them. Your token may carry a scope
(read/write/admin): if a tool refuses for scope reasons, tell the user
which scope it needs instead of retrying.
"""

server = MCPServer(
    name="leklaro",
    version="0.1.0",
    title="Leklaro",
    description=(
        "Create and edit visual explanations — projects, nested pages, "
        "objects, and connected diagrams — in the user's local studio library."
    ),
    instructions=(
        "You are connected to the user's Leklaro library. "
        "Call get_studio_guide first if you have not seen the object model. "
        "Prefer create_diagram for building connected diagrams (with story "
        "steps and groups) in one call. "
        "Destructive tools require confirm=true; ask the user before using it."
    ),
)

READ_ONLY = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
WRITE = ToolAnnotations(readOnlyHint=False, destructiveHint=False, openWorldHint=False)
DESTRUCTIVE = ToolAnnotations(readOnlyHint=False, destructiveHint=True, openWorldHint=False)

ProjectId = Annotated[str, Field(description="Project id, e.g. 'project-1a2b3c4d' (see list_projects).")]
PageId = Annotated[str, Field(description="Page id within the project (see list_pages).")]
ObjectId = Annotated[str, Field(description="Object id within the project (see list_objects).")]
StepId = Annotated[str, Field(description="Story step id on the page (see list_steps).")]
GroupId = Annotated[str, Field(description="Group id on the page (see list_groups).")]
AssetId = Annotated[str, Field(description="Asset id, e.g. 'asset-1a2b3c4d5e6f7a8b' (see list_assets).")]
PluginId = Annotated[str, Field(description="Plugin id, kebab-case, e.g. 'pyramid-builder' (see list_plugins / the bundled catalog).")]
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


def _require_scope(required: str, tool: str) -> None:
    """Enforce the caller's scope (read < write < admin).

    No principal means trusted local stdio with no session scope: full
    access. Otherwise the denial names the required scope so the agent
    can tell the user exactly what to grant.
    """
    principal = mcp_auth.current_principal()
    if principal is None or principal.has_scope(required):
        return
    raise ToolError(
        f'Forbidden: "{tool}" requires the "{required}" scope, but this '
        f'connection ("{principal.name}") has: {principal.scope_label}. '
        "Ask the user to grant a token/session with the "
        f'"{required}" scope; do not retry with the same credentials.'
    )


# --- guide ------------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def get_studio_guide() -> dict[str, Any]:
    """The object model, layout rules, and safe workflow for this studio.

    Call this first in a session if you have not seen the guide. The same
    text is available as the studio://guide resource.
    """
    _require_scope("read", "get_studio_guide")
    return {"guide": GUIDE}


# --- projects ---------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_projects() -> dict[str, Any]:
    """List every project in the library (newest first) with page/object counts."""
    _require_scope("read", "list_projects")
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
    _require_scope("read", "get_project")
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
    _require_scope("write", "create_project")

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
    _require_scope("write", "rename_project")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        project["name"] = domain.validate_name(name, "project name")
        return {"id": project["id"], "name": project["name"]}

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_project(project_id: ProjectId, confirm: Confirm = False) -> dict[str, Any]:
    """Delete a whole project from the library. Requires confirm=true."""
    _require_scope("admin", "delete_project")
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
    _require_scope("read", "list_pages")
    return _read(project_id, lambda p: {"pages": domain.page_summaries(p)})


PageGroupId = Annotated[
    str, Field(description="Page group (sidebar folder) id (see list_page_groups).")
]
Background = Annotated[
    dict[str, Any] | None,
    Field(
        description=(
            "Designed page background {color, pattern: dots|grid|lines|vertical-lines|none, "
            "patternColor?, gradient?: {from, to, angle}}. Omit for the "
            "classic dark dotted look."
        )
    ),
]


@server.tool(annotations=WRITE)
def create_page(
    project_id: ProjectId,
    name: Annotated[str, Field(description="Page name.")],
    parent_page_id: Annotated[
        str | None,
        Field(description="Optional: nest the new page inside this page (nested workspace, max depth 8)."),
    ] = None,
    kind: Annotated[
        str | None,
        Field(description="'canvas' (default, holds objects) or 'document' (Markdown note page)."),
    ] = None,
    markdown: Annotated[
        str | None,
        Field(description="Markdown source for kind='document' (max 200,000 chars)."),
    ] = None,
    background: Background = None,
    group_id: Annotated[
        str | None,
        Field(description="Optional sidebar folder to file the page under (see list_page_groups)."),
    ] = None,
) -> dict[str, Any]:
    """Add a page, optionally nested inside another page.

    Canvas pages hold objects; document pages (kind='document') hold
    Markdown and present as a readable slide. Tip: to make a nested page
    discoverable, also add a container portal on the parent page
    (create_object type='container' with linked_page_id set to the new
    page id).
    """
    _require_scope("write", "create_page")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.create_page(
            project,
            name,
            parent_page_id,
            kind=kind,
            markdown=markdown,
            background=background,
            group_id=group_id,
        )
        return next(s for s in domain.page_summaries(project) if s["id"] == page["id"])

    return _mutate(project_id, work)


@server.tool(annotations=READ_ONLY)
def get_page(project_id: ProjectId, page_id: PageId) -> dict[str, Any]:
    """One page in detail: kind, folder, background, counts, and — for
    document pages — the full Markdown source."""
    _require_scope("read", "get_page")
    return _read(
        project_id,
        lambda p: domain.page_view(p, domain.find_page(p, page_id)),
    )


@server.tool(annotations=WRITE)
def update_page(
    project_id: ProjectId,
    page_id: PageId,
    name: Annotated[str | None, Field(description="New page name.")] = None,
    background: Annotated[
        dict[str, Any] | None,
        Field(
            description=(
                "Designed background {color, pattern, patternColor?, "
                "gradient?}; pass clear_background=true to remove it."
            )
        ),
    ] = None,
    clear_background: Annotated[
        bool, Field(description="Remove the designed background (classic look).")
    ] = False,
    markdown: Annotated[
        str | None,
        Field(description="New Markdown source (document pages only, max 200,000 chars)."),
    ] = None,
    group_id: Annotated[
        str | None,
        Field(description="Sidebar folder to file the page under; pass ungroup=true to remove it from its folder."),
    ] = None,
    ungroup: Annotated[bool, Field(description="Remove the page from its folder.")] = False,
) -> dict[str, Any]:
    """Patch page settings: name, background, note Markdown, folder.

    Only the fields you pass change. Page kind cannot be converted.
    """
    _require_scope("write", "update_page")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        kwargs: dict[str, Any] = {}
        if name is not None:
            kwargs["name"] = name
        if clear_background:
            kwargs["background"] = None
        elif background is not None:
            kwargs["background"] = background
        if markdown is not None:
            kwargs["markdown"] = markdown
        if ungroup:
            kwargs["group_id"] = None
        elif group_id is not None:
            kwargs["group_id"] = group_id
        domain.update_page(project, page, **kwargs)
        return domain.page_view(project, page)

    return _mutate(project_id, work)


@server.tool(annotations=READ_ONLY)
def list_page_groups(project_id: ProjectId) -> dict[str, Any]:
    """List sidebar page folders with member page ids/counts. Folders are
    organizational only — presentation/search order is unchanged."""
    _require_scope("read", "list_page_groups")
    return _read(
        project_id,
        lambda p: {
            "pageGroups": [
                domain.page_group_view(p, g) for g in domain.page_groups_of(p)
            ]
        },
    )


@server.tool(annotations=WRITE)
def create_page_group(
    project_id: ProjectId,
    name: Annotated[str, Field(description="Folder name, e.g. 'Story'.")],
    color: Annotated[
        str | None, Field(description="Folder color dot (CSS color).")
    ] = None,
) -> dict[str, Any]:
    """Create a sidebar folder for pages. File pages with create_page /
    update_page group_id. Orthogonal to page nesting."""
    _require_scope("write", "create_page_group")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        group = domain.create_page_group(project, name, color)
        return domain.page_group_view(project, group)

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def update_page_group(
    project_id: ProjectId,
    group_id: PageGroupId,
    name: Annotated[str | None, Field(description="New folder name.")] = None,
    color: Annotated[str | None, Field(description="Folder color (CSS color).")] = None,
    collapsed: Annotated[
        bool | None, Field(description="Sidebar section collapsed state.")
    ] = None,
) -> dict[str, Any]:
    """Rename/recolor/collapse a sidebar page folder."""
    _require_scope("write", "update_page_group")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        group = domain.find_page_group(project, group_id)
        domain.update_page_group(
            project, group, name=name, color=color, collapsed=collapsed
        )
        return domain.page_group_view(project, group)

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_page_group(
    project_id: ProjectId, group_id: PageGroupId, confirm: Confirm = False
) -> dict[str, Any]:
    """Delete a sidebar folder. Requires confirm=true. Its pages become
    ungrouped — no pages are deleted."""
    _require_scope("admin", "delete_page_group")

    def describe(project: dict[str, Any]) -> dict[str, Any]:
        group = domain.find_page_group(project, group_id)
        return domain.page_group_view(project, group)

    info = _read(project_id, describe)
    if not confirm:
        return _confirm_needed(
            f'deleting folder "{info["name"]}"',
            f'Its {info["pageCount"]} page(s) would become ungrouped (not deleted).',
        )

    def work(project: dict[str, Any]) -> dict[str, Any]:
        group = domain.find_page_group(project, group_id)
        result = domain.delete_page_group(project, group)
        return {"performed": True, "deletedGroupId": group_id, "name": info["name"], **result}

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def rename_page(
    project_id: ProjectId,
    page_id: PageId,
    name: Annotated[str, Field(description="New page name.")],
) -> dict[str, Any]:
    """Rename a page."""
    _require_scope("write", "rename_page")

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
    _require_scope("admin", "delete_page")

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
    "src + alt for images (src may be an asset:<id> reference), "
    "stroke/stroke_width/points for drawings, animation "
    "preset name or object, keyframes timeline object (overrides "
    "animation), rotation static degrees, triggers event-triggered animations, "
    "code + code_trigger for a Code Studio script "
    "(inert data), linked_page_id to make a container a portal, "
    "quiz card {question, kind: flashcard|choice|fill-blank, answer, "
    "choices?, hint?, explanation?} on any object type, "
    "structure config {kind, title, items, options?, reveal?} for type=structure "
    "diagram objects (kinds: cycle flow pyramid radial nested comparison "
    "toggles timeline funnel matrix kanban venn staircase; see "
    "get_studio_guide for item counts/caps — on update it replaces the "
    "whole config), chart config {kind: bar|line|pie, title, rows: "
    "[{label, value, valueExpr?, color?}], xLabel?, yLabel?, showValues?} "
    "for type=chart, slider config {name, label, value, min, max, step, "
    "unit?} for type=slider (defines a {{name}} binding variable), "
    "equation config {states: [LaTeX...], stateIndex?, display?, color?, "
    "fontSize?, align?} for type=equation (derivation states; "
    "\\highlight{...} accents a term; dangerous LaTeX commands rejected)."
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
    _require_scope("read", "list_objects")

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
    _require_scope("read", "get_object")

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
        Field(
            description=(
                "Object type: text, shape, note, image, container, drawing, "
                "structure (diagram-in-one-object; requires the structure "
                "config param), chart (requires the chart config param), "
                "slider (requires the slider config param), or equation "
                "(requires the equation config param)."
            )
        ),
    ],
    text: str | None = None,
    alt: str | None = None,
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
    keyframes: Any | None = None,
    rotation: float | None = None,
    triggers: Any | None = None,
    code: str | None = None,
    code_trigger: str | None = None,
    linked_page_id: str | None = None,
    quiz: Annotated[
        Any | None,
        Field(
            description=(
                "Authored Quiz Mode card for any object type: {question, "
                "kind: flashcard|choice|fill-blank, answer, choices? "
                "(choice only: 2-6 options, answer among them), hint?, "
                "explanation?}. See get_studio_guide."
            )
        ),
    ] = None,
    structure: Annotated[
        Any | None,
        Field(
            description=(
                "Structure config for type=structure: {kind, title, "
                "items: [{label, description?, color?, icon?, children?, "
                "contentType?/content?/pageId?/steps? (toggles only)}], "
                "options?: {direction?, variant?, accent?, showTitle?, "
                "centerLabel?}, reveal?: {mode: all|stagger|click-steps, "
                "staggerMs?, effect?, order?}}. Kinds: cycle flow pyramid radial nested "
                "comparison toggles timeline funnel matrix kanban venn "
                "staircase (per-kind item counts in get_studio_guide)."
            )
        ),
    ] = None,
    chart: Annotated[
        Any | None,
        Field(
            description=(
                "Chart config for type=chart: {kind: bar|line|pie, title, "
                "rows: [{label, value, valueExpr?, color?}] (1-50), "
                "xLabel?, yLabel?, showValues?}. valueExpr is a safe "
                "expression over slider variables (e.g. 'users * 0.4'). "
                "See get_studio_guide."
            )
        ),
    ] = None,
    slider: Annotated[
        Any | None,
        Field(
            description=(
                "Slider variable config for type=slider: {name, label, "
                "value, min, max, step, unit?}. Bindings reference it as "
                "{{name}}. See get_studio_guide."
            )
        ),
    ] = None,
    equation: Annotated[
        Any | None,
        Field(
            description=(
                "Equation config for type=equation: {states: [LaTeX, ...] "
                "(1-12, each <=1000 chars), stateIndex?, display?, color?, "
                "fontSize?, align?: left|center|right}. Multiple states = "
                "a derivation advanced by clicking in presentation; "
                "\\highlight{...} accents a term; {{slider}} bindings "
                "substitute live values; dangerous commands (\\href, "
                "\\includegraphics, \\html..., \\newcommand, ...) are "
                "rejected. See get_studio_guide."
            )
        ),
    ] = None,
) -> dict[str, Any]:
    _require_scope("write", "create_object")
    spec = _object_spec(
        {
            "type": type, "text": text, "alt": alt, "x": x, "y": y, "width": width,
            "height": height, "fill": fill, "color": color,
            "fontSize": font_size, "shape": shape, "src": src,
            "stroke": stroke, "strokeWidth": stroke_width, "points": points,
            "visible": visible, "locked": locked, "animation": animation,
            "keyframes": keyframes, "rotation": rotation, "triggers": triggers,
            "code": code, "codeTrigger": code_trigger,
            "linkedPageId": linked_page_id, "quiz": quiz, "structure": structure,
            "chart": chart, "slider": slider, "equation": equation,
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
        "clear_animation / clear_keyframes / clear_triggers / clear_code / "
        "clear_linked_page / clear_quiz to remove those "
        "properties."
    ),
)
def update_object(
    project_id: ProjectId,
    object_id: ObjectId,
    text: str | None = None,
    alt: str | None = None,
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
    keyframes: Any | None = None,
    rotation: float | None = None,
    triggers: Any | None = None,
    code: str | None = None,
    code_trigger: str | None = None,
    linked_page_id: str | None = None,
    quiz: Annotated[
        Any | None,
        Field(
            description=(
                "Authored Quiz Mode card for any object type: {question, "
                "kind: flashcard|choice|fill-blank, answer, choices? "
                "(choice only: 2-6 options, answer among them), hint?, "
                "explanation?}. See get_studio_guide."
            )
        ),
    ] = None,
    structure: Annotated[
        Any | None,
        Field(
            description=(
                "Structure config for type=structure: {kind, title, "
                "items: [{label, description?, color?, icon?, children?, "
                "contentType?/content?/pageId?/steps? (toggles only)}], "
                "options?: {direction?, variant?, accent?, showTitle?, "
                "centerLabel?}, reveal?: {mode: all|stagger|click-steps, "
                "staggerMs?, effect?, order?}}. Kinds: cycle flow pyramid radial nested "
                "comparison toggles timeline funnel matrix kanban venn "
                "staircase (per-kind item counts in get_studio_guide)."
            )
        ),
    ] = None,
    chart: Annotated[
        Any | None,
        Field(
            description=(
                "Chart config for type=chart: {kind: bar|line|pie, title, "
                "rows: [{label, value, valueExpr?, color?}] (1-50), "
                "xLabel?, yLabel?, showValues?}. valueExpr is a safe "
                "expression over slider variables (e.g. 'users * 0.4'). "
                "See get_studio_guide."
            )
        ),
    ] = None,
    slider: Annotated[
        Any | None,
        Field(
            description=(
                "Slider variable config for type=slider: {name, label, "
                "value, min, max, step, unit?}. Bindings reference it as "
                "{{name}}. See get_studio_guide."
            )
        ),
    ] = None,
    equation: Annotated[
        Any | None,
        Field(
            description=(
                "Equation config for type=equation: {states: [LaTeX, ...] "
                "(1-12, each <=1000 chars), stateIndex?, display?, color?, "
                "fontSize?, align?: left|center|right}. Multiple states = "
                "a derivation advanced by clicking in presentation; "
                "\\highlight{...} accents a term; {{slider}} bindings "
                "substitute live values; dangerous commands (\\href, "
                "\\includegraphics, \\html..., \\newcommand, ...) are "
                "rejected. See get_studio_guide."
            )
        ),
    ] = None,
    clear_animation: bool = False,
    clear_keyframes: bool = False,
    clear_triggers: bool = False,
    clear_code: bool = False,
    clear_linked_page: bool = False,
    clear_quiz: bool = False,
) -> dict[str, Any]:
    _require_scope("write", "update_object")
    spec = _object_spec(
        {
            "text": text, "alt": alt, "x": x, "y": y, "width": width, "height": height,
            "fill": fill, "color": color, "fontSize": font_size,
            "shape": shape, "src": src, "stroke": stroke,
            "strokeWidth": stroke_width, "points": points,
            "visible": visible, "locked": locked, "animation": animation,
            "keyframes": keyframes, "rotation": rotation, "triggers": triggers,
            "code": code, "codeTrigger": code_trigger,
            "linkedPageId": linked_page_id, "quiz": quiz, "structure": structure,
            "chart": chart, "slider": slider, "equation": equation,
        }
    )
    clear = tuple(
        key
        for key, flag in (
            ("animation", clear_animation),
            ("keyframes", clear_keyframes),
            ("triggers", clear_triggers),
            ("code", clear_code),
            ("linkedPageId", clear_linked_page),
            ("quiz", clear_quiz),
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
    _require_scope("admin", "delete_object")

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
                "height?, fill?, color?, fontSize?, shape?, src?, "
                "structure? (required for type=structure), chart? (required for "
                "type=chart), slider? (required for type=slider), equation? "
                "(required for type=equation), quiz?, ...} "
                "(snake_case keys like font_size also accepted). Max 100. "
                "All specs are validated before any object is created."
            )
        ),
    ],
) -> dict[str, Any]:
    """Create many objects on a page atomically (all-or-nothing)."""
    _require_scope("write", "create_objects")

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
    steps: Annotated[
        list[dict[str, Any]] | None,
        Field(
            description=(
                "Optional story steps appended in order: array of {title, "
                "object_temp_ids?, object_ids?, note?}. Members reference "
                "this call's temp ids and/or existing page objects. Max 50."
            )
        ),
    ] = None,
    groups: Annotated[
        list[dict[str, Any]] | None,
        Field(
            description=(
                "Optional groups: array of {name, object_temp_ids?, "
                "object_ids?, visible?, locked?} with at least 2 members "
                "each; groups in one call must not overlap. Max 50."
            )
        ),
    ] = None,
) -> dict[str, Any]:
    """Build a connected diagram in one atomic call — the main building tool.

    Example: objects=[{temp_id:'a',type:'shape',text:'Browser',x:60,y:170},
    {temp_id:'b',type:'shape',text:'Server',x:420,y:170}],
    connections=[{from_temp_id:'a',to_temp_id:'b',label:'request'}],
    steps=[{title:'The request',object_temp_ids:['a','b']}].
    With steps/groups included this ships a full presentation at once.
    Everything is validated first; on any error nothing is created and the
    message lists every problem. Returns created objects/connections/
    steps/groups and the tempIdMap (your temp ids -> real ids).
    """
    _require_scope("write", "create_diagram")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        result = domain.add_diagram(
            project, page, objects, connections,
            raw_steps=steps, raw_groups=groups,
        )
        step_offset = len(domain.steps_of(page)) - len(result["steps"])
        return {
            "createdObjects": [
                domain.object_view(project, page, o) for o in result["objects"]
            ],
            "createdConnections": result["connections"],
            "createdSteps": [
                domain.step_view(step, step_offset + i)
                for i, step in enumerate(result["steps"])
            ],
            "createdGroups": [
                {
                    **domain.group_view(page, g["group"]),
                    "mergedGroupIds": g["mergedGroupIds"],
                    "ungroupedObjectIds": g["ungroupedObjectIds"],
                }
                for g in result["groups"]
            ],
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
    _require_scope("read", "list_connections")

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
    _require_scope("write", "create_connection")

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
    _require_scope("admin", "delete_connection")
    if not confirm:
        return _confirm_needed(f'deleting connection "{connection_id}"', "")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        removed = domain.delete_connection(page, connection_id)
        return {"performed": True, "deletedConnection": removed}

    return _mutate(project_id, work)


# --- story steps ------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_steps(project_id: ProjectId, page_id: PageId) -> dict[str, Any]:
    """List a page's story steps in presentation order (title, note, members)."""
    _require_scope("read", "list_steps")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        steps = [
            domain.step_view(step, i) for i, step in enumerate(domain.steps_of(page))
        ]
        return {"steps": steps, "count": len(steps), "pageId": page_id}

    return _read(project_id, work)


@server.tool(annotations=WRITE)
def create_step(
    project_id: ProjectId,
    page_id: PageId,
    title: Annotated[str, Field(description="Step title, e.g. 'Ask DNS'.")],
    object_ids: Annotated[
        list[str],
        Field(
            description=(
                "Objects revealed when this step arrives (ids on this page; "
                "may be empty for a title beat). Objects in no step are "
                "visible from the start of the presentation."
            )
        ),
    ],
    note: Annotated[
        str | None, Field(description="Optional speaker note shown during presentation.")
    ] = None,
) -> dict[str, Any]:
    """Append a story step to a page's presentation."""
    _require_scope("write", "create_step")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        step = domain.create_step(page, title, object_ids, note)
        return domain.step_view(step, len(domain.steps_of(page)) - 1)

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def update_step(
    project_id: ProjectId,
    page_id: PageId,
    step_id: StepId,
    title: Annotated[str | None, Field(description="New step title.")] = None,
    note: Annotated[str | None, Field(description="New speaker note.")] = None,
    object_ids: Annotated[
        list[str] | None,
        Field(description="Replacement member object ids (on this page)."),
    ] = None,
    clear_note: Annotated[bool, Field(description="Remove the speaker note.")] = False,
) -> dict[str, Any]:
    """Update a story step; omitted fields stay unchanged (camera preserved)."""
    _require_scope("write", "update_step")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        step = domain.find_step(page, step_id)
        domain.update_step(
            page, step, title=title, note=note,
            object_ids=object_ids, clear_note=clear_note,
        )
        index = domain.steps_of(page).index(step)
        return domain.step_view(step, index)

    return _mutate(project_id, work)


@server.tool(annotations=DESTRUCTIVE)
def delete_step(
    project_id: ProjectId, page_id: PageId, step_id: StepId, confirm: Confirm = False
) -> dict[str, Any]:
    """Delete one story step (its objects stay). Requires confirm=true."""
    _require_scope("admin", "delete_step")

    def describe(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        step = domain.find_step(page, step_id)
        return {"title": step.get("title"), "pageName": page.get("name")}

    info = _read(project_id, describe)
    if not confirm:
        return _confirm_needed(
            f'deleting step "{info["title"]}" on page "{info["pageName"]}"',
            "The objects it reveals would stay on the page.",
        )

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        domain.delete_step(page, step_id)
        return {
            "performed": True,
            "deletedStepId": step_id,
            **info,
            "remainingSteps": len(domain.steps_of(page)),
        }

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def reorder_steps(
    project_id: ProjectId,
    page_id: PageId,
    step_ids: Annotated[
        list[str],
        Field(
            description=(
                "Every step id on the page, exactly once, in the new "
                "presentation order (see list_steps)."
            )
        ),
    ],
) -> dict[str, Any]:
    """Reorder a page's story steps (exact permutation of current step ids)."""
    _require_scope("write", "reorder_steps")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        steps = domain.reorder_steps(page, step_ids)
        return {
            "steps": [domain.step_view(step, i) for i, step in enumerate(steps)],
            "count": len(steps),
            "pageId": page_id,
        }

    return _mutate(project_id, work)


# --- groups -----------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_groups(project_id: ProjectId, page_id: PageId) -> dict[str, Any]:
    """List a page's groups with member ids (z-order), visibility, and lock."""
    _require_scope("read", "list_groups")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        groups = [domain.group_view(page, g) for g in domain.groups_of(page)]
        return {"groups": groups, "count": len(groups), "pageId": page_id}

    return _read(project_id, work)


@server.tool(annotations=WRITE)
def create_group(
    project_id: ProjectId,
    page_id: PageId,
    name: Annotated[str, Field(description="Group name, e.g. 'Pyramid'.")],
    object_ids: Annotated[
        list[str],
        Field(
            description=(
                "At least 2 object ids on this page. Objects already in "
                "groups merge those groups into the new one (left-out "
                "members become ungrouped), like grouping in the app. "
                "Locked objects refuse."
            )
        ),
    ],
    visible: Annotated[bool | None, Field(description="Group visibility (default true).")] = None,
    locked: Annotated[bool | None, Field(description="Group lock (default false).")] = None,
) -> dict[str, Any]:
    """Group objects so they select/move/layer as one unit (no nesting)."""
    _require_scope("write", "create_group")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        result = domain.create_group(page, name, object_ids, visible, locked)
        return {
            **domain.group_view(page, result["group"]),
            "mergedGroupIds": result["mergedGroupIds"],
            "ungroupedObjectIds": result["ungroupedObjectIds"],
            "alreadyGrouped": result["alreadyGrouped"],
        }

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def rename_group(
    project_id: ProjectId,
    page_id: PageId,
    group_id: GroupId,
    name: Annotated[str, Field(description="New group name.")],
) -> dict[str, Any]:
    """Rename a group."""
    _require_scope("write", "rename_group")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        group = domain.update_group(page, domain.find_group(page, group_id), name=name)
        return domain.group_view(page, group)

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def update_group(
    project_id: ProjectId,
    page_id: PageId,
    group_id: GroupId,
    name: Annotated[str | None, Field(description="New group name.")] = None,
    visible: Annotated[
        bool | None, Field(description="Hide/show the whole group (members keep own flags).")
    ] = None,
    locked: Annotated[
        bool | None, Field(description="Lock/unlock the whole group (members refuse edits).")
    ] = None,
) -> dict[str, Any]:
    """Update a group's name, visibility, or lock; omitted fields stay unchanged."""
    _require_scope("write", "update_group")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        group = domain.update_group(
            page, domain.find_group(page, group_id),
            name=name, visible=visible, locked=locked,
        )
        return domain.group_view(page, group)

    return _mutate(project_id, work)


@server.tool(annotations=WRITE)
def ungroup(project_id: ProjectId, page_id: PageId, group_id: GroupId) -> dict[str, Any]:
    """Dissolve a group. Non-destructive (objects stay), so no confirm needed."""
    _require_scope("write", "ungroup")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        page = domain.find_page(project, page_id)
        result = domain.ungroup(page, group_id)
        return {
            "performed": True,
            "ungroupedGroupId": group_id,
            "name": result["group"].get("name"),
            "memberIds": result["memberIds"],
        }

    return _mutate(project_id, work)


# --- image assets -----------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def list_assets() -> dict[str, Any]:
    """List uploaded image assets with metadata and reference counts.

    Reference an asset from an image object with src "asset:<id>" (the
    `ref` field). Assets are shared library-wide and travel inside backup
    bundles.
    """
    _require_scope("read", "list_assets")
    with store.connect() as conn:
        assets = asset_store.list_assets(conn)
    return {"assets": assets, "count": len(assets)}


@server.tool(annotations=WRITE)
def upload_asset(
    data_base64: Annotated[
        str,
        Field(description="Base64-encoded image bytes (PNG, JPEG, GIF, or WebP; max 10 MiB). SVG is rejected."),
    ],
    filename: Annotated[
        str | None,
        Field(description="Original filename for display, e.g. 'diagram.png'. Sanitized server-side."),
    ] = None,
    mime_type: Annotated[
        str | None,
        Field(description="Declared MIME type, e.g. 'image/png'. Must match the actual bytes."),
    ] = None,
) -> dict[str, Any]:
    """Upload an image asset from base64 bytes; dedupes identical content.

    The format is sniffed from the bytes (PNG/JPEG/GIF/WebP only, SVG
    rejected). Returns metadata including `ref` ("asset:<id>") to use as an
    image object's src, and `deduped` when the image already existed.
    """
    _require_scope("write", "upload_asset")

    def work() -> dict[str, Any]:
        if len(data_base64) > (asset_store.MAX_ASSET_BYTES * 4 // 3) + 1024:
            raise ToolError("Image is too large (max 10 MiB).")
        try:
            data = base64.b64decode(data_base64, validate=True)
        except (binascii.Error, ValueError):
            raise ToolError("data_base64 is not valid base64.") from None
        with store.connect() as conn:
            return asset_store.upload_asset(conn, data, filename, mime_type)

    return _run(work)


@server.tool(annotations=DESTRUCTIVE)
def delete_asset(asset_id: AssetId, confirm: Confirm = False) -> dict[str, Any]:
    """Delete an uploaded image asset. Requires admin scope + confirm=true.

    Objects referencing it keep their asset: src and render as placeholders
    until replaced. Without confirm, reports reference counts and does
    nothing.
    """
    _require_scope("admin", "delete_asset")

    def work() -> dict[str, Any]:
        with store.connect() as conn:
            meta, _path = asset_store.get_asset(conn, asset_id)
            counts = asset_store.reference_counts(conn).get(
                asset_id, {"objects": 0, "projects": 0}
            )
            if not confirm:
                return _confirm_needed(
                    f'deleting asset "{meta["filename"]}" ({asset_id})',
                    f"It is referenced by {counts['objects']} object(s) in "
                    f"{counts['projects']} project(s); those will show "
                    "placeholders until replaced.",
                )
            deleted = asset_store.delete_asset(conn, asset_id)
        return {
            "performed": True,
            "deletedAssetId": asset_id,
            "filename": deleted["filename"],
            "wasReferencedBy": counts,
        }

    return _run(work)


# --- plugins (marketplace groundwork) ---------------------------------------
# Manifests are stored as data (app.plugins); entry code is never executed
# by this server — it runs only in the app's sandbox, permission-gated.


@server.tool(annotations=READ_ONLY)
def list_plugins() -> dict[str, Any]:
    """List installed plugins (summaries only — no entry code).

    Each summary carries id/name/version/author/description, declared
    permissions, enabled state, install provenance (source), and the
    manifest sha256. The bundled catalog's installable ids are in the
    guide (get_studio_guide, "Plugins").
    """
    _require_scope("read", "list_plugins")
    with store.connect() as conn:
        plugins = [plugin_store.plugin_summary(r) for r in plugin_store.list_plugins(conn)]
    return {"plugins": plugins, "count": len(plugins)}


@server.tool(annotations=WRITE)
def install_plugin(
    catalog_id: Annotated[
        str | None,
        Field(description="Bundled-catalog plugin id to install, e.g. 'pyramid-builder'. Exactly one of catalog_id / manifest."),
    ] = None,
    manifest: Annotated[
        dict[str, Any] | None,
        Field(description="A full ves-plugin manifest dict ({kind:'ves-plugin', manifestVersion:1, id, name, version, description, permissions, entry}). Exactly one of catalog_id / manifest."),
    ] = None,
    enabled: Annotated[
        bool | None,
        Field(description="Enable after install. Omit to enable new installs and preserve the current state on updates."),
    ] = None,
) -> dict[str, Any]:
    """Install (or update) a plugin from the bundled catalog or a manifest.

    The manifest is strictly validated and, for catalog installs, its
    checksum verified against the catalog entry. Installing enables code
    in the user's app sandbox: show the user the returned permission
    summary and get their agreement first, especially if
    permissionChanges.added is non-empty on an update. Entry code is
    never executed by this server.
    """
    _require_scope("write", "install_plugin")
    if (catalog_id is None) == (manifest is None):
        raise ToolError(
            "Pass exactly one of catalog_id (bundled catalog) or manifest "
            "(a full ves-plugin manifest dict)."
        )

    def work() -> dict[str, Any]:
        source: Any = plugin_store.UNSET
        expected_sha256: str | None = None
        raw_manifest: Any = manifest
        if catalog_id is not None:
            catalog = plugin_store.load_bundled_catalog()
            entry = next(
                (e for e in catalog["plugins"] if e["id"] == catalog_id), None
            )
            if entry is None:
                known = ", ".join(e["id"] for e in catalog["plugins"])
                raise ToolError(
                    f'No plugin "{catalog_id}" in the bundled catalog. '
                    f"Available: {known}."
                )
            if "manifest" not in entry:
                raise ToolError(
                    f'Catalog entry "{catalog_id}" is download-only; this '
                    "server does not fetch plugin code over the network. "
                    "Install it from the app's plugin catalog instead."
                )
            raw_manifest = entry["manifest"]
            expected_sha256 = entry["sha256"]
            source = {"registryName": catalog["name"], "catalogId": entry["id"]}
        elif len(json.dumps(manifest).encode("utf-8")) > plugin_store.MAX_PLUGIN_BODY_BYTES:
            raise ToolError("Manifest is too large (max 256 KiB).")
        with store.connect() as conn:
            plugin_id = raw_manifest.get("id") if isinstance(raw_manifest, dict) else None
            existing = (
                plugin_store.get_plugin(conn, plugin_id)
                if isinstance(plugin_id, str)
                else None
            )
            record = plugin_store.install_plugin(
                conn,
                raw_manifest,
                enabled=enabled if enabled is not None else plugin_store.UNSET,
                source=source,
                sha256=expected_sha256,
            )
        summary = plugin_store.plugin_summary(record)
        old_permissions = (
            existing["manifest"].get("permissions", []) if existing else []
        )
        result: dict[str, Any] = {
            "performed": True,
            "installed": summary,
            "permissions": plugin_store.permission_summary(record["manifest"]),
            "permissionChanges": plugin_store.permission_diff(
                old_permissions, record["manifest"].get("permissions", [])
            ),
            "alreadyInstalled": existing is not None,
            "alreadyInstalledSameVersion": bool(
                existing
                and existing["manifest"].get("version") == record["manifest"]["version"]
                and existing["sha256"] == record["sha256"]
            ),
        }
        if existing:
            result["previousVersion"] = existing["manifest"].get("version")
        if result["alreadyInstalledSameVersion"]:
            result["note"] = (
                f'"{summary["name"]}" {summary["version"]} was already '
                "installed with identical content; the record was refreshed."
            )
        return result

    return _run(work)


@server.tool(annotations=DESTRUCTIVE)
def uninstall_plugin(plugin_id: PluginId, confirm: Confirm = False) -> dict[str, Any]:
    """Uninstall a plugin. Requires admin scope + confirm=true.

    Without confirm, describes the installed plugin and does nothing.
    Objects the plugin created stay on their pages as readable cards.
    """
    _require_scope("admin", "uninstall_plugin")

    def work() -> dict[str, Any]:
        with store.connect() as conn:
            existing = plugin_store.get_plugin(conn, plugin_id)
            if existing is None:
                raise ToolError(
                    f'Plugin "{plugin_id}" is not installed. '
                    "Call list_plugins to see what is."
                )
            summary = plugin_store.plugin_summary(existing)
            if not confirm:
                return {
                    **_confirm_needed(
                        f'uninstalling plugin "{summary["name"]}" '
                        f'({plugin_id} {summary["version"]})',
                        "Its tools/object types disappear from the app; "
                        "objects it created remain as readable cards.",
                    ),
                    "plugin": summary,
                }
            plugin_store.delete_plugin(conn, plugin_id)
        return {
            "performed": True,
            "uninstalledPluginId": plugin_id,
            "name": summary["name"],
            "version": summary["version"],
        }

    return _run(work)


@server.tool(annotations=WRITE)
def set_plugin_enabled(
    plugin_id: PluginId,
    enabled: Annotated[
        bool,
        Field(description="true to enable the plugin in the app, false to disable it (keeps it installed)."),
    ],
) -> dict[str, Any]:
    """Enable or disable an installed plugin without uninstalling it."""
    _require_scope("write", "set_plugin_enabled")

    def work() -> dict[str, Any]:
        with store.connect() as conn:
            record = plugin_store.update_plugin(conn, plugin_id, enabled=enabled)
        return {"performed": True, "plugin": plugin_store.plugin_summary(record)}

    return _run(work)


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
    _require_scope("read", "search_library")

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
    _require_scope("read", "export_project")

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
    _require_scope("read", "backup_library")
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
    _require_scope("admin", "restore_backup")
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
            raise ToolError(
                f"Backup bundle is too large (max {store.RESTORE_MAX_BYTES // 1024 // 1024} MiB)."
            )
        with store.connect() as conn:
            return {"performed": True, **store.restore_bundle(conn, bundle)}

    return _run(work)


# --- Dommand (build by commands) ---------------------------------------------

DommandScript = Annotated[
    str,
    Field(
        description=(
            "A complete Dommand script (.dommand.txt): line-based commands "
            "like 'project \"Name\"', 'page \"Intro\" layout:flow', "
            "'circle \"Start\" id:start', 'connect start -> idea'. "
            "Omit x:/y: for auto-layout. See get_studio_guide."
        )
    ),
]
DOMMAND_MAX_CHARS = 2_000_000


@server.tool(annotations=READ_ONLY)
def validate_dommand(script: DommandScript) -> dict[str, Any]:
    """Validate a Dommand script without creating anything.

    Returns ok/errors/warnings with line numbers + did-you-mean
    suggestions, and stats (pages/objects/connections/steps/structures).
    Always validate before build_from_dommand when the script is long.
    """
    _require_scope("read", "validate_dommand")
    if len(script) > DOMMAND_MAX_CHARS:
        raise ToolError(f"Dommand script is too large (max {DOMMAND_MAX_CHARS} chars).")
    return dommand_lang.validate_dommand(script)


@server.tool(annotations=WRITE)
def build_from_dommand(script: DommandScript) -> dict[str, Any]:
    """Build a whole new project in the library from a Dommand script.

    One call creates pages, objects, structures, connections, groups,
    story steps, animation, triggers, code, and note pages. On any
    error nothing is created and the line-numbered errors are returned
    so you can fix and retry. The project appears in the app library.
    """
    _require_scope("write", "build_from_dommand")
    if len(script) > DOMMAND_MAX_CHARS:
        raise ToolError(f"Dommand script is too large (max {DOMMAND_MAX_CHARS} chars).")

    def work() -> dict[str, Any]:
        project, errors, warnings = dommand_lang.parse_dommand(script)
        if project is None or errors:
            return {
                "performed": False,
                "errors": errors,
                "warnings": warnings,
                "message": "Nothing was created. Fix the line errors and call again.",
            }
        with store.connect() as conn:
            store.save_project(conn, project)
        return {
            "performed": True,
            "project": domain.project_summary(project),
            "warnings": warnings,
        }

    return _run(work)


@server.tool(annotations=READ_ONLY)
def export_dommand(project_id: ProjectId) -> dict[str, Any]:
    """Export one project as a Dommand script (.dommand.txt / command.txt).

    Faithful and editable: re-importing the script (app Import, or
    build_from_dommand) rebuilds the project semantically. Use it to
    read a project compactly, edit the text, and rebuild.
    """
    _require_scope("read", "export_dommand")

    def work(project: dict[str, Any]) -> dict[str, Any]:
        filename = f"{store.slugify(str(project.get('name') or 'project'))}.dommand.txt"
        return {"filename": filename, "script": dommand_lang.project_to_dommand(project)}

    return _read(project_id, work)


# --- resources --------------------------------------------------------------


@server.resource("studio://guide", mime_type="text/markdown")
def guide_resource() -> str:
    """Agent guide: object model, layout rules, safe workflow."""
    _require_scope("read", "guide_resource")
    return GUIDE


@server.resource("studio://projects", mime_type="application/json")
def projects_resource() -> str:
    """Library listing (same data as list_projects)."""
    _require_scope("read", "projects_resource")
    with store.connect() as conn:
        return json.dumps({"projects": store.list_project_summaries(conn)}, indent=2)


@server.resource("studio://projects/{project_id}", mime_type="application/json")
def project_resource(project_id: str) -> str:
    """One project's full JSON document."""
    _require_scope("read", "project_resource")
    with store.connect() as conn:
        project = store.load_project(conn, project_id)
    if project is None:
        raise ToolError(f'Project "{project_id}" not found.')
    return json.dumps(project, indent=2)


def _is_loopback(host: str) -> bool:
    if host in ("localhost",):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _http_app(records: list[mcp_auth.TokenRecord], host: str) -> Any:
    """The SDK's streamable-HTTP ASGI app wrapped in auth/rate-limit/CORS.

    Stateless mode: every request authenticates independently, so the
    principal contextvar always matches the presented token (a stateful
    session could otherwise outlive a token change). Body cap matches the
    restore-bundle limit (bundles embed asset bytes).
    """
    kwargs: dict[str, Any] = {
        "streamable_http_path": "/mcp",
        "stateless_http": True,
        "max_request_body_size": store.RESTORE_MAX_BYTES + 2 * 1024 * 1024,
        "host": host,
    }
    allowed_hosts = [
        h.strip()
        for h in os.environ.get("VES_MCP_ALLOWED_HOSTS", "").split(",")
        if h.strip()
    ]
    if allowed_hosts:
        try:
            from mcp.server.transport_security import TransportSecuritySettings

            kwargs["transport_security"] = TransportSecuritySettings(
                enable_dns_rebinding_protection=True,
                allowed_hosts=allowed_hosts,
                allowed_origins=mcp_auth.cors_origins(),
            )
        except ImportError:  # very old SDK: no transport-security knob
            pass
    try:
        app = server.streamable_http_app(**kwargs)
    except TypeError:  # SDK 1.x: settings object instead of kwargs
        settings = getattr(server, "settings", None)
        if settings is not None:
            settings.stateless_http = True
            settings.host = host
        app = server.streamable_http_app()
    return mcp_auth.McpHttpMiddleware(
        app,
        records,
        allowed_origins=mcp_auth.cors_origins(),
        rate_limit=mcp_auth.rate_limit_per_minute(),
    )


def _run_http(host: str, port: int, records: list[mcp_auth.TokenRecord]) -> None:
    import uvicorn  # bundled with the mcp SDK

    app = _http_app(records, host)
    auth_note = (
        f"bearer auth on ({len(records)} token(s): "
        + ", ".join(f"{r.principal.name}={r.principal.scope_label}" for r in records)
        + ")"
        if records
        else "UNAUTHENTICATED (loopback only, explicitly allowed)"
    )
    print(
        f"Leklaro MCP server: http://{host}:{port}/mcp "
        f"(health: /health) — {auth_note}",
        file=sys.stderr,
    )
    if not _is_loopback(host):
        print(
            "WARNING: binding a non-loopback address exposes the library to "
            "your network. Keep tokens secret and terminate TLS at a "
            "reverse proxy; do not expose this port to the internet raw.",
            file=sys.stderr,
        )
    uvicorn.run(app, host=host, port=port, log_level="info")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Leklaro MCP server. Default transport is "
            "stdio (trusted local, no listener); --transport http serves "
            "streamable HTTP at /mcp and requires bearer tokens."
        )
    )
    parser.add_argument(
        "--db",
        metavar="PATH",
        help="SQLite library path (default: backend/studio.db, or $VES_DB_PATH).",
    )
    parser.add_argument(
        "--transport",
        choices=("stdio", "http"),
        default="stdio",
        help="Transport to serve (default: stdio).",
    )
    parser.add_argument(
        "--host",
        default="127.0.0.1",
        help="HTTP bind host (default: 127.0.0.1, loopback only).",
    )
    parser.add_argument(
        "--port", type=int, default=8765, help="HTTP bind port (default: 8765)."
    )
    parser.add_argument(
        "--scope",
        choices=mcp_auth.SCOPES,
        help=(
            "Stdio session scope (read|write|admin): narrow this agent's "
            "access. Equivalent to VES_MCP_SCOPE. Ignored for HTTP, where "
            "each token carries its own scopes."
        ),
    )
    parser.add_argument(
        "--allow-unauthenticated-localhost",
        action="store_true",
        help=(
            "Serve HTTP without tokens. Only honored with a loopback "
            "--host; anyone/anything local then has full library access."
        ),
    )
    args = parser.parse_args(argv)
    if args.db:
        os.environ["VES_DB_PATH"] = args.db

    try:
        records = mcp_auth.load_tokens()
        # Validate rate-limit/CORS config eagerly so typos fail at startup.
        mcp_auth.rate_limit_per_minute()
        session_principal = mcp_auth.session_scope_principal()
    except mcp_auth.AuthConfigError as err:
        print(f"MCP auth configuration error: {err}", file=sys.stderr)
        raise SystemExit(2) from err

    if args.transport == "http":
        if not records:
            if not args.allow_unauthenticated_localhost:
                print(
                    "Refusing to serve HTTP without authentication. Set "
                    "VES_MCP_TOKEN (or VES_MCP_TOKENS) — generate one with: "
                    "python -c \"import secrets; "
                    "print(secrets.token_urlsafe(32))\" — or pass "
                    "--allow-unauthenticated-localhost to serve loopback "
                    "only with no auth.",
                    file=sys.stderr,
                )
                raise SystemExit(2)
            if not _is_loopback(args.host):
                print(
                    "--allow-unauthenticated-localhost only works with a "
                    f"loopback --host, not {args.host!r}. Configure tokens "
                    "to bind beyond loopback.",
                    file=sys.stderr,
                )
                raise SystemExit(2)
        _run_http(args.host, args.port, records)
        return

    # Stdio: trusted local. A session scope narrows this one agent.
    if args.scope:
        session_principal = mcp_auth.Principal("stdio", frozenset({args.scope}))
    if session_principal is not None:
        mcp_auth.set_principal(session_principal)
    # Stdio transport: stdout is the protocol channel — never print to it.
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
