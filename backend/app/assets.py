"""Image asset storage for Visual Explanation Studio.

Uploaded images live as files beside the SQLite library (``backend/assets/``
by default, or ``VES_ASSETS_DIR``) with metadata in the ``assets`` table.
Projects reference them as ``asset:<id>`` in an image object's ``src`` — the
project JSON stays small and portable, and library backups embed the asset
bytes (base64) so a bundle restores anywhere.

Security posture (uploads are untrusted input):

- Only raster formats are accepted: PNG, JPEG, GIF, WebP. **SVG is rejected**
  — it is scriptable XML with external references, and safely sanitizing it
  with the stdlib is not something we can honestly guarantee. Convert SVGs
  to PNG/WebP before uploading. (An ``<img>`` pointing at a remote SVG URL
  still works; we just never store/serve SVG bytes ourselves.)
- The format is sniffed from magic bytes and structure, never trusted from
  the declared MIME type or filename; a mismatch is rejected.
- Size cap 10 MiB, dimension caps against decompression bombs.
- Asset ids and on-disk filenames are generated server-side (content hash),
  so path traversal through ids/filenames is impossible by construction.
- Files are content-addressed by SHA-256: uploading the same image twice
  returns the existing asset instead of storing a second copy.

Stdlib only, like ``app.store`` — both front doors (FastAPI, MCP) share it.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import sqlite3
import struct
import uuid
from pathlib import Path
from typing import Any

from .store import StudioError, db_path, now

ASSET_ID_RE = re.compile(r"^asset-[0-9a-f]{16}$")
ASSET_REF_RE = re.compile(r"^asset:(asset-[0-9a-f]{16})$")

MAX_ASSET_BYTES = 10 * 1024 * 1024  # 10 MiB per image
MAX_ASSET_DIMENSION = 20_000  # px per side
MAX_ASSET_PIXELS = 100_000_000  # decompression-bomb guard
# Backup-bundle asset caps (restore side).
MAX_BUNDLE_ASSETS = 200
MAX_BUNDLE_ASSET_BYTES = 64 * 1024 * 1024  # total decoded asset bytes

# sniffed format -> (mime, canonical extension)
_FORMATS = {
    "png": ("image/png", "png"),
    "jpeg": ("image/jpeg", "jpg"),
    "gif": ("image/gif", "gif"),
    "webp": ("image/webp", "webp"),
}
_MIME_TO_FORMAT = {mime: fmt for fmt, (mime, _ext) in _FORMATS.items()}
_MIME_TO_FORMAT["image/jpg"] = "jpeg"  # common non-standard alias


def assets_dir() -> Path:
    """Directory holding asset files.

    ``VES_ASSETS_DIR`` wins; otherwise ``assets/`` beside the SQLite file
    (``backend/assets/`` for the default ``backend/studio.db``), so a custom
    ``VES_DB_PATH`` keeps its assets next to its library.
    """
    env = os.environ.get("VES_ASSETS_DIR")
    if env:
        return Path(env)
    db = db_path()
    if str(db) == ":memory:":
        return Path(__file__).resolve().parent.parent / "assets"
    return db.parent / "assets"


def ensure_assets_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS assets (
            id TEXT PRIMARY KEY,
            filename TEXT NOT NULL,
            mime TEXT NOT NULL,
            size INTEGER NOT NULL,
            width INTEGER,
            height INTEGER,
            sha256 TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL
        )
        """
    )


def new_asset_id(sha256: str | None = None) -> str:
    """Content-derived id when the hash is known: re-uploading the same
    bytes after a delete recreates the same id, so existing project
    references heal instead of staying broken. Random fallback is only
    for id collisions with different content."""
    if sha256:
        return f"asset-{sha256[:16]}"
    return f"asset-{uuid.uuid4().hex[:16]}"


def is_asset_id(value: Any) -> bool:
    return isinstance(value, str) and bool(ASSET_ID_RE.match(value))


def parse_asset_ref(src: Any) -> str | None:
    """Asset id from an ``asset:<id>`` reference, else None."""
    if not isinstance(src, str):
        return None
    match = ASSET_REF_RE.match(src.strip())
    return match.group(1) if match else None


# --- image sniffing (magic bytes + dimensions, stdlib header parsing) ------


def _check_dimensions(width: int, height: int) -> tuple[int, int]:
    if width <= 0 or height <= 0:
        raise StudioError("Image has invalid dimensions.", status_code=422)
    if width > MAX_ASSET_DIMENSION or height > MAX_ASSET_DIMENSION:
        raise StudioError(
            f"Image is too large ({width}×{height}px; max {MAX_ASSET_DIMENSION}px per side).",
            status_code=422,
        )
    if width * height > MAX_ASSET_PIXELS:
        raise StudioError(
            f"Image has too many pixels ({width}×{height}); max {MAX_ASSET_PIXELS // 1_000_000} megapixels.",
            status_code=422,
        )
    return width, height


def _sniff_png(data: bytes) -> tuple[int, int] | None:
    if len(data) < 33 or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        return None
    # First chunk must be a 13-byte IHDR; width/height are its first fields.
    (length,) = struct.unpack(">I", data[8:12])
    if data[12:16] != b"IHDR" or length != 13:
        return None
    width, height = struct.unpack(">II", data[16:24])
    # Walk chunks to require image data + terminator (truncated/corrupt
    # files that merely start with the signature are rejected).
    offset = 8
    seen_idat = False
    while offset + 12 <= len(data):
        (chunk_len,) = struct.unpack(">I", data[offset : offset + 4])
        chunk_type = data[offset + 4 : offset + 8]
        offset += 12 + chunk_len
        if offset > len(data):
            return None
        if chunk_type == b"IDAT":
            seen_idat = True
        elif chunk_type == b"IEND":
            return _check_dimensions(width, height) if seen_idat else None
    return None


def _sniff_jpeg(data: bytes) -> tuple[int, int] | None:
    if len(data) < 4 or not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):
        return None
    offset = 2
    sof_markers = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
    while offset + 4 <= len(data):
        if data[offset] != 0xFF:
            return None
        marker = data[offset + 1]
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            offset += 2
            continue
        (seg_len,) = struct.unpack(">H", data[offset + 2 : offset + 4])
        if seg_len < 2 or offset + 2 + seg_len > len(data):
            return None
        if marker in sof_markers:
            if seg_len < 7:
                return None
            height, width = struct.unpack(">HH", data[offset + 5 : offset + 9])
            return _check_dimensions(width, height)
        if marker == 0xDA:  # start of scan before any frame header: corrupt
            return None
        offset += 2 + seg_len
    return None


def _sniff_gif(data: bytes) -> tuple[int, int] | None:
    if len(data) < 14 or data[:6] not in (b"GIF87a", b"GIF89a"):
        return None
    if data[-1] != 0x3B:  # trailer
        return None
    width, height = struct.unpack("<HH", data[6:10])
    return _check_dimensions(width, height)


def _sniff_webp(data: bytes) -> tuple[int, int] | None:
    if len(data) < 21 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    (riff_size,) = struct.unpack("<I", data[4:8])
    if riff_size + 8 > len(data):
        return None
    chunk = data[12:16]
    if chunk == b"VP8X" and len(data) >= 30:
        width = int.from_bytes(data[24:27], "little") + 1
        height = int.from_bytes(data[27:30], "little") + 1
        return _check_dimensions(width, height)
    if chunk == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
        bits = int.from_bytes(data[21:25], "little")
        return _check_dimensions((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1)
    if chunk == b"VP8 " and len(data) >= 30 and data[23:26] == b"\x9d\x01\x2a":
        width = struct.unpack("<H", data[26:28])[0] & 0x3FFF
        height = struct.unpack("<H", data[28:30])[0] & 0x3FFF
        return _check_dimensions(width, height)
    return None


_SNIFFERS = {"png": _sniff_png, "jpeg": _sniff_jpeg, "gif": _sniff_gif, "webp": _sniff_webp}


def sniff_image(data: bytes) -> tuple[str, int, int]:
    """(format, width, height) from the bytes themselves.

    Raises StudioError (422) for anything that is not a valid PNG/JPEG/GIF/
    WebP — including SVG, which gets its own explanatory message.
    """
    head = data[:512].lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    if head.startswith(b"<") and b"<svg" in head:
        raise StudioError(
            "SVG uploads are not accepted: SVG is scriptable XML and cannot be "
            "stored safely without a sanitizer. Convert it to PNG or WebP first "
            "(or reference a hosted SVG by URL instead).",
            status_code=422,
        )
    for fmt, sniffer in _SNIFFERS.items():
        dims = sniffer(data)
        if dims is not None:
            return fmt, dims[0], dims[1]
    raise StudioError(
        "That file is not a valid PNG, JPEG, GIF, or WebP image "
        "(checked by content, not by name).",
        status_code=422,
    )


def sanitize_filename(filename: Any, fmt: str) -> str:
    """Safe display/download filename with the canonical extension.

    The on-disk name never comes from this (files are hash-named); this is
    metadata + Content-Disposition, so it is reduced to a conservative
    character set with no path separators or controls.
    """
    ext = _FORMATS[fmt][1]
    raw = str(filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    stem = raw.rsplit(".", 1)[0] if "." in raw else raw
    stem = re.sub(r"[^A-Za-z0-9._ -]+", "-", stem)
    stem = re.sub(r"\s+", " ", stem).strip(" .-_")[:100].strip(" .-_")
    return f"{stem or 'image'}.{ext}"


def _validate_upload(
    data: bytes, filename: Any, declared_mime: Any
) -> tuple[str, str, str, int, int, str]:
    """Validate bytes; return (format, mime, filename, width, height, sha256)."""
    if not data:
        raise StudioError("Uploaded file is empty.", status_code=422)
    if len(data) > MAX_ASSET_BYTES:
        raise StudioError(
            f"Image is too large ({len(data) / 1024 / 1024:.1f} MiB; max "
            f"{MAX_ASSET_BYTES // 1024 // 1024} MiB).",
            status_code=413,
        )
    fmt, width, height = sniff_image(data)
    mime, _ext = _FORMATS[fmt]
    declared = str(declared_mime or "").split(";")[0].strip().lower()
    if declared and declared != "application/octet-stream":
        declared_fmt = _MIME_TO_FORMAT.get(declared)
        if declared_fmt is None:
            raise StudioError(
                f'Declared type "{declared}" is not an accepted image type '
                "(PNG, JPEG, GIF, WebP).",
                status_code=422,
            )
        if declared_fmt != fmt:
            raise StudioError(
                f'File content is {mime} but was declared as "{declared}". '
                "Upload the file with its real type.",
                status_code=422,
            )
    return fmt, mime, sanitize_filename(filename, fmt), width, height, hashlib.sha256(data).hexdigest()


def _asset_path(sha256: str, mime: str) -> Path:
    ext = _FORMATS[_MIME_TO_FORMAT[mime]][1]
    return assets_dir() / f"{sha256}.{ext}"


def _write_asset_file(data: bytes, sha256: str, mime: str) -> Path:
    directory = assets_dir()
    directory.mkdir(parents=True, exist_ok=True)
    path = _asset_path(sha256, mime)
    if not path.exists() or path.stat().st_size != len(data):
        tmp = directory / f".upload-{uuid.uuid4().hex}.tmp"
        tmp.write_bytes(data)
        os.replace(tmp, path)
    return path


def _row_to_metadata(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "mime": row["mime"],
        "size": row["size"],
        "width": row["width"],
        "height": row["height"],
        "sha256": row["sha256"],
        "createdAt": row["created_at"],
        "ref": f"asset:{row['id']}",
    }


def reference_counts(conn: sqlite3.Connection) -> dict[str, dict[str, int]]:
    """Per-asset reference counts across stored projects.

    Returns {asset_id: {"objects": n, "projects": n}} by scanning project
    JSON for image objects whose src is an asset reference.
    """
    counts: dict[str, dict[str, int]] = {}
    rows = conn.execute("SELECT id, data FROM projects").fetchall()
    for row in rows:
        try:
            project = json.loads(row["data"])
        except (ValueError, AttributeError):
            continue
        seen_in_project: set[str] = set()
        for page in project.get("pages", []) if isinstance(project, dict) else []:
            if not isinstance(page, dict):
                continue
            for obj in page.get("objects", []) or []:
                if not isinstance(obj, dict):
                    continue
                props = obj.get("properties") or {}
                asset_id = parse_asset_ref(props.get("src"))
                if asset_id:
                    entry = counts.setdefault(asset_id, {"objects": 0, "projects": 0})
                    entry["objects"] += 1
                    seen_in_project.add(asset_id)
        for asset_id in seen_in_project:
            counts[asset_id]["projects"] += 1
    return counts


def upload_asset(
    conn: sqlite3.Connection,
    data: bytes,
    filename: Any = None,
    declared_mime: Any = None,
    *,
    preserve_id: str | None = None,
) -> dict[str, Any]:
    """Validate + store an image; dedupe by content hash.

    Returns metadata plus ``deduped`` (True when identical bytes were
    already stored and the existing asset is returned). ``preserve_id``
    (backup restore) keeps the bundle's id when it is free; when it is
    taken by different content a fresh id is generated and the caller
    remaps references (the returned id differs from ``preserve_id``).
    """
    ensure_assets_table(conn)
    _fmt, mime, safe_name, width, height, sha256 = _validate_upload(data, filename, declared_mime)
    existing = conn.execute("SELECT * FROM assets WHERE sha256 = ?", (sha256,)).fetchone()
    if existing is not None:
        _write_asset_file(data, sha256, mime)  # heal a missing file
        return {**_row_to_metadata(existing), "deduped": True}
    asset_id = preserve_id if is_asset_id(preserve_id) else new_asset_id(sha256)
    if conn.execute("SELECT 1 FROM assets WHERE id = ?", (asset_id,)).fetchone():
        # Id taken by different content: prefer the content-derived id
        # (heals references), else a random one; caller remaps either way.
        derived = new_asset_id(sha256)
        asset_id = (
            derived
            if derived != asset_id
            and not conn.execute(
                "SELECT 1 FROM assets WHERE id = ?", (derived,)
            ).fetchone()
            else new_asset_id()
        )
    _write_asset_file(data, sha256, mime)
    created_at = now()
    conn.execute(
        "INSERT INTO assets (id, filename, mime, size, width, height, sha256, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (asset_id, safe_name, mime, len(data), width, height, sha256, created_at),
    )
    conn.commit()
    row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    return {**_row_to_metadata(row), "deduped": False}


def list_assets(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """All assets, newest first, with library reference counts."""
    ensure_assets_table(conn)
    counts = reference_counts(conn)
    rows = conn.execute("SELECT * FROM assets ORDER BY created_at DESC, id DESC").fetchall()
    assets = []
    for row in rows:
        meta = _row_to_metadata(row)
        ref = counts.get(meta["id"], {"objects": 0, "projects": 0})
        meta["referenceCount"] = ref["objects"]
        meta["projectReferenceCount"] = ref["projects"]
        assets.append(meta)
    return assets


def get_asset(conn: sqlite3.Connection, asset_id: str) -> tuple[dict[str, Any], Path]:
    """(metadata, file path) for an asset id. 404 for anything unknown.

    Ids that do not match the generated format (including traversal
    attempts like ``../../etc/passwd``) are simply not found.
    """
    ensure_assets_table(conn)
    if not is_asset_id(asset_id):
        raise StudioError("Asset not found", status_code=404)
    row = conn.execute("SELECT * FROM assets WHERE id = ?", (asset_id,)).fetchone()
    if row is None:
        raise StudioError("Asset not found", status_code=404)
    meta = _row_to_metadata(row)
    path = _asset_path(meta["sha256"], meta["mime"])
    # Belt and braces: the resolved file must live in the assets dir.
    if path.resolve().parent != assets_dir().resolve():
        raise StudioError("Asset not found", status_code=404)
    if not path.is_file():
        raise StudioError("Asset file is missing from disk", status_code=404)
    return meta, path


def delete_asset(conn: sqlite3.Connection, asset_id: str) -> dict[str, Any]:
    """Delete an asset's row and file. Returns the deleted metadata."""
    meta, path = get_asset(conn, asset_id)
    conn.execute("DELETE FROM assets WHERE id = ?", (asset_id,))
    conn.commit()
    # sha256 is unique, so no other row shares this file.
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    return meta


# --- backup bundle integration ----------------------------------------------
# Bundles carry an optional "assets" array (v1 bundles without it still
# restore; their asset: references simply point at whatever the target
# library already has, or render as placeholders). Each entry:
#   {id, filename, mime, size, width, height, sha256, dataBase64}


def bundle_assets(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Every stored asset as a bundle entry (bytes base64-embedded)."""
    ensure_assets_table(conn)
    entries = []
    for row in conn.execute("SELECT * FROM assets ORDER BY created_at ASC, id ASC").fetchall():
        meta = _row_to_metadata(row)
        path = _asset_path(meta["sha256"], meta["mime"])
        if not path.is_file():
            continue  # metadata without bytes cannot travel; skip, don't fail
        entries.append(
            {
                "id": meta["id"],
                "filename": meta["filename"],
                "mime": meta["mime"],
                "size": meta["size"],
                "width": meta["width"],
                "height": meta["height"],
                "sha256": meta["sha256"],
                "dataBase64": base64.b64encode(path.read_bytes()).decode("ascii"),
            }
        )
    return entries


def restore_assets(conn: sqlite3.Connection, entries: Any) -> dict[str, Any]:
    """Restore bundle asset entries before projects are restored.

    Returns {"idMap": {bundle_id: stored_id}, "created": n, "deduped": n,
    "skipped": n, "errors": [str]}. Ids are preserved when free; on
    collision with different content a fresh id is minted and reported in
    idMap so project references can be rewritten. Bad entries are skipped
    and reported, never aborting the restore. Whole-bundle caps (count /
    total bytes) raise StudioError 413.
    """
    result: dict[str, Any] = {"idMap": {}, "created": 0, "deduped": 0, "skipped": 0, "errors": []}
    if entries is None:
        return result
    if not isinstance(entries, list):
        raise StudioError("Backup bundle 'assets' must be an array", status_code=400)
    if len(entries) > MAX_BUNDLE_ASSETS:
        raise StudioError(
            f"Backup bundle has too many assets (max {MAX_BUNDLE_ASSETS})", status_code=413
        )
    total_bytes = 0
    for index, entry in enumerate(entries):
        label = (
            entry.get("filename")
            if isinstance(entry, dict) and isinstance(entry.get("filename"), str)
            else f"asset {index + 1}"
        )
        if not isinstance(entry, dict) or not isinstance(entry.get("dataBase64"), str):
            result["skipped"] += 1
            result["errors"].append(f"Skipped asset '{label}': missing dataBase64")
            continue
        encoded = entry["dataBase64"]
        # Reject oversize before decoding: base64 inflates by ~4/3.
        if len(encoded) > (MAX_ASSET_BYTES * 4 // 3) + 1024:
            result["skipped"] += 1
            result["errors"].append(
                f"Skipped asset '{label}': larger than the {MAX_ASSET_BYTES // 1024 // 1024} MiB limit"
            )
            continue
        try:
            data = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError):
            result["skipped"] += 1
            result["errors"].append(f"Skipped asset '{label}': dataBase64 is not valid base64")
            continue
        total_bytes += len(data)
        if total_bytes > MAX_BUNDLE_ASSET_BYTES:
            raise StudioError(
                f"Backup bundle assets exceed the total size limit "
                f"({MAX_BUNDLE_ASSET_BYTES // 1024 // 1024} MiB)",
                status_code=413,
            )
        expected_sha = entry.get("sha256")
        if isinstance(expected_sha, str) and expected_sha != hashlib.sha256(data).hexdigest():
            result["skipped"] += 1
            result["errors"].append(f"Skipped asset '{label}': sha256 does not match its bytes")
            continue
        bundle_id = entry.get("id") if is_asset_id(entry.get("id")) else None
        try:
            meta = upload_asset(
                conn,
                data,
                entry.get("filename"),
                entry.get("mime"),
                preserve_id=bundle_id,
            )
        except StudioError as err:
            result["skipped"] += 1
            result["errors"].append(f"Skipped asset '{label}': {err}")
            continue
        if meta["deduped"]:
            result["deduped"] += 1
        else:
            result["created"] += 1
        if bundle_id and meta["id"] != bundle_id:
            result["idMap"][bundle_id] = meta["id"]
    return result


def rewrite_asset_references(project: dict[str, Any], id_map: dict[str, str]) -> int:
    """Rewrite asset: references in a project dict per id_map. Returns count."""
    if not id_map:
        return 0
    rewritten = 0
    for page in project.get("pages", []) if isinstance(project, dict) else []:
        if not isinstance(page, dict):
            continue
        for obj in page.get("objects", []) or []:
            if not isinstance(obj, dict):
                continue
            props = obj.get("properties")
            if not isinstance(props, dict):
                continue
            asset_id = parse_asset_ref(props.get("src"))
            if asset_id and asset_id in id_map:
                props["src"] = f"asset:{id_map[asset_id]}"
                rewritten += 1
    return rewritten
