# Backend — Visual Explanation Studio

Local FastAPI + SQLite service. Stores projects as versioned JSON with
queryable metadata, and exposes agent-friendly endpoints over pages/objects.
The same library is also served to AI agents over MCP (`mcp_server.py`,
below); both front doors share `app/store.py` (persistence/search/backup)
and `app/objects.py` (validation/batch logic).

## Run

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Then open http://localhost:8000/docs for interactive API docs, or check
http://localhost:8000/health.

The SQLite database is created automatically at `backend/studio.db`
(override with the `VES_DB_PATH` environment variable). It is git-ignored.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check |
| GET | `/projects` | List project metadata + page/object counts |
| POST | `/projects` | Create a project from a project JSON document |
| GET | `/projects/{id}` | Fetch the full project document |
| PUT | `/projects/{id}` | Replace the project document |
| DELETE | `/projects/{id}` | Delete a project |
| GET | `/search?q=…` | Search projects by name/content incl. nested page paths (matches carry `pagePath`; AND terms; ≤20 projects × 5 matches; empty `q` → 400) |
| GET | `/projects/{id}/pages` | Page summaries: `parentPageId` + breadcrumb `path` for nested pages, counts (not full content) |
| GET | `/projects/{id}/objects` | All objects flattened across pages, each with `pageId`/`pageName`/`pagePath` (agent read view) |
| POST | `/projects/{id}/objects` | Add one object to a page: `{"page_id": "...", "object": {...}}` |
| GET | `/projects/{id}/export` | Download one project JSON (`Content-Disposition` filename) |
| GET | `/backup` | Whole-library backup bundle (`ves-library-backup` v1 JSON) |
| POST | `/restore` | Restore a backup bundle; collisions become copies, bad entries skipped/reported; malformed bundle 400, >200 projects / >32 MiB 413 |

CORS allows the Vite dev server (`http://localhost:5173`) and preview
(`http://localhost:4173`), on both `localhost` and `127.0.0.1`.

The frontend autosyncs to this backend when it is reachable (local-first:
it keeps working from `localStorage` when it is not). Create/update return
the full project with server-stamped `updatedAt`, which the frontend uses
for divergence detection.

## Deferred

- **Authentication/authorization** — intentionally absent in the local-first
  MVP. Add before any hosted or multi-user deployment.
- File/asset storage, FTS search indexing, migrations — later phases
  (see `../docs/ROADMAP.md`).

Search parses stored project JSON and substring-matches extracted text
(object text, page names, step titles/notes, connection labels, group
names). That is fine at local-library scale; migrate to SQLite FTS5 if
projects grow large.


Backup bundles are plain JSON (`{kind: "ves-library-backup", version: 1,
exportedAt, projects: [...]}`) — the same format the frontend downloads and
restores, so bundles move freely between the app, this API, and machines.
Restore never overwrites: a project whose id already exists is created as a
copy with a fresh id and a “ (copy)” name, and the response reports
`{created, skipped, errors}`.

## MCP server (agents)

`mcp_server.py` exposes the library to AI agents over the Model Context
Protocol (stdio transport, official `mcp` SDK): 24 tools (projects, nested
pages, objects, atomic batch/diagram creation, connections, search,
export, backup/restore) plus `studio://guide` and `studio://projects`
resources. Destructive tools require `confirm=true`; writes are validated
with the app's own rules; project/plugin code is never executed.

```bash
pip install -r requirements-mcp.txt
python mcp_server.py            # speaks MCP on stdin/stdout (no listener)
python mcp_server.py --db /path/to/studio.db   # or set VES_DB_PATH
```

Client configuration examples (Claude Desktop, Muse) are in the
top-level `README.md` ("Agent MCP server"); agent-facing rules are in
`../AGENT.md`. Threat model: local-only — whoever can launch the server
has full library access, same as this HTTP API today. Authentication is
future hosted/multi-user work.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests/ -q
```

`tests/test_mcp_server.py` spawns the real MCP server and speaks protocol
to it (handshake, tools/resources, create→diagram→search round-trip,
confirm-gating, validation); `tests/test_backend_api.py` pins the HTTP
behavior with FastAPI's TestClient. Both use throwaway databases.
