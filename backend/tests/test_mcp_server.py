"""Protocol-level tests for the MCP server.

These spawn the real server as a subprocess and speak MCP to it with the
official SDK client, against a throwaway SQLite library — the same path
Claude Desktop / Muse take. Run from backend/:

    pip install -r requirements-dev.txt
    python -m pytest tests/ -q
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Any, Awaitable, Callable

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

BACKEND_DIR = Path(__file__).resolve().parent.parent
SERVER_SCRIPT = BACKEND_DIR / "mcp_server.py"

EXPECTED_TOOLS = {
    "get_studio_guide", "list_projects", "get_project", "create_project",
    "rename_project", "delete_project", "list_pages", "create_page",
    "rename_page", "delete_page", "list_objects", "get_object",
    "create_object", "update_object", "delete_object", "create_objects",
    "create_diagram", "list_connections", "create_connection",
    "delete_connection", "search_library", "export_project",
    "backup_library", "restore_backup",
}


def run_scenario(tmp_path: Path, scenario: Callable[[ClientSession], Awaitable[Any]]) -> Any:
    """Spawn the server on a temp DB, run an async scenario, return its result."""

    async def main() -> Any:
        params = StdioServerParameters(
            command=sys.executable,
            args=[str(SERVER_SCRIPT)],
            env={**os.environ, "VES_DB_PATH": str(tmp_path / "studio.db")},
        )
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await scenario(session)

    return asyncio.run(main())


async def call(session: ClientSession, tool: str, args: dict[str, Any] | None = None) -> Any:
    """Call a tool that must succeed; return its JSON payload."""
    result = await session.call_tool(tool, args or {})
    assert not result.is_error, f"{tool} failed: {result.content[0].text}"
    return json.loads(result.content[0].text)


async def call_error(session: ClientSession, tool: str, args: dict[str, Any]) -> str:
    """Call a tool that must fail; return the error message text."""
    result = await session.call_tool(tool, args)
    assert result.is_error, f"{tool} unexpectedly succeeded: {result.content[0].text}"
    return result.content[0].text


def test_handshake_tools_and_resources(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        tools = await session.list_tools()
        assert {t.name for t in tools.tools} == EXPECTED_TOOLS
        # Destructive tools advertise themselves as such.
        by_name = {t.name: t for t in tools.tools}
        assert by_name["delete_project"].annotations.destructive_hint is True
        assert by_name["list_projects"].annotations.read_only_hint is True
        # Every tool has a description and a typed input schema.
        for tool in tools.tools:
            assert tool.description, tool.name
            assert tool.input_schema.get("type") == "object", tool.name

        resources = await session.list_resources()
        assert {str(r.uri) for r in resources.resources} == {
            "studio://guide",
            "studio://projects",
        }
        templates = await session.list_resource_templates()
        assert {t.uri_template for t in templates.resource_templates} == {
            "studio://projects/{project_id}"
        }
        guide = await session.read_resource("studio://guide")
        assert "Everything is an object" in guide.contents[0].text

    run_scenario(tmp_path, scenario)


def test_create_diagram_search_round_trip(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        project = await call(
            session, "create_project", {"name": "How DNS Works", "template": "blank"}
        )
        project_id = project["id"]
        page_id = project["pages"][0]["id"]

        diagram = await call(
            session,
            "create_diagram",
            {
                "project_id": project_id,
                "page_id": page_id,
                "objects": [
                    {"temp_id": "browser", "type": "shape", "text": "Browser",
                     "x": 60, "y": 170, "fill": "#4f6df5"},
                    {"temp_id": "dns", "type": "shape", "text": "DNS Resolver",
                     "x": 420, "y": 170, "shape": "circle"},
                    {"temp_id": "note", "type": "note",
                     "text": "## Cache\n\nAnswers are cached.", "x": 420, "y": 380},
                ],
                "connections": [
                    {"from_temp_id": "browser", "to_temp_id": "dns", "label": "query"},
                ],
            },
        )
        assert set(diagram["tempIdMap"]) == {"browser", "dns", "note"}
        assert len(diagram["createdObjects"]) == 3
        assert diagram["createdConnections"][0]["label"] == "query"
        assert diagram["createdConnections"][0]["fromId"] == diagram["tempIdMap"]["browser"]

        # Nested page + portal container pointing into it.
        child = await call(
            session,
            "create_page",
            {"project_id": project_id, "name": "Inside DNS", "parent_page_id": page_id},
        )
        assert child["path"] == "Page 1 / Inside DNS"
        portal = await call(
            session,
            "create_object",
            {
                "project_id": project_id, "page_id": page_id, "type": "container",
                "text": "⤵ Dive inside DNS", "x": 420, "y": 60,
                "linked_page_id": child["id"],
            },
        )
        assert portal["properties"]["linkedPageId"] == child["id"]

        # Search finds content across the project, with page paths.
        found = await call(session, "search_library", {"query": "dns resolver"})
        assert found["count"] == 1
        assert found["results"][0]["projectId"] == project_id
        assert any("DNS Resolver" in m["snippet"] for m in found["results"][0]["matches"])

        # Summary and full document agree; resource serves the same project.
        summary = await call(session, "get_project", {"project_id": project_id})
        assert summary["pageCount"] == 2
        assert summary["objectCount"] == 4
        assert summary["connectionCount"] == 1
        full = await call(session, "get_project", {"project_id": project_id, "full": True})
        assert full["format"] == "visual-explanation-studio"
        resource = await session.read_resource(f"studio://projects/{project_id}")
        assert json.loads(resource.contents[0].text)["id"] == project_id

        exported = await call(session, "export_project", {"project_id": project_id})
        assert exported["filename"] == "how-dns-works.ves.json"

    run_scenario(tmp_path, scenario)


def test_validation_rejects_bad_input_atomically(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        project = await call(session, "create_project", {"name": "Validation"})
        pid, page_id = project["id"], project["pages"][0]["id"]

        # Unknown type: error lists the valid types.
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "hologram"},
        )
        assert "Valid types" in msg and "shape" in msg

        # Plugin objects cannot be minted by agents.
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "plugin"},
        )
        assert "host-stamped" in msg

        # Bad color, bad image scheme, oversized text.
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "shape",
             "fill": "red; background:url(evil)"},
        )
        assert "CSS color" in msg
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "image",
             "src": "javascript:alert(1)"},
        )
        assert "not allowed" in msg
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "text", "text": "x" * 5001},
        )
        assert "too long" in msg

        # Batch with one bad spec creates nothing and reports the culprit.
        msg = await call_error(
            session, "create_objects",
            {
                "project_id": pid, "page_id": page_id,
                "objects": [
                    {"type": "shape", "text": "Good"},
                    {"type": "shape", "text": "Bad", "fill": "not a color!!"},
                ],
            },
        )
        assert "objects[1]" in msg and "nothing was created" in msg
        objects = await call(session, "list_objects", {"project_id": pid})
        assert objects["count"] == 0

        # Diagram referencing a missing temp id is rejected whole.
        msg = await call_error(
            session, "create_diagram",
            {
                "project_id": pid, "page_id": page_id,
                "objects": [{"temp_id": "a", "type": "shape", "text": "A"}],
                "connections": [{"from_temp_id": "a", "to_temp_id": "ghost"}],
            },
        )
        assert "ghost" in msg
        objects = await call(session, "list_objects", {"project_id": pid})
        assert objects["count"] == 0

        # Unknown project id points at list_projects.
        msg = await call_error(session, "get_project", {"project_id": "project-nope"})
        assert "list_projects" in msg

    run_scenario(tmp_path, scenario)


def test_destructive_tools_require_confirm(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        project = await call(
            session, "create_project", {"name": "Doomed", "template": "starter"}
        )
        pid = project["id"]
        objects = await call(session, "list_objects", {"project_id": pid})
        victim = objects["objects"][0]["id"]

        # Without confirm: explained, nothing deleted.
        refused = await call(
            session, "delete_object", {"project_id": pid, "object_id": victim}
        )
        assert refused["performed"] is False
        assert refused["requiresConfirmation"] is True
        assert (await call(session, "list_objects", {"project_id": pid}))["count"] == 5

        refused = await call(session, "delete_project", {"project_id": pid})
        assert refused["performed"] is False
        assert (await call(session, "list_projects"))["count"] == 1

        # With confirm: performed.
        done = await call(
            session, "delete_object",
            {"project_id": pid, "object_id": victim, "confirm": True},
        )
        assert done["performed"] is True
        assert (await call(session, "list_objects", {"project_id": pid}))["count"] == 4

        done = await call(
            session, "delete_project", {"project_id": pid, "confirm": True}
        )
        assert done["performed"] is True
        assert (await call(session, "list_projects"))["count"] == 0

    run_scenario(tmp_path, scenario)


def test_update_locked_and_backup_restore(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        project = await call(session, "create_project", {"name": "Backup Me"})
        pid, page_id = project["id"], project["pages"][0]["id"]
        obj = await call(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "shape",
             "text": "Locked block", "locked": True},
        )

        # Locked objects refuse updates except unlocking.
        msg = await call_error(
            session, "update_object",
            {"project_id": pid, "object_id": obj["id"], "text": "Sneaky edit"},
        )
        assert "locked" in msg
        await call(
            session, "update_object",
            {"project_id": pid, "object_id": obj["id"], "locked": False},
        )
        updated = await call(
            session, "update_object",
            {"project_id": pid, "object_id": obj["id"], "text": "Edited",
             "animation": "pop"},
        )
        assert updated["properties"]["text"] == "Edited"
        assert updated["properties"]["animation"]["preset"] == "pop"

        # Backup -> restore is confirm-gated and collision-safe (copy).
        bundle = await call(session, "backup_library")
        assert bundle["kind"] == "ves-library-backup"
        assert len(bundle["projects"]) == 1
        refused = await call(session, "restore_backup", {"bundle": bundle})
        assert refused["performed"] is False
        restored = await call(
            session, "restore_backup", {"bundle": bundle, "confirm": True}
        )
        assert restored["performed"] is True
        assert restored["created"][0]["name"] == "Backup Me (copy)"
        assert restored["created"][0]["copiedFrom"] == pid
        assert (await call(session, "list_projects"))["count"] == 2

    run_scenario(tmp_path, scenario)
