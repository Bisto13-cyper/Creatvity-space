# Plugin Marketplace — groundwork

Status: **groundwork, not a hosted marketplace.** There is a registry
format, a bundled catalog of the example plugins, checksum verification,
server-side installed-plugin records shared by the web UI and MCP agents,
and a way to import third-party registries for review. There is no
signing, no ratings, no automatic updates, and no central host yet —
this document defines the formats and trust rules those would build on.

Plugin basics (manifest shape, permissions, the sandbox execution model)
live in `src/core/plugins.ts`; this document covers distribution.

## Concepts

- **Manifest** (`ves-plugin`): one plugin — id, name, version, author?,
  description, permissions, and the `entry` JavaScript source. The
  portable unit: export a plugin from the app and you get this JSON.
- **Registry** (`ves-plugin-registry`): a catalog document listing
  plugin entries with display metadata, a checksum, and either an
  embedded manifest or a download URL. Anyone can host one.
- **Installed record**: `{manifest, enabled, installedAt, updatedAt,
  source, sha256}` — what the backend stores per installed plugin
  (`installed_plugins` table) and the API returns. `source` is
  provenance: `{registryName?, registryUrl?, catalogId?}` or `null`
  for a direct/file install.

## Registry format

```jsonc
{
  "kind": "ves-plugin-registry",   // required, exact
  "version": 1,                    // required, exact
  "name": "My Plugins",            // required, ≤80 chars
  "description": "…",              // optional, ≤500 chars
  "homepage": "https://…",         // optional
  "plugins": [                     // required, ≤200 entries
    {
      "id": "pyramid-builder",     // kebab-case, 2–64 chars, unique in registry
      "name": "Pyramid Builder",   // ≤80 chars
      "version": "1.0.0",          // semver
      "author": "…",               // optional, ≤80 chars
      "description": "…",          // ≤500 chars
      "permissions": ["objects:write", "animate", "log"],
      "tags": ["diagrams"],        // ≤10, kebab-case, ≤32 chars each
      "icon": "🔺",                 // optional, ≤8 chars, no <>& (rendered as text)
      "homepage": "https://…",     // optional
      "sha256": "<64 hex>",        // checksum of the manifest (below)
      "manifest": { /* embedded ves-plugin manifest */ },
      "downloadUrl": "https://…/pyramid-builder.json"
    }
  ]
}
```

Rules enforced by validation (`backend/app/plugins.py`, mirrored in the
frontend):

- Each entry needs **at least one of `manifest` / `downloadUrl`**; both
  is allowed and the embedded manifest is preferred at install time.
- `homepage` / `downloadUrl` / `registryUrl` must be **https** (http is
  allowed only for `localhost` / `127.0.0.1` / `::1`, for local registry
  development) and must not embed credentials.
- An embedded manifest must pass full manifest validation, its checksum
  must equal the entry `sha256`, and the entry metadata must match it
  (id/name/version/permissions, plus author/description when present).
  A catalog cannot advertise one plugin and ship another.
- Unknown extra fields are ignored (forward compatibility) and dropped
  from the normalized form.
- A download-only entry's checksum can only be verified after fetching
  the manifest; installers must verify before installing and refuse on
  mismatch. (The MCP `install_plugin` tool deliberately does not fetch
  over the network — catalog installs there require an embedded
  manifest.)

## Checksum canonicalization

`sha256` is the SHA-256 hex digest of the **canonical JSON** of the
**normalized manifest** (the manifest after validation: trimmed
name/description/author, de-duplicated permissions, unknown fields
dropped). Canonical JSON means:

- object keys sorted recursively (lexicographic),
- array order preserved,
- separators `,` and `:` (no whitespace),
- strings as raw UTF-8 (no `\uXXXX` escaping of non-ASCII),
- numbers as JSON.

Python: `json.dumps(obj, sort_keys=True, separators=(",", ":"),
ensure_ascii=False).encode("utf-8")`. JavaScript: recursively sort keys,
then `JSON.stringify`. The stored installed record's `sha256` always
reproduces from its stored manifest, so integrity can be re-checked at
any time.

## Trust model

- **A checksum is integrity, not trust.** It proves the manifest you
  install is the one the registry entry describes — catching tampered
  downloads, corrupted files, and metadata bait-and-switch. It says
  nothing about whether the author is trustworthy. Whoever controls the
  registry controls both the entry and its checksum.
- **Permissions are the consent surface.** Before install, the user sees
  the declared permissions with plain-language descriptions. That list
  is what the sandbox enforces at runtime: plugin code runs only in an
  opaque-origin iframe with no network/storage/DOM access, and every
  API call is checked against the declared permissions.
- **Code is never executed server-side.** The backend and MCP server
  store manifests as data. Installing via MCP (write scope) still
  enables code in the user's app, so agents must surface the permission
  summary and get the user's agreement first; uninstalling is
  admin-scope + confirm-gated.
- **Updates that expand permissions need re-consent.** If a new version
  declares permissions the installed one does not, the update must be
  presented as a fresh permission decision (old vs. new), not applied
  silently. The backend supports this: an update that omits `enabled`
  never re-enables a disabled plugin, and MCP `install_plugin` reports
  `permissionChanges.added/removed`. Downgrades and same-version
  content changes (different checksum) should likewise be flagged.
- **Provenance is recorded, not enforced.** `source` remembers which
  registry a plugin came from so update checks can go back to the same
  place; it is display/audit data, not a trust anchor.

## Bundled catalog

`catalog/registry.json` ships the seven example plugins
(`EXAMPLE_PLUGINS` in `src/core/plugins.ts` is the single source of
truth) with embedded manifests, tags, and icons. Regenerate after
editing the examples:

```bash
node scripts/generate-plugin-catalog.mjs           # write
node scripts/generate-plugin-catalog.mjs --check   # fail if stale (CI)
```

The backend serves it at `GET /plugins/catalog` (validated on serve;
`VES_PLUGIN_CATALOG` overrides the file path). Catalog tags/icons live
in the generator script's `CATALOG_META` map, since they are catalog
metadata, not manifest fields.

## API summary

| Method | Path | Purpose |
|---|---|---|
| GET | `/plugins` | Installed records |
| POST | `/plugins` | Install/update `{manifest, enabled?, source?, sha256?}` → 201 record (≤256 KiB body) |
| PUT | `/plugins/{id}` | Patch `{enabled?, manifest?, source?}` (manifest id must match) |
| DELETE | `/plugins/{id}` | Uninstall (204; plugin objects remain as cards) |
| GET | `/plugins/catalog` | Bundled registry |
| POST | `/plugins/catalog/import` | Validate an external registry, return entry summaries, install nothing (≤2 MiB, ≤200 entries) |

MCP equivalents: `list_plugins` (read), `install_plugin` (write;
`catalog_id` XOR `manifest`), `set_plugin_enabled` (write),
`uninstall_plugin` (admin + confirm).

## Publishing a plugin / registry

1. **Export the plugin package** from the app (the `ves-plugin` manifest
   JSON), or write the manifest by hand against the rules in
   `src/core/plugins.ts`. Keep `entry` self-contained: no network, no
   imports — it runs in the sandbox with only the `plugin`/`studio`
   APIs.
2. **Compute the checksum** over the normalized manifest (canonical JSON
   above). If the manifest is already in normalized form (trimmed
   fields, no duplicate permissions, no extra fields) — as an app export
   is — the checksum over the file content and over the normalized form
   agree.
3. **Write a registry entry**: copy id/name/version/author/description/
   permissions from the manifest exactly, add tags/icon/homepage, set
   `sha256`, and either embed the manifest or host it and set
   `downloadUrl`. Embedding is preferred for small registries: installs
   work offline and the checksum is verifiable before any download.
4. **Host the registry JSON over https** with CORS enabled
   (`Access-Control-Allow-Origin: *` is fine — it is public data) and a
   JSON content type, e.g. on GitHub Pages, a static host, or your own
   site. Users import it by URL/file in the app; the backend import
   endpoint validates it without installing anything, and each plugin
   install is a separate, permission-reviewed step.
5. **Version honestly**: bump `version` for every content change (the
   checksum will change anyway), and treat a permission expansion as a
   major, user-visible change.

## Future: signing (design sketch, not implemented)

Checksums bind a manifest to a registry entry; signatures would bind it
to an **author identity** that survives registry compromise or moves.

- **Scheme**: Ed25519. The author holds a private key; the registry
  entry (or a sidecar) carries `signature` (base64) and `publicKey`
  (base64 raw 32 bytes, or a key id resolving to one). The signed
  payload is the canonical JSON of
  `{kind: "ves-plugin-signature", version: 1, id, version, sha256}` —
  signing the checksum rather than the whole manifest keeps payloads
  small and reuses the canonicalization contract.
- **Verification**: on install, recompute the manifest checksum, then
  verify the signature over the payload with the entry's public key.
  Display a key fingerprint (`sha256(publicKey)` truncated, grouped)
  so users can compare out-of-band.
- **Trust continuity (TOFU)**: the installed record would store the
  signing key fingerprint alongside `source`. Updates signed by the
  same key proceed under the normal permission rules; an update signed
  by a *different* key (or unsigned after being signed) is a hard
  warning requiring explicit re-trust — the classic key-change alarm.
- **Registry signing** is a separate, optional layer: a registry-level
  signature over the canonical entry list would let clients pin a
  registry operator's key. Author signatures remain primary.
- **Revocation** would need a signed revocation list (plugin id +
  version ranges + reason) fetched from the registry; until then,
  uninstall is the remedy and the sandbox + permissions are the
  containment.

None of this is implemented yet; the format above is reserved so
`signature`/`publicKey` fields can be added without breaking v1
validation (unknown fields are ignored today — a future validator
version will check them when present).
