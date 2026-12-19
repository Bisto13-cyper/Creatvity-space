"""DOMMAND (.dommand.txt) — line-based project authoring language.

Covers: the EXAMPLE script, auto-layout (flow/grid/radial) and relative
placement, friendly line-numbered errors with did-you-mean, validate
stats, and the faithful round-trip project dict -> DOMMAND -> dict
(semantic comparison: ids/timestamps regenerate, everything else —
labels, positions, structure config, steps, code, triggers, portals —
must survive).
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import objects as domain  # noqa: E402
from app.dommand import (  # noqa: E402
    EXAMPLE,
    parse_dommand,
    project_to_dommand,
    validate_dommand,
)


def _parse_ok(script: str) -> dict[str, Any]:
    project, errors, warnings = parse_dommand(script)
    assert errors == [], errors
    assert project is not None
    return project


def _objects(page: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {o["properties"].get("text", o["id"]): o for o in page["objects"]}


def _overlaps(a: dict[str, Any], b: dict[str, Any]) -> bool:
    ax, ay = a["position"]["x"], a["position"]["y"]
    bx, by = b["position"]["x"], b["position"]["y"]
    return (ax < bx + b["size"]["width"] and bx < ax + a["size"]["width"]
            and ay < by + b["size"]["height"] and by < ay + a["size"]["height"])


def _assert_no_overlaps(page: dict[str, Any]) -> None:
    objects = page["objects"]
    for i, first in enumerate(objects):
        for second in objects[i + 1:]:
            assert not _overlaps(first, second), (first, second)


# --- EXAMPLE -----------------------------------------------------------------


def test_example_parses_clean() -> None:
    project, errors, warnings = parse_dommand(EXAMPLE)
    assert errors == []
    assert warnings == []
    assert project is not None
    assert project["format"] == "visual-explanation-studio"
    assert project["version"] == 1
    assert project["name"] == "How DNS Works"
    assert project["activePageId"] == project["pages"][0]["id"]
    assert project["createdAt"] and project["updatedAt"]
    assert "studio.log" in project["code"]
    assert [g["name"] for g in project["pageGroups"]] == ["Guides"]

    intro, resolvers, notes = project["pages"]
    assert intro["background"] == {"color": "#0f172a", "pattern": "dots"}
    assert intro["groupId"] == project["pageGroups"][0]["id"]
    assert resolvers["parentPageId"] == intro["id"]
    assert notes["kind"] == "document"
    assert "# DNS notes" in notes["markdown"]
    assert notes["objects"] == []

    by_text = _objects(intro)
    assert by_text["Resolver"]["properties"]["shape"] == "circle"
    assert by_text["Deep dive"]["properties"]["linkedPageId"] == resolvers["id"]
    structure = by_text["The lookup loop"]["properties"]["structure"]
    assert structure["kind"] == "cycle"
    assert [i["label"] for i in structure["items"]] == [
        "Ask", "Resolve", "Cache", "Answer"]
    assert structure["options"]["centerLabel"] == "DNS"
    assert structure["reveal"]["mode"] == "stagger"
    assert len(intro["connections"]) == 2
    assert intro["connections"][0]["label"] == "query"
    # Connection ids are mirrored on the endpoint objects.
    ask = by_text["You type a name"]
    assert intro["connections"][0]["id"] in ask["connections"]
    assert [g["name"] for g in intro["groups"]] == ["Query path"]
    assert [s["title"] for s in intro["steps"]] == ["The question", "The answer"]
    assert intro["steps"][0]["note"] == "Start with the name."
    assert by_text["How DNS Works"]["properties"]["animation"]["preset"] == "fade-in"
    assert "keyframes" in by_text[
        "## Remember\n\nAnswers are **cached**."]["properties"]
    trigger = ask["properties"]["triggers"][0]
    assert trigger["event"] == "click"
    assert trigger["action"]["targetId"] == by_text["Resolver"]["id"]
    assert trigger["action"]["preset"] == "pulse"
    assert by_text["Resolver"]["properties"]["codeTrigger"] == "click"
    _assert_no_overlaps(intro)


def test_validate_dommand_stats() -> None:
    result = validate_dommand(EXAMPLE)
    assert result["ok"] is True
    assert result["errors"] == [] and result["warnings"] == []
    assert result["stats"] == {
        "lines": len(EXAMPLE.splitlines()), "pages": 3, "pageGroups": 1,
        "objects": 13, "connections": 3, "groups": 1, "steps": 2,
        "structures": 1,
    }


# --- layout --------------------------------------------------------------------


def test_flow_layout_deterministic_non_overlapping() -> None:
    script = 'project "L"\npage "P" layout:flow\n' + "\n".join(
        f'rect "Box {i}"' for i in range(12))
    first = _parse_ok(script)
    second = _parse_ok(script)
    positions = [o["position"] for o in first["pages"][0]["objects"]]
    assert positions == [o["position"] for o in second["pages"][0]["objects"]]
    assert positions[0] == {"x": 60, "y": 60}
    _assert_no_overlaps(first["pages"][0])


def test_grid_and_radial_layouts_non_overlapping() -> None:
    for layout in ("grid", "radial"):
        script = f'project "L"\npage "P" layout:{layout}\n' + "\n".join(
            f'circle "Node {i}"' for i in range(9))
        project = _parse_ok(script)
        _assert_no_overlaps(project["pages"][0])


def test_relative_placement_and_gap() -> None:
    project = _parse_ok(
        'project "R"\npage "P"\n'
        'rect "A" id:a x:100 y:100 w:200 h:100\n'
        'rect "B" id:b right-of:a gap:50\n'
        'rect "C" id:c below:a gap:30\n'
        'rect "D" id:d below:b\n')
    by_text = _objects(project["pages"][0])
    assert by_text["B"]["position"] == {"x": 350, "y": 100}
    assert by_text["C"]["position"] == {"x": 100, "y": 230}
    assert by_text["D"]["position"]["x"] == 350
    assert by_text["D"]["position"]["y"] == 100 + 120 + 60
    _assert_no_overlaps(project["pages"][0])


def test_explicit_position_wins_and_overlap_warns() -> None:
    project, errors, warnings = parse_dommand(
        'project "R"\npage "P"\n'
        'rect "A" x:0 y:0\nrect "B" x:10 y:10\n')
    assert errors == [] and project is not None
    assert any("overlaps" in w["message"] for w in warnings)


# --- errors --------------------------------------------------------------------


def test_unknown_command_did_you_mean() -> None:
    project, errors, _ = parse_dommand('project "X"\npage "P"\ncircl "A"\n')
    assert project is None
    assert len(errors) == 1
    assert errors[0]["line"] == 3
    assert errors[0]["suggestion"] == 'Did you mean "circle"?'
    assert set(errors[0]) == {"line", "message", "suggestion"}


def test_unknown_option_and_bad_reference() -> None:
    project, errors, _ = parse_dommand(
        'project "X"\npage "P"\nrect "A" id:a filll:#fff\n'
        'connect a -> missing "go"\n')
    assert project is None
    messages = [e["message"] for e in errors]
    assert any('Unknown option "filll:"' in m for m in messages)
    assert any('Unknown object "missing"' in m for m in messages)
    assert [e["line"] for e in errors] == sorted(e["line"] for e in errors)


def test_duplicate_alias_and_self_connection() -> None:
    project, errors, _ = parse_dommand(
        'project "X"\npage "P"\nrect "A" id:a\nrect "B" id:a\n'
        'connect a -> a\n')
    assert project is None
    messages = " ".join(e["message"] for e in errors)
    assert 'Duplicate object name "a"' in messages
    assert "itself" in messages


def test_structure_validation_errors_have_lines() -> None:
    project, errors, _ = parse_dommand(
        'project "X"\npage "P"\n'
        'structure cycle "Too few" items:"A|B"\n'
        'structure bogus "Nope" items:"A|B|C"\n')
    assert project is None
    assert errors[0]["line"] == 3 and "3-10 items" in errors[0]["message"]
    assert any("Unknown structure kind" in e["message"] for e in errors)


def test_object_on_note_page_and_unterminated_block() -> None:
    project, errors, _ = parse_dommand(
        'project "X"\npage "Notes" kind:note\nrect "A"\n'
        'markdown """\nnever closed\n')
    assert project is None
    messages = " ".join(e["message"] for e in errors)
    assert "note page" in messages
    assert "Unterminated" in messages


def test_validate_reports_errors_and_partial_stats() -> None:
    result = validate_dommand('project "X"\npage "P"\nrect "A" bogus:1\n')
    assert result["ok"] is False
    assert result["errors"] and result["errors"][0]["line"] == 3
    assert result["stats"]["pages"] == 1
    assert result["stats"]["objects"] == 1


def test_comments_quoted_escapes_and_props_json() -> None:
    project = _parse_ok(
        '# leading comment\n'
        'project "Escapes" # trailing comment\n'
        'page "P" bg:#0f172a\n'
        'note "Line one\\nLine \\"two\\"" id:n props-json:{"custom":{"a":1}}\n'
        'rect "Plain" id:p fill:none\n')
    by_text = _objects(project["pages"][0])
    note = by_text['Line one\nLine "two"']
    assert note["properties"]["custom"] == {"a": 1}
    assert "fill" not in by_text["Plain"]["properties"]  # fill:none cleared


# --- round-trip ------------------------------------------------------------------


def _rich_project() -> dict[str, Any]:
    project = domain.new_project("Rich Project")
    folder = domain.create_page_group(project, "Guides", color="#7c5cff")
    domain.update_page_group(project, folder, collapsed=True)
    main = project["pages"][0]
    main["name"] = "Main"
    domain.update_page(
        project, main, group_id=folder["id"],
        background={"color": "#171d38", "pattern": "dots",
                    "patternColor": "rgba(148, 163, 255, 0.2)",
                    "gradient": {"from": "#171d38", "to": "#0c0f1e",
                                 "angle": 135}})
    child = domain.create_page(project, "Child", parent_page_id=main["id"])
    notes = domain.create_page(
        project, "Notes", kind="document",
        markdown="# Notes\n\n- one\n- two\n", group_id=folder["id"])

    title = domain.add_object(project, main, {
        "type": "text", "text": "Rich Title", "x": 60, "y": 40,
        "fontSize": 36, "color": "#ffffff",
        "animation": {"preset": "slide-in", "direction": "left",
                      "durationMs": 800, "delayMs": 100,
                      "easing": "ease-out", "repeat": 1},
    })
    start = domain.add_object(project, main, {
        "type": "shape", "shape": "rect", "text": "Start", "x": 60, "y": 160,
        "width": 220, "height": 120, "fill": "#4f6df5", "rotation": 15,
        "code": "studio.log('start')", "codeTrigger": "click",
    })
    node = domain.add_object(project, main, {
        "type": "shape", "shape": "circle", "text": "Node", "x": 420, "y": 160,
        "keyframes": {"durationMs": 1200, "delayMs": 200, "repeat": "infinite",
                      "tracks": {"opacity": [{"t": 0, "value": 0},
                                             {"t": 1, "value": 1,
                                              "easing": "ease-in"}],
                                 "y": [{"t": 0, "value": 20},
                                       {"t": 1, "value": 0}]}},
        "triggers": [{"event": "hover", "delayMs": 50,
                      "action": {"type": "animate",
                                 "targetId": start["id"], "preset": "pulse"}}],
    })
    note = domain.add_object(project, main, {
        "type": "note", "x": 60, "y": 360, "width": 300, "height": 160,
        "text": "## Remember\n\nMulti **line** note.",
        "visible": False,
    })
    image = domain.add_object(project, main, {
        "type": "image", "x": 420, "y": 360,
        "src": "https://example.com/pic.png", "alt": "A picture",
        "text": "Caption",
    })
    drawing = domain.add_object(project, main, {
        "type": "drawing", "x": 780, "y": 160, "width": 200, "height": 120,
        "stroke": "#ffb020", "strokeWidth": 4,
        "points": [{"x": 0, "y": 0}, {"x": 40.5, "y": 10}, {"x": 80, "y": 0}],
    })
    container = domain.add_object(project, main, {
        "type": "container", "text": "Doorway", "x": 780, "y": 360,
        "linkedPageId": child["id"], "locked": True,
    })
    structure = domain.add_object(project, main, {
        "type": "structure", "x": 60, "y": 580,
        "structure": {
            "kind": "toggles", "title": "Explore",
            "items": [
                {"label": "What?", "description": "The idea",
                 "color": "tomato", "icon": "💡",
                 "contentType": "explanation", "content": "Because reasons."},
                {"label": "Notes", "contentType": "markdown",
                 "content": "## Hi\n\n- **bold**"},
                {"label": "Deep", "contentType": "page",
                 "pageId": notes["id"]},
                {"label": "How", "contentType": "workflow",
                 "steps": ["First", "Second"], "children": ["sub"]},
            ],
            "options": {"accent": "#7c5cff", "showTitle": False},
            "reveal": {"mode": "click-steps", "staggerMs": 300,
                       "effect": "pop", "order": "reverse"},
        },
    })
    plugin = {
        "id": "plugin-manual1", "type": "plugin",
        "position": {"x": 780, "y": 700}, "size": {"width": 220, "height": 150},
        "properties": {"text": "Plugin card body", "fill": "#2a2e45",
                       "color": "#f4f4f8", "fontSize": 16,
                       "pluginId": "my-plugin", "pluginType": "chart",
                       "pluginTitle": "Chart", "pluginIcon": "📊",
                       "custom": {"nested": [1, 2]}},
        "children": [], "connections": [],
    }
    main["objects"].append(plugin)
    start["properties"]["customFlag"] = True
    container["children"] = [image["id"]]

    domain.add_connection(main, start["id"], node["id"], "then")
    domain.add_connection(main, node["id"], structure["id"])
    domain.create_group(main, "Pair", [title["id"], start["id"]])
    step = domain.create_step(main, "Opening", [title["id"], start["id"]],
                              note="Say hi")
    step["camera"] = {"x": 10, "y": 20, "zoom": 1.5}
    domain.create_step(main, "Details", [node["id"], structure["id"]])
    domain.add_object(project, child, {
        "type": "shape", "text": "Child box", "x": 80, "y": 80})
    project["code"] = "studio.log('project')"
    project["activePageId"] = child["id"]
    return project


def _semantic(project: dict[str, Any]) -> dict[str, Any]:
    """Id/timestamp-free view of a project for round-trip comparison."""
    page_name = {p["id"]: p["name"] for p in project["pages"]}
    group_name = {g["id"]: g["name"] for g in project.get("pageGroups", [])}
    pages = []
    for page in project["pages"]:
        label = {o["id"]: o["properties"].get("text", o["id"])
                 for o in page["objects"]}
        objects = []
        for obj in page["objects"]:
            props = {k: v for k, v in obj["properties"].items()
                     if k not in ("structure", "triggers", "linkedPageId")}
            entry: dict[str, Any] = {
                "type": obj["type"], "position": obj["position"],
                "size": obj["size"], "properties": props,
                "visible": obj.get("visible", True),
                "locked": obj.get("locked", False),
                "children": sorted(label[c] for c in obj.get("children", [])
                                   if c in label),
                "group": next((g["name"] for g in page["groups"]
                               if g["id"] == obj.get("groupId")), None),
            }
            if "linkedPageId" in obj["properties"]:
                entry["portal"] = page_name[obj["properties"]["linkedPageId"]]
            if "structure" in obj["properties"]:
                config = obj["properties"]["structure"]
                entry["structure"] = {
                    "kind": config["kind"], "title": config["title"],
                    "options": config.get("options"),
                    "reveal": config.get("reveal"),
                    "items": [{
                        **{k: v for k, v in item.items()
                           if k not in ("id", "pageId")},
                        **({"page": page_name[item["pageId"]]}
                           if "pageId" in item else {}),
                    } for item in config["items"]],
                }
            if "triggers" in obj["properties"]:
                entry["triggers"] = [{
                    "event": t["event"], "delayMs": t.get("delayMs"),
                    "preset": t["action"].get("preset"),
                    "keyframes": t["action"].get("keyframes"),
                    "target": label.get(t["action"].get("targetId")),
                } for t in obj["properties"]["triggers"]]
            objects.append(entry)
        pages.append({
            "name": page["name"],
            "parent": page_name.get(page.get("parentPageId")),
            "group": group_name.get(page.get("groupId")),
            "kind": page.get("kind", "canvas"),
            "markdown": page.get("markdown"),
            "background": page.get("background"),
            "objects": sorted(objects, key=lambda o: (
                o["type"], str(o["properties"].get("text")))),
            "connections": sorted(
                (label[c["fromId"]], label[c["toId"]], c.get("label"))
                for c in page["connections"]),
            "groups": sorted(
                (g["name"], g.get("visible", True), g.get("locked", False),
                 tuple(sorted(label[o["id"]] for o in page["objects"]
                              if o.get("groupId") == g["id"])))
                for g in page["groups"]),
            "steps": [(s["title"],
                       [label[oid] for oid in s["objectIds"]],
                       s.get("note"), s.get("camera"))
                      for s in page.get("steps", [])],
        })
    return {
        "name": project["name"],
        "code": project.get("code"),
        "active": page_name[project["activePageId"]],
        "pageGroups": [(g["name"], g.get("color"), bool(g.get("collapsed")))
                       for g in project.get("pageGroups", [])],
        "pages": pages,
    }


def test_round_trip_rich_project() -> None:
    project = _rich_project()
    script = project_to_dommand(project)
    assert project_to_dommand(project) == script  # deterministic export
    reparsed, errors, warnings = parse_dommand(script)
    assert errors == [], errors
    assert warnings == [], warnings
    assert reparsed is not None
    assert _semantic(reparsed) == _semantic(project)


def test_round_trip_example() -> None:
    project = _parse_ok(EXAMPLE)
    reparsed = _parse_ok(project_to_dommand(project))
    assert _semantic(reparsed) == _semantic(project)


def test_export_mentions_dommand_forms() -> None:
    script = project_to_dommand(_rich_project())
    for fragment in ('project "Rich Project"', "page-group", "kind:note",
                     "structure toggles", "connect ", "group ", "step ",
                     "animate ", "keyframes ", "trigger ", "portal:",
                     "props-json:", "markdown \"\"\""):
        assert fragment in script, fragment


# --- canonical TS grammar (DOMMAND_GRAMMAR_REFERENCE / DOMMAND_EXAMPLES) -------
#
# AGENTS.md teaches the TS grammar and MCP build_from_dommand must accept
# it, so the TS example scripts are fixtures here. The german-lesson
# script is embedded verbatim from DOMMAND_EXAMPLES in
# src/core/dommand.ts; the other two examples are covered by their key
# canonical lines below.

GERMAN_LESSON = '''project "Deutsch A1 — sein und haben"
page-group "Grammatik" color:#0ea47a

page "sein und haben" layout:flow bg:#0f172a pattern:dots group:"Grammatik"
text "sein und haben — الفعلان الأساسيان" id:title size:34 animate:fade-in
structure flow "Satzbau: Verb auf Position 2" id:satzbau direction:horizontal variant:chevron reveal:stagger:250:fade items:"Subjekt|Verb|Rest"
rect "Ich bin müde." id:beispiel1 fill:#4f6df5
rect "Du hast Zeit." id:beispiel2 fill:#7c5cff right-of:beispiel1
note id:regel fill:#f7d774 """
## القاعدة

الفعل **sein** يعني «يكون»، والفعل **haben** يعني «يملك / عنده».

- ich **bin** — du **bist** — er/sie **ist**
- ich **habe** — du **hast** — er/sie **hat**
"""
structure toggles "Übungen" id:uebungen reveal:click-steps:pop
toggle-item "Ergänze: Ich ___ Student." content-type:explanation content:"Ich **bin** Student. — مع ich نستخدم bin من فعل sein."
toggle-item "Der Weg zum Satz" content-type:workflow steps:"Subjekt wählen|Verb konjugieren|Rest ergänzen"
toggle-item "Merkblatt öffnen" content-type:page page:"Merkblatt" content:"كل التصريفات في صفحة واحدة."
container "⤵ Merkblatt" id:portal fill:"rgba(14, 164, 122, 0.16)" color:#a7f3d0
connect beispiel1 -> beispiel2 "sein → haben"
portal portal -> "Merkblatt"
step "Die Regel" objects:title,satzbau note:"Zuerst die Satzstellung: Das Verb steht auf Position 2."
step "Beispiele" objects:beispiel1,beispiel2,regel note:"Dann zwei Beispielsätze und die Regel auf Arabisch."
step "Üben" objects:uebungen,portal note:"Zum Schluss üben und das Merkblatt öffnen."
trigger beispiel1 event:click target:beispiel2 preset:pop delay:150

page "Merkblatt" kind:note group:"Grammatik" parent:"sein und haben"
markdown """
# Merkblatt: sein und haben

| Person | sein | haben |
| --- | --- | --- |
| ich | bin | habe |
| du | bist | hast |
| er/sie/es | ist | hat |
| wir | sind | haben |
| ihr | seid | habt |
| sie/Sie | sind | haben |

> **Merke:** Das Verb steht im Aussagesatz auf **Position 2**.
"""
'''


def test_ts_german_lesson_example_parses_clean() -> None:
    project, errors, warnings = parse_dommand(GERMAN_LESSON)
    assert errors == []
    assert warnings == []
    assert project is not None
    assert project["name"] == "Deutsch A1 — sein und haben"
    lesson, merkblatt = project["pages"]
    assert merkblatt["kind"] == "document"
    assert merkblatt["parentPageId"] == lesson["id"]
    assert merkblatt["groupId"] == project["pageGroups"][0]["id"]
    by_text = _objects(lesson)
    satzbau = by_text["Satzbau: Verb auf Position 2"]["properties"]["structure"]
    assert satzbau["reveal"] == {"mode": "stagger", "staggerMs": 250,
                                 "effect": "fade"}
    assert satzbau["options"] == {"direction": "horizontal",
                                  "variant": "chevron"}
    uebungen = by_text["Übungen"]["properties"]["structure"]
    assert uebungen["reveal"]["mode"] == "click-steps"
    assert uebungen["reveal"]["effect"] == "pop"
    items = uebungen["items"]
    assert [i["contentType"] for i in items] == [
        "explanation", "workflow", "page"]
    assert items[1]["steps"] == ["Subjekt wählen", "Verb konjugieren",
                                 "Rest ergänzen"]
    assert items[2]["pageId"] == merkblatt["id"]
    assert by_text["⤵ Merkblatt"]["properties"]["linkedPageId"] == \
        merkblatt["id"]
    trigger = by_text["Ich bin müde."]["properties"]["triggers"][0]
    assert trigger["event"] == "click"
    assert trigger["delayMs"] == 150
    assert trigger["action"]["preset"] == "pop"
    assert trigger["action"]["targetId"] == by_text["Du hast Zeit."]["id"]
    assert [s["title"] for s in lesson["steps"]] == [
        "Die Regel", "Beispiele", "Üben"]


def test_ts_internet_diagram_key_lines() -> None:
    project = _parse_ok(
        'project "How the Internet Works"\n'
        'page "The Journey of a Click" bg:#10121d pattern:dots '
        'pattern-color:"rgba(148, 163, 255, 0.20)" '
        'gradient:#171d38-#0c0f1e@135\n'
        'text "How the Internet Works 🌐" id:title x:60 y:30 w:560 h:60 '
        'size:38 animate:fade-in\n'
        'drawing id:swoosh x:60 y:96 w:482 h:16 '
        'points:"6,8;126,1;246,15;366,1;476,8" stroke:#ffb020 '
        'stroke-width:4 animate:draw-on\n'
        'rect "🧭 Your Browser" id:browser x:60 y:170 fill:#4f6df5 '
        'animate:slide-in anim-direction:left\n'
        'rect "📖 DNS (the phone book)" id:dns x:360 y:170 w:210 '
        'fill:#7c5cff animate:pop\n'
        'circle "📦 Packets" id:packets x:360 y:400 w:170 h:170 '
        'fill:#f59e0b color:#231600\n'
        'note id:note x:680 y:400 w:280 h:230 """\n'
        '## Everything is an object\n'
        '"""\n'
        'connect browser -> dns "where is example.com?"\n'
        'group "Journey" members:browser,dns,packets\n'
        'step "A click begins" objects:title,swoosh,browser '
        'note:"You type an address and hit Enter."\n'
        'trigger browser event:hover preset:pulse\n'
        'trigger browser event:click target:dns preset:pop\n'
        'keyframes packets duration:1800 repeat:infinite '
        'x:"0@0:ease-in-out,46@0.5:ease-in-out,0@1" '
        'y:"0@0:ease-out,-42@0.25:ease-in,0@0.5"\n'
        'code packets trigger:click """\n'
        "return 'created';\n"
        '"""\n')
    page = project["pages"][0]
    assert page["background"]["gradient"] == {
        "from": "#171d38", "to": "#0c0f1e", "angle": 135}
    assert page["background"]["patternColor"] == \
        "rgba(148, 163, 255, 0.20)"
    by_text = _objects(page)
    browser = by_text["🧭 Your Browser"]["properties"]
    assert browser["animation"]["preset"] == "slide-in"
    assert browser["animation"]["direction"] == "left"
    assert [t["event"] for t in browser["triggers"]] == ["hover", "click"]
    assert browser["triggers"][1]["action"]["targetId"] == \
        by_text["📖 DNS (the phone book)"]["id"]
    packets = by_text["📦 Packets"]["properties"]
    assert packets["keyframes"]["tracks"]["x"] == [
        {"t": 0, "value": 0, "easing": "ease-in-out"},
        {"t": 0.5, "value": 46, "easing": "ease-in-out"},
        {"t": 1, "value": 0}]
    assert packets["keyframes"]["tracks"]["y"][1] == {
        "t": 0.25, "value": -42, "easing": "ease-in"}
    assert packets["codeTrigger"] == "click"
    drawing = next(o for o in page["objects"] if o["type"] == "drawing")
    assert drawing["properties"]["points"][1] == {"x": 126, "y": 1}


def test_ts_structures_showcase_key_lines() -> None:
    project = _parse_ok(
        'project "Structures Showcase"\n'
        'page "Loops and Boards" layout:grid\n'
        'structure cycle "Learn Loop" id:loop center:"Iterate" '
        'accent:#ffb020 reveal:stagger:200:pop '
        'items:"Plan|Build|Test|Learn"\n'
        'structure kanban "Board" id:board\n'
        'item "To do" children:"Sketch the idea,Write the script"\n'
        'item "Doing" children:"Build the page"\n'
        'item "Done" children:"Share it"\n'
        'structure comparison "A vs B" id:versus '
        'items:"Option A: Fast to start, Simple | '
        'Option B: Slower start, Scales well"\n'
        'structure radial "German" id:mindmap center:"Deutsch"\n'
        'item "Grammatik" children:"Artikel,Verben,Satzbau"\n'
        'item "Wortschatz" children:"Alltag,Arbeit,Reisen"\n'
        'item "Sprechen" children:"Dialoge,Aussprache"\n'
        'page "Levels" layout:radial\n'
        'structure pyramid "From Data to Wisdom" id:pyramid '
        'variant:pyramid\n'
        'item "Wisdom" desc:"The peak"\n'
        'item "Knowledge"\n'
        'item "Information"\n'
        'item "Data" desc:"The base"\n'
        'structure staircase "Levels" id:stairs direction:horizontal '
        'variant:up items:"Beginner|Practicing|Confident|Expert"\n'
        'structure matrix "SWOT" id:swot '
        'items:"Strengths: Strong team | Weaknesses: Small budget | '
        'Opportunities: New market | Threats: Competition"\n'
        'structure timeline "Roadmap" id:roadmap direction:horizontal\n'
        'item "Kickoff" desc:"Week 1"\n'
        'item "Prototype" desc:"Week 3"\n'
        'item "Beta" desc:"Week 6"\n'
        'item "Launch" desc:"Week 10"\n')
    boards = _objects(project["pages"][0])
    loop = boards["Learn Loop"]["properties"]["structure"]
    assert loop["reveal"] == {"mode": "stagger", "staggerMs": 200,
                              "effect": "pop"}
    assert loop["options"]["centerLabel"] == "Iterate"
    board = boards["Board"]["properties"]["structure"]
    assert board["items"][0]["children"] == ["Sketch the idea",
                                             "Write the script"]
    versus = boards["A vs B"]["properties"]["structure"]
    assert [(i["label"], i.get("children")) for i in versus["items"]] == [
        ("Option A", ["Fast to start", "Simple"]),
        ("Option B", ["Slower start", "Scales well"])]
    levels = _objects(project["pages"][1])
    pyramid = levels["From Data to Wisdom"]["properties"]["structure"]
    assert pyramid["items"][0]["description"] == "The peak"
    assert pyramid["items"][-1]["description"] == "The base"
    swot = levels["SWOT"]["properties"]["structure"]
    assert swot["items"][0]["children"] == ["Strong team"]


def test_canonical_reveal_forms() -> None:
    project = _parse_ok(
        'project "R"\npage "P"\n'
        'structure cycle "A" reveal:all items:"A|B|C"\n'
        'structure cycle "B" reveal:stagger items:"A|B|C"\n'
        'structure cycle "C" reveal:stagger:250:fade items:"A|B|C"\n'
        'structure toggles "D" reveal:click-steps:pop\n'
        'toggle-item "X" content-type:explanation content:"y"\n')
    reveals = [o["properties"]["structure"]["reveal"]
               for o in project["pages"][0]["objects"]]
    assert reveals[0] == {"mode": "all"}
    assert reveals[1]["mode"] == "stagger"
    assert reveals[2] == {"mode": "stagger", "staggerMs": 250,
                          "effect": "fade"}
    assert reveals[3]["mode"] == "click-steps"
    assert reveals[3]["effect"] == "pop"


def test_canonical_toggle_item_content_forms() -> None:
    project = _parse_ok(
        'project "T"\npage "P"\n'
        'structure toggles "Explore" reveal:click-steps:pop\n'
        'toggle-item "Why?" content-type:explanation content:"Because…"\n'
        'toggle-item "Notes" content-type:markdown content:"""\n'
        '## Markdown block\n'
        '"""\n'
        'toggle-item "How" content-type:workflow steps:"Ask|Check|Done"\n'
        'toggle-item "Next" content-type:page page:"Other" '
        'content:"Go →"\n'
        'page "Other" kind:note\nmarkdown """\n# Other\n"""\n')
    structure = project["pages"][0]["objects"][0]["properties"]["structure"]
    items = structure["items"]
    assert items[0]["content"] == "Because…"
    assert items[1]["content"] == "## Markdown block"
    assert items[2]["steps"] == ["Ask", "Check", "Done"]
    assert items[3]["pageId"] == project["pages"][1]["id"]


def test_canonical_anim_props_and_animate_line() -> None:
    project = _parse_ok(
        'project "A"\npage "P"\n'
        'rect "A" id:a animate:slide-in anim-delay:100 anim-duration:900 '
        'anim-easing:ease-in anim-repeat:infinite anim-direction:left\n'
        'rect "B" id:b\n'
        'animate b preset:pop delay:10 duration:300 easing:bounce '
        'repeat:2 direction:up\n')
    by_text = _objects(project["pages"][0])
    assert by_text["A"]["properties"]["animation"] == {
        "preset": "slide-in", "delayMs": 100, "durationMs": 900,
        "easing": "ease-in", "repeat": "infinite", "direction": "left"}
    assert by_text["B"]["properties"]["animation"] == {
        "preset": "pop", "delayMs": 10, "durationMs": 300,
        "easing": "bounce", "repeat": 2, "direction": "up"}


def test_canonical_trigger_kf_tracks() -> None:
    project = _parse_ok(
        'project "T"\npage "P"\nrect "A" id:a\nrect "B" id:b\n'
        'trigger a event:click target:b preset:pop delay:150\n'
        'trigger a event:hover kf-duration:900 kf-delay:50 kf-repeat:2 '
        'kf-opacity:"0@0,1@1" kf-y:"0@0,-10@0.5,0@1"\n')
    by_text = _objects(project["pages"][0])
    first, second = by_text["A"]["properties"]["triggers"]
    assert first["action"]["targetId"] == by_text["B"]["id"]
    keyframes = second["action"]["keyframes"]
    assert keyframes["durationMs"] == 900
    assert keyframes["delayMs"] == 50
    assert keyframes["repeat"] == 2
    assert keyframes["tracks"]["opacity"] == [
        {"t": 0, "value": 0}, {"t": 1, "value": 1}]


def test_legacy_python_forms_still_parse() -> None:
    project = _parse_ok(
        'project "Legacy"\n'
        'page "P" gradient:"#171d38>#0c0f1e@135"\n'
        'rect "A" id:a\nrect "B" id:b\n'
        'structure cycle "Plan" items:"A|B|C" reveal:stagger '
        'reveal-ms:300 reveal-effect:pop reveal-order:reverse\n'
        'structure toggles "T"\n'
        'item "X" description:"d" content-type:explanation content:"c"\n'
        'animate a fade-in duration:700\n'
        'keyframes b duration:1200 opacity:"0:0,1:1:ease-out" '
        'y:"0:24,1:0"\n'
        'trigger a click -> b pulse delay:200\n'
        'code a click """\nstudio.log(1)\n"""\n'
        'drawing id:d points:"0,0 40,10 80,0"\n')
    page = project["pages"][0]
    assert page["background"]["gradient"] == {
        "from": "#171d38", "to": "#0c0f1e", "angle": 135}
    by_text = _objects(page)
    assert by_text["B"]["properties"]["keyframes"]["tracks"]["y"] == [
        {"t": 0, "value": 24}, {"t": 1, "value": 0}]
    assert by_text["A"]["properties"]["triggers"][0]["delayMs"] == 200
    assert by_text["A"]["properties"]["codeTrigger"] == "click"


def test_serializer_emits_canonical_forms() -> None:
    script = project_to_dommand(_parse_ok(EXAMPLE))
    assert "gradient:#171d38-#0c0f1e@135" in script
    assert 'opacity:"0@0,1@1"' in script
    assert 'y:"24@0,0@1"' in script
    assert "reveal:stagger:250:fade" in script
    assert "animate " in script and "preset:fade-in" in script
    assert "event:click" in script and "preset:pulse" in script
    assert "trigger:click" in script
    # And the canonical output re-parses cleanly.
    _parse_ok(script)
    rich = project_to_dommand(_rich_project())
    assert "gradient:#171d38-#0c0f1e@135" in rich
    assert 'opacity:"0@0,1@1:ease-in"' in rich
    assert "toggle-item" in rich
    assert "reveal:click-steps:300:pop" in rich
    _parse_ok(rich)


def test_vertical_lines_pattern_parses_and_round_trips() -> None:
    project = _parse_ok(
        'project "VL"\n'
        'page "Intro" bg:#07182e pattern:vertical-lines '
        'pattern-color:#22d3ee\n'
        'rect "A" id:a\n'
        'page "Restyled"\n'
        'background bg:#0f172a pattern:vertical-lines\n'
        'rect "B" id:b\n')
    assert project["pages"][0]["background"] == {
        "color": "#07182e", "pattern": "vertical-lines",
        "patternColor": "#22d3ee",
    }
    assert project["pages"][1]["background"]["pattern"] == "vertical-lines"
    script = project_to_dommand(project)
    assert "pattern:vertical-lines" in script
    again = _parse_ok(script)
    assert again["pages"][0]["background"]["pattern"] == "vertical-lines"
