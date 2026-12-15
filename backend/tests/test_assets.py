"""Tests for image assets: upload validation, serving, dedupe, deletion,
and backup/restore with embedded asset bytes + reference remapping.

Each test runs on a throwaway library + assets dir via VES_DB_PATH /
VES_ASSETS_DIR (both read per operation).
"""

from __future__ import annotations

import base64
import hashlib
import struct
import zlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import assets as asset_store
from app.main import app


def make_png(width: int = 3, height: int = 2, rgb: tuple[int, int, int] = (255, 0, 0)) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    raw = b"".join(b"\x00" + bytes(rgb) * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def make_jpeg(width: int = 16, height: int = 8) -> bytes:
    app0 = b"\xff\xe0" + struct.pack(">H", 16) + b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof = (
        b"\xff\xc0"
        + struct.pack(">H", 17)
        + b"\x08"
        + struct.pack(">HH", height, width)
        + b"\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01"
    )
    return b"\xff\xd8" + app0 + sof + b"\xff\xd9"


def make_gif(width: int = 5, height: int = 4) -> bytes:
    return b"GIF89a" + struct.pack("<HH", width, height) + b"\x80\x00\x00" + b"\x00" * 6 + b";"


def make_webp(width: int = 7, height: int = 6) -> bytes:
    # VP8L: signature byte + 14-bit (width-1) + 14-bit (height-1).
    bits = (width - 1) | ((height - 1) << 14)
    payload = b"VP8L" + struct.pack("<I", 5) + b"\x2f" + bits.to_bytes(4, "little")
    return b"RIFF" + struct.pack("<I", 4 + len(payload)) + b"WEBP" + payload


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("VES_DB_PATH", str(tmp_path / "studio.db"))
    monkeypatch.setenv("VES_ASSETS_DIR", str(tmp_path / "assets"))
    return TestClient(app)


def upload(client: TestClient, data: bytes, name: str, mime: str):
    return client.post("/assets", files={"file": (name, data, mime)})


def test_upload_dedupe_list_serve_delete(client: TestClient, tmp_path: Path) -> None:
    png = make_png()
    created = upload(client, png, "diagram.png", "image/png")
    assert created.status_code == 201, created.text
    asset = created.json()
    assert asset["ref"] == f"asset:{asset['id']}"
    assert asset["mime"] == "image/png"
    assert (asset["width"], asset["height"]) == (3, 2)
    assert asset["size"] == len(png)
    assert asset["sha256"] == hashlib.sha256(png).hexdigest()
    assert asset["deduped"] is False
    # File is content-addressed inside the assets dir.
    assert (tmp_path / "assets" / f"{asset['sha256']}.png").is_file()

    again = upload(client, png, "diagram-copy.png", "image/png")
    assert again.status_code == 201
    assert again.json()["id"] == asset["id"]
    assert again.json()["deduped"] is True

    listing = client.get("/assets").json()
    assert len(listing) == 1
    assert listing[0]["referenceCount"] == 0

    served = client.get(f"/assets/{asset['id']}")
    assert served.status_code == 200
    assert served.content == png
    assert served.headers["content-type"] == "image/png"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert "immutable" in served.headers["cache-control"]
    assert 'filename="diagram.png"' in served.headers["content-disposition"]
    etag = served.headers["etag"]
    assert client.get(
        f"/assets/{asset['id']}", headers={"if-none-match": etag}
    ).status_code == 304

    assert client.delete(f"/assets/{asset['id']}").status_code == 204
    assert client.get(f"/assets/{asset['id']}").status_code == 404
    assert client.get("/assets").json() == []
    assert not (tmp_path / "assets" / f"{asset['sha256']}.png").exists()


def test_upload_all_formats_and_dimensions(client: TestClient) -> None:
    cases = [
        (make_jpeg(), "photo.jpg", "image/jpeg", "image/jpeg", (16, 8)),
        (make_gif(), "anim.gif", "image/gif", "image/gif", (5, 4)),
        (make_webp(), "pic.webp", "image/webp", "image/webp", (7, 6)),
    ]
    for data, name, declared, mime, dims in cases:
        response = upload(client, data, name, declared)
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["mime"] == mime
        assert (body["width"], body["height"]) == dims
    assert len(client.get("/assets").json()) == 3


def test_upload_validation_rejections(client: TestClient) -> None:
    # Not an image at all, whatever the name/type claim.
    assert upload(client, b"hello world", "x.png", "image/png").status_code == 422
    # Magic bytes vs declared mime mismatch.
    mismatch = upload(client, make_png(), "x.jpg", "image/jpeg")
    assert mismatch.status_code == 422
    assert "declared" in mismatch.json()["detail"]
    # Declared non-image type.
    assert upload(client, make_png(), "x.png", "text/plain").status_code == 422
    # Empty + oversize.
    assert upload(client, b"", "x.png", "image/png").status_code == 422
    oversize = make_png() + b"\x00" * (asset_store.MAX_ASSET_BYTES + 1)
    assert upload(client, oversize, "big.png", "image/png").status_code == 413
    # Truncated PNG (signature only) is not a valid image.
    assert upload(client, make_png()[:20], "x.png", "image/png").status_code == 422
    assert client.get("/assets").json() == []


def test_svg_rejected_with_explanation(client: TestClient) -> None:
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    response = upload(client, svg, "evil.svg", "image/svg+xml")
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert "SVG" in detail and "PNG or WebP" in detail
    # Even disguised as a PNG.
    disguised = upload(client, svg, "evil.png", "image/png")
    assert disguised.status_code == 422
    assert "SVG" in disguised.json()["detail"]


def test_filename_sanitization_and_traversal(client: TestClient) -> None:
    created = upload(client, make_png(), "../../etc/evil photo!!.png", "image/png")
    assert created.status_code == 201, created.text
    asset = created.json()
    assert asset["filename"] == "evil photo.png"
    served = client.get(f"/assets/{asset['id']}")
    assert 'filename="evil photo.png"' in served.headers["content-disposition"]

    # Traversal / malformed ids are simply not found.
    for bad_id in ("..%2f..%2fetc%2fpasswd", "asset-zzzz", "asset-0123456789abcdeg",
                   "studio.db", asset["sha256"]):
        assert client.get(f"/assets/{bad_id}").status_code == 404, bad_id
        assert client.delete(f"/assets/{bad_id}").status_code == 404, bad_id
    # The real asset survived the attempts.
    assert client.get(f"/assets/{asset['id']}").status_code == 200


def _project_with_image(client: TestClient, ref: str, name: str = "With Image") -> dict:
    project = client.post("/projects", json={"name": name}).json()
    page = project["pages"][0]
    page["objects"].append(
        {
            "id": "image-1", "type": "image",
            "position": {"x": 0, "y": 0}, "size": {"width": 300, "height": 200},
            "properties": {"src": ref, "alt": "A diagram", "text": ""},
            "children": [], "connections": [],
        }
    )
    assert client.put(f"/projects/{project['id']}", json=project).status_code == 200
    return project


def test_reference_counts(client: TestClient) -> None:
    asset = upload(client, make_png(), "diagram.png", "image/png").json()
    _project_with_image(client, asset["ref"])
    listing = client.get("/assets").json()
    assert listing[0]["referenceCount"] == 1
    assert listing[0]["projectReferenceCount"] == 1


def test_backup_includes_assets_and_restore_dedupes(client: TestClient) -> None:
    png = make_png()
    asset = upload(client, png, "diagram.png", "image/png").json()
    project = _project_with_image(client, asset["ref"])

    bundle = client.get("/backup").json()
    assert len(bundle["assets"]) == 1
    entry = bundle["assets"][0]
    assert entry["id"] == asset["id"]
    assert base64.b64decode(entry["dataBase64"]) == png

    restored = client.post("/restore", json=bundle)
    assert restored.status_code == 200, restored.text
    body = restored.json()
    assert body["assetsCreated"] == 0
    assert body["assetsDeduped"] == 1
    assert body["assetIdMap"] == {}
    # Project came back as a copy, still referencing the same asset.
    copy = client.get(f"/projects/{body['created'][0]['id']}").json()
    assert copy["id"] != project["id"]
    assert copy["pages"][0]["objects"][0]["properties"]["src"] == asset["ref"]


def test_restore_remaps_colliding_asset_id(client: TestClient) -> None:
    original = upload(client, make_png(rgb=(255, 0, 0)), "red.png", "image/png").json()
    other_png = make_png(rgb=(0, 0, 255))
    bundle = {
        "kind": "ves-library-backup",
        "version": 1,
        "exportedAt": "2026-12-15T00:00:00Z",
        "projects": [
            {
                "format": "visual-explanation-studio", "version": 1,
                "id": "project-imported", "name": "Imported",
                "activePageId": "page-1",
                "pages": [
                    {
                        "id": "page-1", "name": "Page 1", "connections": [], "groups": [],
                        "objects": [
                            {
                                "id": "image-1", "type": "image",
                                "position": {"x": 0, "y": 0},
                                "size": {"width": 100, "height": 100},
                                "properties": {"src": original["ref"], "alt": "Blue"},
                                "children": [], "connections": [],
                            }
                        ],
                    }
                ],
            }
        ],
        "assets": [
            {
                # Same id as the existing red asset, different (blue) bytes.
                "id": original["id"], "filename": "blue.png", "mime": "image/png",
                "size": len(other_png), "width": 3, "height": 2,
                "sha256": hashlib.sha256(other_png).hexdigest(),
                "dataBase64": base64.b64encode(other_png).decode(),
            }
        ],
    }
    response = client.post("/restore", json=bundle)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["assetsCreated"] == 1
    new_id = body["assetIdMap"][original["id"]]
    assert new_id != original["id"]
    # Restored project references the remapped asset; original untouched.
    imported = client.get("/projects/project-imported").json()
    assert imported["pages"][0]["objects"][0]["properties"]["src"] == f"asset:{new_id}"
    assert client.get(f"/assets/{original['id']}").content == make_png(rgb=(255, 0, 0))
    assert client.get(f"/assets/{new_id}").content == other_png


def test_restore_skips_bad_assets_but_restores_projects(client: TestClient) -> None:
    png = make_png()
    bundle = {
        "kind": "ves-library-backup",
        "version": 1,
        "projects": [
            {
                "format": "visual-explanation-studio", "version": 1,
                "id": "project-ok", "name": "OK", "activePageId": "page-1",
                "pages": [{"id": "page-1", "name": "Page 1", "objects": [],
                           "connections": [], "groups": []}],
            }
        ],
        "assets": [
            {"id": "asset-aaaaaaaaaaaaaaaa", "filename": "bad-b64.png",
             "mime": "image/png", "dataBase64": "!!!not-base64!!!"},
            {"id": "asset-bbbbbbbbbbbbbbbb", "filename": "bad-hash.png",
             "mime": "image/png", "sha256": "0" * 64,
             "dataBase64": base64.b64encode(png).decode()},
            {"id": "asset-cccccccccccccccc", "filename": "good.png",
             "mime": "image/png", "sha256": hashlib.sha256(png).hexdigest(),
             "dataBase64": base64.b64encode(png).decode()},
        ],
    }
    response = client.post("/restore", json=bundle)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["assetsCreated"] == 1
    assert body["assetsSkipped"] == 2
    assert [c["id"] for c in body["created"]] == ["project-ok"]
    # The good asset kept its bundle id (it was free).
    assert client.get("/assets/asset-cccccccccccccccc").status_code == 200


def test_restore_asset_caps(client: TestClient) -> None:
    too_many = {
        "kind": "ves-library-backup", "version": 1, "projects": [],
        "assets": [{"id": f"asset-{i:016x}", "dataBase64": "AAAA"}
                   for i in range(asset_store.MAX_BUNDLE_ASSETS + 1)],
    }
    assert client.post("/restore", json=too_many).status_code == 413
    not_array = {"kind": "ves-library-backup", "version": 1,
                 "projects": [], "assets": "nope"}
    assert client.post("/restore", json=not_array).status_code == 400


def test_reupload_after_delete_recreates_same_id(client: TestClient) -> None:
    """Content-derived ids: delete + re-upload heals project references."""
    png = make_png(rgb=(1, 2, 3))
    first = upload(client, png, "heal.png", "image/png").json()
    assert client.delete(f"/assets/{first['id']}").status_code == 204
    second = upload(client, png, "heal.png", "image/png").json()
    assert second["id"] == first["id"]
    assert second["deduped"] is False
