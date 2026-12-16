"""Plugin marketplace groundwork: validation, checksums, registry format,
installed-plugin CRUD (HTTP), the bundled catalog, and the MCP tools.

The checksum contract is shared with the frontend: canonical JSON
(sorted keys recursively, arrays preserved, no spaces, raw UTF-8) hashed
with SHA-256, taken over the normalized manifest.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import plugins
from app.main import app
from test_mcp_server import call, call_error, run_scenario


def manifest(**overrides) -> dict:
    base = {
        "kind": "ves-plugin",
        "manifestVersion": 1,
        "id": "test-plugin",
        "name": "Test Plugin",
        "version": "1.0.0",
        "author": "Tester",
        "description": "A plugin for tests.",
        "permissions": ["objects:read", "log"],
        "entry": "plugin.log('hi');",
    }
    base.update(overrides)
    return base


def registry_entry(m: dict | None = None, **overrides) -> dict:
    m = manifest() if m is None else m
    normalized, errors = plugins.validate_manifest(m)
    assert not errors
    entry = {
        "id": normalized["id"],
        "name": normalized["name"],
        "version": normalized["version"],
        "author": normalized["author"],
        "description": normalized["description"],
        "permissions": list(normalized["permissions"]),
        "tags": ["testing"],
        "icon": "🧪",
        "sha256": plugins.manifest_sha256(normalized),
        "manifest": normalized,
    }
    entry.update(overrides)
    return entry


def registry(entries: list[dict] | None = None, **overrides) -> dict:
    base = {
        "kind": "ves-plugin-registry",
        "version": 1,
        "name": "Test Registry",
        "plugins": [registry_entry()] if entries is None else entries,
    }
    base.update(overrides)
    return base


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("VES_DB_PATH", str(tmp_path / "studio.db"))
    monkeypatch.delenv("VES_PLUGIN_CATALOG", raising=False)
    return TestClient(app)


# --- canonical JSON + checksum ----------------------------------------------


def test_canonical_json_known_vector() -> None:
    obj = {"b": 1, "a": {"d": [2, {"f": True, "e": None}], "c": "é"}}
    assert plugins.canonical_json(obj) == '{"a":{"c":"é","d":[2,{"e":null,"f":true}]},"b":1}'
    assert plugins.manifest_sha256(obj) == (
        "cca8262a0ef38272811a02fbb49e11100e379046195af0b1ad7919bc821f99aa"
    )


def test_checksum_ignores_key_order_but_not_content() -> None:
    a = manifest()
    b = dict(reversed(list(manifest().items())))
    assert plugins.manifest_sha256(a) == plugins.manifest_sha256(b)
    assert plugins.manifest_sha256(a) != plugins.manifest_sha256(
        manifest(entry="plugin.log('bye');")
    )


# --- manifest validation ------------------------------------------------------


def test_manifest_normalization() -> None:
    normalized, errors = plugins.validate_manifest(
        manifest(
            name="  Padded  ",
            author="  Tester ",
            description="  Desc. ",
            permissions=["log", "log", "objects:read"],
            futureField={"anything": True},
        )
    )
    assert errors == []
    assert normalized["name"] == "Padded"
    assert normalized["author"] == "Tester"
    assert normalized["description"] == "Desc."
    assert normalized["permissions"] == ["log", "objects:read"]  # deduped
    assert "futureField" not in normalized


@pytest.mark.parametrize(
    "overrides,fragment",
    [
        ({"kind": "other"}, '"kind"'),
        ({"manifestVersion": 2}, '"manifestVersion"'),
        ({"manifestVersion": True}, '"manifestVersion"'),
        ({"id": "Bad_ID"}, '"id"'),
        ({"id": "x"}, '"id"'),
        ({"id": "a" * 65}, '"id"'),
        ({"name": "  "}, '"name"'),
        ({"name": "n" * 81}, '"name"'),
        ({"version": "1.0"}, '"version"'),
        ({"author": "a" * 81}, '"author"'),
        ({"description": ""}, '"description"'),
        ({"description": "d" * 501}, '"description"'),
        ({"permissions": "log"}, '"permissions"'),
        ({"permissions": ["network"]}, "Unknown permission"),
        ({"entry": "   "}, '"entry"'),
        ({"entry": "x" * 100_001}, '"entry"'),
    ],
)
def test_manifest_validation_rejects(overrides: dict, fragment: str) -> None:
    normalized, errors = plugins.validate_manifest(manifest(**overrides))
    assert normalized is None
    assert any(fragment in e for e in errors), errors


def test_manifest_must_be_object() -> None:
    assert plugins.validate_manifest([1, 2])[0] is None
    assert plugins.validate_manifest(None)[0] is None


def test_semver_compare_and_permission_diff() -> None:
    assert plugins.compare_semver("1.0.0", "1.0.0") == 0
    assert plugins.compare_semver("1.2.0", "1.10.0") == -1
    assert plugins.compare_semver("2.0.0", "1.9.9") == 1
    assert plugins.compare_semver("1.0.0-alpha", "1.0.0") == -1
    assert plugins.compare_semver("1.0.0-alpha.1", "1.0.0-alpha.beta") == -1
    assert plugins.compare_semver("1.0.0+build", "1.0.0") == 0
    with pytest.raises(ValueError):
        plugins.compare_semver("banana", "1.0.0")
    assert plugins.permission_diff(["log", "storage"], ["log", "animate"]) == {
        "added": ["animate"],
        "removed": ["storage"],
    }


# --- registry validation --------------------------------------------------------


def test_registry_valid_embedded_and_download_only() -> None:
    download_only = registry_entry()
    del download_only["manifest"]
    download_only["downloadUrl"] = "https://example.com/test-plugin.json"
    normalized, errors = plugins.validate_registry(
        registry([registry_entry(), download_only | {"id": "other-plugin"}])
    )
    # Second entry's metadata no longer matches anything embedded (it has
    # no manifest), but its id is distinct; checksum is unverifiable until
    # download, which is the documented downloadUrl posture.
    assert errors == []
    assert normalized["plugins"][0]["manifest"]["id"] == "test-plugin"
    assert "manifest" not in normalized["plugins"][1]


def test_registry_rejects_bad_envelope() -> None:
    for overrides in (
        {"kind": "nope"},
        {"version": 2},
        {"name": ""},
        {"homepage": "http://example.com"},  # http non-loopback
        {"plugins": "nope"},
        {"plugins": [registry_entry()] * 201},
    ):
        normalized, errors = plugins.validate_registry(registry(**overrides))
        assert normalized is None and errors, overrides


def test_registry_checksum_mismatch_rejected() -> None:
    entry = registry_entry(sha256="0" * 64)
    normalized, errors = plugins.validate_registry(registry([entry]))
    assert normalized is None
    assert any("sha256 does not match" in e for e in errors)


def test_registry_tampered_manifest_rejected() -> None:
    entry = registry_entry()
    entry["manifest"] = {**entry["manifest"], "entry": "plugin.log('evil');"}
    normalized, errors = plugins.validate_registry(registry([entry]))
    assert normalized is None
    assert any("sha256 does not match" in e for e in errors)


@pytest.mark.parametrize(
    "overrides",
    [
        {"name": "Advertised Name"},
        {"version": "9.9.9"},
        {"author": "Someone Else"},
        {"description": "Not what the manifest says."},
        {"permissions": ["objects:write"]},
        {"id": "different-id"},
    ],
)
def test_registry_metadata_mismatch_rejected(overrides: dict) -> None:
    normalized, errors = plugins.validate_registry(
        registry([registry_entry(**overrides)])
    )
    assert normalized is None
    assert any("does not match the embedded manifest" in e for e in errors), errors


@pytest.mark.parametrize(
    "overrides,fragment",
    [
        ({"sha256": "xyz"}, '"sha256"'),
        ({"tags": ["Bad Tag"]}, "tag"),
        ({"tags": ["t"] * 11}, '"tags"'),
        ({"tags": ["x" * 33]}, "tag"),
        ({"icon": "<script>"}, '"icon"'),
        ({"icon": "🧪" * 9}, '"icon"'),
        ({"homepage": "javascript:alert(1)"}, '"homepage"'),
        ({"homepage": "https://user:pass@example.com"}, "credentials"),
        ({"downloadUrl": "http://example.com/p.json"}, '"downloadUrl"'),
        ({"permissions": ["network"]}, "unknown permission"),
    ],
)
def test_registry_entry_field_rules(overrides: dict, fragment: str) -> None:
    normalized, errors = plugins.validate_registry(
        registry([registry_entry(**overrides)])
    )
    assert normalized is None
    assert any(fragment in e for e in errors), errors


def test_registry_url_rules_allow_https_and_localhost_http() -> None:
    entry = registry_entry(
        homepage="https://example.com/plugin",
        downloadUrl="http://localhost:8000/p.json",
    )
    normalized, errors = plugins.validate_registry(
        registry([entry], homepage="http://127.0.0.1:5173/")
    )
    assert errors == []
    assert normalized["plugins"][0]["downloadUrl"] == "http://localhost:8000/p.json"


def test_registry_requires_manifest_or_download_and_unique_ids() -> None:
    entry = registry_entry()
    del entry["manifest"]
    normalized, errors = plugins.validate_registry(registry([entry]))
    assert normalized is None
    assert any("at least one of" in e for e in errors)

    normalized, errors = plugins.validate_registry(
        registry([registry_entry(), registry_entry()])
    )
    assert normalized is None
    assert any("duplicate plugin id" in e for e in errors)


# --- HTTP CRUD ------------------------------------------------------------------


def test_plugin_crud_round_trip(client: TestClient) -> None:
    assert client.get("/plugins").json() == {"plugins": []}

    m = manifest()
    sha = plugins.manifest_sha256(plugins.validate_manifest(m)[0])
    created = client.post(
        "/plugins",
        json={
            "manifest": m,
            "sha256": sha,
            "source": {"registryName": "Test Registry", "catalogId": "test-plugin"},
        },
    )
    assert created.status_code == 201, created.text
    record = created.json()
    assert record["manifest"]["id"] == "test-plugin"
    assert record["enabled"] is True
    assert record["sha256"] == sha
    assert record["source"] == {
        "registryName": "Test Registry",
        "catalogId": "test-plugin",
    }
    assert record["installedAt"] and record["updatedAt"] >= record["installedAt"]

    listed = client.get("/plugins").json()["plugins"]
    assert [p["manifest"]["id"] for p in listed] == ["test-plugin"]

    # Toggle off, then update via re-install: installedAt preserved and a
    # disabled plugin is NOT silently re-enabled by an update.
    toggled = client.put("/plugins/test-plugin", json={"enabled": False})
    assert toggled.status_code == 200 and toggled.json()["enabled"] is False
    updated = client.post("/plugins", json={"manifest": manifest(version="1.1.0")})
    assert updated.status_code == 201
    assert updated.json()["enabled"] is False
    assert updated.json()["installedAt"] == record["installedAt"]
    assert updated.json()["manifest"]["version"] == "1.1.0"
    assert updated.json()["source"] == record["source"]  # preserved

    # PUT manifest + explicit source clear.
    put = client.put(
        "/plugins/test-plugin",
        json={"manifest": manifest(version="1.2.0"), "source": None, "enabled": True},
    )
    assert put.status_code == 200
    assert put.json()["manifest"]["version"] == "1.2.0"
    assert put.json()["source"] is None and put.json()["enabled"] is True

    assert client.delete("/plugins/test-plugin").status_code == 204
    assert client.get("/plugins").json() == {"plugins": []}
    assert client.delete("/plugins/test-plugin").status_code == 404
    assert client.put("/plugins/test-plugin", json={"enabled": True}).status_code == 404


def test_plugin_install_validation_errors(client: TestClient) -> None:
    bad = client.post("/plugins", json={"manifest": manifest(permissions=["network"])})
    assert bad.status_code == 422 and "Unknown permission" in bad.json()["detail"]

    wrong_sha = client.post(
        "/plugins", json={"manifest": manifest(), "sha256": "0" * 64}
    )
    assert wrong_sha.status_code == 422
    assert "checksum mismatch" in wrong_sha.json()["detail"]

    bad_enabled = client.post("/plugins", json={"manifest": manifest(), "enabled": "yes"})
    assert bad_enabled.status_code == 422

    bad_source = client.post(
        "/plugins",
        json={"manifest": manifest(), "source": {"registryUrl": "http://example.com"}},
    )
    assert bad_source.status_code == 422

    assert client.get("/plugins").json() == {"plugins": []}  # nothing half-installed


def test_plugin_put_id_mismatch_and_body_caps(client: TestClient) -> None:
    client.post("/plugins", json={"manifest": manifest()})
    mismatch = client.put(
        "/plugins/test-plugin", json={"manifest": manifest(id="other-plugin")}
    )
    assert mismatch.status_code == 422 and "does not match" in mismatch.json()["detail"]

    huge = client.post(
        "/plugins",
        content=json.dumps({"manifest": manifest(entry="x" * 300_000)}),
        headers={"content-type": "application/json"},
    )
    assert huge.status_code == 413

    not_json = client.post(
        "/plugins", content="{nope", headers={"content-type": "application/json"}
    )
    assert not_json.status_code == 400


# --- catalog endpoints ------------------------------------------------------------


def test_bundled_catalog_serves_seven_examples(client: TestClient) -> None:
    response = client.get("/plugins/catalog")
    assert response.status_code == 200, response.text
    catalog = response.json()
    assert catalog["kind"] == "ves-plugin-registry" and catalog["version"] == 1
    ids = [p["id"] for p in catalog["plugins"]]
    assert ids == [
        "pyramid-builder",
        "sticky-note-pro",
        "project-stats",
        "mind-map-builder",
        "color-palette",
        "task-board",
        "idea-dice",
    ]
    for entry in catalog["plugins"]:
        assert entry["tags"] and entry["icon"]
        assert plugins.manifest_sha256(entry["manifest"]) == entry["sha256"]


def test_catalog_import_validates_without_installing(client: TestClient) -> None:
    response = client.post("/plugins/catalog/import", json=registry())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["name"] == "Test Registry" and body["count"] == 1
    summary = body["plugins"][0]
    assert summary["id"] == "test-plugin" and summary["hasManifest"] is True
    assert summary["hasDownloadUrl"] is False
    assert "manifest" not in summary  # no entry code in summaries
    assert client.get("/plugins").json() == {"plugins": []}  # not installed

    tampered = registry()
    tampered["plugins"][0]["sha256"] = "f" * 64
    bad = client.post("/plugins/catalog/import", json=tampered)
    assert bad.status_code == 422 and "sha256" in bad.json()["detail"]

    too_many = registry([registry_entry()] * 201)
    assert client.post("/plugins/catalog/import", json=too_many).status_code == 422

    huge = client.post(
        "/plugins/catalog/import",
        content=json.dumps(registry(description="x" * (2 * 1024 * 1024))),
        headers={"content-type": "application/json"},
    )
    assert huge.status_code == 413


def test_bundled_catalog_missing_is_500(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("VES_PLUGIN_CATALOG", str(tmp_path / "missing.json"))
    response = client.get("/plugins/catalog")
    assert response.status_code == 500
    assert "generate-plugin-catalog" in response.json()["detail"]


# --- MCP tools --------------------------------------------------------------------


def test_mcp_plugin_tools_round_trip(tmp_path: Path) -> None:
    async def scenario(session) -> None:
        assert (await call(session, "list_plugins"))["count"] == 0

        installed = await call(
            session, "install_plugin", {"catalog_id": "pyramid-builder"}
        )
        assert installed["performed"] is True
        assert installed["alreadyInstalled"] is False
        assert installed["installed"]["id"] == "pyramid-builder"
        assert installed["installed"]["enabled"] is True
        assert installed["installed"]["source"]["catalogId"] == "pyramid-builder"
        assert "entry" not in installed["installed"]  # summary, no code
        perms = {p["permission"] for p in installed["permissions"]}
        assert perms == {"objects:write", "animate", "log"}
        assert set(installed["permissionChanges"]["added"]) == perms

        # Re-install same version: noted, not an error.
        again = await call(session, "install_plugin", {"catalog_id": "pyramid-builder"})
        assert again["alreadyInstalled"] is True
        assert again["alreadyInstalledSameVersion"] is True
        assert "already" in again["note"]

        # Manifest install + permission expansion is reported on update.
        await call(session, "install_plugin", {"manifest": manifest()})
        expanded = await call(
            session,
            "install_plugin",
            {"manifest": manifest(version="1.1.0", permissions=["objects:read", "log", "storage"])},
        )
        assert expanded["previousVersion"] == "1.0.0"
        assert expanded["permissionChanges"]["added"] == ["storage"]

        listed = await call(session, "list_plugins")
        assert listed["count"] == 2
        assert all("entry" not in p for p in listed["plugins"])

        disabled = await call(
            session,
            "set_plugin_enabled",
            {"plugin_id": "test-plugin", "enabled": False},
        )
        assert disabled["plugin"]["enabled"] is False

        # Uninstall is confirm-gated; without confirm nothing happens.
        refused = await call(session, "uninstall_plugin", {"plugin_id": "test-plugin"})
        assert refused["performed"] is False
        assert refused["requiresConfirmation"] is True
        assert refused["plugin"]["id"] == "test-plugin"
        assert (await call(session, "list_plugins"))["count"] == 2
        done = await call(
            session,
            "uninstall_plugin",
            {"plugin_id": "test-plugin", "confirm": True},
        )
        assert done["performed"] is True
        assert (await call(session, "list_plugins"))["count"] == 1

        # Errors are actionable.
        msg = await call_error(session, "install_plugin", {})
        assert "exactly one of" in msg
        msg = await call_error(
            session,
            "install_plugin",
            {"catalog_id": "pyramid-builder", "manifest": manifest()},
        )
        assert "exactly one of" in msg
        msg = await call_error(session, "install_plugin", {"catalog_id": "nope-plugin"})
        assert "pyramid-builder" in msg  # lists what exists
        msg = await call_error(
            session, "install_plugin", {"manifest": manifest(permissions=["network"])}
        )
        assert "Unknown permission" in msg
        msg = await call_error(
            session,
            "set_plugin_enabled",
            {"plugin_id": "ghost-plugin", "enabled": True},
        )
        assert "not installed" in msg

    run_scenario(tmp_path, scenario)


def test_mcp_plugin_tools_scope_gating(tmp_path: Path) -> None:
    async def scenario(session) -> None:
        assert (await call(session, "list_plugins"))["count"] == 0
        msg = await call_error(
            session, "install_plugin", {"catalog_id": "pyramid-builder"}
        )
        assert 'requires the "write" scope' in msg
        msg = await call_error(
            session,
            "set_plugin_enabled",
            {"plugin_id": "pyramid-builder", "enabled": False},
        )
        assert 'requires the "write" scope' in msg
        msg = await call_error(
            session,
            "uninstall_plugin",
            {"plugin_id": "pyramid-builder", "confirm": True},
        )
        assert 'requires the "admin" scope' in msg

    run_scenario(tmp_path, scenario, extra_env={"VES_MCP_SCOPE": "read"})
