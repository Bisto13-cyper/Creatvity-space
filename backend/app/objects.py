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
CREATABLE_TYPES = ("text", "shape", "note", "image", "container", "drawing", "structure", "chart", "slider", "equation")
ALL_TYPES = CREATABLE_TYPES + ("plugin",)

MAX_PAGE_DEPTH = 8
MAX_TEXT_LENGTH = 5_000
MAX_NAME_LENGTH = 200
MAX_LABEL_LENGTH = 500
MAX_CODE_LENGTH = 50_000
MAX_POINTS = 2_000
MAX_BATCH_OBJECTS = 100
MAX_BATCH_CONNECTIONS = 200
MAX_STEPS_PER_PAGE = 100
MAX_STEP_OBJECTS = 500
MAX_STEP_NOTE_LENGTH = 5_000
MAX_GROUPS_PER_PAGE = 100
MAX_BATCH_STEPS = 50
MAX_BATCH_GROUPS = 50
# Page features (mirror src/core/pageFeatures.ts): designed backgrounds,
# sidebar page groups (folders), document (Markdown note) pages.
MAX_MARKDOWN_LENGTH = 200_000
MAX_PAGE_GROUPS = 100
PAGE_KINDS = ("canvas", "document")
BACKGROUND_PATTERNS = ("dots", "grid", "lines", "vertical-lines", "none")
DEFAULT_BACKGROUND_COLOR = "#10121d"

ANIMATION_PRESETS = ("fade-in", "slide-in", "pop", "pulse", "float", "spin", "draw-on")
EASINGS = ("linear", "ease", "ease-in", "ease-out", "ease-in-out", "bounce")
# Keyframe timeline tracks -> (min, max) value clamps; mirror
# KEYFRAME_TRACKS in src/core/animation.ts.
KEYFRAME_TRACK_RANGES = {
    "opacity": (0.0, 1.0),
    "x": (-5_000.0, 5_000.0),
    "y": (-5_000.0, 5_000.0),
    "scale": (0.0, 10.0),
    "rotation": (-3_600.0, 3_600.0),
}
MAX_KEYFRAMES_PER_TRACK = 64
MAX_KEYFRAMES_TOTAL = 160
CODE_TRIGGERS = ("manual", "click", "present-step")
# Event-triggered animations (properties.triggers); mirror core/triggers.ts.
TRIGGER_EVENTS = ("click", "hover", "step-enter", "after-delay")
MAX_TRIGGERS_PER_OBJECT = 8
MAX_TRIGGER_DELAY_MS = 60_000
# Structure Builder (properties.structure on type "structure"); mirror
# STRUCTURE_META + caps in src/core/structures.ts. kind ->
# (label, min items, max items, default size, variants or None).
STRUCTURE_KINDS: dict[str, tuple[str, int, int, dict[str, int], tuple[str, ...] | None]] = {
    "cycle": ("Cycle", 3, 10, {"width": 460, "height": 420}, None),
    "flow": ("Flow", 2, 8, {"width": 680, "height": 240}, ("arrow", "chevron")),
    "pyramid": ("Pyramid", 2, 8, {"width": 480, "height": 420}, ("pyramid", "inverted")),
    "radial": ("Radial Tree", 2, 8, {"width": 560, "height": 460}, None),
    "nested": ("Nested Layers", 2, 7, {"width": 500, "height": 400}, None),
    "comparison": ("Comparison", 2, 3, {"width": 620, "height": 420}, None),
    "toggles": ("Toggles", 1, 10, {"width": 520, "height": 380}, None),
    "timeline": ("Timeline", 2, 8, {"width": 700, "height": 300}, None),
    "funnel": ("Funnel", 2, 7, {"width": 460, "height": 440}, None),
    "matrix": ("Matrix 2×2", 4, 4, {"width": 540, "height": 460}, None),
    "kanban": ("Kanban", 2, 5, {"width": 640, "height": 420}, None),
    "venn": ("Venn", 2, 3, {"width": 540, "height": 400}, None),
    "staircase": ("Staircase", 2, 8, {"width": 640, "height": 400}, ("up", "down")),
}
STRUCTURE_PALETTE = (
    "#4f6df5", "#7c5cff", "#0ea47a", "#ffb020",
    "#ff6b7a", "#22b8cf", "#f06595", "#94d82d",
)
TOGGLE_CONTENT_TYPES = ("markdown", "page", "explanation", "workflow")
MAX_STRUCTURE_TITLE = 120
MAX_STRUCTURE_ITEM_LABEL = 80
MAX_STRUCTURE_ITEM_DESCRIPTION = 240
MAX_STRUCTURE_CHILDREN = 8
MAX_STRUCTURE_CHILD_LABEL = 80
MAX_TOGGLE_CONTENT = 4_000
MAX_TOGGLE_STEPS = 10
MAX_STRUCTURE_ICON = 8
# Quiz Mode (properties.quiz on any object type); mirror core/quiz.ts.
QUIZ_KINDS = ("flashcard", "choice", "fill-blank")
MAX_QUIZ_QUESTION = 500
MAX_QUIZ_ANSWER = 500
MAX_QUIZ_CHOICE = 200
MAX_QUIZ_CHOICES = 6
MAX_QUIZ_EXPLANATION = 2_000
MAX_QUIZ_HINT = 500
_QUIZ_KEYS = {"question", "kind", "choices", "answer", "explanation", "hint"}
# Live data (properties.chart / properties.slider); mirror core/liveData.ts.
CHART_KINDS = ("bar", "line", "pie")
MAX_CHART_ROWS = 50
MAX_CHART_TITLE = 120
MAX_CHART_LABEL = 80
MAX_EXPRESSION_LENGTH = 200
MAX_SLIDER_LABEL = 80
MAX_SLIDER_UNIT = 24
SLIDER_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,31}$")
EXPRESSION_FUNCTIONS = ("min", "max", "round", "floor", "ceil", "abs")
_CHART_KEYS = {"kind", "title", "rows", "xLabel", "yLabel", "showValues"}
_CHART_ROW_KEYS = {"label", "value", "valueExpr", "color"}
_SLIDER_KEYS = {"name", "label", "value", "min", "max", "step", "unit"}
# Math (properties.equation); mirror core/equation.ts.
MAX_EQUATION_STATES = 12
MAX_EQUATION_LATEX = 1000
EQUATION_ALIGNS = ("left", "center", "right")
MIN_EQUATION_FONT = 8
MAX_EQUATION_FONT = 96
_EQUATION_KEYS = {"states", "stateIndex", "display", "color", "fontSize", "align"}
DANGEROUS_LATEX_COMMANDS = (
    "href", "url", "includegraphics", "htmlClass", "htmlId", "htmlStyle",
    "htmlData", "class", "id", "style", "data", "include", "input",
    "write", "openout", "def", "gdef", "edef", "xdef", "let",
    "newcommand", "renewcommand", "providecommand", "expandafter",
    "catcode", "csname", "special", "raisebox",
)
_DANGEROUS_LATEX_RE = re.compile(
    r"\\(" + "|".join(DANGEROUS_LATEX_COMMANDS) + r")\b"
)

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
    "image": {
        "size": {"width": 300, "height": 200},
        "properties": {"src": "", "text": "", "alt": ""},
    },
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
    # Size is per-kind (STRUCTURE_KINDS); this is only a fallback.
    # properties.structure is required at create and text mirrors its title.
    "structure": {
        "size": {"width": 520, "height": 400},
        "properties": {"text": ""},
    },
    # properties.chart / properties.slider are required at create and
    # text mirrors the chart title / slider label.
    "chart": {
        "size": {"width": 460, "height": 320},
        "properties": {"text": "", "fontSize": 16, "color": "#f4f4f8",
                       "fill": "rgba(255, 255, 255, 0.04)"},
    },
    "slider": {
        "size": {"width": 340, "height": 110},
        "properties": {"text": "", "fontSize": 16, "color": "#f4f4f8",
                       "fill": "rgba(255, 255, 255, 0.04)"},
    },
    # properties.equation is required at create; text is the plain label.
    "equation": {
        "size": {"width": 520, "height": 160},
        "properties": {"text": "Equation", "fontSize": 28, "color": "#f4f4f8",
                       "fill": "rgba(255, 255, 255, 0.04)"},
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
    "text", "alt", "x", "y", "width", "height", "position", "size", "fill", "color",
    "fontSize", "shape", "src", "stroke", "strokeWidth", "points", "visible",
    "locked", "animation", "keyframes", "rotation", "triggers", "code", "codeTrigger",
    "linkedPageId", "structure", "quiz", "chart", "slider", "equation",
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


_ASSET_REF_RE = re.compile(r"^asset:asset-[0-9a-f]{16}$")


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
    if scheme == "asset":
        # Uploaded-image reference; ids are server-generated (list_assets).
        if not _ASSET_REF_RE.match(src):
            raise ValidationError(
                '"src" asset references must look like "asset:asset-<16 hex chars>" '
                "(see list_assets / upload_asset)."
            )
        return src
    if scheme and scheme not in ("http", "https", "data"):
        raise ValidationError(
            f'"src" scheme "{scheme}:" is not allowed (use http/https, an '
            "asset:<id> reference, or a relative path)."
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


def _validate_keyframes(value: Any) -> dict[str, Any] | None:
    """A keyframed timeline animation, or None to clear.

    Mirrors normalizeKeyframes in src/core/animation.ts, but strict where
    the frontend is forgiving on import: unknown tracks/easings and empty
    track sets are errors with fix-it messages, so an agent learns the
    shape instead of silently storing a no-op. ``t`` is normalized 0..1;
    x/y are world-unit offsets, scale a multiplier, rotation degrees
    added to the static ``rotation`` property. Keyframes override the
    preset ``animation`` when both are present.
    """
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValidationError(
            '"keyframes" must be an object {durationMs, delayMs?, repeat?, '
            "tracks: {opacity|x|y|scale|rotation: [{t, value, easing?}]}} "
            "or null to clear."
        )
    tracks_raw = value.get("tracks")
    if not isinstance(tracks_raw, dict) or not tracks_raw:
        raise ValidationError(
            '"keyframes.tracks" must name at least one track: '
            + ", ".join(KEYFRAME_TRACK_RANGES)
            + "."
        )
    tracks: dict[str, list[dict[str, Any]]] = {}
    total = 0
    for name, raw_track in tracks_raw.items():
        if name not in KEYFRAME_TRACK_RANGES:
            raise ValidationError(
                f'Unknown keyframe track "{name}". Valid tracks: '
                + ", ".join(KEYFRAME_TRACK_RANGES)
                + "."
            )
        if not isinstance(raw_track, list) or not raw_track:
            raise ValidationError(
                f'"keyframes.tracks.{name}" must be a non-empty list of '
                "{t, value, easing?} keyframes."
            )
        low, high = KEYFRAME_TRACK_RANGES[name]
        by_t: dict[float, dict[str, Any]] = {}
        for i, entry in enumerate(raw_track):
            if not isinstance(entry, dict):
                raise ValidationError(
                    f'"keyframes.tracks.{name}[{i}]" must be an object '
                    "{t: 0..1, value, easing?}."
                )
            t = round(_clamp(_finite(entry.get("t"), f"keyframes.tracks.{name}[{i}].t"), 0, 1), 4)
            kf: dict[str, Any] = {
                "t": t,
                "value": round(
                    _clamp(
                        _finite(entry.get("value"), f"keyframes.tracks.{name}[{i}].value"),
                        low,
                        high,
                    ),
                    4,
                ),
            }
            easing = entry.get("easing")
            if easing is not None:
                if easing not in EASINGS:
                    raise ValidationError(
                        f'"keyframes.tracks.{name}[{i}].easing" must be one of: '
                        + ", ".join(EASINGS)
                        + " (it shapes the segment starting at that keyframe)."
                    )
                kf["easing"] = easing
            by_t[t] = kf  # later entry wins at equal t, like the editor
        track = [by_t[t] for t in sorted(by_t)][:MAX_KEYFRAMES_PER_TRACK]
        if total + len(track) > MAX_KEYFRAMES_TOTAL:
            track = track[: MAX_KEYFRAMES_TOTAL - total]
        if track:
            tracks[name] = track
            total += len(track)
    if total == 0:
        raise ValidationError('"keyframes" needs at least one keyframe.')
    repeat = value.get("repeat", 1)
    if repeat != "infinite":
        if isinstance(repeat, bool) or not isinstance(repeat, (int, float)) or repeat < 1:
            raise ValidationError('"keyframes.repeat" must be a positive integer or "infinite".')
        repeat = min(99, int(repeat))
    keyframes: dict[str, Any] = {
        "durationMs": int(
            _clamp(_finite(value.get("durationMs", 1000), "keyframes.durationMs"), 50, 60_000)
        ),
        "tracks": tracks,
    }
    delay = int(_clamp(_finite(value.get("delayMs", 0), "keyframes.delayMs"), 0, 60_000))
    if delay > 0:
        keyframes["delayMs"] = delay
    if repeat != 1:
        keyframes["repeat"] = repeat
    return keyframes


def _validate_triggers(
    value: Any,
    *,
    valid_target_ids: set[str] | None = None,
    self_id: str | None = None,
    temp_ids: dict[str, str] | None = None,
) -> list[dict[str, Any]] | None:
    """Event-triggered animations, or None to clear.

    Mirrors normalizeTriggers in src/core/triggers.ts, strict like the
    other agent validators: unknown events/presets, dangling targets, and
    over-cap lists are errors with fix-it messages. Targets must be
    objects on the same page (absent targetId = the object itself);
    ``action.target_temp_id`` resolves through ``temp_ids`` in
    create_diagram. Omitting preset+keyframes replays the target's own
    motion. Click precedence in presentation: slider track > code > portal > equation state > trigger >
    advance; hover fires in presentation only.
    """
    if value is None:
        return None
    if not isinstance(value, list):
        raise ValidationError(
            '"triggers" must be an array of {id?, event, delayMs?, action: '
            '{type: "animate", targetId?, preset?, keyframes?}} '
            f"(max {MAX_TRIGGERS_PER_OBJECT}), or null to clear."
        )
    if not value:
        return None
    if len(value) > MAX_TRIGGERS_PER_OBJECT:
        raise ValidationError(
            f'"triggers" has {len(value)} entries; max {MAX_TRIGGERS_PER_OBJECT} per object.'
        )
    triggers: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for i, entry in enumerate(value):
        at = f"triggers[{i}]"
        if not isinstance(entry, dict):
            raise ValidationError(f'"{at}" must be an object {{event, action, ...}}.')
        event = entry.get("event")
        if event not in TRIGGER_EVENTS:
            raise ValidationError(
                f'"{at}.event" must be one of: {", ".join(TRIGGER_EVENTS)}.'
            )
        action_raw = entry.get("action")
        if not isinstance(action_raw, dict) or action_raw.get("type") != "animate":
            raise ValidationError(f'"{at}.action" must be {{type: "animate", ...}}.')
        action: dict[str, Any] = {"type": "animate"}
        target_id = action_raw.get("targetId", action_raw.get("target_id"))
        target_temp = action_raw.get("target_temp_id", action_raw.get("targetTempId"))
        if target_id is not None and target_temp is not None:
            raise ValidationError(
                f'"{at}.action": give only one of targetId / target_temp_id.'
            )
        if target_temp is not None:
            if not temp_ids or target_temp not in temp_ids:
                raise ValidationError(
                    f'"{at}.action.target_temp_id" \"{target_temp}\" does not match '
                    "any object's temp_id in this diagram."
                )
            target_id = temp_ids[target_temp]
        if target_id is not None:
            if not isinstance(target_id, str) or not target_id:
                raise ValidationError(f'"{at}.action.targetId" must be an object id string.')
            if self_id and target_id == self_id:
                target_id = None  # canonical self
            elif valid_target_ids is not None and target_id not in valid_target_ids:
                raise ValidationError(
                    f'"{at}.action.targetId" \"{target_id}\" is not an object on '
                    "the same page. Omit targetId to animate the object itself; "
                    "in create_diagram use target_temp_id for new objects."
                )
            if target_id:
                action["targetId"] = target_id
        preset = action_raw.get("preset")
        keyframes_raw = action_raw.get("keyframes")
        if preset is not None and keyframes_raw is not None:
            raise ValidationError(
                f'"{at}.action": give only one of preset / keyframes '
                "(or neither, to replay the target's own motion)."
            )
        if preset is not None:
            if preset not in ANIMATION_PRESETS:
                raise ValidationError(
                    f'Unknown animation preset "{preset}" in {at}.action. '
                    f'Valid presets: {", ".join(ANIMATION_PRESETS)}.'
                )
            action["preset"] = preset
        if keyframes_raw is not None:
            keyframes = _validate_keyframes(keyframes_raw)
            if keyframes is None:
                raise ValidationError(f'"{at}.action.keyframes" must not be null.')
            action["keyframes"] = keyframes
        trigger: dict[str, Any] = {"event": event, "action": action}
        if entry.get("delayMs") is not None:
            delay = int(
                _clamp(_finite(entry["delayMs"], f"{at}.delayMs"), 0, MAX_TRIGGER_DELAY_MS)
            )
            if delay > 0:
                trigger["delayMs"] = delay
        trigger_id = entry.get("id")
        if trigger_id is not None and (not isinstance(trigger_id, str) or not trigger_id):
            raise ValidationError(f'"{at}.id" must be a non-empty string.')
        trigger_id = trigger_id or uid("trigger")
        if trigger_id in seen_ids:
            raise ValidationError(f'Duplicate trigger id "{trigger_id}" in triggers.')
        seen_ids.add(trigger_id)
        trigger = {"id": trigger_id, **trigger}
        triggers.append(trigger)
    return triggers



# --- Structure Builder -------------------------------------------------------
# A whole diagram as ONE object (type "structure", properties.structure).
# Mirrors normalizeStructure in src/core/structures.ts, but strict where the
# frontend repairs on import: anything the app would drop, pad, trim away, or
# clamp is an error here with a fix-it message, so an agent learns the shape
# instead of silently storing a different diagram than it asked for. The
# frontend's *fills* are kept: missing title -> kind label, missing item
# color -> palette by index, missing toggle contentType -> "explanation",
# missing/duplicate item ids -> fresh ids. Stored config is normalized
# (trimmed, unknown/empty optional fields omitted).

_STRUCTURE_COLOR_RE = re.compile(
    r"^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%]+\)|[a-zA-Z]{3,20})$"
)
_STRUCTURE_KEYS = {"kind", "title", "items", "options", "reveal"}
_STRUCTURE_REVEAL_KEYS = {"mode", "staggerMs", "effect", "order"}
_STRUCTURE_REVEAL_MODES = ("all", "stagger", "click-steps")
_STRUCTURE_REVEAL_EFFECTS = ("fade", "pop", "slide", "draw")
MAX_STRUCTURE_STAGGER_MS = 5000
_STRUCTURE_ITEM_KEYS = {
    "id", "label", "description", "color", "icon", "children",
    "contentType", "content", "pageId", "steps",
}
_STRUCTURE_OPTION_KEYS = {"direction", "variant", "accent", "showTitle", "centerLabel"}
_TOGGLE_ONLY_KEYS = ("contentType", "content", "pageId", "steps")


def _structure_color(value: Any, field: str) -> str:
    if not isinstance(value, str) or not _STRUCTURE_COLOR_RE.match(value.strip()):
        raise ValidationError(
            f'"{field}" must be a CSS color like "#4f6df5", "rgba(124, 92, 255, 0.5)", '
            f'or "tomato", got {value!r}.'
        )
    return value.strip()


def _structure_text(value: Any, field: str, limit: int, *, required: bool = False) -> str:
    """Trimmed string; oversize/empty-required are errors, never clamped."""
    if not isinstance(value, str):
        raise ValidationError(f'"{field}" must be a string, got {value!r}.')
    text = value.strip()
    if required and not text:
        raise ValidationError(f'"{field}" must not be empty.')
    if len(text) > limit:
        raise ValidationError(
            f'"{field}" is too long ({len(text)} chars; max {limit}). Shorten it.'
        )
    return text


def _structure_str_list(
    value: Any, field: str, *, max_items: int, max_len: int, noun: str
) -> list[str]:
    if not isinstance(value, list):
        raise ValidationError(f'"{field}" must be an array of {noun} strings.')
    if len(value) > max_items:
        raise ValidationError(
            f'"{field}" has {len(value)} {noun}; max {max_items}. Remove some.'
        )
    return [
        _structure_text(entry, f"{field}[{i}]", max_len, required=True)
        for i, entry in enumerate(value)
    ]


def _validate_structure_item(raw: Any, index: int, kind: str) -> dict[str, Any]:
    at = f"structure.items[{index}]"
    if not isinstance(raw, dict):
        raise ValidationError(f'"{at}" must be an object {{label, ...}}, got {raw!r}.')
    unknown = sorted(set(raw) - _STRUCTURE_ITEM_KEYS)
    if unknown:
        raise ValidationError(
            f'Unknown key(s) {", ".join(unknown)} in {at}. Valid item keys: '
            + ", ".join(sorted(_STRUCTURE_ITEM_KEYS))
            + "."
        )
    if kind != "toggles":
        present = [key for key in _TOGGLE_ONLY_KEYS if raw.get(key) is not None]
        if present:
            raise ValidationError(
                f'"{at}.{present[0]}" is only allowed on toggles items; '
                f'this structure kind is "{kind}". Remove it, or use kind "toggles".'
            )
    if "label" not in raw:
        raise ValidationError(
            f'"{at}.label" is required: every structure item needs a label '
            f"(max {MAX_STRUCTURE_ITEM_LABEL} chars)."
        )
    item: dict[str, Any] = {
        "id": raw["id"] if isinstance(raw.get("id"), str) and raw["id"] else uid("item"),
        "label": _structure_text(
            raw["label"], f"{at}.label", MAX_STRUCTURE_ITEM_LABEL, required=True
        ),
        "color": (
            _structure_color(raw["color"], f"{at}.color")
            if raw.get("color") is not None
            else STRUCTURE_PALETTE[index % len(STRUCTURE_PALETTE)]
        ),
    }
    if "id" in raw and raw["id"] is not None and not (isinstance(raw["id"], str) and raw["id"]):
        raise ValidationError(f'"{at}.id" must be a non-empty string (or omit it).')
    if raw.get("description") is not None:
        description = _structure_text(
            raw["description"], f"{at}.description", MAX_STRUCTURE_ITEM_DESCRIPTION
        )
        if description:
            item["description"] = description
    if raw.get("icon") is not None:
        icon = _structure_text(raw["icon"], f"{at}.icon", MAX_STRUCTURE_ICON)
        if icon:
            item["icon"] = icon
    if raw.get("children") is not None:
        children = _structure_str_list(
            raw["children"], f"{at}.children",
            max_items=MAX_STRUCTURE_CHILDREN,
            max_len=MAX_STRUCTURE_CHILD_LABEL,
            noun="sub-items",
        )
        if children:
            item["children"] = children
    if kind == "toggles":
        content_type = raw.get("contentType", "explanation")
        if content_type not in TOGGLE_CONTENT_TYPES:
            raise ValidationError(
                f'"{at}.contentType" must be one of: {", ".join(TOGGLE_CONTENT_TYPES)}; '
                f"got {content_type!r}."
            )
        item["contentType"] = content_type
        if raw.get("content") is not None:
            if not isinstance(raw["content"], str):
                raise ValidationError(f'"{at}.content" must be a string.')
            if len(raw["content"]) > MAX_TOGGLE_CONTENT:
                raise ValidationError(
                    f'"{at}.content" is too long ({len(raw["content"])} chars; '
                    f"max {MAX_TOGGLE_CONTENT}). Shorten it or split it across toggles."
                )
            if raw["content"]:
                item["content"] = raw["content"]
        if raw.get("pageId") is not None:
            if not isinstance(raw["pageId"], str) or not raw["pageId"]:
                raise ValidationError(
                    f'"{at}.pageId" must be a page id string (for contentType "page").'
                )
            item["pageId"] = raw["pageId"]
        if raw.get("steps") is not None:
            steps = _structure_str_list(
                raw["steps"], f"{at}.steps",
                max_items=MAX_TOGGLE_STEPS,
                max_len=MAX_STRUCTURE_ITEM_LABEL,
                noun="steps",
            )
            if steps:
                item["steps"] = steps
    return item


def validate_structure(value: Any) -> dict[str, Any]:
    """Validate + normalize a structure config, or raise ValidationError.

    Shape: {kind, title?, items: [{id?, label, description?, color?, icon?,
    children?, contentType?/content?/pageId?/steps? (toggles only)}],
    options?: {direction?, variant?, accent?, showTitle?, centerLabel?},
    reveal?: {mode: all|stagger|click-steps, staggerMs? (0-5000), effect?, order?}}.
    Per-kind item counts live in STRUCTURE_KINDS (matrix exactly 4,
    comparison/venn 2-3, toggles 1-10, cycle 3-10, kanban 2-5, ...).
    """
    if not isinstance(value, dict):
        raise ValidationError(
            '"structure" must be an object {kind, title, items: [{label, ...}], '
            f"options?}}, got {value!r}. Valid kinds: {', '.join(STRUCTURE_KINDS)}."
        )
    unknown = sorted(set(value) - _STRUCTURE_KEYS)
    if unknown:
        raise ValidationError(
            f'Unknown key(s) {", ".join(unknown)} in structure. Valid keys: '
            + ", ".join(sorted(_STRUCTURE_KEYS))
            + "."
        )
    kind = value.get("kind")
    if kind not in STRUCTURE_KINDS:
        raise ValidationError(
            f'Unknown structure kind {kind!r}. Valid kinds: {", ".join(STRUCTURE_KINDS)}.'
        )
    label, min_items, max_items, _size, variants = STRUCTURE_KINDS[kind]
    raw_items = value.get("items")
    if not isinstance(raw_items, list):
        raise ValidationError(
            f'"structure.items" must be an array of item objects '
            f"({label} needs {min_items}-{max_items} items)."
        )
    if len(raw_items) < min_items or len(raw_items) > max_items:
        need = (
            f"exactly {min_items}" if min_items == max_items
            else f"{min_items}-{max_items}"
        )
        raise ValidationError(
            f'"{kind}" structure needs {need} items; got {len(raw_items)}. '
            + ("Add items." if len(raw_items) < min_items else "Remove items.")
        )
    items = [_validate_structure_item(raw, i, kind) for i, raw in enumerate(raw_items)]
    seen_ids: set[str] = set()
    for item in items:  # later duplicates get fresh ids, like the frontend
        if item["id"] in seen_ids:
            item["id"] = uid("item")
        seen_ids.add(item["id"])
    title = (
        _structure_text(value["title"], "structure.title", MAX_STRUCTURE_TITLE, required=True)
        if value.get("title") is not None
        else label
    )
    config: dict[str, Any] = {"kind": kind, "title": title, "items": items}
    raw_options = value.get("options")
    if raw_options is not None:
        if not isinstance(raw_options, dict):
            raise ValidationError('"structure.options" must be an object.')
        unknown_opts = sorted(set(raw_options) - _STRUCTURE_OPTION_KEYS)
        if unknown_opts:
            raise ValidationError(
                f'Unknown key(s) {", ".join(unknown_opts)} in structure.options. '
                "Valid keys: " + ", ".join(sorted(_STRUCTURE_OPTION_KEYS)) + "."
            )
        options: dict[str, Any] = {}
        direction = raw_options.get("direction")
        if direction is not None:
            if direction not in ("horizontal", "vertical"):
                raise ValidationError(
                    '"structure.options.direction" must be "horizontal" or "vertical".'
                )
            options["direction"] = direction
        variant = raw_options.get("variant")
        if variant is not None:
            if variants is not None and variant not in variants:
                raise ValidationError(
                    f'"structure.options.variant" for "{kind}" must be one of: '
                    + ", ".join(variants)
                    + f"; got {variant!r}."
                )
            options["variant"] = _structure_text(
                variant, "structure.options.variant", 24, required=True
            )
        if raw_options.get("accent") is not None:
            options["accent"] = _structure_color(
                raw_options["accent"], "structure.options.accent"
            )
        if raw_options.get("showTitle") is not None:
            if not isinstance(raw_options["showTitle"], bool):
                raise ValidationError('"structure.options.showTitle" must be true or false.')
            options["showTitle"] = raw_options["showTitle"]
        if raw_options.get("centerLabel") is not None:
            center = _structure_text(
                raw_options["centerLabel"], "structure.options.centerLabel",
                MAX_STRUCTURE_ITEM_LABEL,
            )
            if center:
                options["centerLabel"] = center
        if options:
            config["options"] = options
    raw_reveal = value.get("reveal")
    if raw_reveal is not None:
        if not isinstance(raw_reveal, dict):
            raise ValidationError(
                '"structure.reveal" must be an object '
                '{mode: "all"|"stagger"|"click-steps", staggerMs?, effect?, order?}.'
            )
        unknown_reveal = sorted(set(raw_reveal) - _STRUCTURE_REVEAL_KEYS)
        if unknown_reveal:
            raise ValidationError(
                f'Unknown key(s) {", ".join(unknown_reveal)} in structure.reveal. '
                "Valid keys: " + ", ".join(sorted(_STRUCTURE_REVEAL_KEYS)) + "."
            )
        mode = raw_reveal.get("mode")
        if mode not in _STRUCTURE_REVEAL_MODES:
            raise ValidationError(
                f'"structure.reveal.mode" must be one of: '
                f'{", ".join(_STRUCTURE_REVEAL_MODES)}; got {mode!r}.'
            )
        reveal: dict[str, Any] = {"mode": mode}
        if mode != "all":
            stagger = raw_reveal.get("staggerMs", 250)
            if isinstance(stagger, bool) or not isinstance(stagger, (int, float)):
                raise ValidationError(
                    '"structure.reveal.staggerMs" must be a number of milliseconds '
                    f"(0-{MAX_STRUCTURE_STAGGER_MS})."
                )
            if stagger < 0 or stagger > MAX_STRUCTURE_STAGGER_MS:
                raise ValidationError(
                    f'"structure.reveal.staggerMs" must be between 0 and '
                    f"{MAX_STRUCTURE_STAGGER_MS}; got {stagger}."
                )
            reveal["staggerMs"] = int(round(stagger))
            effect = raw_reveal.get("effect", "fade")
            if effect not in _STRUCTURE_REVEAL_EFFECTS:
                raise ValidationError(
                    f'"structure.reveal.effect" must be one of: '
                    f'{", ".join(_STRUCTURE_REVEAL_EFFECTS)}; got {effect!r}.'
                )
            reveal["effect"] = effect
            order = raw_reveal.get("order", "forward")
            if order not in ("forward", "reverse"):
                raise ValidationError(
                    f'"structure.reveal.order" must be "forward" or "reverse"; got {order!r}.'
                )
            if order == "reverse":
                reveal["order"] = order
        config["reveal"] = reveal
    return config


def validate_quiz(value: Any) -> dict[str, Any] | None:
    """Validate + normalize an authored quiz card, or None to clear.

    Mirrors normalizeQuiz in src/core/quiz.ts, strict like
    validate_structure: anything the app would drop, truncate, or repair
    on import is an error here with a fix-it message. The frontend's
    fills are kept: missing kind -> "flashcard", answer canonicalized to
    the matching choice's exact text, empty hint/explanation omitted.
    Shape: {question (<=500), kind: flashcard|choice|fill-blank,
    answer (<=500), choices? (choice only: 2-6 distinct options <=200,
    answer among them), hint? (<=500), explanation? (<=2000)}.
    """
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValidationError(
            '"quiz" must be an object {question, kind, answer, choices?, '
            f'hint?, explanation?}} or null to clear, got {value!r}.'
        )
    unknown = sorted(set(value) - _QUIZ_KEYS)
    if unknown:
        raise ValidationError(
            f'Unknown key(s) {", ".join(unknown)} in quiz. Valid keys: '
            + ", ".join(sorted(_QUIZ_KEYS))
            + "."
        )
    kind = value.get("kind", "flashcard")
    if kind not in QUIZ_KINDS:
        raise ValidationError(
            f'"quiz.kind" must be one of: {", ".join(QUIZ_KINDS)}; got {kind!r}.'
        )
    if "question" not in value:
        raise ValidationError('"quiz.question" is required.')
    if "answer" not in value:
        raise ValidationError('"quiz.answer" is required.')
    quiz: dict[str, Any] = {
        "question": _structure_text(
            value["question"], "quiz.question", MAX_QUIZ_QUESTION, required=True
        ),
        "kind": kind,
    }
    answer = _structure_text(
        value["answer"], "quiz.answer", MAX_QUIZ_ANSWER, required=True
    )
    if kind == "choice":
        raw_choices = value.get("choices")
        if not isinstance(raw_choices, list):
            raise ValidationError(
                '"quiz.choices" must be an array of 2-6 option strings '
                'for kind "choice".'
            )
        if len(raw_choices) < 2 or len(raw_choices) > MAX_QUIZ_CHOICES:
            raise ValidationError(
                f'"quiz.choices" needs 2-{MAX_QUIZ_CHOICES} options; '
                f"got {len(raw_choices)}."
            )
        choices = [
            _structure_text(entry, f"quiz.choices[{i}]", MAX_QUIZ_CHOICE,
                            required=True)
            for i, entry in enumerate(raw_choices)
        ]
        seen: set[str] = set()
        for choice in choices:
            if choice.lower() in seen:
                raise ValidationError(
                    f'Duplicate choice "{choice}" in quiz.choices; '
                    "options must be distinct."
                )
            seen.add(choice.lower())
        match = next(
            (c for c in choices if c.lower() == answer.lower()), None
        )
        if match is None:
            raise ValidationError(
                f'"quiz.answer" "{answer}" is not one of the choices '
                f'({", ".join(choices)}). The answer must match an option.'
            )
        quiz["choices"] = choices
        answer = match  # canonicalize to the choice text, like the app
    elif value.get("choices") is not None:
        raise ValidationError(
            f'"quiz.choices" is only allowed for kind "choice"; '
            f'this quiz kind is "{kind}". Remove it.'
        )
    quiz["answer"] = answer
    for field, limit in (("explanation", MAX_QUIZ_EXPLANATION),
                         ("hint", MAX_QUIZ_HINT)):
        if value.get(field) is not None:
            text = _structure_text(value[field], f"quiz.{field}", limit)
            if text:
                quiz[field] = text
    return quiz


# --- Live data: safe expressions, charts, sliders ---------------------------
# Mirror src/core/liveData.ts. Expressions are parsed (never eval'd):
# numbers, variables, + - * / %, parentheses, unary minus, and
# min/max/round/floor/ceil/abs. Anything else is a validation error.

_EXPR_TOKEN_RE = re.compile(
    r"\s*(?:(?P<number>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)"
    r"|(?P<ident>[A-Za-z_][A-Za-z0-9_]*)|(?P<op>[-+*/%(),]))"
)


def expression_error(source: Any) -> str | None:
    """None when `source` is a valid live-data expression, else why not."""
    if not isinstance(source, str) or not source.strip():
        return "Expression is empty."
    if len(source) > MAX_EXPRESSION_LENGTH:
        return (f"Expression is too long ({len(source)} chars; "
                f"max {MAX_EXPRESSION_LENGTH}).")
    tokens: list[tuple[str, str]] = []
    pos = 0
    while pos < len(source):
        if source[pos].isspace():
            pos += 1
            continue
        match = _EXPR_TOKEN_RE.match(source, pos)
        if not match or match.end() == pos:
            return (f'Unexpected character "{source[pos]}" at position {pos + 1}. '
                    "Expressions allow numbers, variables, + - * / %, "
                    "parentheses, and min/max/round/floor/ceil/abs().")
        kind = match.lastgroup or "op"
        tokens.append((kind, match.group(kind)))
        pos = match.end()
    if len(tokens) > 100:
        return "Expression has too many parts (max 100)."
    state = {"pos": 0}

    def peek() -> tuple[str, str] | None:
        i = state["pos"]
        return tokens[i] if i < len(tokens) else None

    def parse_expr(depth: int) -> None:
        parse_term(depth)
        while peek() and peek()[1] in ("+", "-"):
            state["pos"] += 1
            parse_term(depth)

    def parse_term(depth: int) -> None:
        parse_factor(depth)
        while peek() and peek()[1] in ("*", "/", "%"):
            state["pos"] += 1
            parse_factor(depth)

    def parse_factor(depth: int) -> None:
        tok = peek()
        if tok and tok[1] in ("-", "+"):
            state["pos"] += 1
            parse_factor(depth + 1)
            return
        parse_primary(depth)

    def parse_primary(depth: int) -> None:
        if depth > 32:
            raise ValidationError("Expression is nested too deeply.")
        tok = peek()
        if tok is None:
            raise ValidationError("Expression ends unexpectedly.")
        kind, text = tok
        if kind == "number":
            if not math.isfinite(float(text)):
                raise ValidationError(f'Number "{text}" is not finite.')
            state["pos"] += 1
            return
        if text == "(":
            state["pos"] += 1
            parse_expr(depth + 1)
            if not peek() or peek()[1] != ")":
                raise ValidationError('Missing ")" in expression.')
            state["pos"] += 1
            return
        if kind == "ident":
            state["pos"] += 1
            if peek() and peek()[1] == "(":
                fn = text.lower()
                if fn not in EXPRESSION_FUNCTIONS:
                    raise ValidationError(
                        f'Unknown function "{text}()". Allowed: '
                        + ", ".join(EXPRESSION_FUNCTIONS) + ".")
                state["pos"] += 1
                args = 0
                if not peek() or peek()[1] != ")":
                    parse_expr(depth + 1)
                    args += 1
                    while peek() and peek()[1] == ",":
                        state["pos"] += 1
                        parse_expr(depth + 1)
                        args += 1
                if not peek() or peek()[1] != ")":
                    raise ValidationError(f'Missing ")" after {fn}(… .')
                state["pos"] += 1
                lo, hi = {"min": (1, 16), "max": (1, 16), "round": (1, 2),
                          "floor": (1, 1), "ceil": (1, 1), "abs": (1, 1)}[fn]
                if not lo <= args <= hi:
                    raise ValidationError(
                        f"{fn}() takes {lo}" + ("" if lo == hi else f"-{hi}")
                        + f" argument(s); got {args}.")
                return
            if text.lower() in EXPRESSION_FUNCTIONS:
                raise ValidationError(
                    f'"{text}" is a function — write {text.lower()}(…).')
            return
        raise ValidationError(f'Unexpected "{text}" in expression.')

    try:
        parse_expr(0)
    except ValidationError as err:
        return str(err)
    except RecursionError:
        return "Expression is nested too deeply."
    if state["pos"] < len(tokens):
        return f'Unexpected "{tokens[state["pos"]][1]}" in expression.'
    return None


def validate_chart(value: Any) -> dict[str, Any]:
    """Validate + normalize a chart config (strict, like validate_structure).

    Shape: {kind: bar|line|pie, title (<=120), rows: 1-50 of
    {label (<=80), value (finite), valueExpr? (safe expression),
    color?}, xLabel?, yLabel?, showValues?}. showValues is stored only
    when false, matching the app's normalizeChart.
    """
    if not isinstance(value, dict):
        raise ValidationError(
            '"chart" must be an object {kind, title, rows: [{label, value, '
            f'valueExpr?, color?}}], xLabel?, yLabel?, showValues?}}, got {value!r}.')
    unknown = sorted(set(value) - _CHART_KEYS)
    if unknown:
        raise ValidationError(
            f'Unknown key(s) {", ".join(unknown)} in chart. Valid keys: '
            + ", ".join(sorted(_CHART_KEYS)) + ".")
    kind = value.get("kind")
    if kind not in CHART_KINDS:
        raise ValidationError(
            f'"chart.kind" must be one of: {", ".join(CHART_KINDS)}; got {kind!r}.')
    if "title" not in value:
        raise ValidationError('"chart.title" is required.')
    chart: dict[str, Any] = {
        "kind": kind,
        "title": _structure_text(value["title"], "chart.title",
                                 MAX_CHART_TITLE, required=True),
    }
    raw_rows = value.get("rows")
    if not isinstance(raw_rows, list) or not raw_rows or len(raw_rows) > MAX_CHART_ROWS:
        raise ValidationError(
            f'"chart.rows" must be an array of 1-{MAX_CHART_ROWS} rows.')
    rows = []
    for i, raw in enumerate(raw_rows):
        at = f"chart.rows[{i}]"
        if not isinstance(raw, dict):
            raise ValidationError(f'"{at}" must be an object {{label, value, valueExpr?, color?}}.')
        row_unknown = sorted(set(raw) - _CHART_ROW_KEYS)
        if row_unknown:
            raise ValidationError(
                f'Unknown key(s) {", ".join(row_unknown)} in {at}. Valid keys: '
                + ", ".join(sorted(_CHART_ROW_KEYS)) + ".")
        if "label" not in raw:
            raise ValidationError(f'"{at}.label" is required.')
        row: dict[str, Any] = {
            "label": _structure_text(raw["label"], f"{at}.label",
                                     MAX_CHART_LABEL, required=True),
            "value": _finite(raw.get("value"), f"{at}.value"),
        }
        if raw.get("valueExpr") is not None:
            expr = raw["valueExpr"]
            if not isinstance(expr, str) or not expr.strip():
                raise ValidationError(f'"{at}.valueExpr" must be a non-empty expression string.')
            error = expression_error(expr.strip())
            if error:
                raise ValidationError(f'"{at}.valueExpr" is invalid: {error}')
            row["valueExpr"] = expr.strip()
        if raw.get("color") is not None:
            row["color"] = _validate_color(raw["color"], f"{at}.color")
        # Keep integral values integral in stored JSON.
        if float(row["value"]).is_integer():
            row["value"] = int(row["value"])
        rows.append(row)
    chart["rows"] = rows
    for field in ("xLabel", "yLabel"):
        if value.get(field) is not None:
            text = _structure_text(value[field], f"chart.{field}", MAX_CHART_LABEL)
            if text:
                chart[field] = text
    if value.get("showValues") is not None:
        if not isinstance(value["showValues"], bool):
            raise ValidationError('"chart.showValues" must be true or false.')
        if value["showValues"] is False:
            chart["showValues"] = False
    return chart


def validate_slider(value: Any) -> dict[str, Any]:
    """Validate + normalize a slider variable config (strict).

    Shape: {name (variable identifier, not a reserved function name),
    label (<=80), value, min, max, step (>0, <= range), unit? (<=24)}.
    """
    if not isinstance(value, dict):
        raise ValidationError(
            '"slider" must be an object {name, label, value, min, max, step, '
            f'unit?}}, got {value!r}.')
    unknown = sorted(set(value) - _SLIDER_KEYS)
    if unknown:
        raise ValidationError(
            f'Unknown key(s) {", ".join(unknown)} in slider. Valid keys: '
            + ", ".join(sorted(_SLIDER_KEYS)) + ".")
    name = value.get("name")
    if not isinstance(name, str) or not SLIDER_NAME_RE.match(name):
        raise ValidationError(
            '"slider.name" must match /^[A-Za-z_][A-Za-z0-9_]{0,31}$/ '
            "(it is the variable name bindings use).")
    if name.lower() in EXPRESSION_FUNCTIONS:
        raise ValidationError(
            f'"slider.name" "{name}" is a reserved expression function name '
            f'({", ".join(EXPRESSION_FUNCTIONS)}).')
    if "label" not in value:
        raise ValidationError('"slider.label" is required.')
    slider: dict[str, Any] = {
        "name": name,
        "label": _structure_text(value["label"], "slider.label",
                                 MAX_SLIDER_LABEL, required=True),
    }
    for field in ("value", "min", "max", "step"):
        number = _finite(value.get(field), f"slider.{field}")
        slider[field] = int(number) if float(number).is_integer() else number
    if slider["min"] >= slider["max"]:
        raise ValidationError(
            f'"slider.min" ({slider["min"]}) must be less than '
            f'"slider.max" ({slider["max"]}).')
    if slider["step"] <= 0:
        raise ValidationError('"slider.step" must be greater than 0.')
    if slider["step"] > slider["max"] - slider["min"]:
        raise ValidationError(
            f'"slider.step" ({slider["step"]}) must not exceed the range '
            f'({slider["max"] - slider["min"]}).')
    if not slider["min"] <= slider["value"] <= slider["max"]:
        raise ValidationError(
            f'"slider.value" ({slider["value"]}) must be within [min, max] = '
            f'[{slider["min"]}, {slider["max"]}].')
    if value.get("unit") is not None:
        unit = value["unit"]
        if not isinstance(unit, str) or len(unit) > MAX_SLIDER_UNIT:
            raise ValidationError(
                f'"slider.unit" must be a string of <={MAX_SLIDER_UNIT} chars.')
        if unit:
            slider["unit"] = unit
    return slider


def dangerous_latex_commands(latex: str) -> list[str]:
    """Blocked LaTeX commands present, in first-use order (mirror TS)."""
    found: list[str] = []
    for match in _DANGEROUS_LATEX_RE.finditer(latex):
        name = "\\" + match.group(1)
        if name not in found:
            found.append(name)
    return found


def validate_equation(value: Any) -> dict[str, Any]:
    """Validate + normalize an equation config (strict, like validate_chart).

    Shape: {states: [latex, ...] (1-12, each <=1000 chars), stateIndex?,
    display?, color?, fontSize? (8-96), align?}. Dangerous commands
    (links, images, HTML injection, macro definitions) are rejected:
    KaTeX renders with trust:false, and stored projects stay clean.
    """
    if not isinstance(value, dict):
        raise ValidationError(
            '"equation" must be an object {states: [latex, ...], '
            f'stateIndex?, display?, color?, fontSize?, align?}}, got {value!r}.')
    unknown = sorted(set(value) - _EQUATION_KEYS)
    if unknown:
        raise ValidationError(
            f'Unknown key(s) {", ".join(unknown)} in equation. Valid keys: '
            + ", ".join(sorted(_EQUATION_KEYS)) + ".")
    states = value.get("states")
    if not isinstance(states, list) or not states or len(states) > MAX_EQUATION_STATES:
        raise ValidationError(
            f'"equation.states" must be an array of 1-{MAX_EQUATION_STATES} '
            "LaTeX strings.")
    clean_states: list[str] = []
    for i, state in enumerate(states):
        if not isinstance(state, str) or not state.strip():
            raise ValidationError(
                f"equation.states[{i}] must be a non-empty LaTeX string.")
        if len(state) > MAX_EQUATION_LATEX:
            raise ValidationError(
                f"equation.states[{i}] is {len(state)} chars; "
                f"the cap is {MAX_EQUATION_LATEX}.")
        dangerous = dangerous_latex_commands(state)
        if dangerous:
            raise ValidationError(
                f"equation.states[{i}] uses blocked command(s) "
                f'{", ".join(dangerous)} - equations cannot link, embed '
                "images/HTML, or define macros. Use plain math plus "
                "\\highlight{...}.")
        clean_states.append(state)
    equation: dict[str, Any] = {"states": clean_states}
    if value.get("stateIndex") is not None:
        index = value["stateIndex"]
        if isinstance(index, bool) or not isinstance(index, int) \
                or not 0 <= index < len(clean_states):
            raise ValidationError(
                f'"equation.stateIndex" must be an integer in '
                f"[0, {len(clean_states) - 1}].")
        if index != 0:
            equation["stateIndex"] = index
    if value.get("display") is not None:
        if not isinstance(value["display"], bool):
            raise ValidationError('"equation.display" must be true or false.')
        if value["display"] is False:  # canonical: omit the default
            equation["display"] = False
    if value.get("color") is not None:
        equation["color"] = _validate_color(value["color"], "equation.color")
    if value.get("fontSize") is not None:
        font_size = _finite(value["fontSize"], "equation.fontSize")
        if not MIN_EQUATION_FONT <= font_size <= MAX_EQUATION_FONT:
            raise ValidationError(
                f'"equation.fontSize" must be a number in '
                f"[{MIN_EQUATION_FONT}, {MAX_EQUATION_FONT}].")
        equation["fontSize"] = (
            int(font_size) if float(font_size).is_integer() else font_size)
    if value.get("align") is not None:
        if value["align"] not in EQUATION_ALIGNS:
            raise ValidationError(
                '"equation.align" must be one of: '
                + ", ".join(EQUATION_ALIGNS) + ".")
        if value["align"] != "center":  # canonical: omit the default
            equation["align"] = value["align"]
    return equation


def _fmt_data_num(value: float) -> str:
    number = float(value)
    return str(int(number)) if number.is_integer() else repr(number)


def encode_chart_data(rows: list[dict[str, Any]]) -> str | None:
    """Dommand data: encoding; None when a label needs data-json instead."""
    parts = []
    for row in rows:
        label = str(row.get("label", ""))
        if not label or label.strip() != label or "|" in label or ":" in label:
            return None
        if row.get("valueExpr"):
            rendered = f"{row['valueExpr']}~{_fmt_data_num(row.get('value', 0))}"
        else:
            rendered = _fmt_data_num(row.get("value", 0))
        if row.get("color"):
            rendered += f"@{row['color']}"
        parts.append(f"{label}:{rendered}")
    return "|".join(parts)


def decode_chart_data(data: str) -> list[dict[str, Any]]:
    """Parse a Dommand data: prop into rows (ValidationError on failure)."""
    rows: list[dict[str, Any]] = []
    for part in data.split("|"):
        trimmed = part.strip()
        if not trimmed:
            continue
        colon = trimmed.find(":")
        if colon <= 0:
            raise ValidationError(
                f'data entry "{trimmed}" needs the form Label:value '
                '(e.g. data:"Jan:10|Feb:20").')
        label = trimmed[:colon].strip()
        rest = trimmed[colon + 1:].strip()
        color = None
        at = rest.rfind("@")
        if at > 0:
            candidate = rest[at + 1:].strip()
            try:
                color = _validate_color(candidate, "color")
                rest = rest[:at].strip()
            except ValidationError:
                color = None
        fallback = 0.0
        tilde = rest.rfind("~")
        if tilde > 0:
            try:
                fallback = float(rest[tilde + 1:])
                rest = rest[:tilde].strip()
            except ValueError:
                pass
        row: dict[str, Any] = {"label": label}
        try:
            numeric = float(rest)
            if not math.isfinite(numeric):
                raise ValueError
            row["value"] = int(numeric) if numeric.is_integer() else numeric
        except ValueError:
            error = expression_error(rest)
            if error:
                raise ValidationError(f'data entry "{trimmed}": {error}')
            row["value"] = int(fallback) if float(fallback).is_integer() else fallback
            row["valueExpr"] = rest
        if color:
            row["color"] = color
        rows.append(row)
    if not rows:
        raise ValidationError("data: needs at least one Label:value entry.")
    if len(rows) > MAX_CHART_ROWS:
        raise ValidationError(
            f"data: has {len(rows)} rows; the chart cap is {MAX_CHART_ROWS}.")
    return rows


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
        if value is not None or canonical == "quiz":
            # quiz:null clears an authored card on update (validate_quiz
            # maps None to a clear); other nulls mean "leave unchanged".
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


def _spec_properties(
    spec: dict[str, Any],
    *,
    obj_type: str | None = None,
    valid_target_ids: set[str] | None = None,
    self_id: str | None = None,
) -> dict[str, Any]:
    """Validated property patch from a normalized spec (may include clears)."""
    props: dict[str, Any] = {}
    if "text" in spec:
        props["text"] = _validate_text(spec["text"])
    if "alt" in spec:
        props["alt"] = _validate_text(spec["alt"], "alt")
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
    if "keyframes" in spec:
        props["keyframes"] = _validate_keyframes(spec["keyframes"])  # None = clear
    if "triggers" in spec:
        props["triggers"] = _validate_triggers(
            spec["triggers"], valid_target_ids=valid_target_ids, self_id=self_id
        )  # None = clear
    if "rotation" in spec:
        rotation = _clamp(_finite(spec["rotation"], "rotation"), -3_600, 3_600)
        props["rotation"] = rotation if rotation != 0 else None  # 0 = clear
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
    if "structure" in spec:
        if obj_type != "structure":
            raise ValidationError(
                '"structure" config is only allowed on objects of type "structure"; '
                f'this object is type "{obj_type}". Create one with '
                'type="structure" and a structure config instead.'
            )
        props["structure"] = validate_structure(spec["structure"])
        # text mirrors the structure title unless explicitly given, so
        # layers/search/inspector have a plain label (see core/types.ts).
        if "text" not in spec:
            props["text"] = props["structure"]["title"]
    if "quiz" in spec:
        props["quiz"] = validate_quiz(spec["quiz"])  # None = clear
    if "chart" in spec:
        if obj_type != "chart":
            raise ValidationError(
                '"chart" config is only allowed on objects of type "chart"; '
                f'this object is type "{obj_type}". Create one with '
                'type="chart" and a chart config instead.'
            )
        props["chart"] = validate_chart(spec["chart"])
        if "text" not in spec:
            props["text"] = props["chart"]["title"]
    if "slider" in spec:
        if obj_type != "slider":
            raise ValidationError(
                '"slider" config is only allowed on objects of type "slider"; '
                f'this object is type "{obj_type}". Create one with '
                'type="slider" and a slider config instead.'
            )
        props["slider"] = validate_slider(spec["slider"])
        if "text" not in spec:
            props["text"] = props["slider"]["label"]
    if "equation" in spec:
        if obj_type != "equation":
            raise ValidationError(
                '"equation" config is only allowed on objects of type "equation"; '
                f'this object is type "{obj_type}". Create one with '
                'type="equation" and an equation config instead.'
            )
        props["equation"] = validate_equation(spec["equation"])
        # Mirror color/fontSize into the common props when set.
        if "color" in props["equation"] and "color" not in spec:
            props["color"] = props["equation"]["color"]
        if "fontSize" in props["equation"] and "fontSize" not in spec:
            props["fontSize"] = props["equation"]["fontSize"]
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
    require_canvas_page(page, "add objects to")
    if not isinstance(raw_spec, dict):
        raise ValidationError(f"Expected a {context} spec object, got {type(raw_spec).__name__}.")
    obj_type = raw_spec.get("type")
    if obj_type == "plugin":
        raise ValidationError(
            'Agents cannot create "plugin" objects: plugin identity is host-stamped '
            "by the app. Preserve existing plugin objects; create text/shape/note/"
            "image/container/drawing/structure/chart/slider/equation instead."
        )
    if obj_type not in CREATABLE_TYPES:
        raise ValidationError(
            f'Unknown object type {obj_type!r}. Valid types: {", ".join(CREATABLE_TYPES)}.'
        )
    spec = normalize_spec(
        {k: v for k, v in raw_spec.items() if k != "type"}, context=context
    )
    if obj_type == "chart" and "chart" not in spec:
        raise ValidationError(
            'Creating a "chart" object requires a "chart" config: '
            "{kind: bar|line|pie, title, rows: [{label, value, valueExpr?}]}."
        )
    if obj_type == "slider" and "slider" not in spec:
        raise ValidationError(
            'Creating a "slider" object requires a "slider" config: '
            "{name, label, value, min, max, step, unit?}."
        )
    if obj_type == "equation" and "equation" not in spec:
        raise ValidationError(
            'Creating an "equation" object requires an "equation" config: '
            "{states: [latex, ...], stateIndex?, display?, color?, "
            "fontSize?, align?}."
        )
    if obj_type == "structure" and "structure" not in spec:
        raise ValidationError(
            'Creating a "structure" object requires a "structure" config: '
            "{kind, title, items: [{label, ...}], options?}. Valid kinds: "
            + ", ".join(STRUCTURE_KINDS)
            + "."
        )
    defaults = _TYPE_DEFAULTS[obj_type]
    position, size = _spec_position_size(spec, obj_type, None)
    properties = dict(defaults["properties"])
    page_object_ids = {
        o.get("id") for o in page.get("objects", []) or [] if isinstance(o, dict)
    }
    for key, value in _spec_properties(
        spec, obj_type=obj_type, valid_target_ids=page_object_ids
    ).items():
        if value is None:
            properties.pop(key, None)
        else:
            properties[key] = value
    if "linkedPageId" in properties:
        _validate_portal(project, page, obj_type, properties["linkedPageId"])
    if size is None and obj_type == "structure":
        # Per-kind default footprint (STRUCTURE_META.defaultSize).
        size = dict(STRUCTURE_KINDS[properties["structure"]["kind"]][3])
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

    ``clear`` names properties to remove (animation/keyframes/triggers/code/linkedPageId/quiz);
    passing ``quiz: null`` in the spec clears the authored quiz card too.
    A structure object's config is replaced wholesale by passing a new
    ``structure`` (never cleared — delete the object instead). Locked
    objects refuse everything except unlocking (locked=false), mirroring
    the app.
    """
    if "structure" in clear:
        raise ValidationError(
            'A structure config cannot be cleared; pass a replacement "structure" '
            "config, or delete the object."
        )
    for field in ("chart", "slider", "equation"):
        if field in clear:
            raise ValidationError(
                f'A {field} config cannot be cleared; pass a replacement '
                f'"{field}" config, or delete the object.'
            )
    spec = normalize_spec(raw_spec, context="update")
    flags = _spec_flags(spec)
    if _is_locked(page, obj) and flags.get("locked") is not False:
        raise ValidationError(
            f'Object "{obj.get("id")}" is locked. Unlock it first '
            "(update_object with locked=false) or leave it alone."
        )
    position, size = _spec_position_size(spec, str(obj.get("type")), obj)
    page_object_ids = {
        o.get("id") for o in page.get("objects", []) or [] if isinstance(o, dict)
    }
    properties = _spec_properties(
        spec,
        obj_type=str(obj.get("type")),
        valid_target_ids=page_object_ids,
        self_id=str(obj.get("id")),
    )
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
    # Animation triggers targeting the deleted object go too.
    for other in page["objects"]:
        if not isinstance(other, dict):
            continue
        props = other.get("properties") or {}
        triggers = props.get("triggers")
        if isinstance(triggers, list):
            kept = [
                t
                for t in triggers
                if not (
                    isinstance(t, dict)
                    and isinstance(t.get("action"), dict)
                    and t["action"].get("targetId") == object_id
                )
            ]
            if len(kept) != len(triggers):
                if kept:
                    props["triggers"] = kept
                else:
                    props.pop("triggers", None)
    _prune_groups(page)


def _prune_groups(page: dict[str, Any]) -> None:
    """Drop groups left with fewer than 2 members (mirrors the app).

    Remaining members of a dissolved group become ungrouped rather than
    pointing at a group that no longer exists.
    """
    counts: dict[str, int] = {}
    for obj in page.get("objects", []) or []:
        if isinstance(obj, dict) and obj.get("groupId"):
            counts[obj["groupId"]] = counts.get(obj["groupId"], 0) + 1
    live = [
        g
        for g in page.get("groups", []) or []
        if isinstance(g, dict) and counts.get(g.get("id"), 0) >= 2
    ]
    live_ids = {g.get("id") for g in live}
    if len(live) != len(page.get("groups", []) or []):
        page["groups"] = live
    for obj in page.get("objects", []) or []:
        if isinstance(obj, dict) and obj.get("groupId") and obj["groupId"] not in live_ids:
            obj["groupId"] = None


# --- Connections ------------------------------------------------------------


def add_connection(
    page: dict[str, Any], from_id: str, to_id: str, label: Any = None
) -> dict[str, Any]:
    require_canvas_page(page, "add connections to")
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



# --- Story steps ------------------------------------------------------------
# A step is one beat of a page's presentation: {id, title, objectIds, note?,
# camera?}. Steps reveal their objects in order; objects in no step are
# visible from the start. The camera field is UI-authored — agents preserve
# it (update_step never touches it) but do not set it.


def steps_of(page: dict[str, Any]) -> list[dict[str, Any]]:
    return [s for s in page.get("steps", []) or [] if isinstance(s, dict)]


def find_step(page: dict[str, Any], step_id: str) -> dict[str, Any]:
    for step in steps_of(page):
        if step.get("id") == step_id:
            return step
    known = ", ".join(
        f"{s.get('id')} ({s.get('title')})" for s in steps_of(page)
    ) or "none yet"
    raise ValidationError(
        f'Step "{step_id}" not found on page "{page.get("name")}". Steps: {known}. '
        "Use list_steps to see current ids."
    )


def step_view(step: dict[str, Any], index: int) -> dict[str, Any]:
    object_ids = [oid for oid in step.get("objectIds", []) or [] if isinstance(oid, str)]
    view: dict[str, Any] = {
        "id": step.get("id"),
        "index": index,
        "title": step.get("title"),
        "objectIds": object_ids,
        "objectCount": len(object_ids),
    }
    if step.get("note"):
        view["note"] = step["note"]
    if step.get("camera"):
        view["hasCamera"] = True
    return view


def _page_object_ids(page: dict[str, Any]) -> set[str]:
    return {
        o.get("id")
        for o in page.get("objects", []) or []
        if isinstance(o, dict) and isinstance(o.get("id"), str)
    }


def _validate_member_ids(
    page: dict[str, Any],
    raw_ids: Any,
    field: str,
    *,
    extra_ids: set[str] | None = None,
    limit: int = MAX_STEP_OBJECTS,
) -> list[str]:
    """Validate an object-id list against a page (deduped, order kept)."""
    if raw_ids is None:
        return []
    if not isinstance(raw_ids, list):
        raise ValidationError(f'"{field}" must be an array of object ids.')
    if len(raw_ids) > limit:
        raise ValidationError(f'"{field}" has too many ids ({len(raw_ids)}; max {limit}).')
    known = _page_object_ids(page) | (extra_ids or set())
    result: list[str] = []
    for i, oid in enumerate(raw_ids):
        if not isinstance(oid, str) or not oid:
            raise ValidationError(f"{field}[{i}] must be an object id string.")
        if oid not in known:
            raise ValidationError(
                f'{field}[{i}] "{oid}" is not an object on page "{page.get("name")}" '
                f'({page.get("id")}). Steps and groups only reference objects on '
                "their own page; use list_objects to check ids."
            )
        if oid not in result:
            result.append(oid)
    return result


def _validate_step_note(value: Any) -> str | None:
    if value is None:
        return None
    note = _validate_text(value, "note", MAX_STEP_NOTE_LENGTH)
    return note if note.strip() else None


def _build_step(
    page: dict[str, Any],
    title: Any,
    object_ids: Any,
    note: Any = None,
    *,
    extra_ids: set[str] | None = None,
) -> dict[str, Any]:
    step: dict[str, Any] = {
        "id": uid("step"),
        "title": validate_name(title, "step title"),
        "objectIds": _validate_member_ids(page, object_ids, "object_ids", extra_ids=extra_ids),
    }
    validated_note = _validate_step_note(note)
    if validated_note:
        step["note"] = validated_note
    return step


def create_step(
    page: dict[str, Any], title: Any, object_ids: Any, note: Any = None
) -> dict[str, Any]:
    require_canvas_page(page, "add story steps to")
    steps = steps_of(page)
    if len(steps) >= MAX_STEPS_PER_PAGE:
        raise ValidationError(
            f'Page "{page.get("name")}" already has {len(steps)} steps '
            f"(max {MAX_STEPS_PER_PAGE}). Delete or merge steps first."
        )
    step = _build_step(page, title, object_ids, note)
    page.setdefault("steps", []).append(step)
    return step


def update_step(
    page: dict[str, Any],
    step: dict[str, Any],
    *,
    title: Any = None,
    note: Any = None,
    object_ids: Any = None,
    clear_note: bool = False,
) -> dict[str, Any]:
    """Patch a step; omitted fields stay unchanged, camera is preserved."""
    if title is None and note is None and object_ids is None and not clear_note:
        raise ValidationError(
            "Nothing to update: pass title, note, object_ids, or clear_note=true."
        )
    # Validate everything before mutating anything.
    new_title = validate_name(title, "step title") if title is not None else None
    new_note = _validate_step_note(note) if note is not None else None
    new_ids = (
        _validate_member_ids(page, object_ids, "object_ids")
        if object_ids is not None
        else None
    )
    if new_title is not None:
        step["title"] = new_title
    if clear_note:
        step.pop("note", None)
    elif note is not None:
        if new_note:
            step["note"] = new_note
        else:
            step.pop("note", None)
    if new_ids is not None:
        step["objectIds"] = new_ids
    return step


def delete_step(page: dict[str, Any], step_id: str) -> dict[str, Any]:
    step = find_step(page, step_id)
    page["steps"] = [s for s in steps_of(page) if s.get("id") != step_id]
    return step


def reorder_steps(page: dict[str, Any], raw_ids: Any) -> list[dict[str, Any]]:
    """Reorder steps; ``raw_ids`` must be an exact permutation of step ids."""
    steps = steps_of(page)
    if not isinstance(raw_ids, list) or not all(isinstance(i, str) for i in raw_ids):
        raise ValidationError('"step_ids" must be an array of step id strings.')
    current = [s.get("id") for s in steps]
    if len(raw_ids) != len(set(raw_ids)):
        raise ValidationError('"step_ids" contains duplicates; list each step once.')
    missing = [sid for sid in current if sid not in raw_ids]
    unknown = [sid for sid in raw_ids if sid not in current]
    if missing or unknown:
        parts = []
        if missing:
            parts.append(f"missing: {', '.join(missing)}")
        if unknown:
            parts.append(f"unknown: {', '.join(unknown)}")
        raise ValidationError(
            '"step_ids" must list every step on the page exactly once '
            f"({'; '.join(parts)}). Use list_steps to see current ids."
        )
    by_id = {s.get("id"): s for s in steps}
    page["steps"] = [by_id[sid] for sid in raw_ids]
    return page["steps"]


# --- Groups -----------------------------------------------------------------
# A group is a named set of objects on one page that select/move/layer as
# one unit: page.groups holds {id, name, visible?, locked?} and members
# reference it via object.groupId. No nested groups: grouping objects that
# already belong to groups merges those groups into the new one (members
# left out of the new group become ungrouped), exactly like the app.


def groups_of(page: dict[str, Any]) -> list[dict[str, Any]]:
    return [g for g in page.get("groups", []) or [] if isinstance(g, dict)]


def find_group(page: dict[str, Any], group_id: str) -> dict[str, Any]:
    for group in groups_of(page):
        if group.get("id") == group_id:
            return group
    known = ", ".join(
        f"{g.get('id')} ({g.get('name')})" for g in groups_of(page)
    ) or "none yet"
    raise ValidationError(
        f'Group "{group_id}" not found on page "{page.get("name")}". Groups: {known}. '
        "Use list_groups to see current ids."
    )


def group_member_ids(page: dict[str, Any], group_id: str) -> list[str]:
    """Member object ids in z-order (page object order)."""
    return [
        o["id"]
        for o in page.get("objects", []) or []
        if isinstance(o, dict) and o.get("groupId") == group_id and isinstance(o.get("id"), str)
    ]


def group_view(page: dict[str, Any], group: dict[str, Any]) -> dict[str, Any]:
    member_ids = group_member_ids(page, group.get("id"))
    return {
        "id": group.get("id"),
        "name": group.get("name"),
        "visible": group.get("visible", True),
        "locked": group.get("locked", False),
        "memberIds": member_ids,
        "memberCount": len(member_ids),
    }


def _validate_group_flags(visible: Any, locked: Any) -> dict[str, bool]:
    flags: dict[str, bool] = {}
    for field, value in (("visible", visible), ("locked", locked)):
        if value is not None:
            if not isinstance(value, bool):
                raise ValidationError(f'"{field}" must be true or false.')
            flags[field] = value
    return flags


def _plan_group(
    page: dict[str, Any],
    name: Any,
    raw_ids: Any,
    visible: Any = None,
    locked: Any = None,
    *,
    extra_objects: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Validate a group creation without mutating the page.

    ``extra_objects`` are not-yet-added objects (diagram batch) that may be
    members. Returns a plan _apply_group_plan can execute infallibly.
    """
    extra_objects = extra_objects or []
    extra_ids = {o["id"] for o in extra_objects}
    member_ids = _validate_member_ids(
        page, raw_ids, "object_ids", extra_ids=extra_ids, limit=MAX_STEP_OBJECTS
    )
    if len(member_ids) < 2:
        raise ValidationError(
            "A group needs at least 2 objects; pass 2 or more object_ids "
            "from the same page."
        )
    by_id = {
        o["id"]: o
        for o in (page.get("objects", []) or []) + extra_objects
        if isinstance(o, dict) and isinstance(o.get("id"), str)
    }
    for oid in member_ids:
        if _is_locked(page, by_id[oid]):
            raise ValidationError(
                f'Object "{oid}" is locked (directly or via its group) and '
                "cannot be regrouped. Unlock it first or leave it out."
            )
    return {
        "name": validate_name(name, "group name") if name is not None else None,
        "memberIds": member_ids,
        "flags": _validate_group_flags(visible, locked),
    }


def _apply_group_plan(page: dict[str, Any], plan: dict[str, Any]) -> dict[str, Any]:
    """Execute a validated group plan; returns the group plus merge details."""
    member_ids: list[str] = plan["memberIds"]
    member_set = set(member_ids)
    objects = [o for o in page.get("objects", []) or [] if isinstance(o, dict)]

    # Already exactly one group? Idempotent: keep it, apply name/flags.
    existing_group_ids = {
        o.get("groupId") for o in objects if o.get("id") in member_set and o.get("groupId")
    }
    if len(existing_group_ids) == 1:
        only = next(iter(existing_group_ids))
        if set(group_member_ids(page, only)) == member_set:
            group = find_group(page, only)
            if plan["name"]:
                group["name"] = plan["name"]
            group.update(plan["flags"])
            return {
                "group": group,
                "mergedGroupIds": [],
                "ungroupedObjectIds": [],
                "alreadyGrouped": True,
            }

    group: dict[str, Any] = {
        "id": uid("group"),
        "name": plan["name"] or f"Group {len(groups_of(page)) + 1}",
        "visible": True,
        "locked": False,
    }
    group.update(plan["flags"])

    # Members of merged-away groups that were not selected become ungrouped
    # (frontend semantics), and the old groups are removed.
    ungrouped = [
        o["id"]
        for o in objects
        if o.get("groupId") in existing_group_ids and o.get("id") not in member_set
    ]
    for obj in objects:
        if obj.get("id") in member_set:
            obj["groupId"] = group["id"]
        elif obj.get("groupId") in existing_group_ids:
            obj["groupId"] = None

    # Keep members contiguous in z-order at the topmost member's slot,
    # preserving relative order, so layers render as one block.
    members = [o for o in objects if o.get("id") in member_set]
    rest = [o for o in objects if o.get("id") not in member_set]
    top_idx = max(objects.index(o) for o in members)
    insert_at = sum(1 for o in rest if objects.index(o) < top_idx)
    page["objects"] = rest[:insert_at] + members + rest[insert_at:]

    page["groups"] = [g for g in groups_of(page) if g.get("id") not in existing_group_ids]
    page["groups"].append(group)
    _prune_groups(page)
    return {
        "group": group,
        "mergedGroupIds": sorted(existing_group_ids),
        "ungroupedObjectIds": ungrouped,
        "alreadyGrouped": False,
    }


def create_group(
    page: dict[str, Any],
    name: Any,
    object_ids: Any,
    visible: Any = None,
    locked: Any = None,
) -> dict[str, Any]:
    require_canvas_page(page, "add object groups to")
    if len(groups_of(page)) >= MAX_GROUPS_PER_PAGE:
        raise ValidationError(
            f'Page "{page.get("name")}" already has {len(groups_of(page))} groups '
            f"(max {MAX_GROUPS_PER_PAGE}). Ungroup something first."
        )
    plan = _plan_group(page, name, object_ids, visible, locked)
    return _apply_group_plan(page, plan)


def update_group(
    page: dict[str, Any],
    group: dict[str, Any],
    *,
    name: Any = None,
    visible: Any = None,
    locked: Any = None,
) -> dict[str, Any]:
    if name is None and visible is None and locked is None:
        raise ValidationError("Nothing to update: pass name, visible, or locked.")
    new_name = validate_name(name, "group name") if name is not None else None
    flags = _validate_group_flags(visible, locked)
    if new_name is not None:
        group["name"] = new_name
    group.update(flags)
    return group


def ungroup(page: dict[str, Any], group_id: str) -> dict[str, Any]:
    """Dissolve a group; its objects stay on the page, just ungrouped."""
    group = find_group(page, group_id)
    member_ids = group_member_ids(page, group_id)
    for obj in page.get("objects", []) or []:
        if isinstance(obj, dict) and obj.get("groupId") == group_id:
            obj["groupId"] = None
    page["groups"] = [g for g in groups_of(page) if g.get("id") != group_id]
    return {"group": group, "memberIds": member_ids}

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


def _resolve_member_refs(
    raw: dict[str, Any],
    temp_ids: dict[str, str],
    existing_ids: set[str],
    context: str,
    errors: list[str],
) -> list[str] | None:
    """Resolve {object_temp_ids, object_ids} member refs to real ids.

    Temp ids reference objects created in the same diagram call; plain ids
    reference existing objects on the page. Returns None (and appends to
    ``errors``) when any reference is bad.
    """
    temp_refs = raw.get("object_temp_ids", raw.get("objectTempIds")) or []
    real_refs = raw.get("object_ids", raw.get("objectIds")) or []
    if not isinstance(temp_refs, list) or not isinstance(real_refs, list):
        errors.append(f"{context}: object_temp_ids / object_ids must be arrays of ids.")
        return None
    resolved: list[str] = []
    ok = True
    for ref in temp_refs:
        if ref not in temp_ids:
            errors.append(
                f'{context}: object_temp_id "{ref}" does not match any '
                "object's temp_id in this diagram."
            )
            ok = False
        elif temp_ids[ref] not in resolved:
            resolved.append(temp_ids[ref])
    for ref in real_refs:
        if ref not in existing_ids:
            errors.append(
                f'{context}: object_id "{ref}" is not an existing object on this page.'
            )
            ok = False
        elif ref not in resolved:
            resolved.append(ref)
    return resolved if ok else None


def add_diagram(
    project: dict[str, Any],
    page: dict[str, Any],
    raw_objects: Any,
    raw_connections: Any = None,
    raw_steps: Any = None,
    raw_groups: Any = None,
) -> dict[str, Any]:
    """Create a diagram atomically, mapping temp ids to real ids.

    Each object spec may carry ``temp_id``; connections reference endpoints
    by ``from_temp_id``/``to_temp_id`` (new objects) or ``from_id``/``to_id``
    (existing objects on the page). Optional ``steps`` ({title,
    object_temp_ids?, object_ids?, note?}) and ``groups`` ({name,
    object_temp_ids?, object_ids?, visible?, locked?}) build the story and
    grouping in the same call, so an agent can ship a full presentation at
    once. Everything is validated before anything is added, so a bad spec
    leaves the page untouched.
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
    raw_steps = raw_steps or []
    if not isinstance(raw_steps, list):
        raise ValidationError('"steps" must be an array.')
    if len(raw_steps) > MAX_BATCH_STEPS:
        raise ValidationError(
            f"Too many steps ({len(raw_steps)}; max {MAX_BATCH_STEPS} per call)."
        )
    if len(steps_of(page)) + len(raw_steps) > MAX_STEPS_PER_PAGE:
        raise ValidationError(
            f'Page "{page.get("name")}" would exceed {MAX_STEPS_PER_PAGE} steps.'
        )
    raw_groups = raw_groups or []
    if not isinstance(raw_groups, list):
        raise ValidationError('"groups" must be an array.')
    if len(raw_groups) > MAX_BATCH_GROUPS:
        raise ValidationError(
            f"Too many groups ({len(raw_groups)}; max {MAX_BATCH_GROUPS} per call)."
        )
    if len(groups_of(page)) + len(raw_groups) > MAX_GROUPS_PER_PAGE:
        raise ValidationError(
            f'Page "{page.get("name")}" would exceed {MAX_GROUPS_PER_PAGE} groups.'
        )

    errors: list[str] = []
    built: list[dict[str, Any]] = []
    temp_ids: dict[str, str] = {}  # temp_id -> real id
    # Triggers are validated after every object is built so
    # action.target_temp_id can reference any object in this call.
    pending_triggers: list[tuple[int, dict[str, Any], Any]] = []
    for i, raw in enumerate(raw_objects):
        if not isinstance(raw, dict):
            errors.append(f"objects[{i}]: expected a spec object.")
            continue
        temp_id = raw.get("temp_id", raw.get("tempId"))
        spec = {
            k: v
            for k, v in raw.items()
            if k not in ("temp_id", "tempId", "triggers")
        }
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
        if raw.get("triggers") is not None:
            pending_triggers.append((i, obj, raw["triggers"]))

    existing_ids = {
        o.get("id") for o in page.get("objects", []) or [] if isinstance(o, dict)
    }
    built_ids_all = {o["id"] for o in built}
    for i, obj, raw_triggers in pending_triggers:
        try:
            triggers = _validate_triggers(
                raw_triggers,
                valid_target_ids=existing_ids | built_ids_all,
                self_id=obj["id"],
                temp_ids=temp_ids,
            )
        except ValidationError as err:
            errors.append(f"objects[{i}]: {err}")
            continue
        if triggers:
            obj.setdefault("properties", {})["triggers"] = triggers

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

    built_ids = {o["id"] for o in built}
    planned_steps: list[dict[str, Any]] = []
    for i, raw in enumerate(raw_steps):
        if not isinstance(raw, dict):
            errors.append(f"steps[{i}]: expected an object.")
            continue
        member_ids = _resolve_member_refs(
            raw, temp_ids, existing_ids, f"steps[{i}]", errors
        )
        if member_ids is None:
            continue
        try:
            planned_steps.append(
                _build_step(
                    page, raw.get("title"), member_ids, raw.get("note"),
                    extra_ids=built_ids,
                )
            )
        except ValidationError as err:
            errors.append(f"steps[{i}]: {err}")

    planned_groups: list[dict[str, Any]] = []
    grouped_in_call: set[str] = set()
    for i, raw in enumerate(raw_groups):
        if not isinstance(raw, dict):
            errors.append(f"groups[{i}]: expected an object.")
            continue
        member_ids = _resolve_member_refs(
            raw, temp_ids, existing_ids, f"groups[{i}]", errors
        )
        if member_ids is None:
            continue
        overlap = [oid for oid in member_ids if oid in grouped_in_call]
        if overlap:
            errors.append(
                f"groups[{i}]: object(s) {', '.join(overlap)} already belong to "
                "another group in this diagram; groups cannot nest or overlap."
            )
            continue
        try:
            plan = _plan_group(
                page, raw.get("name"), member_ids,
                raw.get("visible"), raw.get("locked"),
                extra_objects=built,
            )
        except ValidationError as err:
            errors.append(f"groups[{i}]: {err}")
            continue
        grouped_in_call.update(member_ids)
        planned_groups.append(plan)

    if errors:
        raise ValidationError(
            "Diagram rejected, nothing was created. Fix these and retry:\n"
            + "\n".join(errors)
        )

    page.setdefault("objects", []).extend(built)
    connections = [add_connection(page, f, t, label) for f, t, label in planned]
    group_results = [_apply_group_plan(page, plan) for plan in planned_groups]
    if planned_steps:
        page.setdefault("steps", []).extend(planned_steps)
    return {
        "objects": built,
        "connections": connections,
        "steps": planned_steps,
        "groups": group_results,
        "tempIdMap": temp_ids,
    }


# --- Pages ------------------------------------------------------------------


# --- Page features: backgrounds, page groups, document pages -----------------
# Additive format-v1 fields mirroring src/core/pageFeatures.ts. A page
# without background/groupId/kind and a project without pageGroups behave
# exactly as before. Groups (sidebar folders) are organizational only and
# orthogonal to parentPageId nesting; presentation/search order never
# changes. Document pages hold Markdown and keep objects/connections/steps
# empty; kind is chosen at creation (no conversion).


def is_document_page(page: dict[str, Any]) -> bool:
    return page.get("kind") == "document"


def require_canvas_page(page: dict[str, Any], action: str) -> None:
    if is_document_page(page):
        raise ValidationError(
            f'Page "{page.get("name")}" is a document (note) page — it holds '
            f"Markdown, so you cannot {action} it. Use a canvas page, or "
            "update_page with markdown to edit the note."
        )


def validate_background(value: Any) -> dict[str, Any] | None:
    """A background object, or None to clear (classic studio look).

    Shape: {color, pattern: dots|grid|lines|vertical-lines|none, patternColor?,
    gradient?: {from, to, angle}}. Partial objects default color to the
    classic canvas color and pattern to "none" (an explicit background is
    plain unless a pattern is asked for) — same rules as the frontend.
    """
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValidationError(
            '"background" must be an object like {"color": "#171d38", '
            '"pattern": "dots", "gradient": {"from": "#171d38", "to": '
            '"#0c0f1e", "angle": 135}}, or null to clear it.'
        )
    unknown = set(value) - {"color", "pattern", "patternColor", "pattern_color", "gradient"}
    if unknown:
        raise ValidationError(
            f'Unknown background field(s): {", ".join(sorted(unknown))}. '
            "Valid: color, pattern, patternColor, gradient."
        )
    background: dict[str, Any] = {
        "color": _validate_color(value["color"], "background.color")
        if value.get("color") is not None
        else DEFAULT_BACKGROUND_COLOR,
        "pattern": "none",
    }
    pattern = value.get("pattern")
    if pattern is not None:
        if pattern not in BACKGROUND_PATTERNS:
            raise ValidationError(
                f'"background.pattern" must be one of: {", ".join(BACKGROUND_PATTERNS)}.'
            )
        background["pattern"] = pattern
    pattern_color = value.get("patternColor", value.get("pattern_color"))
    if pattern_color is not None:
        background["patternColor"] = _validate_color(
            pattern_color, "background.patternColor"
        )
    gradient = value.get("gradient")
    if gradient is not None:
        if not isinstance(gradient, dict) or "from" not in gradient or "to" not in gradient:
            raise ValidationError(
                '"background.gradient" must be {"from": color, "to": color, '
                '"angle": degrees} or null.'
            )
        angle = gradient.get("angle", 135)
        angle = _finite(angle, "background.gradient.angle")
        background["gradient"] = {
            "from": _validate_color(gradient["from"], "background.gradient.from"),
            "to": _validate_color(gradient["to"], "background.gradient.to"),
            "angle": angle % 360,
        }
    return background


def validate_markdown(value: Any) -> str:
    if not isinstance(value, str):
        raise ValidationError('"markdown" must be a string.')
    if len(value) > MAX_MARKDOWN_LENGTH:
        raise ValidationError(
            f'"markdown" is too long ({len(value)} chars; max {MAX_MARKDOWN_LENGTH}).'
        )
    return value


def page_groups_of(project: dict[str, Any]) -> list[dict[str, Any]]:
    return [g for g in project.get("pageGroups", []) or [] if isinstance(g, dict)]


def find_page_group(project: dict[str, Any], group_id: str) -> dict[str, Any]:
    for group in page_groups_of(project):
        if group.get("id") == group_id:
            return group
    known = ", ".join(
        f"{g.get('id')} ({g.get('name')})" for g in page_groups_of(project)
    ) or "none yet — create one with create_page_group"
    raise ValidationError(f'Page group "{group_id}" not found. Page groups: {known}.')


def page_group_view(project: dict[str, Any], group: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": group.get("id"),
        "name": group.get("name"),
        "color": group.get("color"),
        "collapsed": group.get("collapsed") is True,
        "pageCount": sum(
            1 for p in pages_of(project) if p.get("groupId") == group.get("id")
        ),
        "pageIds": [
            p.get("id") for p in pages_of(project) if p.get("groupId") == group.get("id")
        ],
    }


def create_page_group(
    project: dict[str, Any], name: Any, color: Any = None
) -> dict[str, Any]:
    groups = project.setdefault("pageGroups", [])
    if len(page_groups_of(project)) >= MAX_PAGE_GROUPS:
        raise ValidationError(f"A project can have at most {MAX_PAGE_GROUPS} page groups.")
    group: dict[str, Any] = {"id": uid("pagegroup"), "name": validate_name(name, "group name")}
    if color is not None:
        group["color"] = _validate_color(color, "color")
    groups.append(group)
    return group


def update_page_group(
    project: dict[str, Any],
    group: dict[str, Any],
    *,
    name: Any = None,
    color: Any = None,
    collapsed: Any = None,
) -> dict[str, Any]:
    if name is not None:
        group["name"] = validate_name(name, "group name")
    if color is not None:
        group["color"] = _validate_color(color, "color")
    if collapsed is not None:
        if not isinstance(collapsed, bool):
            raise ValidationError('"collapsed" must be true or false.')
        if collapsed:
            group["collapsed"] = True
        else:
            group.pop("collapsed", None)
    return group


def delete_page_group(project: dict[str, Any], group: dict[str, Any]) -> dict[str, Any]:
    """Delete a folder; its pages become ungrouped, never deleted."""
    ungrouped = []
    for page in pages_of(project):
        if page.get("groupId") == group.get("id"):
            page.pop("groupId", None)
            ungrouped.append(page.get("id"))
    project["pageGroups"] = [
        g for g in project.get("pageGroups", []) or [] if g.get("id") != group.get("id")
    ]
    return {"ungroupedPageIds": ungrouped}


_UNSET = object()


def create_page(
    project: dict[str, Any],
    name: Any,
    parent_page_id: str | None = None,
    *,
    kind: Any = None,
    markdown: Any = None,
    background: Any = None,
    group_id: str | None = None,
) -> dict[str, Any]:
    if kind is not None and kind not in PAGE_KINDS:
        raise ValidationError(f'"kind" must be one of: {", ".join(PAGE_KINDS)}.')
    if markdown is not None and kind != "document":
        raise ValidationError(
            '"markdown" only applies to document pages; pass kind="document".'
        )
    page: dict[str, Any] = {
        "id": uid("page"),
        "name": validate_name(name, "page name"),
        "objects": [],
        "connections": [],
        "groups": [],
        "steps": [],
    }
    if kind == "document":
        page["kind"] = "document"
        page["markdown"] = validate_markdown(markdown) if markdown is not None else ""
    if background is not None:
        validated = validate_background(background)
        if validated is not None:
            page["background"] = validated
    if group_id:
        find_page_group(project, group_id)  # raises with the group list
        page["groupId"] = group_id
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


def update_page(
    project: dict[str, Any],
    page: dict[str, Any],
    *,
    name: Any = None,
    background: Any = _UNSET,
    markdown: Any = _UNSET,
    group_id: Any = _UNSET,
) -> dict[str, Any]:
    """Patch page settings. _UNSET = leave alone; background/group_id accept
    None to clear. Markdown only on document pages; kind never converts."""
    if name is not None:
        page["name"] = validate_name(name, "page name")
    if background is not _UNSET:
        validated = validate_background(background)
        if validated is None:
            page.pop("background", None)
        else:
            page["background"] = validated
    if markdown is not _UNSET:
        if not is_document_page(page):
            raise ValidationError(
                f'Page "{page.get("name")}" is a canvas page; markdown belongs '
                'to document pages (create_page with kind="document"). '
                "Page kind cannot be converted."
            )
        page["markdown"] = validate_markdown(markdown)
    if group_id is not _UNSET:
        if group_id is None:
            page.pop("groupId", None)
        else:
            find_page_group(project, group_id)
            page["groupId"] = group_id
    return page


def page_view(project: dict[str, Any], page: dict[str, Any]) -> dict[str, Any]:
    """Full page detail for get_page: summary fields + markdown/background."""
    summary = next(
        (s for s in page_summaries(project) if s["id"] == page.get("id")), {}
    )
    view = dict(summary)
    if is_document_page(page):
        view["markdown"] = page.get("markdown") or ""
    return view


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
    group_names = {g.get("id"): g.get("name") for g in page_groups_of(project)}

    def summary(page: dict[str, Any], depth: int) -> dict[str, Any]:
        return {
            "id": page.get("id"),
            "name": page.get("name"),
            "parentPageId": page.get("parentPageId"),
            "path": paths.get(page.get("id"), page.get("name")),
            "depth": depth,
            "kind": "document" if is_document_page(page) else "canvas",
            "groupId": page.get("groupId"),
            "groupName": group_names.get(page.get("groupId")),
            "background": page.get("background"),
            "markdownChars": len(page.get("markdown") or "")
            if is_document_page(page)
            else None,
            "objectCount": len(page.get("objects", []) or []),
            "connectionCount": len(page.get("connections", []) or []),
            "stepCount": len(page.get("steps", []) or []),
            "groupCount": len(page.get("groups", []) or []),
        }

    def walk(parent_id: str | None, depth: int) -> None:
        for page in by_parent.get(parent_id, []):
            if page.get("id") in seen:
                continue
            seen.add(page.get("id"))
            ordered.append(summary(page, depth))
            walk(page.get("id"), depth + 1)

    walk(None, 1)
    for page in pages:  # cycle/dangling leftovers stay visible, never lost
        if page.get("id") not in seen:
            seen.add(page.get("id"))
            ordered.append(summary(page, 1))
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
        "stepCount": sum(p["stepCount"] for p in pages),
        "groupCount": sum(p["groupCount"] for p in pages),
        "pageGroups": [
            page_group_view(project, g) for g in page_groups_of(project)
        ],
        "pages": pages,
    }
