"""Keyframe timeline validation (backend mirror of src/core/animation.ts).

Agents authoring through MCP must get the same clamps/caps/sorting the
app applies on import, with strict errors for unknown tracks/easings.
"""

from __future__ import annotations

import pytest

from app import objects as domain


def _project_with_page() -> tuple[dict, dict]:
    page = {"id": "page-1", "name": "Page 1", "objects": [], "connections": [], "groups": []}
    project = {"id": "project-1", "name": "T", "pages": [page], "activePageId": "page-1"}
    return project, page


HOP = {
    "durationMs": 1800,
    "repeat": "infinite",
    "tracks": {
        "y": [
            {"t": 0.5, "value": 0, "easing": "ease-out"},
            {"t": 0, "value": 0, "easing": "ease-out"},
            {"t": 0.25, "value": -42, "easing": "ease-in"},
            {"t": 0.25, "value": -40},  # later entry wins at equal t
            {"t": 1, "value": 0},
        ],
        "opacity": [{"t": 0, "value": 2}, {"t": 1, "value": 1}],
    },
}


def test_create_object_with_keyframes_sorted_deduped_clamped() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project, page, {"type": "shape", "text": "Packets", "keyframes": HOP, "rotation": 15}
    )
    kf = obj["properties"]["keyframes"]
    assert kf["durationMs"] == 1800
    assert kf["repeat"] == "infinite"
    assert [k["t"] for k in kf["tracks"]["y"]] == [0, 0.25, 0.5, 1]
    assert kf["tracks"]["y"][1]["value"] == -40
    assert kf["tracks"]["opacity"][0]["value"] == 1  # clamped to 0..1
    assert obj["properties"]["rotation"] == 15


def test_keyframes_defaults_omitted() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project,
        page,
        {"type": "text", "keyframes": {"tracks": {"x": [{"t": 0, "value": 0}]}}},
    )
    kf = obj["properties"]["keyframes"]
    assert kf == {"durationMs": 1000, "tracks": {"x": [{"t": 0, "value": 0}]}}


@pytest.mark.parametrize(
    "bad",
    [
        {"tracks": {}},
        {"tracks": {"z": [{"t": 0, "value": 1}]}},
        {"tracks": {"x": []}},
        {"tracks": {"x": [{"t": 0, "value": 1, "easing": "wobbly"}]}},
        {"tracks": {"x": [{"t": "soon", "value": 1}]}},
        {"tracks": {"x": [{"t": 0}]}},
        {"durationMs": "long", "tracks": {"x": [{"t": 0, "value": 1}]}},
        {"repeat": 0, "tracks": {"x": [{"t": 0, "value": 1}]}},
        "fade-in",
    ],
)
def test_invalid_keyframes_rejected(bad: object) -> None:
    project, page = _project_with_page()
    with pytest.raises(domain.ValidationError):
        domain.add_object(project, page, {"type": "shape", "keyframes": bad})


def test_update_and_clear_keyframes_and_rotation() -> None:
    project, page = _project_with_page()
    obj = domain.add_object(
        project, page, {"type": "shape", "keyframes": HOP, "rotation": -30}
    )
    # Clearing goes through the clear tuple (MCP clear_keyframes); None
    # values in a spec are dropped by normalize_spec, as with animation.
    domain.apply_object_patch(
        project, page, obj, {"rotation": 0}, clear=("keyframes",)
    )
    assert "keyframes" not in obj["properties"]
    assert "rotation" not in obj["properties"]
    domain.apply_object_patch(project, page, obj, {"rotation": 99999})
    assert obj["properties"]["rotation"] == 3600
    domain.apply_object_patch(project, page, obj, {}, clear=("keyframes",))
    assert "keyframes" not in obj["properties"]


def test_keyframe_caps() -> None:
    project, page = _project_with_page()
    many = [{"t": i / 200, "value": i} for i in range(200)]
    obj = domain.add_object(
        project, page, {"type": "shape", "keyframes": {"tracks": {"x": many}}}
    )
    assert len(obj["properties"]["keyframes"]["tracks"]["x"]) == 64
