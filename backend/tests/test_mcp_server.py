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
    "list_steps", "create_step", "update_step", "delete_step",
    "reorder_steps", "list_groups", "create_group", "rename_group",
    "update_group", "ungroup",
    "list_assets", "upload_asset", "delete_asset",
    "list_plugins", "install_plugin", "uninstall_plugin", "set_plugin_enabled",
    "get_page", "update_page", "list_page_groups", "create_page_group",
    "update_page_group", "delete_page_group",
    "validate_dommand", "build_from_dommand", "export_dommand",
}


def run_scenario(
    tmp_path: Path,
    scenario: Callable[[ClientSession], Awaitable[Any]],
    extra_env: dict[str, str] | None = None,
) -> Any:
    """Spawn the server on a temp DB, run an async scenario, return its result."""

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
        assert summary["stepCount"] == 0
        assert summary["groupCount"] == 0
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


def test_steps_groups_and_diagram_story(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        project = await call(session, "create_project", {"name": "Photosynthesis"})
        pid, page_id = project["id"], project["pages"][0]["id"]

        # One call builds objects + connections + story steps + a group.
        diagram = await call(
            session,
            "create_diagram",
            {
                "project_id": pid,
                "page_id": page_id,
                "objects": [
                    {"temp_id": "sun", "type": "shape", "text": "Sunlight",
                     "x": 60, "y": 170, "shape": "circle"},
                    {"temp_id": "leaf", "type": "shape", "text": "Leaf",
                     "x": 420, "y": 170},
                    {"temp_id": "sugar", "type": "shape", "text": "Sugar",
                     "x": 780, "y": 170},
                ],
                "connections": [
                    {"from_temp_id": "sun", "to_temp_id": "leaf", "label": "energy"},
                    {"from_temp_id": "leaf", "to_temp_id": "sugar", "label": "makes"},
                ],
                "steps": [
                    {"title": "Light arrives", "object_temp_ids": ["sun"],
                     "note": "Start with the sun."},
                    {"title": "The leaf works", "object_temp_ids": ["leaf", "sugar"]},
                ],
                "groups": [
                    {"name": "Inputs", "object_temp_ids": ["sun", "leaf"]},
                ],
            },
        )
        ids = diagram["tempIdMap"]
        assert [s["title"] for s in diagram["createdSteps"]] == [
            "Light arrives", "The leaf works",
        ]
        assert diagram["createdSteps"][0]["note"] == "Start with the sun."
        assert diagram["createdSteps"][1]["objectIds"] == [ids["leaf"], ids["sugar"]]
        group = diagram["createdGroups"][0]
        assert group["name"] == "Inputs"
        assert set(group["memberIds"]) == {ids["sun"], ids["leaf"]}

        summary = await call(session, "get_project", {"project_id": pid})
        assert summary["stepCount"] == 2
        assert summary["groupCount"] == 1
        assert summary["pages"][0]["stepCount"] == 2
        assert summary["pages"][0]["groupCount"] == 1

        # Step CRUD + reorder.
        steps = await call(
            session, "list_steps", {"project_id": pid, "page_id": page_id}
        )
        assert [s["index"] for s in steps["steps"]] == [0, 1]
        extra = await call(
            session,
            "create_step",
            {"project_id": pid, "page_id": page_id, "title": "Recap",
             "object_ids": [ids["sugar"]]},
        )
        updated = await call(
            session,
            "update_step",
            {"project_id": pid, "page_id": page_id, "step_id": extra["id"],
             "title": "Sweet recap", "note": "End here."},
        )
        assert updated["title"] == "Sweet recap" and updated["note"] == "End here."
        order = [extra["id"]] + [s["id"] for s in steps["steps"]]
        reordered = await call(
            session,
            "reorder_steps",
            {"project_id": pid, "page_id": page_id, "step_ids": order},
        )
        assert [s["title"] for s in reordered["steps"]] == [
            "Sweet recap", "Light arrives", "The leaf works",
        ]
        # Reorder must be an exact permutation.
        msg = await call_error(
            session,
            "reorder_steps",
            {"project_id": pid, "page_id": page_id, "step_ids": order[:-1]},
        )
        assert "exactly once" in msg and "missing" in msg
        # Step members must exist on the page.
        msg = await call_error(
            session,
            "create_step",
            {"project_id": pid, "page_id": page_id, "title": "Bad",
             "object_ids": ["shape-ghost"]},
        )
        assert "not an object on page" in msg

        # Delete step is confirm-gated; objects survive.
        refused = await call(
            session,
            "delete_step",
            {"project_id": pid, "page_id": page_id, "step_id": extra["id"]},
        )
        assert refused["performed"] is False
        done = await call(
            session,
            "delete_step",
            {"project_id": pid, "page_id": page_id, "step_id": extra["id"],
             "confirm": True},
        )
        assert done["performed"] is True and done["remainingSteps"] == 2
        assert (await call(session, "list_objects", {"project_id": pid}))["count"] == 3

        # Group merge: grouping all three merges the existing group away.
        merged = await call(
            session,
            "create_group",
            {"project_id": pid, "page_id": page_id, "name": "Whole story",
             "object_ids": [ids["sun"], ids["leaf"], ids["sugar"]]},
        )
        assert merged["mergedGroupIds"] == [group["id"]]
        assert merged["memberCount"] == 3
        groups = await call(
            session, "list_groups", {"project_id": pid, "page_id": page_id}
        )
        assert groups["count"] == 1

        renamed = await call(
            session,
            "rename_group",
            {"project_id": pid, "page_id": page_id, "group_id": merged["id"],
             "name": "Everything"},
        )
        assert renamed["name"] == "Everything"
        hidden = await call(
            session,
            "update_group",
            {"project_id": pid, "page_id": page_id, "group_id": merged["id"],
             "visible": False, "locked": True},
        )
        assert hidden["visible"] is False and hidden["locked"] is True
        # Group-locked members refuse edits.
        msg = await call_error(
            session,
            "update_object",
            {"project_id": pid, "object_id": ids["sun"], "text": "Sneaky"},
        )
        assert "locked" in msg
        await call(
            session,
            "update_group",
            {"project_id": pid, "page_id": page_id, "group_id": merged["id"],
             "visible": True, "locked": False},
        )

        # Ungroup is non-destructive: no confirm, objects stay.
        ungrouped = await call(
            session,
            "ungroup",
            {"project_id": pid, "page_id": page_id, "group_id": merged["id"]},
        )
        assert ungrouped["performed"] is True
        assert set(ungrouped["memberIds"]) == set(ids.values())
        assert (await call(session, "list_groups",
                           {"project_id": pid, "page_id": page_id}))["count"] == 0
        assert (await call(session, "list_objects", {"project_id": pid}))["count"] == 3

        # A group needs at least 2 members; diagram steps/groups are atomic.
        msg = await call_error(
            session,
            "create_group",
            {"project_id": pid, "page_id": page_id, "name": "Solo",
             "object_ids": [ids["sun"]]},
        )
        assert "at least 2" in msg
        msg = await call_error(
            session,
            "create_diagram",
            {
                "project_id": pid, "page_id": page_id,
                "objects": [{"temp_id": "x", "type": "shape", "text": "X"}],
                "steps": [{"title": "Ghost step", "object_temp_ids": ["ghost"]}],
            },
        )
        assert "ghost" in msg and "nothing was created" in msg
        assert (await call(session, "list_objects", {"project_id": pid}))["count"] == 3
        msg = await call_error(
            session,
            "create_diagram",
            {
                "project_id": pid, "page_id": page_id,
                "objects": [
                    {"temp_id": "x", "type": "shape", "text": "X"},
                    {"temp_id": "y", "type": "shape", "text": "Y"},
                ],
                "groups": [
                    {"name": "G1", "object_temp_ids": ["x", "y"]},
                    {"name": "G2", "object_temp_ids": ["y", "x"]},
                ],
            },
        )
        assert "overlap" in msg
        assert (await call(session, "list_objects", {"project_id": pid}))["count"] == 3

    run_scenario(tmp_path, scenario)


def test_stdio_read_only_scope(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        # Reads work; writes and deletes name the scope they need.
        assert (await call(session, "list_projects"))["count"] == 0
        msg = await call_error(session, "create_project", {"name": "Nope"})
        assert 'requires the "write" scope' in msg
        msg = await call_error(
            session, "delete_project",
            {"project_id": "project-x", "confirm": True},
        )
        assert 'requires the "admin" scope' in msg

    run_scenario(tmp_path, scenario, extra_env={"VES_MCP_SCOPE": "read"})


PNG_1X1_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1s"
    "AAAAASUVORK5CYII="
)


def test_asset_tools_round_trip(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        assert (await call(session, "list_assets"))["count"] == 0

        asset = await call(
            session,
            "upload_asset",
            {"data_base64": PNG_1X1_B64, "filename": "pixel.png",
             "mime_type": "image/png"},
        )
        assert asset["ref"] == f"asset:{asset['id']}"
        assert asset["width"] == 1 and asset["height"] == 1
        assert asset["deduped"] is False

        # Same bytes dedupe to the same asset.
        again = await call(
            session, "upload_asset",
            {"data_base64": PNG_1X1_B64, "filename": "pixel-again.png"},
        )
        assert again["id"] == asset["id"] and again["deduped"] is True
        assert (await call(session, "list_assets"))["count"] == 1

        # Agents can place the asset as an image object.
        project = await call(session, "create_project", {"name": "With Image"})
        pid, page_id = project["id"], project["pages"][0]["id"]
        obj = await call(
            session,
            "create_object",
            {"project_id": pid, "page_id": page_id, "type": "image",
             "src": asset["ref"], "alt": "One pixel", "x": 80, "y": 80},
        )
        assert obj["properties"]["src"] == asset["ref"]
        assert obj["properties"]["alt"] == "One pixel"

        listed = await call(session, "list_assets")
        assert listed["assets"][0]["referenceCount"] == 1

        # Malformed asset refs and SVG bytes are refused with guidance.
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "image",
             "src": "asset:../../etc/passwd"},
        )
        assert "asset:" in msg
        import base64 as _b64
        svg_b64 = _b64.b64encode(
            b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        ).decode()
        msg = await call_error(
            session, "upload_asset",
            {"data_base64": svg_b64, "filename": "evil.svg",
             "mime_type": "image/svg+xml"},
        )
        assert "SVG" in msg

        # Delete is confirm-gated and reports references first.
        refused = await call(session, "delete_asset", {"asset_id": asset["id"]})
        assert refused["performed"] is False
        assert refused["requiresConfirmation"] is True
        assert (await call(session, "list_assets"))["count"] == 1
        deleted = await call(
            session, "delete_asset", {"asset_id": asset["id"], "confirm": True}
        )
        assert deleted["performed"] is True
        assert (await call(session, "list_assets"))["count"] == 0

    run_scenario(tmp_path, scenario)


def test_asset_tools_scope_gating(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        assert (await call(session, "list_assets"))["count"] == 0
        msg = await call_error(
            session, "upload_asset", {"data_base64": PNG_1X1_B64}
        )
        assert 'requires the "write" scope' in msg
        msg = await call_error(
            session, "delete_asset",
            {"asset_id": "asset-0123456789abcdef", "confirm": True},
        )
        assert 'requires the "admin" scope' in msg

    run_scenario(tmp_path, scenario, extra_env={"VES_MCP_SCOPE": "read"})


def test_dommand_tools_round_trip(tmp_path: Path) -> None:
    script = (
        'project "Dommand MCP"\n'
        'page "Intro" layout:flow bg:#0f172a pattern:dots\n'
        'circle "Start" id:start fill:#2563eb\n'
        'rect "Idea" id:idea right-of:start gap:60\n'
        'connect start -> idea "becomes"\n'
        'structure cycle "Plan" items:"Learn|Build|Present" reveal:stagger:250:fade\n'
        'step "Beat" objects:start,idea\n'
    )

    async def scenario(session: ClientSession) -> None:
        bad = await call(session, "validate_dommand", {"script": 'circl "Oops"'})
        assert bad["ok"] is False and bad["errors"][0]["line"] == 1
        good = await call(session, "validate_dommand", {"script": script})
        assert good["ok"] is True and good["stats"]["objects"] >= 3
        built = await call(session, "build_from_dommand", {"script": script})
        assert built["performed"] is True
        project_id = built["project"]["id"]
        exported = await call(session, "export_dommand", {"project_id": project_id})
        assert exported["filename"].endswith(".dommand.txt")
        assert 'project "Dommand MCP"' in exported["script"]
        again = await call(session, "validate_dommand", {"script": exported["script"]})
        assert again["ok"] is True, again["errors"]
        failed = await call(
            session, "build_from_dommand", {"script": 'page "P"\nconnect a -> b'}
        )
        assert failed["performed"] is False and failed["errors"]

    run_scenario(tmp_path, scenario)
