# Backend — Visual Explanation Studio

Local FastAPI + SQLite service. Stores projects as versioned JSON with
queryable metadata, and exposes agent-friendly endpoints over pages/objects.
The same library is also served to AI agents over MCP (`mcp_server.py`,
below); both front doors share `app/store.py` (persistence/search/backup),
`app/objects.py` (validation/batch logic), `app/assets.py`
(image asset storage/validation), and `app/plugins.py` (plugin
manifest/registry validation, checksums, installed-plugin records).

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
Uploaded image assets are stored as content-addressed files in
`backend/assets/` (override with `VES_ASSETS_DIR`; by default an
`assets/` folder beside the database, so a custom `VES_DB_PATH` keeps
its assets next to its library) with metadata in the `assets` table.
That directory is git-ignored too.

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
| POST | `/assets` | Upload an image (multipart `file`): PNG/JPEG/GIF/WebP ≤10 MiB, magic-byte sniffed vs declared type, dimensions from header, deduped by sha256; returns metadata + `asset:` ref. SVG rejected (scriptable XML — convert or use a URL); per-client rate limit |
| GET | `/assets` | Asset metadata + reference counts across stored projects |
| GET | `/assets/{id}` | Image bytes (sniffed type, `nosniff`, `sandbox` CSP, immutable cache, ETag/304) |
| DELETE | `/assets/{id}` | Delete asset file + row (204) |
| GET | `/backup` | Whole-library backup bundle (`ves-library-backup` v1 JSON, incl. base64 `assets`) |
| POST | `/restore` | Restore a backup bundle; project collisions become copies, asset ids preserved/remapped with reference rewriting, bad entries skipped/reported; malformed bundle 400, >200 projects/assets / >96 MiB 413 |
| GET | `/plugins` | Installed plugin records `{manifest, enabled, installedAt, updatedAt, source, sha256}` |
| POST | `/plugins` | Install/update a plugin `{manifest, enabled?, source?, sha256?}` → 201 record; strict manifest validation, checksum verified, upsert preserves `installedAt` (and enabled/source when omitted); body >256 KiB → 413 |
| PUT | `/plugins/{id}` | Patch `{enabled?, manifest?, source?}`; 404 absent, manifest id must match path |
| DELETE | `/plugins/{id}` | Uninstall (204; 404 absent; plugin objects remain as cards) |
| GET | `/plugins/catalog` | Bundled plugin registry (`../catalog/registry.json`, validated on serve; `VES_PLUGIN_CATALOG` overrides path) |
| POST | `/plugins/catalog/import` | Validate an external registry document, return entry summaries (`hasManifest`/`hasDownloadUrl`, no entry code), install nothing; >2 MiB → 413, >200 entries → 422 |

CORS allows the Vite dev server (`http://localhost:5173`) and preview
(`http://localhost:4173`), on both `localhost` and `127.0.0.1`.

The frontend autosyncs to this backend when it is reachable (local-first:
it keeps working from `localStorage` when it is not). Create/update return
the full project with server-stamped `updatedAt`, which the frontend uses
for divergence detection.

## Deferred

- **Authentication/authorization** — intentionally absent in the local-first
  MVP. Add before any hosted or multi-user deployment.
- FTS search indexing, migrations — later phases
  (see `../docs/ROADMAP.md`). (File/asset storage landed: see `/assets`
  above and `app/assets.py`.)

Search parses stored project JSON and substring-matches extracted text
(object text, structure title/item labels/children/toggle content, page
names, step titles/notes, connection labels, group names). That is fine at local-library scale; migrate to SQLite FTS5 if
projects grow large.


Backup bundles are plain JSON (`{kind: "ves-library-backup", version: 1,
exportedAt, projects: [...], assets: [...]}`) — the same format the
frontend downloads and restores, so bundles move freely between the app,
this API, and machines. Asset entries carry base64 bytes + sha256 and are
optional (older bundles restore without them). Restore never overwrites:
a project whose id already exists is created as a copy with a fresh id
and a “ (copy)” name; assets keep their ids when free, dedupe on
identical bytes, and remap + rewrite references on id collision. The
response reports `{created, skipped, errors, assetsCreated,
assetsDeduped, assetsSkipped, assetIdMap}`.

## MCP server (agents)

`mcp_server.py` exposes the library to AI agents over the Model Context
Protocol (official `mcp` SDK): 50 tools (projects, nested pages,
page backgrounds/folders/note pages,
objects — incl. `structure` diagram objects via a `structure` config
param on `create_object`/`update_object` (13 kinds: cycle, flow,
pyramid, radial, nested, comparison, toggles, timeline, funnel, matrix,
kanban, venn, staircase; strictly validated in `app/objects.py`, no
dedicated tool) — atomic batch/diagram creation incl. story steps + groups,
step/group management, connections, search, export, backup/restore,
assets: `list_assets`/`upload_asset`/`delete_asset`,
plugins: `list_plugins`/`install_plugin`/`set_plugin_enabled`/`uninstall_plugin`)
plus `studio://guide` and `studio://projects` resources. Destructive
tools require `confirm=true` and the `admin` scope; writes are
validated with the app's own rules; project/plugin code is never
executed.

```bash
pip install -r requirements-mcp.txt
python mcp_server.py                       # stdio (trusted local, no listener)
python mcp_server.py --scope read          # stdio, read-only agent
python mcp_server.py --db /path/to/studio.db   # or set VES_DB_PATH

# Streamable HTTP at /mcp (health at /health). Tokens are required:
export VES_MCP_TOKENS='{"<long-random-token>": {"name": "builder", "scopes": ["write"]}}'
python mcp_server.py --transport http      # 127.0.0.1:8765
```

Scopes are hierarchical (`read` < `write` < `admin`): read = list/get/
search/export/backup/`list_assets`/`list_plugins`, write = create/update/reorder/
ungroup/`upload_asset`/`install_plugin`/`set_plugin_enabled`, admin = deletes
(incl. `delete_asset`/`uninstall_plugin`) + restore. Single-token shortcut: `VES_MCP_TOKEN` +
`VES_MCP_SCOPES`. HTTP refuses to start without tokens unless
`--allow-unauthenticated-localhost` is passed with a loopback bind.
Per-token rate limiting (`VES_MCP_RATE_LIMIT`/min, default 300),
restrictive CORS (`VES_MCP_CORS_ORIGINS` allowlist), and optional
DNS-rebinding host checks (`VES_MCP_ALLOWED_HOSTS`). Terminate TLS at a
reverse proxy; never expose the port raw. Client configuration examples
(Claude Desktop, Muse) are in the top-level `README.md` ("Agent
MCP server"); agent-facing rules are in `../AGENT.md`. Threat model:
stdio = whoever can launch the process; HTTP = whoever holds a token,
scoped as above. This REST API itself remains unauthenticated
local-first.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests/ -q
```

`tests/test_mcp_server.py` spawns the real MCP server over stdio and
speaks protocol to it (handshake, tools/resources,
create→diagram→search round-trip, steps/groups, confirm-gating,
validation, read-only session scope); `tests/test_mcp_http_auth.py`
does the same over streamable HTTP (401s, scope enforcement, startup
refusal, rate limiting, token-config parsing); `tests/test_backend_api.py` pins the HTTP
behavior with FastAPI's TestClient. Both use throwaway databases.
`tests/test_structures.py` covers structure-object validation/normalization,
update-replaces-config, library search over structure text, and an MCP
create→update→search round-trip. `tests/test_plugins_marketplace.py` covers
manifest/registry validation, canonical checksums, plugin CRUD + catalog
endpoints, and the MCP plugin tools incl. scope gating.

## Plugins (marketplace groundwork)

Installed plugins live in the `installed_plugins` table in the same
SQLite library; `app/plugins.py` is the shared implementation for REST
and MCP. Manifests are strictly validated (mirroring
`src/core/plugins.ts`), stored as data, and **never executed
server-side** — entry code runs only in the app's permission-gated
sandbox. Each record carries the canonical-JSON `sha256` of its
normalized manifest and optional install provenance (`source`).

The bundled catalog (`../catalog/registry.json`, the seven example
plugins with embedded manifests) is generated from `EXAMPLE_PLUGINS` in
`src/core/plugins.ts` — the single source of truth:

```bash
node scripts/generate-plugin-catalog.mjs           # from the repo root
node scripts/generate-plugin-catalog.mjs --check   # fail if stale
```

Registry format, trust model, publishing guide, and the future signing
design are in `../docs/PLUGIN-MARKETPLACE.md`.

Dommand tools: `validate_dommand` (read), `build_from_dommand` (write; whole project from a .dommand.txt script, errors create nothing), `export_dommand` (read; project → editable script). Parser/serializer in `app/dommand.py`, mirroring the frontend grammar in `src/core/dommand.ts` / AGENTS.md.
