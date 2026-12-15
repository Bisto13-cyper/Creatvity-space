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
import uuid
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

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
    return [
        {
            "id": page.get("id"),
            "name": page.get("name"),
            "parentPageId": page.get("parentPageId"),
            "path": paths.get(page.get("id"), page.get("name")),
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
