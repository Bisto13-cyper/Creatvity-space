"""Event-triggered animation validation (backend mirror of core/triggers.ts)."""

from __future__ import annotations

import pytest

from app import objects as domain


def _project_with_page() -> tuple[dict, dict]:
    page = {"id": "page-1", "name": "Page 1", "objects": [], "connections": [], "groups": []}
    project = {"id": "project-1", "name": "T", "pages": [page], "activePageId": "page-1"}
    return project, page


def _two_objects() -> tuple[dict, dict, dict, dict]:
    project, page = _project_with_page()
    browser = domain.add_object(project, page, {"type": "shape", "text": "Browser"})
    dns = domain.add_object(project, page, {"type": "shape", "text": "DNS"})
    return project, page, browser, dns


def test_create_with_triggers_self_and_target() -> None:
    project, page, browser, dns = _two_objects()
    domain.apply_object_patch(
        project,
        page,
        browser,
        {
            "triggers": [
                {"id": "hov", "event": "hover", "action": {"type": "animate", "preset": "pulse"}},
                {
                    "event": "click",
                    "delayMs": 250,
                    "action": {"type": "animate", "targetId": dns["id"], "preset": "pop"},
                },
                {"event": "after-delay", "delayMs": 800, "action": {"type": "animate"}},
            ]
        },
    )
    triggers = browser["properties"]["triggers"]
    assert [t["event"] for t in triggers] == ["hover", "click", "after-delay"]
    assert triggers[0]["id"] == "hov"
    assert triggers[1]["id"]  # generated
    assert triggers[1]["action"]["targetId"] == dns["id"]
    assert triggers[2]["delayMs"] == 800
    # Neither preset nor keyframes = replay target's own motion.
    assert triggers[2]["action"] == {"type": "animate"}


def test_self_target_canonicalized_and_clear() -> None:
    project, page, browser, _dns = _two_objects()
    domain.apply_object_patch(
        project,
        page,
        browser,
        {
            "triggers": [
                {
                    "event": "click",
                    "action": {
                        "type": "animate",
                        "targetId": browser["id"],
                        "preset": "pop",
                    },
                }
            ]
        },
    )
    assert "targetId" not in browser["properties"]["triggers"][0]["action"]
    domain.apply_object_patch(project, page, browser, {}, clear=("triggers",))
    assert "triggers" not in browser["properties"]


def test_create_object_trigger_target_must_exist_on_page() -> None:
    project, page, _browser, dns = _two_objects()
    obj = domain.add_object(
        project,
        page,
        {
            "type": "shape",
            "text": "New",
            "triggers": [
                {
                    "event": "click",
                    "action": {"type": "animate", "targetId": dns["id"], "preset": "pop"},
                }
            ],
        },
    )
    assert obj["properties"]["triggers"][0]["action"]["targetId"] == dns["id"]
    with pytest.raises(domain.ValidationError, match="same page"):
        domain.add_object(
            project,
            page,
            {
                "type": "shape",
                "triggers": [
                    {
                        "event": "click",
                        "action": {"type": "animate", "targetId": "ghost", "preset": "pop"},
                    }
                ],
            },
        )


@pytest.mark.parametrize(
    "bad",
    [
        "click",
        [{"event": "double-click", "action": {"type": "animate", "preset": "pop"}}],
        [{"event": "click", "action": {"type": "explode"}}],
        [{"event": "click", "action": {"type": "animate", "preset": "wobble"}}],
        [
            {
                "event": "click",
                "action": {
                    "type": "animate",
                    "preset": "pop",
                    "keyframes": {"tracks": {"x": [{"t": 0, "value": 0}]}},
                },
            }
        ],
        [{"event": "click", "delayMs": "soon", "action": {"type": "animate"}}],
        [
            {"id": "dup", "event": "click", "action": {"type": "animate"}},
            {"id": "dup", "event": "hover", "action": {"type": "animate"}},
        ],
        [{"event": "click", "action": {"type": "animate"}}] * 9,
    ],
)
def test_invalid_triggers_rejected(bad: object) -> None:
    project, page, browser, _dns = _two_objects()
    with pytest.raises(domain.ValidationError):
        domain.apply_object_patch(project, page, browser, {"triggers": bad})


def test_trigger_keyframes_validated() -> None:
    project, page, browser, _dns = _two_objects()
    domain.apply_object_patch(
        project,
        page,
        browser,
        {
            "triggers": [
                {
                    "event": "step-enter",
                    "action": {
                        "type": "animate",
                        "keyframes": {
                            "durationMs": 900,
                            "tracks": {"y": [{"t": 0, "value": 0}, {"t": 1, "value": -40}]},
                        },
                    },
                }
            ]
        },
    )
    kf = browser["properties"]["triggers"][0]["action"]["keyframes"]
    assert kf["durationMs"] == 900
    with pytest.raises(domain.ValidationError):
        domain.apply_object_patch(
            project,
            page,
            browser,
            {
                "triggers": [
                    {
                        "event": "click",
                        "action": {
                            "type": "animate",
                            "keyframes": {"tracks": {"z": [{"t": 0, "value": 1}]}},
                        },
                    }
                ]
            },
        )


def test_delete_object_prunes_triggers_targeting_it() -> None:
    project, page, browser, dns = _two_objects()
    domain.apply_object_patch(
        project,
        page,
        browser,
        {
            "triggers": [
                {"event": "hover", "action": {"type": "animate", "preset": "pulse"}},
                {
                    "event": "click",
                    "action": {"type": "animate", "targetId": dns["id"], "preset": "pop"},
                },
            ]
        },
    )
    domain.delete_object(project, page, dns)
    triggers = browser["properties"]["triggers"]
    assert [t["event"] for t in triggers] == ["hover"]


def test_create_diagram_trigger_target_temp_id() -> None:
    project, page = _project_with_page()
    result = domain.add_diagram(
        project,
        page,
        [
            {
                "temp_id": "browser",
                "type": "shape",
                "text": "Browser",
                "triggers": [
                    {
                        "event": "click",
                        "action": {
                            "type": "animate",
                            "target_temp_id": "dns",
                            "preset": "pop",
                        },
                    },
                    {"event": "hover", "action": {"type": "animate", "preset": "pulse"}},
                ],
            },
            {"temp_id": "dns", "type": "shape", "text": "DNS"},
        ],
    )
    browser = result["objects"][0]
    dns_id = result["tempIdMap"]["dns"]
    triggers = browser["properties"]["triggers"]
    assert triggers[0]["action"]["targetId"] == dns_id
    assert "target_temp_id" not in triggers[0]["action"]


def test_create_diagram_bad_trigger_target_temp_id_atomic() -> None:
    project, page = _project_with_page()
    with pytest.raises(domain.ValidationError, match="target_temp_id"):
        domain.add_diagram(
            project,
            page,
            [
                {
                    "temp_id": "a",
                    "type": "shape",
                    "triggers": [
                        {
                            "event": "click",
                            "action": {
                                "type": "animate",
                                "target_temp_id": "ghost",
                                "preset": "pop",
                            },
                        }
                    ],
                }
            ],
        )
    assert page["objects"] == []
