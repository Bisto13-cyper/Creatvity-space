"""Structure Builder objects (backend mirror of src/core/structures.ts).

A structure is a whole diagram stored as ONE object (type "structure",
properties.structure). Agents authoring through MCP get the frontend's
kinds/caps/defaults, but strict errors where the app would repair on
import: unknown kind, wrong item count, missing/oversize labels, bad
colors, bad toggle contentType. No dedicated MCP tool: the `structure`
config param on create_object/update_object (and batch/diagram specs).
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


def _project_with_page() -> tuple[dict, dict]:
    page = {"id": "page-1", "name": "Page 1", "objects": [], "connections": [], "groups": []}
    project = {"id": "project-1", "name": "T", "pages": [page], "activePageId": "page-1"}
    return project, page


CYCLE = {
    "kind": "cycle",
    "title": "  The Loop  ",
    "items": [
        {"label": "Plan"},
        {"label": "Build", "color": "tomato", "description": "Make it"},
        {"label": "Learn", "icon": "💡"},
    ],
    "options": {"centerLabel": "Iterate", "accent": "#7c5cff"},
}

TOGGLES = {
    "kind": "toggles",
    "title": "Explore",
    "items": [
        {"label": "What is this?", "contentType": "explanation",
         "content": "The zebraquokka explanation."},
        {"label": "Notes", "contentType": "markdown", "content": "## Hi\n\n- **bold**"},
        {"label": "How to", "contentType": "workflow", "steps": ["First", "Second"]},
        {"label": "Deep dive", "contentType": "page", "pageId": "page-9"},
        {"label": "Default type"},
    ],
}


# --- domain: create / normalize ----------------------------------------------


def test_create_cycle_normalized_with_defaults() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(project, page, {"type": "structure", "structure": CYCLE})
    assert obj["type"] == "structure"
    assert obj["size"] == {"width": 460, "height": 420}  # per-kind default
    config = obj["properties"]["structure"]
    assert config["title"] == "The Loop"  # trimmed
    assert obj["properties"]["text"] == "The Loop"  # text mirrors title
    items = config["items"]
    assert [i["label"] for i in items] == ["Plan", "Build", "Learn"]
    assert items[0]["color"] == domain.STRUCTURE_PALETTE[0]  # palette fill
    assert items[1]["color"] == "tomato"
    assert items[2]["color"] == domain.STRUCTURE_PALETTE[2]
    assert len({i["id"] for i in items}) == 3 and all(i["id"] for i in items)
    assert config["options"] == {"accent": "#7c5cff", "centerLabel": "Iterate"}


def test_create_toggles_all_content_types() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(project, page, {"type": "structure", "structure": TOGGLES})
    items = obj["properties"]["structure"]["items"]
    assert [i["contentType"] for i in items] == [
        "explanation", "markdown", "workflow", "page", "explanation",  # default fill
    ]
    assert items[2]["steps"] == ["First", "Second"]
    assert items[3]["pageId"] == "page-9"
    assert obj["size"] == {"width": 520, "height": 380}


def test_explicit_text_and_size_win_over_mirror_and_default() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project, page,
        {"type": "structure", "text": "Custom label", "width": 300, "height": 300,
         "structure": CYCLE},
    )
    assert obj["properties"]["text"] == "Custom label"
    assert obj["size"] == {"width": 300, "height": 300}


def test_missing_title_defaults_to_kind_label_and_duplicate_ids_rekeyed() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project, page,
        {"type": "structure", "structure": {
            "kind": "matrix",
            "items": [{"id": "same", "label": n} for n in "SWOT"],
        }},
    )
    config = obj["properties"]["structure"]
    assert config["title"] == "Matrix 2×2"
    assert len({i["id"] for i in config["items"]}) == 4


def test_every_kind_accepts_its_minimum() -> None:
    project, page = _project_with_page()
    for kind, (_label, min_items, _max, _size, _variants) in domain.STRUCTURE_KINDS.items():
        obj = domain.add_object(
            project, page,
            {"type": "structure", "structure": {
                "kind": kind,
                "items": [{"label": f"Item {i}"} for i in range(min_items)],
            }},
        )
        assert obj["properties"]["structure"]["kind"] == kind


# --- domain: strict validation -------------------------------------------------


@pytest.mark.parametrize(
    "spec,match",
    [
        ({"type": "structure"}, "requires a \"structure\" config"),
        ({"type": "shape", "structure": CYCLE}, "only allowed on objects of type"),
        ({"type": "structure", "structure": "cycle"}, "must be an object"),
        ({"type": "structure", "structure": {"kind": "spiral", "items": []}},
         "Unknown structure kind"),
        ({"type": "structure", "structure": {"kind": "cycle", "items": [{"label": "A"}]}},
         "needs 3-10 items; got 1"),
        ({"type": "structure", "structure": {
            "kind": "comparison", "items": [{"label": str(i)} for i in range(4)]}},
         "needs 2-3 items; got 4"),
        ({"type": "structure", "structure": {
            "kind": "matrix", "items": [{"label": str(i)} for i in range(3)]}},
         "needs exactly 4 items; got 3"),
        ({"type": "structure", "structure": {
            "kind": "toggles", "items": [{"label": str(i)} for i in range(11)]}},
         "needs 1-10 items; got 11"),
        ({"type": "structure", "structure": {
            "kind": "flow", "items": [{"label": "A"}, {"description": "no label"}]}},
         r"items\[1\]\.label.*required"),
        ({"type": "structure", "structure": {
            "kind": "flow", "items": [{"label": "  "}, {"label": "B"}]}},
         "must not be empty"),
        ({"type": "structure", "structure": {
            "kind": "flow", "title": "x" * 121,
            "items": [{"label": "A"}, {"label": "B"}]}},
         "structure.title.*too long"),
        ({"type": "structure", "structure": {
            "kind": "flow", "items": [{"label": "x" * 81}, {"label": "B"}]}},
         r"items\[0\]\.label.*too long"),
        ({"type": "structure", "structure": {
            "kind": "flow",
            "items": [{"label": "A", "description": "x" * 241}, {"label": "B"}]}},
         "description.*too long"),
        ({"type": "structure", "structure": {
            "kind": "kanban",
            "items": [{"label": "To do", "children": [str(i) for i in range(9)]},
                      {"label": "Done"}]}},
         "children.*max 8"),
        ({"type": "structure", "structure": {
            "kind": "kanban",
            "items": [{"label": "To do", "children": ["x" * 81]}, {"label": "Done"}]}},
         r"children\[0\].*too long"),
        ({"type": "structure", "structure": {
            "kind": "flow",
            "items": [{"label": "A", "color": "not a color!"}, {"label": "B"}]}},
         r"items\[0\]\.color.*CSS color"),
        ({"type": "structure", "structure": {
            "kind": "flow", "options": {"accent": "url(evil)"},
            "items": [{"label": "A"}, {"label": "B"}]}},
         "options.accent.*CSS color"),
        ({"type": "structure", "structure": {
            "kind": "toggles", "items": [{"label": "A", "contentType": "video"}]}},
         "contentType.*markdown, page, explanation, workflow"),
        ({"type": "structure", "structure": {
            "kind": "toggles",
            "items": [{"label": "A", "contentType": "markdown", "content": "x" * 4001}]}},
         "content.*too long"),
        ({"type": "structure", "structure": {
            "kind": "toggles",
            "items": [{"label": "A", "contentType": "workflow",
                       "steps": [str(i) for i in range(11)]}]}},
         "steps.*max 10"),
        ({"type": "structure", "structure": {
            "kind": "cycle",
            "items": [{"label": "A", "content": "nope"}, {"label": "B"}, {"label": "C"}]}},
         "only allowed on toggles"),
        ({"type": "structure", "structure": {
            "kind": "flow", "options": {"variant": "zigzag"},
            "items": [{"label": "A"}, {"label": "B"}]}},
         "options.variant.*arrow, chevron"),
        ({"type": "structure", "structure": {
            "kind": "flow", "options": {"direction": "diagonal"},
            "items": [{"label": "A"}, {"label": "B"}]}},
         "options.direction"),
        ({"type": "structure", "structure": {
            "kind": "flow", "sparkles": True,
            "items": [{"label": "A"}, {"label": "B"}]}},
         "Unknown key"),
        ({"type": "structure", "structure": {
            "kind": "flow",
            "items": [{"label": "A", "weight": 3}, {"label": "B"}]}},
         "Unknown key"),
    ],
)
def test_invalid_structure_rejected(spec: dict, match: str) -> None:
    project, page = _project_with_page()
    with pytest.raises(ValidationError, match=match):
        domain.add_object(project, page, spec)
    assert page["objects"] == []  # nothing half-created


# --- domain: update ------------------------------------------------------------


def test_update_replaces_config_and_remirrors_text() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(project, page, {"type": "structure", "structure": CYCLE})
    domain.apply_object_patch(project, page, obj, {"structure": TOGGLES})
    config = obj["properties"]["structure"]
    assert config["kind"] == "toggles" and len(config["items"]) == 5
    assert obj["properties"]["text"] == "Explore"
    # Non-structure patches still work and leave the config alone.
    domain.apply_object_patch(project, page, obj, {"x": 500})
    assert obj["position"]["x"] == 500
    assert obj["properties"]["structure"]["kind"] == "toggles"
    # Invalid replacement is rejected and the old config survives.
    with pytest.raises(ValidationError, match="Unknown structure kind"):
        domain.apply_object_patch(
            project, page, obj, {"structure": {"kind": "spiral", "items": []}}
        )
    assert obj["properties"]["structure"]["kind"] == "toggles"


def test_structure_patch_on_non_structure_rejected() -> None:
    project, page = _project_with_page()
    shape = domain.add_object(project, page, {"type": "shape", "text": "Box"})
    with pytest.raises(ValidationError, match="only allowed on objects of type"):
        domain.apply_object_patch(project, page, shape, {"structure": CYCLE})


def test_structure_in_batch_and_diagram_specs() -> None:
    project, page = _project_with_page()
    created = domain.add_objects_batch(
        project, page,
        [{"type": "structure", "structure": CYCLE}, {"type": "text", "text": "Hi"}],
    )
    assert [o["type"] for o in created] == ["structure", "text"]
    result = domain.add_diagram(
        project, page,
        [{"temp_id": "loop", "type": "structure", "structure": TOGGLES},
         {"temp_id": "cap", "type": "text", "text": "Caption"}],
        [{"from_temp_id": "loop", "to_temp_id": "cap"}],
    )
    assert result["objects"][0]["properties"]["structure"]["kind"] == "toggles"


# --- search --------------------------------------------------------------------


def test_library_search_finds_structure_text(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("VES_DB_PATH", str(tmp_path / "studio.db"))
    project = domain.new_project("Searchable")
    page = project["pages"][0]
    domain.add_object(
        project, page,
        {"type": "structure", "structure": {
            "kind": "kanban", "title": "Board",
            "items": [
                {"label": "To do", "children": ["Feed the zebraquokka"]},
                {"label": "Done", "children": ["Shipped"]},
            ],
        }},
    )
    domain.add_object(project, page, {"type": "structure", "structure": TOGGLES})
    with store.connect() as conn:
        store.save_project(conn, project)
        by_child = store.search_projects(conn, "zebraquokka")
        by_label = store.search_projects(conn, "deep dive")
        by_step = store.search_projects(conn, "second")
        by_kind = store.search_projects(conn, "kanban")
    # Child text and toggle content both mention zebraquokka.
    assert by_child and len(by_child[0]["matches"]) == 2
    assert all(m["kind"] == "object" for m in by_child[0]["matches"])
    assert by_label and "Deep dive" in by_label[0]["matches"][0]["snippet"]
    assert by_step  # workflow step text
    assert by_kind  # kind name


# --- MCP protocol ---------------------------------------------------------------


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


def test_mcp_structure_round_trip(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        guide = await call(session, "get_studio_guide")
        assert "Structures (diagram-in-one-object)" in guide["guide"]
        for kind in domain.STRUCTURE_KINDS:
            assert kind in guide["guide"]

        project = await call(session, "create_project", {"name": "Structures"})
        pid, page_id = project["id"], project["pages"][0]["id"]

        cycle = await call(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "structure",
             "structure": CYCLE},
        )
        assert cycle["type"] == "structure"
        assert cycle["properties"]["text"] == "The Loop"
        assert cycle["properties"]["structure"]["items"][1]["color"] == "tomato"

        toggles = await call(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "structure",
             "structure": TOGGLES},
        )
        assert toggles["properties"]["structure"]["kind"] == "toggles"

        # Invalid configs fail with fix-it messages and create nothing.
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "structure",
             "structure": {"kind": "matrix", "items": [{"label": "only"}]}},
        )
        assert "exactly 4" in msg
        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "structure"},
        )
        assert "requires a" in msg

        # Update replaces the whole config; search finds item labels.
        updated = await call(
            session, "update_object",
            {"project_id": pid, "object_id": cycle["id"], "structure": {
                "kind": "funnel", "title": "Conversion",
                "items": [{"label": "Visitors"}, {"label": "Customers"}],
            }},
        )
        assert updated["properties"]["structure"]["kind"] == "funnel"
        assert updated["properties"]["text"] == "Conversion"

        found = await call(session, "search_library", {"query": "zebraquokka"})
        assert found["count"] >= 1
        found = await call(session, "search_library", {"query": "visitors"})
        assert found["count"] >= 1

    run_scenario(tmp_path, scenario)


# --- item step-reveal (structure.reveal) ------------------------------------


def test_reveal_valid_configs_normalize():
    base = {"kind": "flow", "items": [{"label": "A"}, {"label": "B"}]}
    # Absent reveal stays absent (= all at once, existing behavior).
    assert "reveal" not in domain.validate_structure(base)
    assert domain.validate_structure({**base, "reveal": {"mode": "all"}})["reveal"] == {
        "mode": "all"
    }
    stagger = domain.validate_structure(
        {**base, "reveal": {"mode": "stagger", "staggerMs": 300, "effect": "pop"}}
    )["reveal"]
    assert stagger == {"mode": "stagger", "staggerMs": 300, "effect": "pop"}
    click = domain.validate_structure(
        {**base, "reveal": {"mode": "click-steps", "order": "reverse"}}
    )["reveal"]
    # Defaults filled like the frontend; reverse order kept.
    assert click == {
        "mode": "click-steps",
        "staggerMs": 250,
        "effect": "fade",
        "order": "reverse",
    }


@pytest.mark.parametrize(
    "reveal, fragment",
    [
        ({"mode": "explode"}, "structure.reveal.mode"),
        ({"mode": "stagger", "staggerMs": 99999}, "between 0 and 5000"),
        ({"mode": "stagger", "staggerMs": "fast"}, "staggerMs"),
        ({"mode": "stagger", "effect": "spin"}, "structure.reveal.effect"),
        ({"mode": "stagger", "order": "sideways"}, "structure.reveal.order"),
        ({"mode": "stagger", "delay": 5}, "Unknown key"),
        ("stagger", "structure.reveal"),
    ],
)
def test_reveal_invalid_configs_rejected(reveal, fragment):
    base = {"kind": "flow", "items": [{"label": "A"}, {"label": "B"}]}
    with pytest.raises(ValidationError) as excinfo:
        domain.validate_structure({**base, "reveal": reveal})
    assert fragment in str(excinfo.value)
