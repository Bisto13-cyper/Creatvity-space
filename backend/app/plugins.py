"""Plugin marketplace groundwork: manifest/registry validation + installs.

Shared by both front doors (FastAPI ``app.main`` and the MCP server), like
``app.store`` / ``app.assets``. Stdlib only.

Trust model (see ``docs/PLUGIN-MARKETPLACE.md`` for the full version):

- A plugin manifest is untrusted data. This module validates and stores it;
  nothing here (or anywhere server-side) ever executes plugin ``entry``
  code. Entry code runs only in the app's sandboxed iframe, gated by the
  manifest's declared permissions.
- A *registry* is a JSON catalog of plugin entries. Each entry carries a
  ``sha256`` checksum of its manifest so a tampered download/embedding is
  detected before install. A checksum proves integrity against the
  registry entry, not trust in the author — there is no signing yet.
- Installed plugins live in the ``installed_plugins`` table in the same
  SQLite library as projects, so the web UI and MCP agents see one set.

Checksum canonicalization (the contract the frontend implements too):
recursively sort object keys, preserve array order, serialize with
``json.dumps(obj, sort_keys=True, separators=(",", ":"),
ensure_ascii=False)``, encode UTF-8, SHA-256 hex. The checksum is taken
over the *normalized* manifest (the output of :func:`validate_manifest`:
trimmed name/description/author, de-duplicated permissions, unknown
fields dropped), so the stored record's ``sha256`` always reproduces
from the stored manifest exactly.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .store import StudioError, now

# --- manifest contract (mirrors src/core/plugins.ts) ------------------------

PLUGIN_KIND = "ves-plugin"
PLUGIN_MANIFEST_VERSION = 1
MAX_PLUGIN_ENTRY_LENGTH = 100_000

PLUGIN_PERMISSIONS = (
    "objects:read",
    "objects:write",
    "pages:read",
    "pages:write",
    "animate",
    "storage",
    "log",
)
_PERMISSION_SET = frozenset(PLUGIN_PERMISSIONS)

PERMISSION_DESCRIPTIONS = {
    "objects:read": "Read objects and the current selection",
    "objects:write": "Create, update, and remove objects",
    "pages:read": "Read the page list and current page",
    "pages:write": "Rename pages",
    "animate": "Play object animations",
    "storage": "Keep small key-value data in this browser",
    "log": "Write to the plugin console",
}

_PLUGIN_ID_RE = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
_SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
_TAG_RE = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")

# --- registry contract ------------------------------------------------------

REGISTRY_KIND = "ves-plugin-registry"
REGISTRY_VERSION = 1
MAX_REGISTRY_PLUGINS = 200
MAX_TAGS_PER_PLUGIN = 10
MAX_TAG_LENGTH = 32
MAX_ICON_LENGTH = 8
MAX_URL_LENGTH = 2048

# HTTP body caps (enforced in app.main; kept here as the shared numbers).
MAX_PLUGIN_BODY_BYTES = 256 * 1024
MAX_REGISTRY_BODY_BYTES = 2 * 1024 * 1024

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DEFAULT_CATALOG_PATH = _REPO_ROOT / "catalog" / "registry.json"


class PluginValidationError(StudioError):
    """Validation failed; ``errors`` carries every problem found."""

    def __init__(self, errors: list[str], status_code: int = 422) -> None:
        self.errors = list(errors)
        super().__init__("; ".join(self.errors), status_code=status_code)


# --- canonical JSON + checksum ----------------------------------------------


def canonical_json(obj: Any) -> str:
    """Canonical JSON per the marketplace contract (see module docstring)."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def manifest_sha256(manifest: dict[str, Any]) -> str:
    """SHA-256 hex of the canonical JSON of ``manifest`` (as given)."""
    return hashlib.sha256(canonical_json(manifest).encode("utf-8")).hexdigest()


# --- manifest validation ------------------------------------------------------


def _is_record(value: Any) -> bool:
    return isinstance(value, dict)


def validate_manifest(raw: Any) -> tuple[dict[str, Any] | None, list[str]]:
    """Strict manifest validation, mirroring ``validatePluginManifest``.

    Returns ``(normalized_manifest, [])`` or ``(None, errors)``. Unknown
    extra fields are ignored (forward compatibility) and dropped from the
    normalized manifest; every known field is type- and range-checked.
    """
    errors: list[str] = []
    if not _is_record(raw):
        return None, ["Plugin must be a JSON object."]
    if raw.get("kind") != PLUGIN_KIND:
        errors.append(f'"kind" must be "{PLUGIN_KIND}" (got {json.dumps(raw.get("kind"))}).')
    # bool is an int subclass; True == 1 must not pass as manifestVersion.
    if raw.get("manifestVersion") != PLUGIN_MANIFEST_VERSION or isinstance(
        raw.get("manifestVersion"), bool
    ):
        errors.append(
            f'"manifestVersion" must be {PLUGIN_MANIFEST_VERSION} '
            f"(got {json.dumps(raw.get('manifestVersion'))})."
        )
    plugin_id = raw.get("id")
    if (
        not isinstance(plugin_id, str)
        or not 2 <= len(plugin_id) <= 64
        or not _PLUGIN_ID_RE.match(plugin_id)
    ):
        errors.append(
            '"id" must be kebab-case (lowercase letters, digits, hyphens), '
            "2–64 chars, starting with a letter."
        )
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
        errors.append('"name" must be a non-empty string of at most 80 chars.')
    version = raw.get("version")
    if not isinstance(version, str) or not _SEMVER_RE.match(version):
        errors.append('"version" must be semver-like, e.g. "1.0.0".')
    author = raw.get("author")
    if author is not None and (not isinstance(author, str) or len(author) > 80):
        errors.append('"author" must be a string of at most 80 chars.')
    description = raw.get("description")
    if not isinstance(description, str) or not description.strip() or len(description) > 500:
        errors.append('"description" must be a non-empty string of at most 500 chars.')
    permissions: list[str] = []
    raw_permissions = raw.get("permissions")
    if not isinstance(raw_permissions, list):
        errors.append(
            '"permissions" must be an array (use [] for a plugin that only '
            "registers object types)."
        )
    else:
        for perm in raw_permissions:
            if not isinstance(perm, str) or perm not in _PERMISSION_SET:
                errors.append(
                    f"Unknown permission {json.dumps(perm)}. "
                    f"Known: {', '.join(PLUGIN_PERMISSIONS)}."
                )
            elif perm not in permissions:
                permissions.append(perm)
    entry = raw.get("entry")
    if not isinstance(entry, str) or not entry.strip():
        errors.append('"entry" must be the plugin JavaScript source as a non-empty string.')
    elif len(entry) > MAX_PLUGIN_ENTRY_LENGTH:
        errors.append(
            f'"entry" is {len(entry):,} chars; the limit is {MAX_PLUGIN_ENTRY_LENGTH:,}.'
        )
    if errors:
        return None, errors
    manifest: dict[str, Any] = {
        "kind": PLUGIN_KIND,
        "manifestVersion": PLUGIN_MANIFEST_VERSION,
        "id": plugin_id,
        "name": name.strip(),
        "version": version,
    }
    if isinstance(author, str) and author.strip():
        manifest["author"] = author.strip()
    manifest["description"] = description.strip()
    manifest["permissions"] = permissions
    manifest["entry"] = entry
    return manifest, []


def _validate_permissions_field(raw: Any, label: str, errors: list[str]) -> list[str]:
    """Registry-entry permissions: known set, de-duplicated, order kept."""
    permissions: list[str] = []
    if not isinstance(raw, list):
        errors.append(f'{label}: "permissions" must be an array.')
        return permissions
    for perm in raw:
        if not isinstance(perm, str) or perm not in _PERMISSION_SET:
            errors.append(
                f"{label}: unknown permission {json.dumps(perm)}. "
                f"Known: {', '.join(PLUGIN_PERMISSIONS)}."
            )
        elif perm not in permissions:
            permissions.append(perm)
    return permissions


def _validate_url(raw: Any, label: str, errors: list[str]) -> str | None:
    """https anywhere; http only for loopback (local registry dev)."""
    if not isinstance(raw, str) or not raw.strip() or len(raw) > MAX_URL_LENGTH:
        errors.append(f"{label} must be a URL string of at most {MAX_URL_LENGTH} chars.")
        return None
    url = raw.strip()
    try:
        parsed = urlparse(url)
        # Accessing .port raises on a malformed port.
        _ = parsed.port
    except ValueError:
        errors.append(f"{label} is not a valid URL: {url!r}.")
        return None
    if parsed.username or parsed.password:
        errors.append(f"{label} must not embed credentials.")
        return None
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "https" and host:
        return url
    if parsed.scheme == "http" and host in ("localhost", "127.0.0.1", "::1"):
        return url
    errors.append(
        f"{label} must be an https URL (http is allowed only for localhost): {url!r}."
    )
    return None


def validate_registry(raw: Any) -> tuple[dict[str, Any] | None, list[str]]:
    """Strict registry validation. Returns ``(normalized, [])`` or errors.

    Every entry must carry at least one of ``manifest`` (embedded) or
    ``downloadUrl``; both is allowed and the embedded manifest is
    preferred at install time. An embedded manifest must itself validate,
    its canonical checksum must equal the entry ``sha256``, and the entry
    metadata must match it (id/name/version/permissions, plus
    author/description when present on the entry) — a catalog must not be
    able to advertise one plugin and ship another.
    """
    errors: list[str] = []
    if not _is_record(raw):
        return None, ["Registry must be a JSON object."]
    if raw.get("kind") != REGISTRY_KIND:
        errors.append(
            f'"kind" must be "{REGISTRY_KIND}" (got {json.dumps(raw.get("kind"))}).'
        )
    if raw.get("version") != REGISTRY_VERSION or isinstance(raw.get("version"), bool):
        errors.append(
            f'"version" must be {REGISTRY_VERSION} (got {json.dumps(raw.get("version"))}).'
        )
    name = raw.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
        errors.append('"name" must be a non-empty string of at most 80 chars.')
    description = raw.get("description")
    if description is not None and (
        not isinstance(description, str) or len(description) > 500
    ):
        errors.append('"description" must be a string of at most 500 chars.')
    homepage = None
    if raw.get("homepage") is not None:
        homepage = _validate_url(raw.get("homepage"), '"homepage"', errors)
    raw_plugins = raw.get("plugins")
    if not isinstance(raw_plugins, list):
        errors.append('"plugins" must be an array of registry entries.')
        raw_plugins = []
    elif len(raw_plugins) > MAX_REGISTRY_PLUGINS:
        errors.append(
            f'"plugins" has {len(raw_plugins)} entries; the limit is {MAX_REGISTRY_PLUGINS}.'
        )

    entries: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for index, raw_entry in enumerate(raw_plugins):
        label = f"plugins[{index}]"
        if not _is_record(raw_entry):
            errors.append(f"{label} must be a JSON object.")
            continue
        entry_id = raw_entry.get("id")
        if isinstance(entry_id, str) and entry_id:
            label = f'plugins[{index}] ("{entry_id}")'
        entry_errors_start = len(errors)
        if (
            not isinstance(entry_id, str)
            or not 2 <= len(entry_id) <= 64
            or not _PLUGIN_ID_RE.match(entry_id)
        ):
            errors.append(
                f'{label}: "id" must be kebab-case, 2–64 chars, starting with a letter.'
            )
        elif entry_id in seen_ids:
            errors.append(f'{label}: duplicate plugin id "{entry_id}" in this registry.')
        else:
            seen_ids.add(entry_id)
        entry_name = raw_entry.get("name")
        if not isinstance(entry_name, str) or not entry_name.strip() or len(entry_name.strip()) > 80:
            errors.append(f'{label}: "name" must be a non-empty string of at most 80 chars.')
        entry_version = raw_entry.get("version")
        if not isinstance(entry_version, str) or not _SEMVER_RE.match(entry_version):
            errors.append(f'{label}: "version" must be semver-like, e.g. "1.0.0".')
        entry_author = raw_entry.get("author")
        if entry_author is not None and (
            not isinstance(entry_author, str) or len(entry_author) > 80
        ):
            errors.append(f'{label}: "author" must be a string of at most 80 chars.')
        entry_description = raw_entry.get("description")
        if (
            not isinstance(entry_description, str)
            or not entry_description.strip()
            or len(entry_description) > 500
        ):
            errors.append(
                f'{label}: "description" must be a non-empty string of at most 500 chars.'
            )
        permissions = _validate_permissions_field(
            raw_entry.get("permissions"), label, errors
        )
        tags: list[str] = []
        raw_tags = raw_entry.get("tags", [])
        if not isinstance(raw_tags, list) or len(raw_tags) > MAX_TAGS_PER_PLUGIN:
            errors.append(
                f'{label}: "tags" must be an array of at most {MAX_TAGS_PER_PLUGIN} tags.'
            )
        else:
            for tag in raw_tags:
                if (
                    not isinstance(tag, str)
                    or len(tag) > MAX_TAG_LENGTH
                    or not _TAG_RE.match(tag)
                ):
                    errors.append(
                        f"{label}: tag {json.dumps(tag)} must be kebab-case, "
                        f"at most {MAX_TAG_LENGTH} chars."
                    )
                elif tag not in tags:
                    tags.append(tag)
        icon = raw_entry.get("icon")
        if icon is not None:
            if (
                not isinstance(icon, str)
                or len(icon.strip()) > MAX_ICON_LENGTH
                or any(c in icon for c in "<>&")
                or any(ord(c) < 0x20 for c in icon)
            ):
                errors.append(
                    f'{label}: "icon" must be at most {MAX_ICON_LENGTH} chars '
                    "with no <, >, or & (it is rendered as text)."
                )
                icon = None
            else:
                icon = icon.strip() or None
        entry_homepage = None
        if raw_entry.get("homepage") is not None:
            entry_homepage = _validate_url(
                raw_entry.get("homepage"), f'{label}: "homepage"', errors
            )
        sha256 = raw_entry.get("sha256")
        if not isinstance(sha256, str) or not _SHA256_RE.match(sha256):
            errors.append(f'{label}: "sha256" must be 64 hex chars.')
            sha256 = None
        else:
            sha256 = sha256.lower()
        download_url = None
        if raw_entry.get("downloadUrl") is not None:
            download_url = _validate_url(
                raw_entry.get("downloadUrl"), f'{label}: "downloadUrl"', errors
            )
        manifest = None
        if raw_entry.get("manifest") is not None:
            manifest, manifest_errors = validate_manifest(raw_entry["manifest"])
            errors.extend(f"{label}: manifest: {e}" for e in manifest_errors)
        if raw_entry.get("manifest") is None and raw_entry.get("downloadUrl") is None:
            errors.append(
                f'{label}: entry needs at least one of "manifest" (embedded) '
                'or "downloadUrl".'
            )
        if manifest is not None:
            if sha256 is not None and manifest_sha256(manifest) != sha256:
                errors.append(
                    f"{label}: sha256 does not match the embedded manifest "
                    "(canonical-JSON checksum mismatch — the entry was "
                    "tampered with or generated incorrectly)."
                )
            mismatches = []
            if manifest["id"] != entry_id:
                mismatches.append("id")
            if isinstance(entry_name, str) and manifest["name"] != entry_name.strip():
                mismatches.append("name")
            if manifest["version"] != entry_version:
                mismatches.append("version")
            if set(manifest["permissions"]) != set(permissions):
                mismatches.append("permissions")
            if isinstance(entry_author, str) and entry_author.strip():
                if manifest.get("author") != entry_author.strip():
                    mismatches.append("author")
            if isinstance(entry_description, str) and entry_description.strip():
                if manifest["description"] != entry_description.strip():
                    mismatches.append("description")
            if mismatches:
                errors.append(
                    f"{label}: entry metadata does not match the embedded "
                    f"manifest ({', '.join(mismatches)})."
                )
        if len(errors) > entry_errors_start:
            continue
        entry: dict[str, Any] = {
            "id": entry_id,
            "name": entry_name.strip(),
            "version": entry_version,
        }
        if isinstance(entry_author, str) and entry_author.strip():
            entry["author"] = entry_author.strip()
        entry["description"] = entry_description.strip()
        entry["permissions"] = permissions
        entry["tags"] = tags
        if icon:
            entry["icon"] = icon
        if entry_homepage:
            entry["homepage"] = entry_homepage
        entry["sha256"] = sha256
        if manifest is not None:
            entry["manifest"] = manifest
        if download_url:
            entry["downloadUrl"] = download_url
        entries.append(entry)

    if errors:
        return None, errors
    registry: dict[str, Any] = {
        "kind": REGISTRY_KIND,
        "version": REGISTRY_VERSION,
        "name": name.strip(),
    }
    if isinstance(description, str) and description.strip():
        registry["description"] = description.strip()
    if homepage:
        registry["homepage"] = homepage
    registry["plugins"] = entries
    return registry, []


def registry_entry_summary(entry: dict[str, Any]) -> dict[str, Any]:
    """Entry metadata without the embedded manifest (import/list views)."""
    summary = {k: v for k, v in entry.items() if k != "manifest"}
    summary["hasManifest"] = "manifest" in entry
    summary["hasDownloadUrl"] = "downloadUrl" in entry
    return summary


# --- source provenance --------------------------------------------------------


def validate_source(raw: Any) -> tuple[dict[str, Any] | None, list[str]]:
    """Normalize an install ``source`` ({registryName?, registryUrl?,
    catalogId?} | null). Unknown keys are dropped; empty becomes None."""
    if raw is None:
        return None, []
    if not _is_record(raw):
        return None, ['"source" must be an object or null.']
    errors: list[str] = []
    source: dict[str, Any] = {}
    registry_name = raw.get("registryName")
    if registry_name is not None:
        if not isinstance(registry_name, str) or len(registry_name.strip()) > 80:
            errors.append('"source.registryName" must be a string of at most 80 chars.')
        elif registry_name.strip():
            source["registryName"] = registry_name.strip()
    if raw.get("registryUrl") is not None:
        url = _validate_url(raw["registryUrl"], '"source.registryUrl"', errors)
        if url:
            source["registryUrl"] = url
    catalog_id = raw.get("catalogId")
    if catalog_id is not None:
        if (
            not isinstance(catalog_id, str)
            or not 2 <= len(catalog_id) <= 64
            or not _PLUGIN_ID_RE.match(catalog_id)
        ):
            errors.append('"source.catalogId" must be a kebab-case plugin id.')
        else:
            source["catalogId"] = catalog_id
    if errors:
        return None, errors
    return (source or None), []


# --- semver + permissions helpers ---------------------------------------------


def compare_semver(a: str, b: str) -> int:
    """-1/0/1 semver precedence (build metadata ignored, prerelease rules).

    Raises ValueError on a non-semver input.
    """

    def parse(version: str) -> tuple[tuple[int, int, int], list[str] | None]:
        if not isinstance(version, str) or not _SEMVER_RE.match(version):
            raise ValueError(f"Not a semver version: {version!r}")
        core, _, _build = version.partition("+")
        core, dash, prerelease = core.partition("-")
        major, minor, patch = (int(part) for part in core.split("."))
        return (major, minor, patch), (prerelease.split(".") if dash else None)

    core_a, pre_a = parse(a)
    core_b, pre_b = parse(b)
    if core_a != core_b:
        return -1 if core_a < core_b else 1
    if pre_a is None and pre_b is None:
        return 0
    if pre_a is None:  # a release outranks any prerelease of it
        return 1
    if pre_b is None:
        return -1
    for part_a, part_b in zip(pre_a, pre_b):
        if part_a == part_b:
            continue
        num_a, num_b = part_a.isdigit(), part_b.isdigit()
        if num_a and num_b:
            return -1 if int(part_a) < int(part_b) else 1
        if num_a != num_b:  # numeric identifiers sort before alphanumeric
            return -1 if num_a else 1
        return -1 if part_a < part_b else 1
    if len(pre_a) == len(pre_b):
        return 0
    return -1 if len(pre_a) < len(pre_b) else 1


def permission_diff(
    old_permissions: list[str], new_permissions: list[str]
) -> dict[str, list[str]]:
    """Permissions an update adds/removes (expansion needs re-consent)."""
    old, new = set(old_permissions), set(new_permissions)
    return {
        "added": [p for p in PLUGIN_PERMISSIONS if p in new - old],
        "removed": [p for p in PLUGIN_PERMISSIONS if p in old - new],
    }


def permission_summary(manifest: dict[str, Any]) -> list[dict[str, str]]:
    return [
        {"permission": perm, "description": PERMISSION_DESCRIPTIONS[perm]}
        for perm in manifest.get("permissions", [])
    ]


# --- installed plugins table ----------------------------------------------------


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS installed_plugins (
            id TEXT PRIMARY KEY,
            manifest TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            source TEXT,
            sha256 TEXT NOT NULL,
            installed_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )


def _record_from_row(row: sqlite3.Row) -> dict[str, Any] | None:
    try:
        manifest = json.loads(row["manifest"])
        source = json.loads(row["source"]) if row["source"] else None
    except (ValueError, TypeError):
        return None  # a corrupt row must not break the whole listing
    if not isinstance(manifest, dict):
        return None
    return {
        "manifest": manifest,
        "enabled": bool(row["enabled"]),
        "installedAt": row["installed_at"],
        "updatedAt": row["updated_at"],
        "source": source,
        "sha256": row["sha256"],
    }


def list_plugins(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """All installed records, oldest install first (stable UI order)."""
    ensure_schema(conn)
    rows = conn.execute(
        "SELECT * FROM installed_plugins ORDER BY installed_at, id"
    ).fetchall()
    return [r for r in (_record_from_row(row) for row in rows) if r is not None]


def get_plugin(conn: sqlite3.Connection, plugin_id: str) -> dict[str, Any] | None:
    ensure_schema(conn)
    row = conn.execute(
        "SELECT * FROM installed_plugins WHERE id = ?", (plugin_id,)
    ).fetchone()
    return _record_from_row(row) if row is not None else None


def _require_plugin(conn: sqlite3.Connection, plugin_id: str) -> dict[str, Any]:
    record = get_plugin(conn, plugin_id)
    if record is None:
        raise StudioError(
            f'Plugin "{plugin_id}" is not installed.', status_code=404
        )
    return record


def _check_enabled(value: Any) -> bool:
    if not isinstance(value, bool):
        raise PluginValidationError(['"enabled" must be true or false.'])
    return value


def _save_record(
    conn: sqlite3.Connection,
    manifest: dict[str, Any],
    enabled: bool,
    source: dict[str, Any] | None,
    installed_at: str,
) -> dict[str, Any]:
    timestamp = now()
    sha256 = manifest_sha256(manifest)
    conn.execute(
        """
        INSERT INTO installed_plugins
            (id, manifest, enabled, source, sha256, installed_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            manifest = excluded.manifest,
            enabled = excluded.enabled,
            source = excluded.source,
            sha256 = excluded.sha256,
            updated_at = excluded.updated_at
        """,
        (
            manifest["id"],
            json.dumps(manifest, ensure_ascii=False),
            1 if enabled else 0,
            json.dumps(source, ensure_ascii=False) if source is not None else None,
            sha256,
            installed_at,
            timestamp,
        ),
    )
    conn.commit()
    return {
        "manifest": manifest,
        "enabled": enabled,
        "installedAt": installed_at,
        "updatedAt": timestamp,
        "source": source,
        "sha256": sha256,
    }


# Sentinel distinguishing "field omitted" (preserve) from explicit null.
UNSET = object()


def install_plugin(
    conn: sqlite3.Connection,
    raw_manifest: Any,
    enabled: Any = UNSET,
    source: Any = UNSET,
    sha256: Any = None,
) -> dict[str, Any]:
    """Install or update (upsert by manifest id); returns the record.

    ``installedAt`` is preserved across updates. Omitted ``enabled`` /
    ``source`` preserve the existing record's values on update (a disabled
    plugin is never silently re-enabled by an update) and default to
    ``True`` / ``None`` on first install; explicit ``source: null``
    clears provenance. A supplied ``sha256`` must match the canonical
    checksum of the normalized manifest.
    """
    manifest, errors = validate_manifest(raw_manifest)
    if manifest is None:
        raise PluginValidationError(errors)
    if sha256 is not None:
        if not isinstance(sha256, str) or not _SHA256_RE.match(sha256):
            raise PluginValidationError(['"sha256" must be 64 hex chars.'])
        if sha256.lower() != manifest_sha256(manifest):
            raise PluginValidationError(
                [
                    "sha256 does not match the manifest (canonical-JSON "
                    "checksum mismatch); refusing to install."
                ]
            )
    if enabled is not UNSET:
        enabled = _check_enabled(enabled)
    if source is not UNSET:
        source, source_errors = validate_source(source)
        if source_errors:
            raise PluginValidationError(source_errors)
    existing = get_plugin(conn, manifest["id"])
    return _save_record(
        conn,
        manifest,
        enabled=(
            enabled if enabled is not UNSET else (existing["enabled"] if existing else True)
        ),
        source=(
            source if source is not UNSET else (existing["source"] if existing else None)
        ),
        installed_at=existing["installedAt"] if existing else now(),
    )


def update_plugin(
    conn: sqlite3.Connection,
    plugin_id: str,
    enabled: Any = UNSET,
    raw_manifest: Any = UNSET,
    source: Any = UNSET,
) -> dict[str, Any]:
    """Patch an installed plugin (404 if absent). A supplied manifest
    must carry the same id as the path; its checksum is recomputed."""
    existing = _require_plugin(conn, plugin_id)
    manifest = existing["manifest"]
    if raw_manifest is not UNSET:
        manifest, errors = validate_manifest(raw_manifest)
        if manifest is None:
            raise PluginValidationError(errors)
        if manifest["id"] != plugin_id:
            raise PluginValidationError(
                [
                    f'Manifest id "{manifest["id"]}" does not match the '
                    f'plugin being updated ("{plugin_id}").'
                ]
            )
    if enabled is not UNSET:
        enabled = _check_enabled(enabled)
    if source is not UNSET:
        source, source_errors = validate_source(source)
        if source_errors:
            raise PluginValidationError(source_errors)
    return _save_record(
        conn,
        manifest,
        enabled=enabled if enabled is not UNSET else existing["enabled"],
        source=source if source is not UNSET else existing["source"],
        installed_at=existing["installedAt"],
    )


def delete_plugin(conn: sqlite3.Connection, plugin_id: str) -> dict[str, Any]:
    """Uninstall; returns the removed record. 404 if absent."""
    existing = _require_plugin(conn, plugin_id)
    conn.execute("DELETE FROM installed_plugins WHERE id = ?", (plugin_id,))
    conn.commit()
    return existing


def plugin_summary(record: dict[str, Any]) -> dict[str, Any]:
    """Installed record without entry code (MCP/list views)."""
    manifest = record["manifest"]
    summary: dict[str, Any] = {
        "id": manifest.get("id"),
        "name": manifest.get("name"),
        "version": manifest.get("version"),
    }
    if manifest.get("author"):
        summary["author"] = manifest["author"]
    summary.update(
        {
            "description": manifest.get("description"),
            "permissions": manifest.get("permissions", []),
            "enabled": record["enabled"],
            "installedAt": record["installedAt"],
            "updatedAt": record["updatedAt"],
            "source": record["source"],
            "sha256": record["sha256"],
        }
    )
    return summary


# --- bundled catalog ------------------------------------------------------------


def catalog_path() -> Path:
    """Bundled registry location; ``VES_PLUGIN_CATALOG`` overrides it."""
    env = os.environ.get("VES_PLUGIN_CATALOG")
    return Path(env) if env else _DEFAULT_CATALOG_PATH


def load_bundled_catalog() -> dict[str, Any]:
    """Read + validate the bundled registry (500 if missing/invalid)."""
    path = catalog_path()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise StudioError(
            f"Bundled plugin catalog not found at {path}. "
            "Regenerate it with: node scripts/generate-plugin-catalog.mjs",
            status_code=500,
        ) from None
    except (OSError, ValueError) as err:
        raise StudioError(
            f"Bundled plugin catalog at {path} is unreadable: {err}",
            status_code=500,
        ) from err
    registry, errors = validate_registry(raw)
    if registry is None:
        raise StudioError(
            "Bundled plugin catalog is invalid: " + "; ".join(errors),
            status_code=500,
        )
    return registry
