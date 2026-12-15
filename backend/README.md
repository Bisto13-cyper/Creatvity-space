# Backend — Visual Explanation Studio

Local FastAPI + SQLite service. Stores projects as versioned JSON with
queryable metadata, and exposes agent-friendly endpoints over pages/objects.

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
| GET | `/search?q=…` | Search projects by name/content (AND terms; ≤20 projects × 5 matches; empty `q` → 400) |
| GET | `/projects/{id}/pages` | Page summaries (counts, not full content) |
| GET | `/projects/{id}/objects` | All objects flattened across pages (agent read view) |
| POST | `/projects/{id}/objects` | Add one object to a page: `{"page_id": "...", "object": {...}}` |

CORS allows the Vite dev server (`http://localhost:5173`) and preview
(`http://localhost:4173`), on both `localhost` and `127.0.0.1`.

The frontend autosyncs to this backend when it is reachable (local-first:
it keeps working from `localStorage` when it is not). Create/update return
the full project with server-stamped `updatedAt`, which the frontend uses
for divergence detection.

## Deferred

- **Authentication/authorization** — intentionally absent in the local-first
  MVP. Add before any hosted or multi-user deployment.
- File/asset storage, FTS search indexing, migrations, MCP adapter — later phases
  (see `../docs/ROADMAP.md`).

Search parses stored project JSON and substring-matches extracted text
(object text, page names, step titles/notes, connection labels, group
names). That is fine at local-library scale; migrate to SQLite FTS5 if
projects grow large.
