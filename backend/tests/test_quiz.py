"""Quiz Mode authored cards (backend mirror of src/core/quiz.ts).

Any object may carry properties.quiz {question, kind, choices?, answer,
hint?, explanation?}. Agents authoring through MCP get the frontend's
kinds/caps, but strict errors where the app would repair on import:
unknown kind, choice without 2-6 options, answer not among choices,
oversize fields. No dedicated MCP tool: the `quiz` param on
create_object/update_object (clear_quiz / quiz: null clears), plus the
Dommand `quiz` line.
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
from app.dommand import parse_dommand, project_to_dommand  # noqa: E402
from app.objects import ValidationError  # noqa: E402

BACKEND_DIR = Path(__file__).resolve().parent.parent
SERVER_SCRIPT = BACKEND_DIR / "mcp_server.py"

CHOICE = {
    "question": "Ich ___ müde.",
    "kind": "choice",
    "choices": ["bin", "bist", "ist"],
    "answer": "BIN",
    "hint": "مع ich",
    "explanation": "ich bin",
}


def _project_with_page() -> tuple[dict, dict]:
    page = {"id": "page-1", "name": "Page 1", "objects": [],
            "connections": [], "groups": []}
    project = {"id": "project-1", "name": "T", "pages": [page],
               "activePageId": "page-1"}
    return project, page


def test_create_quiz_on_any_type_normalized() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project, page,
        {"type": "shape", "text": "Ich ___ müde.", "quiz": CHOICE},
    )
    quiz = obj["properties"]["quiz"]
    assert quiz["answer"] == "bin"  # canonicalized to the choice text
    assert quiz["choices"] == ["bin", "bist", "ist"]
    # Missing kind defaults to flashcard.
    card = domain.add_object(
        project, page,
        {"type": "text", "text": "Q",
         "quiz": {"question": "Q?", "answer": "A"}},
    )
    assert card["properties"]["quiz"] == {
        "question": "Q?", "kind": "flashcard", "answer": "A",
    }


@pytest.mark.parametrize("quiz,match", [
    ("nope", "must be an object"),
    ({"answer": "a"}, "question.*required"),
    ({"question": "q"}, "answer.*required"),
    ({"question": "  ", "answer": "a"}, "must not be empty"),
    ({"question": "q", "answer": "a", "kind": "essay"}, "quiz.kind"),
    ({"question": "q", "answer": "a", "kind": "choice"}, "quiz.choices"),
    ({"question": "q", "answer": "a", "kind": "choice",
      "choices": ["a"]}, "2-6 options"),
    ({"question": "q", "answer": "a", "kind": "choice",
      "choices": ["a", "b", "c", "d", "e", "f", "g"]}, "2-6 options"),
    ({"question": "q", "answer": "z", "kind": "choice",
      "choices": ["a", "b"]}, "not one of the choices"),
    ({"question": "q", "answer": "a", "kind": "choice",
      "choices": ["a", "A"]}, "Duplicate choice"),
    ({"question": "q", "answer": "a", "choices": ["a", "b"]},
     "only allowed for kind"),
    ({"question": "q" * 501, "answer": "a"}, "too long"),
    ({"question": "q", "answer": "a", "bogus": 1}, "Unknown key"),
])
def test_invalid_quiz_rejected(quiz: Any, match: str) -> None:
    project, page = _project_with_page()
    with pytest.raises(ValidationError, match=match):
        domain.add_object(
            project, page, {"type": "text", "text": "Q", "quiz": quiz}
        )
    assert page["objects"] == []


def test_update_quiz_and_clear_with_null() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project, page, {"type": "text", "text": "Q", "quiz": CHOICE}
    )
    domain.apply_object_patch(
        project, page, obj,
        {"quiz": {"question": "Du ___ Zeit.", "kind": "fill-blank",
                  "answer": "hast"}},
    )
    assert obj["properties"]["quiz"]["answer"] == "hast"
    domain.apply_object_patch(project, page, obj, {"quiz": None})
    assert "quiz" not in obj["properties"]
    # clear= tuple works too (MCP clear_quiz).
    domain.apply_object_patch(project, page, obj, {"quiz": CHOICE})
    domain.apply_object_patch(project, page, obj, {}, clear=("quiz",))
    assert "quiz" not in obj["properties"]


def test_quiz_in_batch_specs() -> None:
    project, page = _project_with_page()
    created = domain.add_objects_batch(project, page, [
        {"type": "text", "text": "Ich ___ müde.", "quiz": CHOICE},
        {"type": "note", "text": "## Note",
         "quiz": {"question": "Q?", "answer": "A"}},
    ])
    assert created[0]["properties"]["quiz"]["answer"] == "bin"
    assert created[1]["properties"]["quiz"]["kind"] == "flashcard"


def test_library_search_finds_quiz_text(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("VES_DB_PATH", str(tmp_path / "studio.db"))
    project = domain.new_project("Searchable")
    page = project["pages"][0]
    domain.add_object(
        project, page,
        {"type": "text", "text": "Card",
         "quiz": {**CHOICE, "hint": "zebraquokka hint"}},
    )
    with store.connect() as conn:
        store.save_project(conn, project)
        assert store.search_projects(conn, "zebraquokka")
        assert store.search_projects(conn, "müde")


def test_dommand_quiz_line_parse_and_round_trip() -> None:
    script = (
        'project "T"\n'
        'page "P" layout:flow\n'
        'quiz "Ich ___ müde." answer:"bin" kind:choice '
        'choices:"bin|bist|ist" hint:"مع ich" id:q1 x:10 y:20\n'
        'quiz "Du ___ Zeit." answer:"hast" kind:fill-blank id:q2\n'
        'quiz "Wie sagt man „شكرًا“?" answer:"Danke" id:q3 '
        'shape:rect fill:#4f6df5\n'
    )
    project, errors, warnings = parse_dommand(script)
    assert errors == [] and warnings == []
    assert project is not None
    objects = project["pages"][0]["objects"]
    assert objects[0]["type"] == "text"
    assert objects[0]["properties"]["text"] == "Ich ___ müde."
    assert objects[0]["properties"]["quiz"] == {
        "question": "Ich ___ müde.", "kind": "choice",
        "choices": ["bin", "bist", "ist"], "answer": "bin",
        "hint": "مع ich",
    }
    assert objects[1]["properties"]["quiz"]["kind"] == "fill-blank"
    assert objects[2]["type"] == "shape"
    assert objects[2]["properties"]["quiz"]["kind"] == "flashcard"

    exported = project_to_dommand(project)
    assert 'quiz "Ich ___ müde." answer:"bin" kind:choice ' \
        'choices:"bin|bist|ist"' in exported
    again, errors, warnings = parse_dommand(exported)
    assert errors == [] and warnings == []
    assert again is not None
    assert [
        (o["type"], o["properties"].get("quiz"))
        for o in again["pages"][0]["objects"]
    ] == [
        (o["type"], o["properties"].get("quiz")) for o in objects
    ]


def test_dommand_invalid_quiz_lines_error() -> None:
    project, errors, _warnings = parse_dommand(
        'page "P"\n'
        'quiz "Q?" kind:choice choices:"a|b" id:q1\n'
        'quiz "Q2?" answer:"z" kind:choice choices:"a|b" id:q2\n'
        'quiz "Q3?" answer:"a" kind:essay id:q3\n'
    )
    assert project is None
    assert len(errors) == 3


# --- MCP protocol ---------------------------------------------------------------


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


def test_mcp_quiz_round_trip(tmp_path: Path) -> None:
    async def scenario(session: ClientSession) -> None:
        tools = await session.list_tools()
        assert len(tools.tools) == 50  # quiz adds no new tool
        guide = await call(session, "get_studio_guide")
        assert "Quiz cards" in guide["guide"]

        project = await call(session, "create_project", {"name": "Quiz"})
        pid, page_id = project["id"], project["pages"][0]["id"]

        created = await call(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "shape",
             "text": "Ich ___ müde.", "quiz": CHOICE},
        )
        assert created["properties"]["quiz"]["answer"] == "bin"

        msg = await call_error(
            session, "create_object",
            {"project_id": pid, "page_id": page_id, "type": "text",
             "quiz": {"question": "Q?", "kind": "choice",
                      "choices": ["a"], "answer": "a"}},
        )
        assert "2-6" in msg

        updated = await call(
            session, "update_object",
            {"project_id": pid, "object_id": created["id"],
             "quiz": {"question": "Du ___ Zeit.", "kind": "fill-blank",
                      "answer": "hast"}},
        )
        assert updated["properties"]["quiz"]["answer"] == "hast"

        cleared = await call(
            session, "update_object",
            {"project_id": pid, "object_id": created["id"],
             "clear_quiz": True},
        )
        assert "quiz" not in cleared["properties"]

        # Dommand build/export carry quiz lines too.
        built = await call(
            session, "build_from_dommand",
            {"script": 'project "D"\npage "P"\n'
                       'quiz "Q?" answer:"A" id:q1\n'},
        )
        exported = await call(
            session, "export_dommand", {"project_id": built["project"]["id"]},
        )
        assert 'quiz "Q?" answer:"A"' in exported["script"]

    run_scenario(tmp_path, scenario)
