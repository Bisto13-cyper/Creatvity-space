"""Object/page domain logic shared by agent-facing front doors.

The validation rules here mirror the frontend's Code Studio mutation
validation (``src/core/code.ts``): same object types, same caps, same color
and image-src rules, same clamps. An agent writing through MCP therefore
cannot produce a project the app would repair or reject on import, and the
error messages tell it exactly how to fix its call.

Everything operates on plain project dicts (the versioned JSON format) and
mutates them in place; persistence is ``app.store``'s job. Nothing here
executes project or plugin code — ``code`` properties are inert data that
only ever run inside the app's sandboxed iframe, at the user's request.
"""

from __future__ import annotations

import math
import re
from typing import Any

from .store import PROJECT_FORMAT, PROJECT_FORMAT_VERSION, StudioError, now, page_paths, uid

# Object types an agent may create. `plugin` is deliberately absent: plugin
# identity is host-stamped by the app when a plugin creates its own card, so
# agents preserve existing plugin objects but never mint new ones.
CREATABLE_TYPES = ("text", "shape", "note", "image", "container", "drawing")
ALL_TYPES = CREATABLE_TYPES + ("plugin",)

MAX_PAGE_DEPTH = 8
MAX_TEXT_LENGTH = 5_000
MAX_NAME_LENGTH = 200
MAX_LABEL_LENGTH = 500
MAX_CODE_LENGTH = 50_000
MAX_POINTS = 2_000
MAX_BATCH_OBJECTS = 100
MAX_BATCH_CONNECTIONS = 200

ANIMATION_PRESETS = ("fade-in", "slide-in", "pop", "pulse", "float", "spin", "draw-on")
EASINGS = ("linear", "ease", "ease-in", "ease-out", "ease-in-out", "bounce")
CODE_TRIGGERS = ("manual", "click", "present-step")

# Same defaults as the frontend (src/core/project.ts createObject).
_TYPE_DEFAULTS: dict[str, dict[str, Any]] = {
    "text": {
        "size": {"width": 260, "height": 64},
        "properties": {"text": "Text", "fontSize": 24, "color": "#f4f4f8"},
    },
    "shape": {
        "size": {"width": 200, "height": 120},
        "properties": {
            "text": "Block",
            "shape": "rect",
            "fill": "#4f6df5",
            "color": "#ffffff",
            "fontSize": 18,
        },
    },
    "note": {
        "size": {"width": 220, "height": 150},
        "properties": {"text": "## Note", "fill": "#f7d774", "color": "#3a2f10", "fontSize": 16},
    },
    "image": {"size": {"width": 300, "height": 200}, "properties": {"src": "", "text": ""}},
    "container": {
        "size": {"width": 420, "height": 300},
        "properties": {
            "text": "Container",
            "fill": "rgba(124, 92, 255, 0.08)",
            "color": "#c9bcff",
            "fontSize": 16,
        },
    },
    "drawing": {
        "size": {"width": 200, "height": 120},
        "properties": {"points": [], "stroke": "#ffb020", "strokeWidth": 3},
    },
}

# Spec keys accepted by build_object / apply_object_patch. Agents may use
# snake_case (font_size) or the format's camelCase (fontSize); both map to
# the canonical key. Anything else is rejected with the valid list, so a
# typo fails loudly instead of being silently dropped.
_SPEC_ALIASES = {
    "font_size": "fontSize",
    "stroke_width": "strokeWidth",
    "code_trigger": "codeTrigger",
    "linked_page_id": "linkedPageId",
}
_SPEC_KEYS = {
    "text", "x", "y", "width", "height", "position", "size", "fill", "color",
    "fontSize", "shape", "src", "stroke", "strokeWidth", "points", "visible",
    "locked", "animation", "code", "codeTrigger", "linkedPageId",
}

_COLOR_RE = re.compile(
    r"^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.,\s%]+\)|hsla?\(\s*[\d.,\s%deg]+\)|[a-z]+)$",
    re.IGNORECASE,
)


class ValidationError(StudioError):
    """The agent's input was invalid; the message says how to fix it."""

    def __init__(self, message: str) -> None:
        super().__init__(message, status_code=422)


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def _finite(value: Any, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f'"{field}" must be a finite number, got {value!r}.')
    if not math.isfinite(value):
        raise ValidationError(f'"{field}" must be a finite number, got {value!r}.')
    return float(value)


def _validate_color(value: Any, field: str) -> str:
    if not isinstance(value, str) or len(value) > 64 or not _COLOR_RE.match(value.strip()):
        raise ValidationError(f'"{field}" must be a CSS color like "#4f6df5" or "tomato".')
    return value.strip()


def _validate_text(value: Any, field: str = "text", limit: int = MAX_TEXT_LENGTH) -> str:
    if not isinstance(value, str):
        raise ValidationError(f'"{field}" must be a string.')
    if len(value) > limit:
        raise ValidationError(f'"{field}" is too long ({len(value)} chars; max {limit}).')
    return value


def validate_name(value: Any, field: str = "name") -> str:
    name = _validate_text(value, field, MAX_NAME_LENGTH).strip()
    if not name:
        raise ValidationError(f'"{field}" must not be empty.')
    return name


def _validate_src(value: Any) -> str:
    if not isinstance(value, str):
        raise ValidationError('"src" must be a string URL.')
    src = value.strip()
    if len(src) > 2048:
        raise ValidationError('"src" URL is too long (max 2048 chars).')
    if re.search(r"[\x00-\x20]", src):
        raise ValidationError('"src" must not contain spaces or controls.')
    scheme_match = re.match(r"^([a-z][a-z0-9+.-]*):", src, re.IGNORECASE)
    scheme = scheme_match.group(1).lower() if scheme_match else None
    if scheme and scheme not in ("http", "https", "data"):
        raise ValidationError(
            f'"src" scheme "{scheme}:" is not allowed (use http/https or a relative path).'
        )
    if scheme == "data" and not re.match(r"^data:image/", src, re.IGNORECASE):
        raise ValidationError('Only data:image/ URLs are allowed for "src".')
    return src


def _validate_points(value: Any) -> list[dict[str, float]]:
    if not isinstance(value, list):
        raise ValidationError('"points" must be an array of {x, y}.')
    if len(value) > MAX_POINTS:
        raise ValidationError(f'"points" has too many points (max {MAX_POINTS}).')
    points = []
    for i, pt in enumerate(value):
        if not isinstance(pt, dict):
            raise ValidationError(f"points[{i}] must be an {{x, y}} object.")
        points.append(
            {
                "x": _clamp(_finite(pt.get("x"), f"points[{i}].x"), -10_000, 10_000),
                "y": _clamp(_finite(pt.get("y"), f"points[{i}].y"), -10_000, 10_000),
            }
        )
    return points


def _validate_animation(value: Any) -> dict[str, Any] | None:
    """A preset name, a full animation object, or None to clear."""
    if value is None:
        return None
    if isinstance(value, str):
        if value not in ANIMATION_PRESETS:
            raise ValidationError(
                f'Unknown animation preset "{value}". Valid presets: '
                + ", ".join(ANIMATION_PRESETS)
                + "."
            )
        return {
            "preset": value,
            "delayMs": 0,
            "durationMs": 700,
            "easing": "ease-out",
            "repeat": "infinite" if value in ("pulse", "float", "spin") else 1,
        }
    if not isinstance(value, dict):
        raise ValidationError('"animation" must be a preset name or an animation object.')
    preset = value.get("preset")
    if preset not in ANIMATION_PRESETS:
        raise ValidationError(
            f'"animation.preset" must be one of: {", ".join(ANIMATION_PRESETS)}.'
        )
    easing = value.get("easing", "ease-out")
    if easing not in EASINGS:
        raise ValidationError(f'"animation.easing" must be one of: {", ".join(EASINGS)}.')
    repeat = value.get("repeat", 1)
    if repeat != "infinite":
        if isinstance(repeat, bool) or not isinstance(repeat, (int, float)) or repeat < 1:
            raise ValidationError('"animation.repeat" must be a positive integer or "infinite".')
        repeat = int(repeat)
    animation: dict[str, Any] = {
        "preset": preset,
        "delayMs": _clamp(_finite(value.get("delayMs", 0), "animation.delayMs"), 0, 60_000),
        "durationMs": _clamp(_finite(value.get("durationMs", 700), "animation.durationMs"), 50, 60_000),
        "easing": easing,
        "repeat": repeat,
    }
    direction = value.get("direction")
    if direction is not None:
        if direction not in ("left", "right", "up", "down"):
            raise ValidationError('"animation.direction" must be left, right, up, or down.')
        animation["direction"] = direction
    return animation


def normalize_spec(raw: Any, *, context: str = "object") -> dict[str, Any]:
    """Validate spec keys and canonicalize aliases. Values checked later."""
    if not isinstance(raw, dict):
        raise ValidationError(f"Expected a {context} spec object, got {type(raw).__name__}.")
    spec: dict[str, Any] = {}
    for key, value in raw.items():
        canonical = _SPEC_ALIASES.get(key, key)
        if canonical not in _SPEC_KEYS:
            raise ValidationError(
                f'Unknown property "{key}" in {context} spec. Valid properties: '
                + ", ".join(sorted(_SPEC_KEYS))
                + ". (id and type cannot be set this way.)"
            )
        if value is not None:
            spec[canonical] = value
    return spec


def _spec_position_size(
    spec: dict[str, Any], obj_type: str, current: dict[str, Any] | None
) -> tuple[dict[str, float] | None, dict[str, float] | None]:
    position = None
    pos_raw = spec.get("position") if isinstance(spec.get("position"), dict) else {}
    if "x" in spec or "y" in spec or pos_raw:
        base = (current or {}).get("position") or {}
        position = {
            "x": _clamp(_finite(spec.get("x", pos_raw.get("x", base.get("x", 120))), "x"), -100_000, 100_000),
            "y": _clamp(_finite(spec.get("y", pos_raw.get("y", base.get("y", 120))), "y"), -100_000, 100_000),
        }
    size = None
    size_raw = spec.get("size") if isinstance(spec.get("size"), dict) else {}
    if "width" in spec or "height" in spec or size_raw:
        base = (current or {}).get("size") or _TYPE_DEFAULTS.get(obj_type, {}).get("size", {})
        minimum = 8 if obj_type == "drawing" else 24
        size = {
            "width": _clamp(
                _finite(spec.get("width", size_raw.get("width", base.get("width", 200))), "width"),
                minimum, 10_000,
            ),
            "height": _clamp(
                _finite(spec.get("height", size_raw.get("height", base.get("height", 120))), "height"),
                minimum, 10_000,
            ),
        }
    return position, size


def _spec_properties(spec: dict[str, Any]) -> dict[str, Any]:
    """Validated property patch from a normalized spec (may include clears)."""
    props: dict[str, Any] = {}
    if "text" in spec:
        props["text"] = _validate_text(spec["text"])
    for field in ("fill", "color", "stroke"):
        if field in spec:
            props[field] = _validate_color(spec[field], field)
    if "fontSize" in spec:
        props["fontSize"] = _clamp(_finite(spec["fontSize"], "fontSize"), 6, 200)
    if "strokeWidth" in spec:
        props["strokeWidth"] = _clamp(_finite(spec["strokeWidth"], "strokeWidth"), 0.5, 40)
    if "shape" in spec:
        if spec["shape"] not in ("rect", "circle"):
            raise ValidationError('"shape" must be "rect" or "circle".')
        props["shape"] = spec["shape"]
    if "src" in spec:
        props["src"] = _validate_src(spec["src"])
    if "points" in spec:
        props["points"] = _validate_points(spec["points"])
    if "animation" in spec:
        props["animation"] = _validate_animation(spec["animation"])  # None = clear
    if "code" in spec:
        code = _validate_text(spec["code"], "code", MAX_CODE_LENGTH)
        props["code"] = code if code.strip() else None  # empty clears
    if "codeTrigger" in spec:
        if spec["codeTrigger"] not in CODE_TRIGGERS:
            raise ValidationError(
                f'"codeTrigger" must be one of: {", ".join(CODE_TRIGGERS)}.'
            )
        props["codeTrigger"] = spec["codeTrigger"]
    if "linkedPageId" in spec:
        target = spec["linkedPageId"]
        if not isinstance(target, str) or not target:
            raise ValidationError('"linkedPageId" must be a page id string (or use clear to unlink).')
        props["linkedPageId"] = target
    return props


def _spec_flags(spec: dict[str, Any]) -> dict[str, bool]:
    flags: dict[str, bool] = {}
    for field in ("visible", "locked"):
        if field in spec:
            if not isinstance(spec[field], bool):
                raise ValidationError(f'"{field}" must be true or false.')
            flags[field] = spec[field]
    return flags


# --- Lookup helpers ---------------------------------------------------------


def pages_of(project: dict[str, Any]) -> list[dict[str, Any]]:
    return [p for p in project.get("pages", []) if isinstance(p, dict)]


def find_page(project: dict[str, Any], page_id: str) -> dict[str, Any]:
    for page in pages_of(project):
        if page.get("id") == page_id:
            return page
    known = ", ".join(f"{p.get('id')} ({p.get('name')})" for p in pages_of(project))
    raise ValidationError(f'Page "{page_id}" not found in this project. Pages: {known}.')


def find_object(
    project: dict[str, Any], object_id: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """(page, object) for an object id anywhere in the project."""
    for page in pages_of(project):
        for obj in page.get("objects", []) or []:
            if isinstance(obj, dict) and obj.get("id") == object_id:
                return page, obj
    raise ValidationError(
        f'Object "{object_id}" not found in this project. '
        "Use list_objects to see current ids."
    )


def page_depth(project: dict[str, Any], page: dict[str, Any]) -> int:
    """Depth in the page tree (top level = 1), cycle-safe."""
    by_id = {p.get("id"): p for p in pages_of(project)}
    depth, seen, cur = 0, set(), page
    while cur is not None and cur.get("id") not in seen:
        seen.add(cur.get("id"))
        depth += 1
        parent_id = cur.get("parentPageId")
        cur = by_id.get(parent_id) if isinstance(parent_id, str) else None
    return depth


def ancestor_ids(project: dict[str, Any], page: dict[str, Any]) -> set[str]:
    by_id = {p.get("id"): p for p in pages_of(project)}
    result: set[str] = set()
    parent_id = page.get("parentPageId")
    while isinstance(parent_id, str) and parent_id in by_id and parent_id not in result:
        result.add(parent_id)
        parent_id = by_id[parent_id].get("parentPageId")
    return result


def _validate_portal(
    project: dict[str, Any], page: dict[str, Any], obj_type: str, target_id: str
) -> None:
    if obj_type != "container":
        raise ValidationError(
            '"linkedPageId" (portal) is only allowed on container objects; '
            f'this object is type "{obj_type}".'
        )
    target = find_page(project, target_id)  # raises with the page list
    if target.get("id") == page.get("id"):
        raise ValidationError("A portal cannot link to its own page (navigation loop).")
    if target.get("id") in ancestor_ids(project, page):
        raise ValidationError(
            "A portal cannot link to an ancestor page (navigation loop). "
            "Link to a descendant, sibling, or unrelated page instead."
        )


def _is_locked(page: dict[str, Any], obj: dict[str, Any]) -> bool:
    if obj.get("locked"):
        return True
    group_id = obj.get("groupId")
    if group_id:
        for group in page.get("groups", []) or []:
            if isinstance(group, dict) and group.get("id") == group_id and group.get("locked"):
                return True
    return False


# --- Object create / update / delete ---------------------------------------


def build_object(
    project: dict[str, Any], page: dict[str, Any], raw_spec: Any, *, context: str = "object"
) -> dict[str, Any]:
    """Validate a create spec and build the object (not yet added to page)."""
    if not isinstance(raw_spec, dict):
        raise ValidationError(f"Expected a {context} spec object, got {type(raw_spec).__name__}.")
    obj_type = raw_spec.get("type")
    if obj_type == "plugin":
        raise ValidationError(
            'Agents cannot create "plugin" objects: plugin identity is host-stamped '
            "by the app. Preserve existing plugin objects; create text/shape/note/"
            "image/container/drawing instead."
        )
    if obj_type not in CREATABLE_TYPES:
        raise ValidationError(
            f'Unknown object type {obj_type!r}. Valid types: {", ".join(CREATABLE_TYPES)}.'
        )
    spec = normalize_spec(
        {k: v for k, v in raw_spec.items() if k != "type"}, context=context
    )
    defaults = _TYPE_DEFAULTS[obj_type]
    position, size = _spec_position_size(spec, obj_type, None)
    properties = dict(defaults["properties"])
    for key, value in _spec_properties(spec).items():
        if value is None:
            properties.pop(key, None)
        else:
            properties[key] = value
    if "linkedPageId" in properties:
        _validate_portal(project, page, obj_type, properties["linkedPageId"])
    obj: dict[str, Any] = {
        "id": uid(obj_type),
        "type": obj_type,
        "position": position or {"x": 120, "y": 120},
        "size": size or dict(defaults["size"]),
        "properties": properties,
        "children": [],
        "connections": [],
    }
    obj.update(_spec_flags(spec))
    return obj


def add_object(
    project: dict[str, Any], page: dict[str, Any], raw_spec: Any, *, context: str = "object"
) -> dict[str, Any]:
    obj = build_object(project, page, raw_spec, context=context)
    page.setdefault("objects", []).append(obj)
    return obj


def apply_object_patch(
    project: dict[str, Any],
    page: dict[str, Any],
    obj: dict[str, Any],
    raw_spec: Any,
    *,
    clear: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Apply a validated patch to an existing object in place.

    ``clear`` names properties to remove (animation/code/linkedPageId).
    Locked objects refuse everything except unlocking (locked=false),
    mirroring the app.
    """
    spec = normalize_spec(raw_spec, context="update")
    flags = _spec_flags(spec)
    if _is_locked(page, obj) and flags.get("locked") is not False:
        raise ValidationError(
            f'Object "{obj.get("id")}" is locked. Unlock it first '
            "(update_object with locked=false) or leave it alone."
        )
    position, size = _spec_position_size(spec, str(obj.get("type")), obj)
    properties = _spec_properties(spec)
    if "linkedPageId" in properties:
        _validate_portal(project, page, str(obj.get("type")), properties["linkedPageId"])
    if position is not None:
        obj["position"] = position
    if size is not None:
        obj["size"] = size
    props = obj.setdefault("properties", {})
    for key, value in properties.items():
        if value is None:
            props.pop(key, None)
        else:
            props[key] = value
    for key in clear:
        props.pop(key, None)
    obj.update(flags)
    return obj


def delete_object(project: dict[str, Any], page: dict[str, Any], obj: dict[str, Any]) -> None:
    """Remove an object plus every reference to it (connections/steps)."""
    if _is_locked(page, obj):
        raise ValidationError(
            f'Object "{obj.get("id")}" is locked and cannot be deleted. '
            "Unlock it first if the user really wants it gone."
        )
    object_id = obj.get("id")
    page["objects"] = [o for o in page.get("objects", []) if o.get("id") != object_id]
    removed_conn_ids = {
        c.get("id")
        for c in page.get("connections", []) or []
        if isinstance(c, dict) and object_id in (c.get("fromId"), c.get("toId"))
    }
    page["connections"] = [
        c for c in page.get("connections", []) or [] if c.get("id") not in removed_conn_ids
    ]
    for other in page["objects"]:
        if isinstance(other, dict):
            if other.get("connections"):
                other["connections"] = [
                    cid for cid in other["connections"] if cid not in removed_conn_ids
                ]
            if other.get("children"):
                other["children"] = [cid for cid in other["children"] if cid != object_id]
    for step in page.get("steps", []) or []:
        if isinstance(step, dict) and step.get("objectIds"):
            step["objectIds"] = [oid for oid in step["objectIds"] if oid != object_id]


# --- Connections ------------------------------------------------------------


def add_connection(
    page: dict[str, Any], from_id: str, to_id: str, label: Any = None
) -> dict[str, Any]:
    objects = {o.get("id"): o for o in page.get("objects", []) or [] if isinstance(o, dict)}
    for endpoint, field in ((from_id, "from_id"), (to_id, "to_id")):
        if endpoint not in objects:
            raise ValidationError(
                f'Connection {field} "{endpoint}" is not an object on page '
                f'"{page.get("name")}" ({page.get("id")}). Connections join objects '
                "on the same page; use list_objects to check ids."
            )
    if from_id == to_id:
        raise ValidationError("A connection cannot join an object to itself.")
    for conn in page.get("connections", []) or []:
        if isinstance(conn, dict) and {conn.get("fromId"), conn.get("toId")} == {from_id, to_id}:
            raise ValidationError(
                f'Objects "{from_id}" and "{to_id}" are already connected '
                f'(connection {conn.get("id")}).'
            )
    connection: dict[str, Any] = {"id": uid("conn"), "fromId": from_id, "toId": to_id}
    if label is not None:
        connection["label"] = _validate_text(label, "label", MAX_LABEL_LENGTH)
    page.setdefault("connections", []).append(connection)
    for endpoint in (from_id, to_id):
        mirror = objects[endpoint].setdefault("connections", [])
        if connection["id"] not in mirror:
            mirror.append(connection["id"])
    return connection


def delete_connection(page: dict[str, Any], connection_id: str) -> dict[str, Any]:
    connections = page.get("connections", []) or []
    target = next(
        (c for c in connections if isinstance(c, dict) and c.get("id") == connection_id), None
    )
    if target is None:
        raise ValidationError(
            f'Connection "{connection_id}" not found on page "{page.get("name")}". '
            "Use list_connections to see current ids."
        )
    page["connections"] = [c for c in connections if c.get("id") != connection_id]
    for obj in page.get("objects", []) or []:
        if isinstance(obj, dict) and obj.get("connections"):
            obj["connections"] = [cid for cid in obj["connections"] if cid != connection_id]
    return target


# --- Batch / diagram --------------------------------------------------------


def add_objects_batch(
    project: dict[str, Any], page: dict[str, Any], raw_specs: Any
) -> list[dict[str, Any]]:
    """Validate every spec first, then add all — never a partial batch."""
    if not isinstance(raw_specs, list) or not raw_specs:
        raise ValidationError('"objects" must be a non-empty array of object specs.')
    if len(raw_specs) > MAX_BATCH_OBJECTS:
        raise ValidationError(
            f"Batch too large ({len(raw_specs)} objects; max {MAX_BATCH_OBJECTS} per call). "
            "Split it into multiple calls."
        )
    built: list[dict[str, Any]] = []
    errors: list[str] = []
    for i, raw in enumerate(raw_specs):
        try:
            built.append(build_object(project, page, raw, context=f"objects[{i}]"))
        except ValidationError as err:
            errors.append(f"objects[{i}]: {err}")
    if errors:
        raise ValidationError(
            "Batch rejected, nothing was created. Fix these specs and retry:\n"
            + "\n".join(errors)
        )
    page.setdefault("objects", []).extend(built)
    return built


def add_diagram(
    project: dict[str, Any],
    page: dict[str, Any],
    raw_objects: Any,
    raw_connections: Any = None,
) -> dict[str, Any]:
    """Create objects + connections atomically, mapping temp ids to real ids.

    Each object spec may carry ``temp_id``; connections reference endpoints
    by ``from_temp_id``/``to_temp_id`` (new objects) or ``from_id``/``to_id``
    (existing objects on the page). Everything is validated before anything
    is added, so a bad spec leaves the page untouched.
    """
    if not isinstance(raw_objects, list) or not raw_objects:
        raise ValidationError('"objects" must be a non-empty array of object specs.')
    if len(raw_objects) > MAX_BATCH_OBJECTS:
        raise ValidationError(
            f"Diagram too large ({len(raw_objects)} objects; max {MAX_BATCH_OBJECTS} per call)."
        )
    raw_connections = raw_connections or []
    if not isinstance(raw_connections, list):
        raise ValidationError('"connections" must be an array.')
    if len(raw_connections) > MAX_BATCH_CONNECTIONS:
        raise ValidationError(
            f"Too many connections ({len(raw_connections)}; max {MAX_BATCH_CONNECTIONS} per call)."
        )

    errors: list[str] = []
    built: list[dict[str, Any]] = []
    temp_ids: dict[str, str] = {}  # temp_id -> real id
    for i, raw in enumerate(raw_objects):
        if not isinstance(raw, dict):
            errors.append(f"objects[{i}]: expected a spec object.")
            continue
        temp_id = raw.get("temp_id", raw.get("tempId"))
        spec = {k: v for k, v in raw.items() if k not in ("temp_id", "tempId")}
        try:
            obj = build_object(project, page, spec, context=f"objects[{i}]")
        except ValidationError as err:
            errors.append(f"objects[{i}]: {err}")
            continue
        if temp_id is not None:
            if not isinstance(temp_id, str) or not temp_id:
                errors.append(f"objects[{i}]: temp_id must be a non-empty string.")
                continue
            if temp_id in temp_ids:
                errors.append(f'objects[{i}]: duplicate temp_id "{temp_id}".')
                continue
            temp_ids[temp_id] = obj["id"]
        built.append(obj)

    existing_ids = {
        o.get("id") for o in page.get("objects", []) or [] if isinstance(o, dict)
    }
    planned: list[tuple[str, str, Any]] = []
    seen_pairs = {
        frozenset((c.get("fromId"), c.get("toId")))
        for c in page.get("connections", []) or []
        if isinstance(c, dict)
    }
    for i, raw in enumerate(raw_connections):
        if not isinstance(raw, dict):
            errors.append(f"connections[{i}]: expected an object.")
            continue
        endpoints: list[str] = []
        ok = True
        for side in ("from", "to"):
            temp_ref = raw.get(f"{side}_temp_id", raw.get(f"{side}TempId"))
            real_ref = raw.get(f"{side}_id", raw.get(f"{side}Id"))
            if temp_ref is not None and real_ref is not None:
                errors.append(
                    f"connections[{i}]: give only one of {side}_temp_id / {side}_id."
                )
                ok = False
            elif temp_ref is not None:
                if temp_ref not in temp_ids:
                    errors.append(
                        f'connections[{i}]: {side}_temp_id "{temp_ref}" does not match '
                        "any object's temp_id in this diagram."
                    )
                    ok = False
                else:
                    endpoints.append(temp_ids[temp_ref])
            elif real_ref is not None:
                if real_ref not in existing_ids:
                    errors.append(
                        f'connections[{i}]: {side}_id "{real_ref}" is not an existing '
                        "object on this page."
                    )
                    ok = False
                else:
                    endpoints.append(real_ref)
            else:
                errors.append(f"connections[{i}]: missing {side}_temp_id or {side}_id.")
                ok = False
        if not ok or len(endpoints) != 2:
            continue
        if endpoints[0] == endpoints[1]:
            errors.append(f"connections[{i}]: cannot connect an object to itself.")
            continue
        pair = frozenset(endpoints)
        if pair in seen_pairs:
            errors.append(f"connections[{i}]: those objects are already connected.")
            continue
        seen_pairs.add(pair)
        label = raw.get("label")
        if label is not None:
            try:
                label = _validate_text(label, "label", MAX_LABEL_LENGTH)
            except ValidationError as err:
                errors.append(f"connections[{i}]: {err}")
                continue
        planned.append((endpoints[0], endpoints[1], label))

    if errors:
        raise ValidationError(
            "Diagram rejected, nothing was created. Fix these and retry:\n"
            + "\n".join(errors)
        )

    page.setdefault("objects", []).extend(built)
    connections = [add_connection(page, f, t, label) for f, t, label in planned]
    return {"objects": built, "connections": connections, "tempIdMap": temp_ids}


# --- Pages ------------------------------------------------------------------


def create_page(
    project: dict[str, Any], name: Any, parent_page_id: str | None = None
) -> dict[str, Any]:
    page: dict[str, Any] = {
        "id": uid("page"),
        "name": validate_name(name, "page name"),
        "objects": [],
        "connections": [],
        "groups": [],
        "steps": [],
    }
    if parent_page_id:
        parent = find_page(project, parent_page_id)
        if page_depth(project, parent) >= MAX_PAGE_DEPTH:
            raise ValidationError(
                f'Cannot nest inside "{parent.get("name")}": maximum page depth '
                f"is {MAX_PAGE_DEPTH}."
            )
        page["parentPageId"] = parent_page_id
    project.setdefault("pages", []).append(page)
    return page


def delete_page(project: dict[str, Any], page: dict[str, Any]) -> dict[str, Any]:
    """Delete a page without destroying its subtree.

    Nested pages are reparented to the deleted page's parent and portals
    pointing at it are unlinked — same contract as the app's UI.
    """
    pages = pages_of(project)
    if len(pages) <= 1:
        raise ValidationError("Cannot delete the project's only page.")
    parent_id = page.get("parentPageId")
    reparented = []
    for other in pages:
        if other.get("parentPageId") == page.get("id"):
            if parent_id:
                other["parentPageId"] = parent_id
            else:
                other.pop("parentPageId", None)
            reparented.append(other.get("id"))
    unlinked = 0
    for other in pages:
        for obj in other.get("objects", []) or []:
            props = obj.get("properties") if isinstance(obj, dict) else None
            if isinstance(props, dict) and props.get("linkedPageId") == page.get("id"):
                props.pop("linkedPageId", None)
                unlinked += 1
    project["pages"] = [p for p in project.get("pages", []) if p.get("id") != page.get("id")]
    if project.get("activePageId") == page.get("id"):
        remaining = pages_of(project)
        project["activePageId"] = remaining[0].get("id") if remaining else None
    return {"reparentedPageIds": reparented, "unlinkedPortals": unlinked}


# --- Project construction / views ------------------------------------------


def new_project(name: Any, template: str = "blank") -> dict[str, Any]:
    if template not in ("blank", "starter"):
        raise ValidationError(
            f'Unknown template "{template}". Valid templates: "blank", "starter".'
        )
    page: dict[str, Any] = {
        "id": uid("page"),
        "name": "Page 1",
        "objects": [],
        "connections": [],
        "groups": [],
        "steps": [],
    }
    project: dict[str, Any] = {
        "format": PROJECT_FORMAT,
        "version": PROJECT_FORMAT_VERSION,
        "id": uid("project"),
        "name": validate_name(name, "project name"),
        "createdAt": now(),
        "updatedAt": now(),
        "pages": [page],
        "activePageId": page["id"],
    }
    if template == "starter":
        title = add_object(
            project, page,
            {"type": "text", "text": project["name"], "x": 60, "y": 40, "fontSize": 32},
        )
        steps = [
            add_object(
                project, page,
                {
                    "type": "shape", "text": label, "x": 60 + i * 300, "y": 180,
                    "width": 220, "height": 120, "fill": fill,
                },
            )
            for i, (label, fill) in enumerate(
                [("Start", "#4f6df5"), ("Middle", "#7c5cff"), ("Result", "#0ea47a")]
            )
        ]
        note = add_object(
            project, page,
            {
                "type": "note", "x": 60, "y": 380, "width": 320, "height": 140,
                "text": "## Notes\n\nEdit me, or ask your agent to build on this.",
            },
        )
        add_connection(page, steps[0]["id"], steps[1]["id"], "then")
        add_connection(page, steps[1]["id"], steps[2]["id"], "then")
        page["steps"] = [
            {"id": uid("step"), "title": "Overview", "objectIds": [title["id"]]},
            {
                "id": uid("step"),
                "title": "The flow",
                "objectIds": [s["id"] for s in steps] + [note["id"]],
            },
        ]
    return project


def page_summaries(project: dict[str, Any]) -> list[dict[str, Any]]:
    """Pages in depth-first order with breadcrumb paths (reading order)."""
    pages = pages_of(project)
    paths = page_paths(pages)
    by_parent: dict[str | None, list[dict[str, Any]]] = {}
    for page in pages:
        parent = page.get("parentPageId")
        by_parent.setdefault(parent if isinstance(parent, str) else None, []).append(page)
    ordered: list[dict[str, Any]] = []
    seen: set[str] = set()

    def walk(parent_id: str | None, depth: int) -> None:
        for page in by_parent.get(parent_id, []):
            if page.get("id") in seen:
                continue
            seen.add(page.get("id"))
            ordered.append(
                {
                    "id": page.get("id"),
                    "name": page.get("name"),
                    "parentPageId": page.get("parentPageId"),
                    "path": paths.get(page.get("id"), page.get("name")),
                    "depth": depth,
                    "objectCount": len(page.get("objects", []) or []),
                    "connectionCount": len(page.get("connections", []) or []),
                    "stepCount": len(page.get("steps", []) or []),
                }
            )
            walk(page.get("id"), depth + 1)

    walk(None, 1)
    for page in pages:  # cycle/dangling leftovers stay visible, never lost
        if page.get("id") not in seen:
            seen.add(page.get("id"))
            ordered.append(
                {
                    "id": page.get("id"),
                    "name": page.get("name"),
                    "parentPageId": page.get("parentPageId"),
                    "path": paths.get(page.get("id"), page.get("name")),
                    "depth": 1,
                    "objectCount": len(page.get("objects", []) or []),
                    "connectionCount": len(page.get("connections", []) or []),
                    "stepCount": len(page.get("steps", []) or []),
                }
            )
    return ordered


def object_view(
    project: dict[str, Any], page: dict[str, Any], obj: dict[str, Any], *, full: bool = False
) -> dict[str, Any]:
    """Agent-facing object view.

    The summary form replaces script source with ``hasCode`` and drops
    drawing point clouds, so listing a big page stays cheap; ``full=True``
    returns the object exactly as stored (plus page context).
    """
    paths = page_paths(pages_of(project))
    view = dict(obj)
    view["pageId"] = page.get("id")
    view["pageName"] = page.get("name")
    view["pagePath"] = paths.get(page.get("id"), page.get("name"))
    if not full:
        props = dict(obj.get("properties") or {})
        if "code" in props:
            props["hasCode"] = bool(str(props.pop("code")).strip())
        if isinstance(props.get("points"), list) and len(props["points"]) > 20:
            props["pointCount"] = len(props.pop("points"))
        view["properties"] = props
    return view


def project_summary(project: dict[str, Any]) -> dict[str, Any]:
    pages = page_summaries(project)
    return {
        "id": project.get("id"),
        "name": project.get("name"),
        "format": project.get("format"),
        "version": project.get("version"),
        "createdAt": project.get("createdAt"),
        "updatedAt": project.get("updatedAt"),
        "activePageId": project.get("activePageId"),
        "hasProjectCode": bool(str(project.get("code") or "").strip()),
        "pageCount": len(pages),
        "objectCount": sum(p["objectCount"] for p in pages),
        "connectionCount": sum(p["connectionCount"] for p in pages),
        "pages": pages,
    }
