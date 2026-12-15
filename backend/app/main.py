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

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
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



def _page_paths(pages: list[Any]) -> dict[str, str]:
    """Breadcrumb path per page id for nested pages (cycle/dangling-safe)."""
    by_id = {pg.get("id"): pg for pg in pages if isinstance(pg, dict) and pg.get("id")}
    paths: dict[str, str] = {}
    for page in pages:
        if not isinstance(page, dict) or not page.get("id"):
            continue
        names: list[str] = []
        seen: set[str] = set()
        cur: dict[str, Any] | None = page
        while cur is not None and cur.get("id") not in seen:
            seen.add(cur.get("id"))
            names.append(str(cur.get("name") or ""))
            parent_id = cur.get("parentPageId")
            cur = by_id.get(parent_id) if isinstance(parent_id, str) else None
        paths[page["id"]] = " / ".join(reversed(names))
    return paths

@app.get("/projects/{project_id}/pages")
def list_pages(project_id: str) -> list[dict[str, Any]]:
    with db() as conn:
        project = row_to_project(get_row(conn, project_id))
    paths = _page_paths(project.get("pages", []))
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
        project = row_to_project(get_row(conn, project_id))
    paths = _page_paths(project.get("pages", []))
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
        project = row_to_project(get_row(conn, project_id))
        page = next((p for p in project.get("pages", []) if p.get("id") == payload.page_id), None)
        if page is None:
            raise HTTPException(status_code=404, detail="Page not found")
        if any(o.get("id") == obj["id"] for o in page.get("objects", [])):
            raise HTTPException(status_code=409, detail="Object id already exists on this page")
        page.setdefault("objects", []).append(obj)
        save_project(conn, project)
    return obj



# --- Backup / restore / export (Phase 9) ----------------------------------
# A library backup is one JSON bundle:
#   {"kind": "ves-library-backup", "version": 1, "exportedAt": ..., "projects": [...]}
# The frontend speaks the same format, so a bundle downloaded from either
# side restores on the other. Restore never overwrites: id collisions get a
# fresh id (and a " (copy)" name), and per-project failures are reported
# instead of aborting the whole restore.

BACKUP_KIND = "ves-library-backup"
BACKUP_VERSION = 1
RESTORE_MAX_PROJECTS = 200
RESTORE_MAX_BYTES = 32 * 1024 * 1024  # 32 MiB of JSON is plenty locally


def _slugify(name: str, fallback: str = "project") -> str:
    slug = "".join(c if c.isalnum() else "-" for c in name.lower())
    slug = "-".join(part for part in slug.split("-") if part)[:60].strip("-")
    return slug or fallback


@app.get("/backup")
def backup_library() -> dict[str, Any]:
    """Whole-library backup bundle (all stored projects, newest first)."""
    with db() as conn:
        rows = conn.execute(
            "SELECT data FROM projects ORDER BY updated_at DESC"
        ).fetchall()
    projects = []
    for row in rows:
        try:
            projects.append(json.loads(row["data"]))
        except (ValueError, AttributeError):
            continue  # a corrupt row must not break the whole backup
    return {
        "kind": BACKUP_KIND,
        "version": BACKUP_VERSION,
        "exportedAt": now(),
        "projects": projects,
    }


@app.post("/restore")
async def restore_library(request: Request) -> dict[str, Any]:
    """Restore a backup bundle, creating copies on id collision.

    Returns {"created": [{id, name, copiedFrom?}], "skipped": n,
    "errors": [str]}. A malformed bundle (wrong kind, newer version, too
    many/large) is a 400/413; individual bad projects are skipped and
    reported so one rotten entry cannot block the rest.
    """
    body = await request.body()
    if len(body) > RESTORE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Backup bundle is too large")
    try:
        bundle = json.loads(body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Backup bundle is not valid JSON")
    if not isinstance(bundle, dict) or bundle.get("kind") != BACKUP_KIND:
        raise HTTPException(
            status_code=400,
            detail=f"Not a library backup bundle (expected kind '{BACKUP_KIND}')",
        )
    version = bundle.get("version")
    if isinstance(version, (int, float)) and version > BACKUP_VERSION:
        raise HTTPException(
            status_code=400,
            detail=f"Backup version {version} is newer than this server supports (v{BACKUP_VERSION})",
        )
    entries = bundle.get("projects")
    if not isinstance(entries, list):
        raise HTTPException(status_code=400, detail="Backup bundle has no 'projects' array")
    if len(entries) > RESTORE_MAX_PROJECTS:
        raise HTTPException(
            status_code=413,
            detail=f"Backup bundle has too many projects (max {RESTORE_MAX_PROJECTS})",
        )

    created: list[dict[str, Any]] = []
    errors: list[str] = []
    skipped = 0
    with db() as conn:
        existing_ids = {
            row["id"] for row in conn.execute("SELECT id FROM projects").fetchall()
        }
        for index, entry in enumerate(entries):
            label = (
                entry.get("name")
                if isinstance(entry, dict) and isinstance(entry.get("name"), str)
                else f"project {index + 1}"
            )
            if not isinstance(entry, dict):
                skipped += 1
                errors.append(f"Skipped '{label}': not a project object")
                continue
            if entry.get("format") not in (None, "visual-explanation-studio"):
                skipped += 1
                errors.append(f"Skipped '{label}': wrong format '{entry.get('format')}'")
                continue
            entry_version = entry.get("version")
            if isinstance(entry_version, (int, float)) and entry_version > 1:
                skipped += 1
                errors.append(
                    f"Skipped '{label}': format version {entry_version} is newer than supported (v1)"
                )
                continue
            if not isinstance(entry.get("pages"), list) or not entry["pages"]:
                skipped += 1
                errors.append(f"Skipped '{label}': project has no pages")
                continue
            project = dict(entry)
            original_id = project.get("id") if isinstance(project.get("id"), str) else None
            copied_from = None
            if not original_id or original_id in existing_ids:
                if original_id:
                    copied_from = original_id
                    name = str(project.get("name") or "Untitled Explanation")
                    if not name.rstrip().lower().endswith("(copy)"):
                        project["name"] = f"{name} (copy)"
                project["id"] = f"project-{uuid.uuid4().hex[:8]}"
            project.setdefault("format", "visual-explanation-studio")
            project.setdefault("version", 1)
            project.setdefault("name", "Untitled Explanation")
            project.setdefault("createdAt", now())
            if not project.get("activePageId"):
                first = project["pages"][0]
                project["activePageId"] = first.get("id") if isinstance(first, dict) else None
            save_project(conn, project)
            existing_ids.add(project["id"])
            record: dict[str, Any] = {"id": project["id"], "name": project["name"]}
            if copied_from:
                record["copiedFrom"] = copied_from
            created.append(record)
    return {"created": created, "skipped": skipped, "errors": errors}


@app.get("/projects/{project_id}/export")
def export_project(project_id: str) -> JSONResponse:
    """One project as a downloadable JSON file (Content-Disposition)."""
    with db() as conn:
        project = row_to_project(get_row(conn, project_id))
    filename = f"{_slugify(str(project.get('name') or 'project'))}.ves.json"
    return JSONResponse(
        content=project,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# --- Library search -------------------------------------------------------
# Parses stored project JSON in Python and substring-matches extracted text.
# Fine at local-library scale; if projects grow large, migrate the extracted
# text into a SQLite FTS5 virtual table and query that instead.

SEARCH_MAX_PROJECTS = 20
SEARCH_MAX_MATCHES_PER_PROJECT = 5


def _snippet(text: str, terms: list[str], radius: int = 56) -> str:
    flat = " ".join(str(text).split())
    lower = flat.lower()
    first, first_len = -1, 0
    for term in terms:
        idx = lower.find(term)
        if idx >= 0 and (first < 0 or idx < first):
            first, first_len = idx, len(term)
    if first < 0:
        return flat[: radius * 2] + ("…" if len(flat) > radius * 2 else "")
    start = max(0, first - radius)
    end = min(len(flat), first + first_len + radius)
    return ("…" if start > 0 else "") + flat[start:end] + ("…" if end < len(flat) else "")


def _matches(terms: list[str], *texts: str) -> bool:
    haystack = "\n".join(str(t) for t in texts).lower()
    return all(term in haystack for term in terms)


def _project_search_matches(project: dict[str, Any], terms: list[str]) -> list[dict[str, Any]]:
    """Extract searchable text (objects, pages, steps, connections, groups)."""
    matches: list[dict[str, Any]] = []
    paths = _page_paths(project.get("pages", []))

    def add(kind: str, page: dict[str, Any], text: str, object_id: str | None = None) -> None:
        if len(matches) < SEARCH_MAX_MATCHES_PER_PROJECT:
            matches.append(
                {
                    "pageId": page.get("id"),
                    "pageName": page.get("name"),
                    "pagePath": paths.get(page.get("id"), page.get("name")),
                    "objectId": object_id,
                    "kind": kind,
                    "snippet": _snippet(text, terms),
                }
            )

    for page in project.get("pages", []):
        if not isinstance(page, dict):
            continue
        page_name = str(page.get("name") or "")
        objects = [o for o in page.get("objects", []) if isinstance(o, dict)]
        by_id = {o.get("id"): o for o in objects}

        def obj_text(o: dict[str, Any]) -> str:
            props = o.get("properties") or {}
            return str(props.get("text") or "")

        if _matches(terms, page_name):
            add("page", page, page_name)
        for obj in objects:
            text = obj_text(obj)
            if _matches(terms, text, str(obj.get("type") or ""), page_name, paths.get(page.get("id"), "")):
                add("object", page, text or str(obj.get("type") or ""), obj.get("id"))
        for group in page.get("groups", []) or []:
            if isinstance(group, dict) and _matches(terms, str(group.get("name") or "")):
                add("group", page, str(group.get("name") or ""))
        for conn in page.get("connections", []) or []:
            if not isinstance(conn, dict):
                continue
            label = str(conn.get("label") or "")
            endpoints = " ".join(
                obj_text(by_id[e]) for e in (conn.get("fromId"), conn.get("toId")) if e in by_id
            )
            if _matches(terms, label, endpoints):
                add("connection", page, label or endpoints)
        for step in page.get("steps", []) or []:
            if not isinstance(step, dict):
                continue
            text = f"{step.get('title') or ''}\n{step.get('note') or ''}"
            if _matches(terms, text):
                add("step", page, text)
    return matches


@app.get("/search")
def search_library(q: str = Query(default="")) -> list[dict[str, Any]]:
    """Search stored projects by name and content text.

    Multi-word queries use AND semantics (every term must appear in an
    entry). Returns at most SEARCH_MAX_PROJECTS projects (most recently
    updated first), each with at most SEARCH_MAX_MATCHES_PER_PROJECT
    matches. An empty/blank `q` is a 400 — there is nothing to search for.
    A project whose *name* matches is included even with no content
    matches (its `matches` list may then be empty).
    """
    terms = q.lower().split()
    if not terms:
        raise HTTPException(status_code=400, detail="Query parameter 'q' must not be empty")
    with db() as conn:
        rows = conn.execute(
            "SELECT id, name, updated_at, data FROM projects ORDER BY updated_at DESC"
        ).fetchall()
    results: list[dict[str, Any]] = []
    for row in rows:
        if len(results) >= SEARCH_MAX_PROJECTS:
            break
        try:
            project = json.loads(row["data"])
        except (ValueError, AttributeError):
            continue
        matches = _project_search_matches(project, terms)
        if matches or _matches(terms, row["name"]):
            results.append(
                {
                    "projectId": row["id"],
                    "projectName": row["name"],
                    "updatedAt": row["updated_at"],
                    "matches": matches,
                }
            )
    return results
