"""Visual Explanation Studio — local backend (Phase 1 skeleton).

FastAPI + SQLite (stdlib sqlite3). Stores each project as versioned JSON plus
queryable metadata, and exposes agent-friendly read/write endpoints over pages
and objects. Local-first: no auth yet (deferred until a hosted/multi-user
version is on the table — see docs/ROADMAP.md).
"""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

DB_PATH = Path(os.environ.get("VES_DB_PATH", Path(__file__).resolve().parent.parent / "studio.db"))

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


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            format_version INTEGER NOT NULL,
            data TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    return conn


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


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


def row_to_project(row: sqlite3.Row) -> dict[str, Any]:
    return json.loads(row["data"])


def get_row(conn: sqlite3.Connection, project_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Project not found")
    return row


def save_project(conn: sqlite3.Connection, project: dict[str, Any]) -> dict[str, Any]:
    project["updatedAt"] = now()
    conn.execute(
        """
        INSERT INTO projects (id, name, format_version, data, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            format_version = excluded.format_version,
            data = excluded.data,
            updated_at = excluded.updated_at
        """,
        (
            project["id"],
            project.get("name", "Untitled Explanation"),
            int(project.get("version", 1)),
            json.dumps(project),
            project.get("createdAt", now()),
            project["updatedAt"],
        ),
    )
    conn.commit()
    return project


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
        rows = conn.execute(
            "SELECT id, name, format_version, created_at, updated_at, data "
            "FROM projects ORDER BY updated_at DESC"
        ).fetchall()
    summaries = []
    for row in rows:
        summary = {k: row[k] for k in ("id", "name", "format_version", "created_at", "updated_at")}
        try:
            pages = json.loads(row["data"]).get("pages", [])
        except (ValueError, AttributeError):
            pages = []
        summary["pageCount"] = len(pages)
        summary["objectCount"] = sum(len(p.get("objects", [])) for p in pages if isinstance(p, dict))
        summaries.append(summary)
    return summaries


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
        return save_project(conn, project)


@app.get("/projects/{project_id}")
def get_project(project_id: str) -> dict[str, Any]:
    with db() as conn:
        return row_to_project(get_row(conn, project_id))


@app.put("/projects/{project_id}")
def replace_project(project_id: str, payload: ProjectIn) -> dict[str, Any]:
    project = payload.model_dump()
    project["id"] = project_id
    with db() as conn:
        existing = row_to_project(get_row(conn, project_id))
        project.setdefault("createdAt", existing.get("createdAt", now()))
        return save_project(conn, project)


@app.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str) -> None:
    with db() as conn:
        get_row(conn, project_id)
        conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        conn.commit()


@app.get("/projects/{project_id}/pages")
def list_pages(project_id: str) -> list[dict[str, Any]]:
    with db() as conn:
        project = row_to_project(get_row(conn, project_id))
    return [
        {
            "id": page.get("id"),
            "name": page.get("name"),
            "objectCount": len(page.get("objects", [])),
            "connectionCount": len(page.get("connections", [])),
        }
        for page in project.get("pages", [])
    ]


@app.get("/projects/{project_id}/objects")
def list_objects(project_id: str) -> list[dict[str, Any]]:
    """Flattened objects across pages — the agent-friendly read view."""
    with db() as conn:
        project = row_to_project(get_row(conn, project_id))
    flattened: list[dict[str, Any]] = []
    for page in project.get("pages", []):
        for obj in page.get("objects", []):
            flattened.append({**obj, "pageId": page.get("id"), "pageName": page.get("name")})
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
        project = row_to_project(get_row(conn, project_id))
        page = next((p for p in project.get("pages", []) if p.get("id") == payload.page_id), None)
        if page is None:
            raise HTTPException(status_code=404, detail="Page not found")
        if any(o.get("id") == obj["id"] for o in page.get("objects", [])):
            raise HTTPException(status_code=409, detail="Object id already exists on this page")
        page.setdefault("objects", []).append(obj)
        save_project(conn, project)
    return obj
