"""Live data objects (backend mirror of src/core/liveData.ts).

`chart` objects carry properties.chart {kind, title, rows[{label, value,
valueExpr?, color?}], xLabel?, yLabel?, showValues?}; `slider` objects
carry properties.slider {name, label, value, min, max, step, unit?} and
define project-wide {{name}} binding variables. Expressions are parsed
(never eval'd) with the same grammar as the frontend. No dedicated MCP
tools: the `chart`/`slider` params on create_object/update_object (and
batch specs), plus the Dommand `chart`/`slider` lines.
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
from app.dommand import EXAMPLE, parse_dommand, project_to_dommand  # noqa: E402
from app.objects import ValidationError  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent
SERVER_SCRIPT = BACKEND_DIR / "mcp_server.py"

CHART = {
    "kind": "bar",
    "title": "Audience",
    "xLabel": "Segment",
    "rows": [
        {"label": "Visitors", "value": 120, "valueExpr": "users"},
        {"label": "Active", "value": 48, "valueExpr": "round(users * 0.4)",
         "color": "#0ea47a"},
        {"label": "Paying", "value": 12},
    ],
}
SLIDER = {"name": "users", "label": "Users", "value": 120, "min": 0,
          "max": 500, "step": 10, "unit": " users"}


def _project_with_page() -> tuple[dict, dict]:
    page = {"id": "page-1", "name": "Page 1", "objects": [],
            "connections": [], "groups": []}
    project = {"id": "project-1", "name": "T", "pages": [page],
               "activePageId": "page-1"}
    return project, page


def test_expression_grammar_accepts_and_rejects() -> None:
    for good in ("users", "round(users * 0.4)", "min(a, max(b, 2))",
                 "-(1 + 2) % 3", "1e3 + .5", "abs(-x)"):
        assert domain.expression_error(good) is None, good
    for bad in ("users.constructor", "eval(1)", "1; 2", "x = 5", "x[0]",
                '"str"', "foo(1)", "min", "users()", "x ? 1 : 2",
                "x" * 201, "", "round()", "floor(1, 2)"):
        assert domain.expression_error(bad) is not None, bad


def test_create_chart_and_slider_mirror_text() -> None:
    project, page = _project_with_page()
    chart = domain.add_object(project, page, {"type": "chart", "chart": CHART})
    assert chart["properties"]["text"] == "Audience"
    assert chart["properties"]["chart"]["rows"][1]["valueExpr"] == "round(users * 0.4)"
    assert chart["size"] == {"width": 460, "height": 320}
    slider = domain.add_object(project, page, {"type": "slider", "slider": SLIDER})
    assert slider["properties"]["text"] == "Users"
    assert slider["properties"]["slider"]["name"] == "users"


@pytest.mark.parametrize("spec,match", [
    ({"type": "chart"}, "requires a \"chart\" config"),
    ({"type": "slider"}, "requires a \"slider\" config"),
    ({"type": "text", "chart": CHART}, "only allowed on objects of type \"chart\""),
    ({"type": "text", "slider": SLIDER}, "only allowed on objects of type \"slider\""),
    ({"type": "chart", "chart": {**CHART, "kind": "spiral"}}, "chart.kind"),
    ({"type": "chart", "chart": {**CHART, "rows": []}}, "1-50 rows"),
    ({"type": "chart", "chart": {**CHART, "rows": [
        {"label": "A", "value": 1}] * 51}}, "1-50 rows"),
    ({"type": "chart", "chart": {**CHART, "rows": [
        {"label": "A", "value": 1, "valueExpr": "x; drop()"}]}}, "valueExpr.*invalid"),
    ({"type": "chart", "chart": {**CHART, "bogus": 1}}, "Unknown key"),
    ({"type": "slider", "slider": {**SLIDER, "name": "bad name"}}, "slider.name"),
    ({"type": "slider", "slider": {**SLIDER, "name": "min"}}, "reserved"),
    ({"type": "slider", "slider": {**SLIDER, "min": 500, "max": 500}}, "less than"),
    ({"type": "slider", "slider": {**SLIDER, "step": 0}}, "step.*greater than 0"),
    ({"type": "slider", "slider": {**SLIDER, "value": 9999}}, "within"),
])
def test_create_validation_errors(spec: dict, match: str) -> None:
    project, page = _project_with_page()
    with pytest.raises(ValidationError, match=match):
        domain.add_object(project, page, spec)


def test_update_replaces_config_and_clear_refused() -> None:
    project, page = _project_with_page()
    slider = domain.add_object(project, page, {"type": "slider", "slider": SLIDER})
    domain.apply_object_patch(
        project, page, slider,
        {"slider": {**SLIDER, "value": 300, "label": "People"}},
    )
    assert slider["properties"]["slider"]["value"] == 300
    assert slider["properties"]["text"] == "People"
    with pytest.raises(ValidationError, match="cannot be cleared"):
        domain.apply_object_patch(project, page, slider, {}, clear=("slider",))


def test_dommand_round_trip_and_example() -> None:
    script = (
        'project "Live"\npage "Audience"\n'
        'slider "Users" name:users value:120 min:0 max:500 step:10 '
        'unit:" users" id:u\n'
        'text "With {{users}} users" id:t\n'
        'chart "Audience" kind:bar '
        'data:"Visitors:users~120|Active:round(users * 0.4)@#0ea47a|Paying:12" '
        'x-label:"Segment" values:false id:c\n'
    )
    project, errors, warnings = parse_dommand(script)
    assert errors == [] and warnings == []
    assert project is not None
    objects = project["pages"][0]["objects"]
    chart = next(o for o in objects if o["type"] == "chart")
    assert chart["properties"]["chart"]["rows"][0]["valueExpr"] == "users"
    assert chart["properties"]["chart"]["showValues"] is False

    exported = project_to_dommand(project)
    assert 'slider "Users"' in exported and "name:users value:120" in exported
    assert 'chart "Audience"' in exported and "kind:bar" in exported
    again, errors2, _ = parse_dommand(exported)
    assert errors2 == [] and again is not None
    assert project_to_dommand(again) == exported  # stable

    # The bundled EXAMPLE (with slider/chart lines) parses cleanly.
    example_project, example_errors, _ = parse_dommand(EXAMPLE)
    assert example_errors == [] and example_project is not None
    types = [o["type"] for p in example_project["pages"] for o in p["objects"]]
    assert "slider" in types and "chart" in types

    # Bad lines error with guidance; nothing half-applies via MCP build.
    _, bad_errors, _ = parse_dommand('page "P"\nslider "X" value:1\n')
    assert any("variable name" in e["message"] for e in bad_errors)


def run_scenario(
    tmp_path: Path,
    scenario: Callable[[ClientSession], Awaitable[Any]],
) -> Any:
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


async def call(session: ClientSession, tool: str,
               args: dict[str, Any] | None = None) -> Any:
    result = await session.call_tool(tool, args or {})
    assert not result.is_error, f"{tool} failed: {result.content[0].text}"
    return json.loads(result.content[0].text)


async def call_error(session: ClientSession, tool: str,
                     args: dict[str, Any]) -> str:
    result = await session.call_tool(tool, args)
    assert result.is_error, f"{tool} unexpectedly succeeded"
    return result.content[0].text


def test_mcp_live_data_round_trip(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        tools = await session.list_tools()
        assert len(tools.tools) == 50  # live data adds no new tool
        guide = await call(session, "get_studio_guide")
        assert "Live data" in guide["guide"]

        project = await call(session, "create_project", {"name": "Live"})
        pid, page_id = project["id"], project["pages"][0]["id"]

        slider = await call(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "slider",
             "slider": SLIDER},
        )
        assert slider["properties"]["slider"]["name"] == "users"
        chart = await call(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "chart",
             "chart": CHART},
        )
        assert chart["properties"]["chart"]["title"] == "Audience"

        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "chart",
             "chart": {**CHART, "rows": [
                 {"label": "A", "value": 1, "valueExpr": "eval(1)"}]}},
        )
        assert "valueExpr" in msg

        updated = await call(
            session, "update_object",
            {"project_id": pid, "object_id": slider["id"],
             "slider": {**SLIDER, "value": 300}},
        )
        assert updated["properties"]["slider"]["value"] == 300

        # Search finds chart row labels and the slider variable.
        found = await call(session, "search_library", {"query": "Visitors"})
        assert found["count"] >= 1, "chart row label searchable"

        # Dommand build/export carry chart/slider lines.
        built = await call(
            session, "build_from_dommand",
            {"script": 'project "D"\npage "P"\n'
                       'slider "Users" name:users value:10 min:0 max:100 step:1\n'
                       'chart "C" kind:pie data:"A:users|B:5"\n'},
        )
        exported = await call(
            session, "export_dommand", {"project_id": built["project"]["id"]},
        )
        assert "name:users" in exported["script"]
        assert "kind:pie" in exported["script"]

    run_scenario(tmp_path, scenario)
