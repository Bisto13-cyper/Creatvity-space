"""Math/equation objects (backend mirror of src/core/equation.ts).

`equation` objects carry properties.equation {states: [LaTeX, ...]
(1-12, each <=1000 chars), stateIndex?, display?, color?, fontSize?,
align?}. No dedicated MCP tools: the `equation` param on
create_object/update_object (and batch specs), plus Dommand
`equation`/`state` lines. Dangerous LaTeX commands are rejected.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import objects as domain  # noqa: E402
from app import store  # noqa: E402
from app.dommand import EXAMPLE, parse_dommand, project_to_dommand  # noqa: E402
from app.objects import ValidationError  # noqa: E402

QUADRATIC = {
    "states": [
        "ax^2 + bx + c = 0 \\quad (a \\ne 0)",
        "x^2 + \\frac{b}{a}x = -\\frac{c}{a}",
        "\\left(x + \\frac{b}{2a}\\right)^2 = \\highlight{\\frac{b^2 - 4ac}{4a^2}}",
        "x = \\frac{-b \\pm \\sqrt{\\highlight{b^2 - 4ac}}}{2a}",
    ],
}


def _project_with_page() -> tuple[dict, dict]:
    page = {"id": "page-1", "name": "Page 1", "objects": [],
            "connections": [], "groups": []}
    project = {"id": "project-1", "name": "T", "pages": [page],
               "activePageId": "page-1"}
    return project, page


def test_validate_equation_canonical_form() -> None:
    config = domain.validate_equation(
        {**QUADRATIC, "stateIndex": 0, "display": True, "align": "center"})
    assert config == QUADRATIC  # defaults omitted
    config = domain.validate_equation(
        {"states": ["x=1", "x=2"], "stateIndex": 1, "display": False,
         "align": "left", "color": "#fff", "fontSize": 20})
    assert config["stateIndex"] == 1
    assert config["display"] is False
    assert config["align"] == "left"


@pytest.mark.parametrize("config", [
    {"states": []},
    {"states": ["x"] * 13},
    {"states": ["x" * 1001]},
    {"states": ["x"], "bogus": 1},
    {"states": ["x"], "align": "middle"},
    {"states": ["x"], "display": "yes"},
    {"states": ["x"], "fontSize": 200},
    {"states": ["x"], "stateIndex": 3},
    {"states": ["\\href{https://evil.example}{x}"]},
    {"states": ["\\includegraphics{cat.png}"]},
    {"states": ["\\htmlClass{evil}{x}"]},
    {"states": ["\\newcommand{\\x}{y}"]},
    {"states": ["x \\url{https://evil.example}"]},
    "garbage",
])
def test_validate_equation_rejects(config) -> None:
    with pytest.raises(ValidationError):
        domain.validate_equation(config)


def test_create_update_equation() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(project, page, {
        "type": "equation", "text": "Quadratic formula derivation",
        "equation": QUADRATIC,
    })
    assert obj["size"] == {"width": 520, "height": 160}
    assert obj["properties"]["equation"] == QUADRATIC
    assert obj["properties"]["text"] == "Quadratic formula derivation"

    with pytest.raises(ValidationError, match='requires an "equation" config'):
        domain.add_object(project, page, {"type": "equation"})
    with pytest.raises(ValidationError):
        domain.add_object(project, page,
                          {"type": "text", "text": "x", "equation": QUADRATIC})

    domain.apply_object_patch(project, page, obj, {
        "equation": {"states": ["x=1", "x=2"], "stateIndex": 1},
    })
    assert obj["properties"]["equation"]["stateIndex"] == 1
    with pytest.raises(ValidationError, match="cannot be cleared"):
        domain.apply_object_patch(project, page, obj, {}, clear=("equation",))


def test_batch_create_equation() -> None:
    project, page = _project_with_page()
    created = domain.add_objects_batch(project, page, [
        {"type": "slider", "slider": {"name": "a", "label": "a", "value": 2,
                                      "min": 1, "max": 5, "step": 1}},
        {"type": "equation", "text": "Bound",
         "equation": {"states": ["f(x) = {{a}}x^2 + {{a * 3}}x + 1"]}},
    ])
    assert [o["type"] for o in created] == ["slider", "equation"]


def test_dommand_equation_round_trip() -> None:
    script = "\n".join([
        'project "Math"',
        'page "Derivation"',
        'equation "Quadratic" id:quad size:32',
        'state "ax^2 + bx + c = 0"',
        'state "x = \\\\frac{-b \\\\pm \\\\sqrt{\\\\highlight{b^2 - 4ac}}}{2a}"',
        'equation "E = mc^2" id:emc',
        'equation "Bound" id:bound states:"f(x) = {{a}}x^2 ;; x = 1" '
        "display:false align:left state-index:1",
    ])
    project, errors, _warnings = parse_dommand(script)
    assert errors == []
    objects = project["pages"][0]["objects"]
    quad = next(o for o in objects if o["properties"].get("text") == "Quadratic")
    assert quad["properties"]["equation"]["states"][1] == (
        "x = \\frac{-b \\pm \\sqrt{\\highlight{b^2 - 4ac}}}{2a}")
    assert quad["properties"]["equation"]["fontSize"] == 32
    bound = next(o for o in objects if o["properties"].get("text") == "Bound")
    assert bound["properties"]["equation"]["display"] is False
    assert bound["properties"]["equation"]["stateIndex"] == 1

    exported = project_to_dommand(project)
    assert 'equation "Quadratic"' in exported
    assert 'state "x = \\\\frac' in exported
    project2, errors2, _ = parse_dommand(exported)
    assert errors2 == []
    assert project_to_dommand(project2) == exported
    quad2 = next(o for o in project2["pages"][0]["objects"]
                 if o["properties"].get("text") == "Quadratic")
    assert quad2["properties"]["equation"] == quad["properties"]["equation"]


def test_dommand_equation_errors_and_example() -> None:
    _project, errors, _ = parse_dommand(
        'page "P"\nequation "X"\nstate "\\\\href{https://evil}{x}"')
    assert errors
    _project, errors, _ = parse_dommand('page "P"\nstate "x=1"')
    assert errors
    project, errors, _ = parse_dommand(EXAMPLE)
    assert errors == []
    equations = [o for p in project["pages"] for o in p["objects"]
                 if o["type"] == "equation"]
    assert equations and len(equations[0]["properties"]["equation"]["states"]) == 2


def test_search_indexes_equation_latex(tmp_path: Path) -> None:
    project, page = _project_with_page()
    domain.add_object(project, page, {
        "type": "equation", "text": "Quadratic",
        "equation": QUADRATIC,
    })
    project.update({"format": "visual-explanation-studio", "version": 1,
                    "createdAt": "", "updatedAt": ""})
    import os
    os.environ["VES_DB_PATH"] = str(tmp_path / "studio.db")
    with store.connect() as conn:
        store.save_project(conn, project)
        hits = store.search_projects(conn, "frac")
    assert hits and hits[0]["matches"]


def test_mcp_guide_mentions_math_and_tool_count() -> None:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import mcp_server
    assert "## Math (∑ equations & derivations)" in mcp_server.GUIDE
    assert "equation next state" in mcp_server.GUIDE
    source = (Path(__file__).resolve().parent.parent / "mcp_server.py").read_text()
    assert source.count("@server.tool") == 50
