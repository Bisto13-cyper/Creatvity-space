"""Page backgrounds, page groups (folders), document pages.

Domain-level tests for app.objects + library search, plus one MCP
protocol scenario covering the new tools and their scope gating.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any, Awaitable, Callable

import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import objects as domain  # noqa: E402
from app import store  # noqa: E402
from app.objects import ValidationError  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent
SERVER_SCRIPT = BACKEND_DIR / "mcp_server.py"


# --- backgrounds ------------------------------------------------------------


def test_validate_background_defaults_and_normalizes() -> None:
    assert domain.validate_background(None) is None
    assert domain.validate_background({}) == {"color": "#10121d", "pattern": "none"}
    bg = domain.validate_background(
        {
            "color": "#171d38",
            "pattern": "grid",
            "pattern_color": "rgba(148, 163, 255, 0.2)",
            "gradient": {"from": "#171d38", "to": "#0c0f1e", "angle": 495},
        }
    )
    assert bg["pattern"] == "grid"
    assert bg["patternColor"] == "rgba(148, 163, 255, 0.2)"
    assert bg["gradient"]["angle"] == 135


@pytest.mark.parametrize(
    "bad",
    [
        "red",
        {"color": "not a color!"},
        {"pattern": "plaid"},
        {"gradient": {"from": "#fff"}},
        {"gradient": {"from": "#fff", "to": "#000", "angle": "diagonal"}},
        {"sparkles": True},
    ],
)
def test_validate_background_rejects(bad: Any) -> None:
    with pytest.raises(ValidationError):
        domain.validate_background(bad)


def test_create_and_update_page_background() -> None:
    project = domain.new_project("Bg")
    page = domain.create_page(
        project, "Designed", background={"color": "#241430", "pattern": "lines"}
    )
    assert page["background"] == {"color": "#241430", "pattern": "lines"}
    domain.update_page(project, page, background={"pattern": "dots"})
    assert page["background"]["pattern"] == "dots"
    domain.update_page(
        project, page,
        background={"color": "#07182e", "pattern": "vertical-lines",
                    "patternColor": "#22d3ee"},
    )
    assert page["background"] == {
        "color": "#07182e", "pattern": "vertical-lines",
        "patternColor": "#22d3ee",
    }
    domain.update_page(project, page, background=None)
    assert "background" not in page
    summary = next(s for s in domain.page_summaries(project) if s["id"] == page["id"])
    assert summary["background"] is None
    assert summary["kind"] == "canvas"


# --- page groups ------------------------------------------------------------


def test_page_group_lifecycle_ungroups_not_deletes() -> None:
    project = domain.new_project("Folders")
    group = domain.create_page_group(project, "Story", "#7c5cff")
    page = domain.create_page(project, "Chapter", group_id=group["id"])
    note = domain.create_page(
        project, "Notes", kind="document", markdown="# hi", group_id=group["id"]
    )
    view = domain.page_group_view(project, group)
    assert view["pageCount"] == 2
    assert set(view["pageIds"]) == {page["id"], note["id"]}

    domain.update_page_group(project, group, name="Act One", collapsed=True)
    assert group["name"] == "Act One" and group["collapsed"] is True
    domain.update_page_group(project, group, collapsed=False)
    assert "collapsed" not in group

    domain.update_page(project, page, group_id=None)
    assert "groupId" not in page
    result = domain.delete_page_group(project, group)
    assert result["ungroupedPageIds"] == [note["id"]]
    assert len(project["pages"]) == 3  # nothing deleted
    assert domain.page_groups_of(project) == []


def test_page_group_unknown_id_errors_with_list() -> None:
    project = domain.new_project("Folders")
    domain.create_page_group(project, "Story")
    with pytest.raises(ValidationError, match="Page groups:"):
        domain.create_page(project, "X", group_id="pagegroup-nope")


def test_list_pages_includes_group_and_kind() -> None:
    project = domain.new_project("Folders")
    group = domain.create_page_group(project, "Story")
    domain.create_page(project, "Notes", kind="document", markdown="abc", group_id=group["id"])
    summaries = domain.page_summaries(project)
    note = summaries[-1]
    assert note["kind"] == "document"
    assert note["groupId"] == group["id"]
    assert note["groupName"] == "Story"
    assert note["markdownChars"] == 3
    assert domain.project_summary(project)["pageGroups"][0]["name"] == "Story"


# --- document pages ---------------------------------------------------------


def test_document_page_create_update_and_guards() -> None:
    project = domain.new_project("Docs")
    page = domain.create_page(
        project, "Spec", kind="document", markdown="# Spec\n\nzebra"
    )
    assert page["kind"] == "document"
    assert domain.page_view(project, page)["markdown"].endswith("zebra")
    domain.update_page(project, page, markdown="# Spec v2")
    assert page["markdown"] == "# Spec v2"

    with pytest.raises(ValidationError, match="document"):
        domain.add_object(project, page, {"type": "text", "text": "x"})
    with pytest.raises(ValidationError, match="document"):
        domain.add_connection(page, "a", "b")
    with pytest.raises(ValidationError, match="document"):
        domain.create_step(page, "Step", [])
    with pytest.raises(ValidationError, match="document"):
        domain.create_group(page, "G", ["a", "b"])


def test_document_page_validation() -> None:
    project = domain.new_project("Docs")
    with pytest.raises(ValidationError, match="kind"):
        domain.create_page(project, "X", kind="spreadsheet")
    with pytest.raises(ValidationError, match="markdown"):
        domain.create_page(project, "X", markdown="# orphan")
    with pytest.raises(ValidationError, match="too long"):
        domain.create_page(
            project, "X", kind="document", markdown="x" * (domain.MAX_MARKDOWN_LENGTH + 1)
        )
    canvas = project["pages"][0]
    with pytest.raises(ValidationError, match="cannot be converted|canvas page"):
        domain.update_page(project, canvas, markdown="# nope")


def test_library_search_indexes_markdown_and_group(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("VES_DB_PATH", str(tmp_path / "studio.db"))
    project = domain.new_project("Searchable")
    group = domain.create_page_group(project, "Quokka Folder")
    domain.create_page(
        project,
        "Field Notes",
        kind="document",
        markdown="# Observations\n\nThe zebraquokka sleeps at dawn.",
        group_id=group["id"],
    )
    with store.connect() as conn:
        store.save_project(conn, project)
        by_markdown = store.search_projects(conn, "zebraquokka")
        by_group = store.search_projects(conn, "quokka")
    assert by_markdown and by_markdown[0]["matches"][0]["kind"] == "page"
    assert "zebraquokka" in by_markdown[0]["matches"][0]["snippet"]
    assert by_group


# --- MCP protocol -----------------------------------------------------------


def run_scenario(
    tmp_path: Path,
    scenario: Callable[[ClientSession], Awaitable[Any]],
    extra_env: dict[str, str] | None = None,
) -> Any:
    async def main() -> Any:
        params = StdioServerParameters(
            command=sys.executable,
            args=[str(SERVER_SCRIPT)],
            env={
                **os.environ,
                "VES_DB_PATH": str(tmp_path / "studio.db"),
                **(extra_env or {}),
            },
        )
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await scenario(session)

    return asyncio.run(main())


async def call(session: ClientSession, tool: str, args: dict[str, Any] | None = None) -> Any:
    result = await session.call_tool(tool, args or {})
    assert not result.is_error, f"{tool} failed: {result.content[0].text}"
    return json.loads(result.content[0].text)


async def call_error(session: ClientSession, tool: str, args: dict[str, Any]) -> str:
    result = await session.call_tool(tool, args)
    assert result.is_error, f"{tool} unexpectedly succeeded: {result.content[0].text}"
    return result.content[0].text


def test_mcp_page_features_round_trip(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        project = await call(session, "create_project", {"name": "Features"})
        pid = project["id"]
        group = await call(
            session, "create_page_group",
            {"project_id": pid, "name": "Story", "color": "#7c5cff"},
        )
        note = await call(
            session, "create_page",
            {
                "project_id": pid, "name": "Field Notes", "kind": "document",
                "markdown": "# Notes\n\nzebraquokka",
                "group_id": group["id"],
                "background": {"color": "#171d38", "pattern": "dots"},
            },
        )
        assert note["kind"] == "document" and note["groupName"] == "Story"
        got = await call(session, "get_page", {"project_id": pid, "page_id": note["id"]})
        assert "zebraquokka" in got["markdown"]
        assert got["background"]["pattern"] == "dots"

        updated = await call(
            session, "update_page",
            {"project_id": pid, "page_id": note["id"], "markdown": "# Notes v2",
             "clear_background": True},
        )
        assert updated["markdown"] == "# Notes v2"
        assert updated["background"] is None

        # Objects cannot land on a note page.
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": note["id"], "type": "text", "text": "x"},
        )
        assert "document" in msg

        groups = await call(session, "list_page_groups", {"project_id": pid})
        assert groups["pageGroups"][0]["pageCount"] == 1

        # Delete folder: confirm gate, then pages survive ungrouped.
        refused = await call(
            session, "delete_page_group",
            {"project_id": pid, "group_id": group["id"]},
        )
        assert refused["requiresConfirmation"] is True
        done = await call(
            session, "delete_page_group",
            {"project_id": pid, "group_id": group["id"], "confirm": True},
        )
        assert done["ungroupedPageIds"] == [note["id"]]
        pages = await call(session, "list_pages", {"project_id": pid})
        assert any(p["id"] == note["id"] and p["groupId"] is None for p in pages["pages"])

        found = await call(session, "search_library", {"query": "notes v2"})
        assert found["count"] >= 1

    run_scenario(tmp_path, scenario)


def test_mcp_page_features_scope_gating(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        msg = await call_error(
            session, "create_page_group", {"project_id": "x", "name": "Nope"}
        )
        assert 'requires the "write" scope' in msg
        msg = await call_error(
            session, "update_page", {"project_id": "x", "page_id": "y", "name": "Nope"}
        )
        assert 'requires the "write" scope' in msg
        msg = await call_error(
            session, "delete_page_group",
            {"project_id": "x", "group_id": "y", "confirm": True},
        )
        assert 'requires the "admin" scope' in msg

    run_scenario(tmp_path, scenario, extra_env={"VES_MCP_SCOPE": "read"})
