"""Regression tests for the FastAPI backend (HTTP front door).

The MCP refactor moved persistence/search/backup into ``app.store``; these
tests pin the HTTP behavior (routes, status codes, response shapes) so the
refactor — and future ones — cannot silently change what the frontend
syncs against. Each test runs on a throwaway SQLite library via
``VES_DB_PATH`` (read per operation by app.store).
"""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("VES_DB_PATH", str(tmp_path / "studio.db"))
    return TestClient(app)


def _create(client: TestClient, name: str = "Internet") -> dict:
    response = client.post("/projects", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


def test_health_and_empty_library(client: TestClient) -> None:
    assert client.get("/health").json() == {
        "status": "ok",
        "service": "visual-explanation-studio",
    }
    assert client.get("/projects").json() == []


def test_project_crud_round_trip(client: TestClient) -> None:
    project = _create(client)
    pid = project["id"]
    assert project["pages"][0]["name"] == "Page 1"
    assert project["activePageId"] == project["pages"][0]["id"]

    listing = client.get("/projects").json()
    assert listing[0]["id"] == pid
    assert listing[0]["pageCount"] == 1
    assert listing[0]["objectCount"] == 0

    fetched = client.get(f"/projects/{pid}")
    assert fetched.status_code == 200
    assert fetched.json()["name"] == "Internet"

    project["name"] = "Renamed"
    replaced = client.put(f"/projects/{pid}", json=project)
    assert replaced.status_code == 200
    assert replaced.json()["name"] == "Renamed"
    assert replaced.json()["createdAt"] == project["createdAt"]

    assert client.delete(f"/projects/{pid}").status_code == 204
    assert client.get(f"/projects/{pid}").status_code == 404
    assert client.delete(f"/projects/{pid}").status_code == 404


def test_pages_objects_and_add_object(client: TestClient) -> None:
    project = _create(client)
    pid, page_id = project["id"], project["pages"][0]["id"]

    pages = client.get(f"/projects/{pid}/pages").json()
    assert pages[0]["path"] == "Page 1"
    assert pages[0]["objectCount"] == 0

    created = client.post(
        f"/projects/{pid}/objects",
        json={
            "page_id": page_id,
            "object": {"type": "shape", "properties": {"text": "Browser"}},
        },
    )
    assert created.status_code == 201, created.text
    obj = created.json()
    assert obj["position"] == {"x": 120, "y": 120}

    # Duplicate id -> 409, missing type -> 422, unknown page -> 404.
    dupe = client.post(
        f"/projects/{pid}/objects", json={"page_id": page_id, "object": obj}
    )
    assert dupe.status_code == 409
    assert client.post(
        f"/projects/{pid}/objects",
        json={"page_id": page_id, "object": {"properties": {}}},
    ).status_code == 422
    assert client.post(
        f"/projects/{pid}/objects",
        json={"page_id": "page-nope", "object": {"type": "shape"}},
    ).status_code == 404

    objects = client.get(f"/projects/{pid}/objects").json()
    assert len(objects) == 1
    assert objects[0]["pageId"] == page_id
    assert objects[0]["pagePath"] == "Page 1"


def test_nested_page_paths(client: TestClient) -> None:
    project = _create(client)
    pid = project["id"]
    parent_id = project["pages"][0]["id"]
    project["pages"].append(
        {
            "id": "page-child",
            "name": "Inside DNS",
            "parentPageId": parent_id,
            "objects": [
                {
                    "id": "shape-1", "type": "shape",
                    "position": {"x": 0, "y": 0}, "size": {"width": 10, "height": 10},
                    "properties": {"text": "Resolver"}, "children": [], "connections": [],
                }
            ],
            "connections": [],
            "groups": [],
        }
    )
    assert client.put(f"/projects/{pid}", json=project).status_code == 200

    pages = {p["id"]: p for p in client.get(f"/projects/{pid}/pages").json()}
    assert pages["page-child"]["path"] == "Page 1 / Inside DNS"
    assert pages["page-child"]["parentPageId"] == parent_id

    objects = client.get(f"/projects/{pid}/objects").json()
    assert objects[0]["pagePath"] == "Page 1 / Inside DNS"


def test_search(client: TestClient) -> None:
    project = _create(client, name="How DNS Works")
    pid, page_id = project["id"], project["pages"][0]["id"]
    client.post(
        f"/projects/{pid}/objects",
        json={
            "page_id": page_id,
            "object": {"type": "shape", "properties": {"text": "DNS Resolver"}},
        },
    )

    assert client.get("/search").status_code == 400
    assert client.get("/search", params={"q": "  "}).status_code == 400

    results = client.get("/search", params={"q": "dns resolver"}).json()
    assert len(results) == 1
    assert results[0]["projectId"] == pid
    assert any("DNS Resolver" in m["snippet"] for m in results[0]["matches"])

    # AND semantics: a term that appears nowhere excludes the project.
    assert client.get("/search", params={"q": "dns zebra"}).json() == []


def test_backup_restore_export(client: TestClient) -> None:
    project = _create(client, name="Backup Me")
    pid = project["id"]

    bundle = client.get("/backup").json()
    assert bundle["kind"] == "ves-library-backup"
    assert bundle["version"] == 1
    assert [p["id"] for p in bundle["projects"]] == [pid]

    exported = client.get(f"/projects/{pid}/export")
    assert exported.status_code == 200
    assert exported.headers["content-disposition"] == (
        'attachment; filename="backup-me.ves.json"'
    )
    assert exported.json()["id"] == pid
    assert client.get("/projects/project-nope/export").status_code == 404

    # Restore never overwrites: the same bundle comes back as a copy.
    restored = client.post("/restore", json=bundle)
    assert restored.status_code == 200, restored.text
    body = restored.json()
    assert body["skipped"] == 0
    assert body["created"][0]["name"] == "Backup Me (copy)"
    assert body["created"][0]["copiedFrom"] == pid
    assert len(client.get("/projects").json()) == 2

    # Malformed bundles: wrong kind / not JSON -> 400, too many -> 413.
    assert client.post("/restore", json={"kind": "nope", "projects": []}).status_code == 400
    assert client.post(
        "/restore", content=b"not json", headers={"content-type": "application/json"}
    ).status_code == 400
    huge = {"kind": "ves-library-backup", "version": 1, "projects": [{}] * 201}
    assert client.post("/restore", json=huge).status_code == 413

    # Bad entries are skipped and reported, good ones still land.
    mixed = {
        "kind": "ves-library-backup",
        "version": 1,
        "projects": [{"name": "No pages"}, {**project, "id": "project-fresh"}],
    }
    body = client.post("/restore", json=mixed).json()
    assert body["skipped"] == 1
    assert [c["id"] for c in body["created"]] == ["project-fresh"]
