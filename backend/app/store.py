"""Shared library storage for Leklaro.

This module is the single implementation of project persistence used by both
front doors onto the library:

- the FastAPI app (``app.main``) that the web UI syncs to, and
- the MCP server (``backend/mcp_server.py``) that AI agents connect to.

Both read/write the same SQLite database (``backend/studio.db`` by default,
override with the ``VES_DB_PATH`` environment variable), so a project an
agent creates over MCP appears in the app's library and vice versa.

Stdlib only — importing this module must never require FastAPI or the MCP
SDK, so either front door can run with only its own dependencies installed.
"""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECT_FORMAT = "visual-explanation-studio"
PROJECT_FORMAT_VERSION = 1

BACKUP_KIND = "ves-library-backup"
BACKUP_VERSION = 1
RESTORE_MAX_PROJECTS = 200
# Bundles embed asset bytes (base64), so the cap is generous; per-asset and
# total-asset caps in app.assets bound the decoded payload.
RESTORE_MAX_BYTES = 96 * 1024 * 1024

SEARCH_MAX_PROJECTS = 20
SEARCH_MAX_MATCHES_PER_PROJECT = 5

_DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "studio.db"


class StudioError(Exception):
    """A library operation failed in a way the caller should see.

    ``status_code`` lets the HTTP layer map it to a response code; the MCP
    layer surfaces ``str(error)`` as the tool error message.
    """

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def db_path() -> Path:
    """SQLite path, read from the environment on every call.

    Reading per call (rather than once at import) keeps tests and tools
    honest: set ``VES_DB_PATH`` and the next operation uses it.
    """
    return Path(os.environ.get("VES_DB_PATH", _DEFAULT_DB_PATH))


def connect() -> sqlite3.Connection:
    """Open the library database, creating the schema if needed."""
    path = db_path()
    if str(path) != ":memory:":
        path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10)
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


def uid(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def load_project(conn: sqlite3.Connection, project_id: str) -> dict[str, Any] | None:
    """The full project document, or None if there is no such project."""
    row = conn.execute("SELECT data FROM projects WHERE id = ?", (project_id,)).fetchone()
    if row is None:
        return None
    return json.loads(row["data"])


def require_project(conn: sqlite3.Connection, project_id: str) -> dict[str, Any]:
    project = load_project(conn, project_id)
    if project is None:
        raise StudioError("Project not found", status_code=404)
    return project


def save_project(conn: sqlite3.Connection, project: dict[str, Any]) -> dict[str, Any]:
    """Insert or replace a project, stamping ``updatedAt`` server-side."""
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


def delete_project(conn: sqlite3.Connection, project_id: str) -> None:
    require_project(conn, project_id)
    conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
    conn.commit()


def list_project_summaries(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Library listing: metadata plus page/object counts, newest first."""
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
        summary["objectCount"] = sum(
            len(p.get("objects", [])) for p in pages if isinstance(p, dict)
        )
        summaries.append(summary)
    return summaries


def page_paths(pages: list[Any]) -> dict[str, str]:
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


def slugify(name: str, fallback: str = "project") -> str:
    slug = "".join(c if c.isalnum() else "-" for c in name.lower())
    slug = "-".join(part for part in slug.split("-") if part)[:60].strip("-")
    return slug or fallback


# --- Backup / restore ------------------------------------------------------
# A library backup is one JSON bundle:
#   {"kind": "ves-library-backup", "version": 1, "exportedAt": ...,
#    "projects": [...], "assets": [...]}
# The optional "assets" array embeds uploaded image bytes (base64) so
# asset:<id> references in projects resolve after restoring elsewhere;
# older v1 bundles without it still restore. The frontend speaks the same
# format, so a bundle downloaded from either side restores on the other.
# Restore never overwrites: project id collisions get a fresh id (and a
# " (copy)" name), asset id collisions get a fresh id with project
# references rewritten, and per-entry failures are reported instead of
# aborting the whole restore.


def backup_bundle(conn: sqlite3.Connection) -> dict[str, Any]:
    """Whole-library backup bundle (projects newest first, plus assets)."""
    from . import assets as asset_store  # lazy: assets imports this module

    rows = conn.execute("SELECT data FROM projects ORDER BY updated_at DESC").fetchall()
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
        "assets": asset_store.bundle_assets(conn),
    }


def restore_bundle(conn: sqlite3.Connection, bundle: Any) -> dict[str, Any]:
    """Restore a backup bundle, creating copies on id collision.

    Assets restore first (ids preserved when free, remapped on collision
    with project references rewritten). Returns {"created": [{id, name,
    copiedFrom?}], "skipped": n, "errors": [str], "assetsCreated": n,
    "assetsDeduped": n, "assetsSkipped": n, "assetIdMap": {...}}. A
    malformed bundle (wrong kind, newer version, too many projects/assets)
    raises StudioError; individual bad entries are skipped and reported so
    one rotten entry cannot block the rest.
    """
    from . import assets as asset_store  # lazy: assets imports this module
    if not isinstance(bundle, dict) or bundle.get("kind") != BACKUP_KIND:
        raise StudioError(
            f"Not a library backup bundle (expected kind '{BACKUP_KIND}')",
            status_code=400,
        )
    version = bundle.get("version")
    if isinstance(version, (int, float)) and not isinstance(version, bool) and version > BACKUP_VERSION:
        raise StudioError(
            f"Backup version {version} is newer than this server supports (v{BACKUP_VERSION})",
            status_code=400,
        )
    entries = bundle.get("projects")
    if not isinstance(entries, list):
        raise StudioError("Backup bundle has no 'projects' array", status_code=400)
    if len(entries) > RESTORE_MAX_PROJECTS:
        raise StudioError(
            f"Backup bundle has too many projects (max {RESTORE_MAX_PROJECTS})",
            status_code=413,
        )

    asset_result = asset_store.restore_assets(conn, bundle.get("assets"))
    asset_id_map: dict[str, str] = asset_result["idMap"]

    created: list[dict[str, Any]] = []
    errors: list[str] = list(asset_result["errors"])
    skipped = 0
    existing_ids = {row["id"] for row in conn.execute("SELECT id FROM projects").fetchall()}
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
        if entry.get("format") not in (None, PROJECT_FORMAT):
            skipped += 1
            errors.append(f"Skipped '{label}': wrong format '{entry.get('format')}'")
            continue
        entry_version = entry.get("version")
        if (
            isinstance(entry_version, (int, float))
            and not isinstance(entry_version, bool)
            and entry_version > PROJECT_FORMAT_VERSION
        ):
            skipped += 1
            errors.append(
                f"Skipped '{label}': format version {entry_version} is newer than supported "
                f"(v{PROJECT_FORMAT_VERSION})"
            )
            continue
        if not isinstance(entry.get("pages"), list) or not entry["pages"]:
            skipped += 1
            errors.append(f"Skipped '{label}': project has no pages")
            continue
        # Deep-copy when references may be rewritten so the caller's bundle
        # dict is never mutated.
        project = json.loads(json.dumps(entry)) if asset_id_map else dict(entry)
        if asset_id_map:
            asset_store.rewrite_asset_references(project, asset_id_map)
        original_id = project.get("id") if isinstance(project.get("id"), str) else None
        copied_from = None
        if not original_id or original_id in existing_ids:
            if original_id:
                copied_from = original_id
                name = str(project.get("name") or "Untitled Explanation")
                if not name.rstrip().lower().endswith("(copy)"):
                    project["name"] = f"{name} (copy)"
            project["id"] = uid("project")
        project.setdefault("format", PROJECT_FORMAT)
        project.setdefault("version", PROJECT_FORMAT_VERSION)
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
    return {
        "created": created,
        "skipped": skipped,
        "errors": errors,
        "assetsCreated": asset_result["created"],
        "assetsDeduped": asset_result["deduped"],
        "assetsSkipped": asset_result["skipped"],
        "assetIdMap": asset_id_map,
    }


# --- Library search --------------------------------------------------------
# Parses stored project JSON in Python and substring-matches extracted text.
# Fine at local-library scale; if projects grow large, migrate the extracted
# text into a SQLite FTS5 virtual table and query that instead.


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
    paths = page_paths(project.get("pages", []))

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
            # Image alt text + src (incl. asset:<id> refs) are searchable.
            parts = [props.get("text"), props.get("alt"), props.get("src")]
            # Structure diagrams: title, kind, item labels/descriptions,
            # children, and toggle content/steps (mirrors
            # structureSearchText in src/core/structures.ts). Defensive:
            # stored configs may predate validation.
            structure = props.get("structure")
            if isinstance(structure, dict):
                parts += [structure.get("title"), structure.get("kind")]
                options = structure.get("options")
                if isinstance(options, dict):
                    parts.append(options.get("centerLabel"))
                for item in structure.get("items") or []:
                    if not isinstance(item, dict):
                        continue
                    parts += [item.get("label"), item.get("description"), item.get("content")]
                    for key in ("children", "steps"):
                        values = item.get(key)
                        if isinstance(values, list):
                            parts += [v for v in values if isinstance(v, str)]
            # Live data: chart title/rows/expressions, slider name/label
            # (mirrors liveDataSearchText in src/core/liveData.ts).
            chart = props.get("chart")
            if isinstance(chart, dict):
                parts += [chart.get("title"), chart.get("kind"),
                          chart.get("xLabel"), chart.get("yLabel")]
                for row in chart.get("rows") or []:
                    if isinstance(row, dict):
                        parts += [row.get("label"), row.get("valueExpr")]
            slider = props.get("slider")
            if isinstance(slider, dict):
                parts += [slider.get("name"), slider.get("label"),
                          slider.get("unit"),
                          "{{" + str(slider.get("name")) + "}}"
                          if slider.get("name") else None]
            # Math: equation LaTeX states (mirrors equationSearchText in
            # src/core/equation.ts; raw LaTeX is the searchable form here).
            equation = props.get("equation")
            if isinstance(equation, dict):
                states = equation.get("states")
                if isinstance(states, list):
                    parts += [st for st in states if isinstance(st, str)]
                parts.append("equation latex math derivation")
            # Authored quiz cards: question/answer/choices/hint/explanation
            # (mirrors objectBody in src/core/search.ts).
            quiz = props.get("quiz")
            if isinstance(quiz, dict):
                parts += [quiz.get("question"), quiz.get("answer"),
                          quiz.get("hint"), quiz.get("explanation")]
                choices = quiz.get("choices")
                if isinstance(choices, list):
                    parts += [c for c in choices if isinstance(c, str)]
            return "\n".join(str(part) for part in parts if part)

        group_name = ""
        if page.get("groupId"):
            for grp in project.get("pageGroups", []) or []:
                if isinstance(grp, dict) and grp.get("id") == page.get("groupId"):
                    group_name = str(grp.get("name") or "")
        # Note pages index their full Markdown; folder names are indexed
        # so searching a group finds the pages filed under it.
        markdown = str(page.get("markdown") or "") if page.get("kind") == "document" else ""
        if _matches(terms, page_name, markdown, group_name):
            add("page", page, markdown or page_name)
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


def search_projects(conn: sqlite3.Connection, query: str) -> list[dict[str, Any]]:
    """Search stored projects by name and content text.

    Multi-word queries use AND semantics (every term must appear in an
    entry). Returns at most SEARCH_MAX_PROJECTS projects (most recently
    updated first), each with at most SEARCH_MAX_MATCHES_PER_PROJECT
    matches. An empty/blank query raises StudioError — there is nothing to
    search for. A project whose *name* matches is included even with no
    content matches (its `matches` list may then be empty).
    """
    terms = str(query or "").lower().split()
    if not terms:
        raise StudioError("Query parameter 'q' must not be empty", status_code=400)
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
