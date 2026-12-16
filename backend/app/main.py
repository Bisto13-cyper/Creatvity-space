"""Visual Explanation Studio — local backend.

FastAPI + SQLite (stdlib sqlite3). Stores each project as versioned JSON plus
queryable metadata, and exposes agent-friendly read/write endpoints over pages
and objects. Local-first: no auth yet (deferred until a hosted/multi-user
version is on the table — see docs/ROADMAP.md).

Persistence, search, and backup/restore live in ``app.store`` so the MCP
server (``backend/mcp_server.py``) shares exactly the same library logic;
this module is only the HTTP front door.
"""

from __future__ import annotations

import json
import time
import uuid
from collections import defaultdict, deque
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from . import assets as asset_store
from . import plugins as plugin_store
from . import store
from .store import StudioError

app = FastAPI(title="Visual Explanation Studio API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",  # vite preview
        "http://127.0.0.1:4173",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)


def db():
    return store.connect()


def now() -> str:
    return store.now()


class ProjectIn(BaseModel):
    """A full project document (see AGENT.md for the format)."""

    format: str = "visual-explanation-studio"
    version: int = 1
    id: str | None = None
    name: str = "Untitled Explanation"
    pages: list[dict[str, Any]] = Field(default_factory=list)
    activePageId: str | None = None

    model_config = {"extra": "allow"}


class ObjectIn(BaseModel):
    page_id: str
    object: dict[str, Any]


def _http(err: StudioError) -> HTTPException:
    return HTTPException(status_code=err.status_code, detail=str(err))


def _require(conn, project_id: str) -> dict[str, Any]:
    try:
        return store.require_project(conn, project_id)
    except StudioError as err:
        raise _http(err) from err


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "visual-explanation-studio"}


@app.get("/projects")
def list_projects() -> list[dict[str, Any]]:
    """Library listing: metadata plus page/object counts for the UI.

    Create/update already return the full project including `id` and the
    server-stamped `updatedAt`; `updated_at` here mirrors that timestamp.
    """
    with db() as conn:
        return store.list_project_summaries(conn)


@app.post("/projects", status_code=201)
def create_project(payload: ProjectIn) -> dict[str, Any]:
    project = payload.model_dump()
    project["id"] = project.get("id") or f"project-{uuid.uuid4().hex[:8]}"
    project.setdefault("createdAt", now())
    if not project["pages"]:
        page_id = f"page-{uuid.uuid4().hex[:8]}"
        project["pages"] = [{"id": page_id, "name": "Page 1", "objects": [], "connections": []}]
        project["activePageId"] = page_id
    with db() as conn:
        return store.save_project(conn, project)


@app.get("/projects/{project_id}")
def get_project(project_id: str) -> dict[str, Any]:
    with db() as conn:
        return _require(conn, project_id)


@app.put("/projects/{project_id}")
def replace_project(project_id: str, payload: ProjectIn) -> dict[str, Any]:
    project = payload.model_dump()
    project["id"] = project_id
    with db() as conn:
        existing = _require(conn, project_id)
        project.setdefault("createdAt", existing.get("createdAt", now()))
        return store.save_project(conn, project)


@app.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str) -> None:
    with db() as conn:
        _require(conn, project_id)
        conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        conn.commit()


@app.get("/projects/{project_id}/pages")
def list_pages(project_id: str) -> list[dict[str, Any]]:
    with db() as conn:
        project = _require(conn, project_id)
    paths = store.page_paths(project.get("pages", []))
    group_names = {
        g.get("id"): g.get("name")
        for g in project.get("pageGroups", []) or []
        if isinstance(g, dict)
    }
    return [
        {
            "id": page.get("id"),
            "name": page.get("name"),
            "parentPageId": page.get("parentPageId"),
            "path": paths.get(page.get("id"), page.get("name")),
            "kind": "document" if page.get("kind") == "document" else "canvas",
            "groupId": page.get("groupId"),
            "groupName": group_names.get(page.get("groupId")),
            "background": page.get("background"),
            "objectCount": len(page.get("objects", [])),
            "connectionCount": len(page.get("connections", [])),
        }
        for page in project.get("pages", [])
    ]


@app.get("/projects/{project_id}/objects")
def list_objects(project_id: str) -> list[dict[str, Any]]:
    """Flattened objects across pages — the agent-friendly read view."""
    with db() as conn:
        project = _require(conn, project_id)
    paths = store.page_paths(project.get("pages", []))
    flattened: list[dict[str, Any]] = []
    for page in project.get("pages", []):
        for obj in page.get("objects", []):
            flattened.append(
                {
                    **obj,
                    "pageId": page.get("id"),
                    "pageName": page.get("name"),
                    "pagePath": paths.get(page.get("id"), page.get("name")),
                }
            )
    return flattened


@app.post("/projects/{project_id}/objects", status_code=201)
def add_object(project_id: str, payload: ObjectIn) -> dict[str, Any]:
    """Let an agent (or any client) add one object to a page."""
    obj = dict(payload.object)
    if "type" not in obj:
        raise HTTPException(status_code=422, detail="Object must have a 'type'")
    obj.setdefault("id", f"{obj['type']}-{uuid.uuid4().hex[:8]}")
    obj.setdefault("position", {"x": 120, "y": 120})
    obj.setdefault("size", {"width": 220, "height": 130})
    obj.setdefault("properties", {})
    obj.setdefault("children", [])
    obj.setdefault("connections", [])

    with db() as conn:
        project = _require(conn, project_id)
        page = next((p for p in project.get("pages", []) if p.get("id") == payload.page_id), None)
        if page is None:
            raise HTTPException(status_code=404, detail="Page not found")
        if page.get("kind") == "document":
            raise HTTPException(
                status_code=422,
                detail="That page is a document (note) page — it holds Markdown, not objects",
            )
        if any(o.get("id") == obj["id"] for o in page.get("objects", [])):
            raise HTTPException(status_code=409, detail="Object id already exists on this page")
        page.setdefault("objects", []).append(obj)
        store.save_project(conn, project)
    return obj


# --- Backup / restore / export (Phase 9) ----------------------------------
# Bundle format and restore semantics live in app.store (shared with MCP).


@app.get("/backup")
def backup_library() -> dict[str, Any]:
    """Whole-library backup bundle (all stored projects, newest first)."""
    with db() as conn:
        return store.backup_bundle(conn)


@app.post("/restore")
async def restore_library(request: Request) -> dict[str, Any]:
    """Restore a backup bundle, creating copies on id collision.

    Returns {"created": [{id, name, copiedFrom?}], "skipped": n,
    "errors": [str]}. A malformed bundle (wrong kind, newer version, too
    many/large) is a 400/413; individual bad projects are skipped and
    reported so one rotten entry cannot block the rest.
    """
    body = await request.body()
    if len(body) > store.RESTORE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Backup bundle is too large")
    try:
        bundle = json.loads(body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Backup bundle is not valid JSON")
    with db() as conn:
        try:
            return store.restore_bundle(conn, bundle)
        except StudioError as err:
            raise _http(err) from err


@app.get("/projects/{project_id}/export")
def export_project(project_id: str) -> JSONResponse:
    """One project as a downloadable JSON file (Content-Disposition)."""
    with db() as conn:
        project = _require(conn, project_id)
    filename = f"{store.slugify(str(project.get('name') or 'project'))}.ves.json"
    return JSONResponse(
        content=project,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# --- Image assets ---------------------------------------------------------
# Uploads are validated by content in app.assets (PNG/JPEG/GIF/WebP only;
# SVG is rejected as scriptable). REST is local-first without auth (see
# module docstring), so uploads additionally get a simple per-client rate
# cap; the MCP front door gates asset deletion behind the admin scope.

_UPLOAD_RATE_LIMIT = 120  # uploads per client per minute
_upload_log: dict[str, deque[float]] = defaultdict(deque)


def _check_upload_rate(request: Request) -> None:
    client = request.client.host if request.client else "unknown"
    now = time.monotonic()
    log = _upload_log[client]
    while log and log[0] < now - 60:
        log.popleft()
    if len(log) >= _UPLOAD_RATE_LIMIT:
        raise HTTPException(
            status_code=429,
            detail="Too many uploads; wait a minute and try again.",
            headers={"Retry-After": "60"},
        )
    log.append(now)


@app.post("/assets", status_code=201)
async def upload_asset(request: Request, file: UploadFile = File(...)) -> dict[str, Any]:
    """Upload one image (multipart field ``file``); dedupes by content.

    Returns asset metadata including ``ref`` ("asset:<id>") for use as an
    image object's src, plus ``deduped`` when identical bytes existed.
    """
    _check_upload_rate(request)
    data = await file.read(asset_store.MAX_ASSET_BYTES + 1)
    with db() as conn:
        try:
            return asset_store.upload_asset(conn, data, file.filename, file.content_type)
        except StudioError as err:
            raise _http(err) from err


@app.get("/assets")
def list_assets() -> list[dict[str, Any]]:
    """Asset metadata (newest first) with library reference counts."""
    with db() as conn:
        return asset_store.list_assets(conn)


@app.get("/assets/{asset_id}")
def get_asset(asset_id: str, request: Request) -> Response:
    """Serve asset bytes. Ids are server-generated; anything else 404s.

    Content is immutable per id, so responses cache hard (private: this is
    a local library, not a CDN). nosniff + a sandbox CSP keep even a
    hypothetical sniffing browser from treating bytes as active content.
    """
    with db() as conn:
        try:
            meta, path = asset_store.get_asset(conn, asset_id)
        except StudioError as err:
            raise _http(err) from err
    etag = f'"{meta["sha256"]}"'
    headers = {
        "ETag": etag,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Content-Disposition": f'inline; filename="{meta["filename"]}"',
    }
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return FileResponse(path, media_type=meta["mime"], headers=headers)


@app.delete("/assets/{asset_id}", status_code=204)
def delete_asset(asset_id: str) -> None:
    """Delete an asset file + metadata. Referencing objects keep their
    asset: reference and render as placeholders until replaced."""
    with db() as conn:
        try:
            asset_store.delete_asset(conn, asset_id)
        except StudioError as err:
            raise _http(err) from err


# --- Plugins (marketplace groundwork) -------------------------------------
# Validation, checksums, registry format, and the installed_plugins table
# live in app.plugins (shared with MCP); see docs/PLUGIN-MARKETPLACE.md.
# Plugin entry code is stored as data and never executed server-side.


async def _json_body(request: Request, max_bytes: int, label: str) -> Any:
    body = await request.body()
    if len(body) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"{label} is too large (max {max_bytes // 1024} KiB).",
        )
    try:
        return json.loads(body)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"{label} is not valid JSON.")


@app.get("/plugins")
def list_plugins() -> dict[str, Any]:
    """Installed plugin records: {manifest, enabled, installedAt,
    updatedAt, source, sha256}."""
    with db() as conn:
        return {"plugins": plugin_store.list_plugins(conn)}


@app.post("/plugins", status_code=201)
async def install_plugin(request: Request) -> dict[str, Any]:
    """Install or update a plugin: {manifest, enabled?, source?, sha256?}.

    Upserts by manifest id, preserving installedAt; omitted enabled/source
    preserve the existing record on update (never silently re-enables).
    A supplied sha256 must match the canonical-manifest checksum.
    """
    payload = await _json_body(
        request, plugin_store.MAX_PLUGIN_BODY_BYTES, "Plugin install body"
    )
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="Body must be a JSON object.")
    with db() as conn:
        try:
            return plugin_store.install_plugin(
                conn,
                payload.get("manifest"),
                enabled=payload.get("enabled", plugin_store.UNSET),
                source=payload.get("source", plugin_store.UNSET),
                sha256=payload.get("sha256"),
            )
        except StudioError as err:
            raise _http(err) from err


# Catalog routes precede /plugins/{plugin_id} so "catalog" is never an id.
@app.get("/plugins/catalog")
def plugin_catalog() -> dict[str, Any]:
    """The bundled plugin registry (catalog/registry.json, validated)."""
    try:
        return plugin_store.load_bundled_catalog()
    except StudioError as err:
        raise _http(err) from err


@app.post("/plugins/catalog/import")
async def import_plugin_catalog(request: Request) -> dict[str, Any]:
    """Validate an external registry document WITHOUT installing anything.

    Returns entry summaries (metadata + hasManifest/hasDownloadUrl, no
    embedded manifest code) so the UI can present it for review; installs
    then go through POST /plugins one plugin at a time.
    """
    payload = await _json_body(
        request, plugin_store.MAX_REGISTRY_BODY_BYTES, "Registry document"
    )
    registry, errors = plugin_store.validate_registry(payload)
    if registry is None:
        raise HTTPException(status_code=422, detail="; ".join(errors))
    result: dict[str, Any] = {"name": registry["name"]}
    if registry.get("description"):
        result["description"] = registry["description"]
    if registry.get("homepage"):
        result["homepage"] = registry["homepage"]
    result["count"] = len(registry["plugins"])
    result["plugins"] = [
        plugin_store.registry_entry_summary(entry) for entry in registry["plugins"]
    ]
    return result


@app.put("/plugins/{plugin_id}")
async def update_plugin(plugin_id: str, request: Request) -> dict[str, Any]:
    """Patch an installed plugin: {enabled?, manifest?, source?} (404 if
    absent; a supplied manifest's id must match the path)."""
    payload = await _json_body(
        request, plugin_store.MAX_PLUGIN_BODY_BYTES, "Plugin update body"
    )
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="Body must be a JSON object.")
    with db() as conn:
        try:
            return plugin_store.update_plugin(
                conn,
                plugin_id,
                enabled=payload.get("enabled", plugin_store.UNSET),
                raw_manifest=payload.get("manifest", plugin_store.UNSET),
                source=payload.get("source", plugin_store.UNSET),
            )
        except StudioError as err:
            raise _http(err) from err


@app.delete("/plugins/{plugin_id}", status_code=204)
def delete_plugin(plugin_id: str) -> Response:
    """Uninstall a plugin (404 if absent). Its objects stay as cards."""
    with db() as conn:
        try:
            plugin_store.delete_plugin(conn, plugin_id)
        except StudioError as err:
            raise _http(err) from err
    return Response(status_code=204)


# --- Library search -------------------------------------------------------


@app.get("/search")
def search_library(q: str = Query(default="")) -> list[dict[str, Any]]:
    """Search stored projects by name and content text.

    Multi-word queries use AND semantics (every term must appear in an
    entry). Returns at most 20 projects (most recently updated first), each
    with at most 5 matches. An empty/blank `q` is a 400 — there is nothing
    to search for. A project whose *name* matches is included even with no
    content matches (its `matches` list may then be empty).
    """
    with db() as conn:
        try:
            return store.search_projects(conn, q)
        except StudioError as err:
            raise _http(err) from err
