"""DOMMAND — a line-based authoring language for Studio projects.

DOMMAND (files: ``*.dommand.txt``) is the text form of a Leklaro
project: one statement per line, ``#`` comments,
quoted strings, ``key:value`` options, and ``\"\"\"`` blocks for code /
Markdown / long text. It exists so a human or an agent can author a
whole project — pages, objects, connections, story steps, animation,
triggers, code — as plain text, and so an existing project can be
exported back to editable text (:func:`project_to_dommand`) and
re-imported (:func:`parse_dommand`) without semantic loss.

Grammar sketch (see ``EXAMPLE`` for a full script)::

    # comment
    project "Name" active:"Intro"
    code project \"\"\"
    studio.log('project code')
    \"\"\"
    page-group "Folder" color:#7c5cff collapsed:true
    page "Intro" bg:#0f172a pattern:dots layout:flow group:"Folder"
    page "Intro" pattern-color:"rgba(148, 163, 255, 0.20)" gradient:#171d38-#0c0f1e@135
    page "Deep dive" parent:"Intro" kind:canvas
    page "Notes" kind:note
    markdown \"\"\"
    # Markdown for the note page
    \"\"\"

    page "Intro"                      # (statements belong to the last page)
    text "Title" id:title size:32 color:#ffffff
    rect "Start" id:start fill:#4f6df5 x:60 y:160 w:220 h:120
    circle "Node" id:node right-of:start gap:80
    note "## Hi" id:note below:start
    image id:img src:https://example.com/a.png alt:"A picture"
    container "Box" id:box portal:"Deep dive"
    drawing id:sketch stroke:#ffb020 stroke-width:3 points:"0,0;40,10;80,0"
    plugin "Card" id:card plugin-id:my-plugin plugin-type:card plugin-icon:"🧩"
    structure cycle "Plan" id:plan items:"Plan|Build|Learn" accent:#7c5cff center:"Loop" reveal:stagger:250:fade
    structure radial "Topic" items:"Branch: a1, a2 | Other: b1"
    quiz "Ich ___ müde." answer:"bin" kind:choice choices:"bin|bist|ist" hint:"…" id:q1
    structure toggles "Explore" id:explore reveal:click-steps:pop
    toggle-item "What is this?" content-type:explanation content:"..."
    toggle-item "Notes" content-type:markdown content:\"\"\"
    ## Hi
    \"\"\"
    toggle-item "How" content-type:workflow steps:"Ask|Check|Done"
    toggle-item "Next" content-type:page page:"Deep dive" content:"Go"
    item "To do" desc:"First" children:"Sketch,Write"
    connect start -> node "then"
    group "Pair" members:start,node
    step "Opening" objects:title,start note:"Say hi" camera:0,0,1
    rect "Animated" animate:slide-in anim-direction:left anim-delay:100
    animate start preset:fade-in duration:700 delay:0 easing:ease-out repeat:1
    keyframes node duration:1200 opacity:"0@0,1@1:ease-out" y:"20@0,0@1"
    trigger start event:click target:node preset:pulse delay:200
    trigger start event:hover kf-duration:900 kf-opacity:"0@0,1@1"
    code start trigger:click \"\"\"
    studio.log('clicked')
    \"\"\"
    portal box -> "Deep dive"

Rules and semantics:

- ``id:name`` gives an object/page/page-group a reference name used by
  ``connect``/``group``/``step``/``trigger``/``portal``/relative
  placement. References may also be a quoted label/name when unique.
  Stored ids are freshly generated on import; ``id:`` is a script-local
  name, not the stored id.
- Objects without ``x:``/``y:`` are auto-laid-out per page
  ``layout:flow|grid|radial`` (default flow), deterministically and
  without overlap. ``right-of:``/``below:``/``left-of:``/``above:``
  place relative to another object (``gap:`` default 60); an explicit
  ``x:`` or ``y:`` overrides that axis.
- ``size:`` is font size. ``w:``/``h:`` (or ``width:``/``height:``) are
  object size. ``fill:``/``color:``/``stroke:`` are CSS colors.
  ``key:none`` clears a property the type would otherwise default
  (used by the exporter to preserve absent properties).
- ``props-json:{...}`` is the escape hatch: extra object properties
  (or extra record fields on project/page/group/step/connect lines)
  as a JSON object. Known property keys are validated exactly like
  ``app.objects`` spec keys; unknown keys are preserved verbatim.
  ``meta-json:{...}`` on an object line sets extra top-level fields.
- This is the canonical grammar taught in ``AGENTS.md`` /
  ``DOMMAND_GRAMMAR_REFERENCE`` (``src/core/dommand.ts``): the TS
  ``DOMMAND_EXAMPLES`` scripts parse here unchanged. A few older Python
  spellings remain accepted as aliases (``gradient:"#a>#b@135"``,
  keyframe ``t:value``, ``trigger A click -> B pulse``,
  ``animate A fade-in``, bare ``code A click``, ``description:``,
  space-separated drawing points, ``reveal-ms:``/``reveal-effect:``);
  the exporter emits the canonical TS forms.
- Validation is delegated to :mod:`app.objects` wherever possible
  (structure configs, backgrounds, animation/keyframes/triggers,
  colors, caps), so a parsed project is one the app accepts as-is.
  Plugin objects are the one manual construction: DOMMAND is user
  authoring, so unlike MCP agents it may mint plugin cards, with the
  frontend's identity normalization (invalid pluginId -> "unknown").
- Errors are friendly and accumulated: every problem is reported as
  ``{"line": int, "message": str, "suggestion": str | None}`` with
  did-you-mean hints, and parsing continues to find more. If any
  error occurred the project is ``None`` — never a half-built project.
"""

from __future__ import annotations

import difflib
import json
import math
import re
from dataclasses import dataclass, field
from typing import Any

from . import objects as domain
from .objects import ValidationError
from .store import PROJECT_FORMAT, PROJECT_FORMAT_VERSION, now, uid

__all__ = ["EXAMPLE", "parse_dommand", "project_to_dommand", "validate_dommand"]

#: File extension for DOMMAND scripts.
FILE_EXTENSION = ".dommand.txt"

EXAMPLE = '''\
# DOMMAND example — a whole project as plain text.
project "How DNS Works" active:"Intro"
code project """
studio.log('project code runs from Code Studio')
"""

page-group "Guides" color:#7c5cff
page "Intro" bg:#0f172a pattern:dots layout:flow group:"Guides"
text "How DNS Works" id:title size:36 color:#ffffff
rect "You type a name" id:ask fill:#4f6df5
circle "Resolver" id:resolver right-of:ask gap:90
rect "Root server" id:root right-of:resolver gap:90
note "## Remember\\n\\nAnswers are **cached**." id:cache below:resolver
container "Deep dive" id:deep portal:"Resolvers"
structure cycle "The lookup loop" id:loop items:"Ask|Resolve|Cache|Answer" accent:#7c5cff center:"DNS" reveal:stagger:250:fade
quiz "What does DNS return?" answer:"An IP address" kind:choice choices:"An IP address|A web page|A password" id:dns-quiz
slider "Lookups" name:lookups value:120 min:0 max:500 step:10 unit:"/day" id:lookups-slider
chart "Cache hits" kind:bar data:"Cached:round(lookups * 0.8)|Fresh:round(lookups * 0.2)" id:cache-chart
equation "Cache formula" id:cache-equation size:28
state "hits = \\\\frac{cached}{cached + fresh}"
state "hits = \\\\frac{\\\\highlight{cached}}{lookups}"
connect ask -> resolver "query"
connect resolver -> root "who knows?"
group "Query path" members:ask,resolver,root
step "The question" objects:title,ask note:"Start with the name."
step "The answer" objects:resolver,root,cache
animate title preset:fade-in duration:600 easing:ease-out
keyframes cache duration:1200 opacity:"0@0,1@1" y:"24@0,0@1"
trigger ask event:click target:resolver preset:pulse delay:150
code resolver trigger:click """
studio.log('resolver clicked')
"""

page "Resolvers" parent:"Intro" bg:#10121d pattern:grid layout:grid gradient:#171d38-#0c0f1e@135
rect "Recursive" id:recursive fill:#0ea47a
rect "Authoritative" id:authoritative fill:#ffb020 color:#3a2f10
connect recursive -> authoritative "asks"

page "Notes" kind:note group:"Guides"
markdown """
# DNS notes

- Names are cached with a TTL.
- The resolver does the walking.
"""
'''

# --- vocabulary -------------------------------------------------------------

_COMMANDS = (
    "project", "page", "page-group", "note-page", "background",
    "circle", "rect", "shape", "text", "note", "image", "container",
    "drawing", "plugin", "structure", "chart", "slider", "equation", "state", "item", "toggle-item", "quiz",
    "connect", "group", "step", "animate", "keyframes", "trigger",
    "trigger-json", "code", "portal", "markdown", "content",
)
_COMMAND_ALIASES = {"pagegroup": "page-group", "folder": "page-group",
                    "conn": "connect", "anim": "animate",
                    "toggle-item": "item"}
_OBJECT_COMMANDS = ("circle", "rect", "shape", "text", "note", "image",
                    "container", "drawing", "plugin", "structure", "chart",
                    "slider", "equation", "quiz")
_LAYOUTS = ("flow", "grid", "radial")
_PAGE_KINDS = {"canvas": "canvas", "note": "document",
               "document": "document", "doc": "document"}
_ALIAS_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
_OPTION_RE = re.compile(r"^([a-z][a-z0-9-]*):(.*)$", re.DOTALL)
_PLUGIN_ID_RE = re.compile(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$")
_PLUGIN_DEFAULTS: dict[str, Any] = {
    "text": "Plugin card", "fill": "#2a2e45", "color": "#f4f4f8",
    "fontSize": 16, "pluginId": "unknown", "pluginType": "card",
    "pluginTitle": "Plugin card", "pluginIcon": "🧩",
}
_PLUGIN_SIZE = {"width": 220, "height": 150}
_CLEAR = object()  # sentinel for key:none


def _issue(line: int, message: str, suggestion: str | None = None) -> dict[str, Any]:
    return {"line": line, "message": message, "suggestion": suggestion}


def _did_you_mean(word: str, candidates: Any) -> str | None:
    match = difflib.get_close_matches(word, list(candidates), n=1, cutoff=0.5)
    return f'Did you mean "{match[0]}"?' if match else None


def _slug(text: str, fallback: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:32].strip("-")
    if not slug:
        slug = fallback
    if slug[0].isdigit():
        slug = f"{fallback}-{slug}"
    return slug


def _unique_alias(base: str, taken: set[str]) -> str:
    alias, n = base, 2
    while alias in taken:
        alias = f"{base}-{n}"
        n += 1
    taken.add(alias)
    return alias


def _num(value: Any) -> int | float:
    number = float(value)
    return int(number) if number.is_integer() else number


def _fmt_num(value: Any) -> str:
    return str(_num(value)) if isinstance(value, (int, float)) else str(value)


def _quote(value: Any) -> str:
    return json.dumps(str(value), ensure_ascii=False)


_BARE_SAFE_RE = re.compile(r"^[A-Za-z0-9_#@%.,/+:-]+$")


def _bare_or_quote(value: Any) -> str:
    text = str(value)
    return text if text and _BARE_SAFE_RE.match(text) else _quote(text)


def _list_value(raw: Any) -> list[str]:
    """A comma list, or a JSON array string when an entry has a comma
    (canonical TS list form for members:/objects:/children:)."""
    text = str(raw).strip()
    if text.startswith("["):
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = None
        if isinstance(parsed, list):
            return [str(entry) for entry in parsed]
    return [part.strip() for part in text.split(",") if part.strip()]


# --- tokenizer --------------------------------------------------------------


@dataclass
class _Token:
    text: str
    quoted: bool = False        # the whole token was one quoted string
    value_quoted: bool = False  # form key:"quoted value"


@dataclass
class _Statement:
    tokens: list[_Token]
    line: int
    block: str | None = None    # """ ... """ content, if present


_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f",
            '"': '"', "'": "'", "\\": "\\", "/": "/"}


def _decode_quoted(raw: str, line: int, errors: list[dict[str, Any]]) -> str:
    """Decode the inside of a quoted string (JSON-ish escapes)."""
    out: list[str] = []
    i = 0
    while i < len(raw):
        char = raw[i]
        if char != "\\" or i + 1 >= len(raw):
            out.append(char)
            i += 1
            continue
        esc = raw[i + 1]
        if esc == "u" and i + 5 < len(raw) + 1 and len(raw) >= i + 6:
            try:
                out.append(chr(int(raw[i + 2:i + 6], 16)))
                i += 6
                continue
            except ValueError:
                pass
        if esc in _ESCAPES:
            out.append(_ESCAPES[esc])
        else:
            errors.append(_issue(
                line, f'Unknown escape "\\{esc}" in quoted string.',
                'Use \\n, \\t, \\", or \\\\ — or a """ block for long text.'))
            out.append(esc)
        i += 2
    return "".join(out)


def _scan_quoted(s: str, i: int, line: int,
                 errors: list[dict[str, Any]]) -> tuple[str, int]:
    """Scan a quoted string starting at s[i]; return (decoded, next_i)."""
    quote = s[i]
    j = i + 1
    raw: list[str] = []
    while j < len(s):
        char = s[j]
        if char == "\\" and j + 1 < len(s):
            raw.append(s[j:j + 2])
            j += 2
            continue
        if char == quote:
            return _decode_quoted("".join(raw), line, errors), j + 1
        raw.append(char)
        j += 1
    errors.append(_issue(line, "Unterminated quoted string.",
                         'Close the quote, or use a """ block for long text.'))
    return _decode_quoted("".join(raw), line, errors), j


def _scan_balanced(s: str, i: int, line: int,
                   errors: list[dict[str, Any]]) -> tuple[str, int]:
    """Scan a balanced {...} / [...] run (for props-json:{...})."""
    pairs = {"{": "}", "[": "]"}
    stack = [pairs[s[i]]]
    j = i + 1
    while j < len(s) and stack:
        char = s[j]
        if char in "\"'":
            _, j = _scan_quoted(s, j, line, errors)
            continue
        if char in pairs:
            stack.append(pairs[char])
        elif char == stack[-1]:
            stack.pop()
        j += 1
    if stack:
        errors.append(_issue(line, "Unbalanced braces in JSON value.",
                             "Check the props-json:{...} object closes."))
    return s[i:j], j


def _tokenize(s: str, line: int, errors: list[dict[str, Any]]) -> list[_Token]:
    tokens: list[_Token] = []
    i, n = 0, len(s)
    while i < n:
        while i < n and s[i] in " \t":
            i += 1
        if i >= n:
            break
        if s[i] == "#":  # comment runs to end of line
            break
        if s[i] == ";":
            tokens.append(_Token(";"))
            i += 1
            continue
        segments: list[tuple[str, str]] = []  # (bare|quoted, text)
        while i < n and s[i] not in " \t;":
            char = s[i]
            at_value_start = not segments or segments[-1][1].endswith(":")
            if char in "\"'" and (at_value_start or char == '"'):
                decoded, i = _scan_quoted(s, i, line, errors)
                segments.append(("quoted", decoded))
            elif char in "{[":
                raw, i = _scan_balanced(s, i, line, errors)
                segments.append(("bare", raw))
            else:
                j = i
                while j < n and s[j] not in " \t;\"{[":
                    if s[j] == "'" and s[j - 1] == ":":
                        break
                    j += 1
                segments.append(("bare", s[i:j]))
                i = j
        text = "".join(part for _, part in segments)
        quoted = len(segments) == 1 and segments[0][0] == "quoted"
        value_quoted = (
            len(segments) == 2 and segments[0][0] == "bare"
            and segments[0][1].endswith(":") and segments[1][0] == "quoted"
        )
        tokens.append(_Token(text, quoted=quoted, value_quoted=value_quoted))
    return tokens


def _statements(script: str, errors: list[dict[str, Any]]) -> list[_Statement]:
    """Split a script into statements, extracting \"\"\" blocks."""
    statements: list[_Statement] = []
    lines = script.splitlines()
    i = 0
    while i < len(lines):
        raw = lines[i]
        line_no = i + 1
        i += 1
        if '"""' not in raw:
            tokens = _tokenize(raw, line_no, errors)
            group: list[_Token] = []
            for token in tokens + [_Token(";")]:
                if token.text == ";" and not token.quoted:
                    if group:
                        statements.append(_Statement(group, line_no))
                    group = []
                else:
                    group.append(token)
            continue
        head, _, tail = raw.partition('"""')
        if '"""' in tail:  # inline block: code x """..."""
            content, _, rest = tail.partition('"""')
            rest_tokens = _tokenize(rest, line_no, errors)
            if rest_tokens:
                errors.append(_issue(
                    line_no, "Unexpected text after the closing \"\"\".",
                    "Put the next statement on its own line."))
            statements.append(_key_block_statement(
                head, line_no, content, errors))
            continue
        parts: list[str] = [tail] if tail else []
        closed = False
        while i < len(lines):
            inner = lines[i]
            i += 1
            if '"""' in inner:
                before, _, after = inner.partition('"""')
                parts.append(before)
                if _tokenize(after, i, errors):
                    errors.append(_issue(
                        i, "Unexpected text after the closing \"\"\".",
                        "Put the next statement on its own line."))
                closed = True
                break
            parts.append(inner)
        if not closed:
            errors.append(_issue(
                line_no, "Unterminated \"\"\" block.",
                "Close the block with a line containing only \"\"\"."))
        content = "\n".join(parts)
        if content.endswith("\n"):
            content = content[:-1]
        statements.append(_key_block_statement(head, line_no, content, errors))
    return statements


def _key_block_statement(head: str, line: int, content: str,
                         errors: list[dict[str, Any]]) -> _Statement:
    """A statement with a \"\"\" block.

    Canonical ``key:\"\"\"`` (e.g. ``content:\"\"\"`` on a toggle-item) makes
    the block that option's value; any other head keeps it as the
    statement block (``code x trigger:click \"\"\"``, ``note [props] \"\"\"``).
    """
    tokens = _tokenize(head, line, errors)
    if tokens and not tokens[-1].quoted:
        match = _OPTION_RE.match(tokens[-1].text)
        if match and match.group(2) == "" \
                and head.rstrip().endswith(tokens[-1].text):
            tokens[-1] = _Token(f"{match.group(1)}:{content}",
                                value_quoted=True)
            return _Statement(tokens, line)
    return _Statement(tokens, line, block=content)


# --- option parsing ---------------------------------------------------------

# key -> canonical key, applied on every command that accepts either form.
_KEY_ALIASES = {
    "width": "w", "height": "h", "font-size": "size", "fontsize": "size",
    "center-label": "center", "duration-ms": "duration",
    "delay-ms": "delay", "stroke-width": "stroke-width",
    "pattern-color": "pattern-color", "bg-color": "bg",
    "background": "bg", "members": "members", "objects": "objects",
    # Canonical TS escape hatches / aliases, mapped to the Python names
    # for the same slots (extra-json ~ props-json, obj-json ~ meta-json,
    # item-json ~ item props-json, desc ~ description).
    "extra-json": "props-json", "obj-json": "meta-json",
    "item-json": "props-json", "desc": "description",
}
# Bare flag props (``locked`` == ``locked:true``), as in the TS grammar.
_FLAG_OPTIONS = {"locked", "visible", "collapsed", "show-title", "active"}


@dataclass
class _Options:
    values: dict[str, Any] = field(default_factory=dict)  # str | _CLEAR
    quoted: dict[str, bool] = field(default_factory=dict)

    def get(self, key: str, default: Any = None) -> Any:
        return self.values.get(key, default)

    def has(self, key: str) -> bool:
        return key in self.values

    def is_clear(self, key: str) -> bool:
        return self.values.get(key) is _CLEAR


def _split_options(tokens: list[_Token], allowed: set[str], line: int,
                   command: str, errors: list[dict[str, Any]],
                   clearable: set[str] | None = None,
                   ) -> tuple[list[_Token], _Options]:
    """Split positional tokens from key:value options, validating keys."""
    positional: list[_Token] = []
    options = _Options()
    clearable = clearable or set()
    for token in tokens:
        match = None if token.quoted else _OPTION_RE.match(token.text)
        if match is None and not token.quoted \
                and token.text in _FLAG_OPTIONS and token.text in allowed:
            key = token.text
            if key in options.values:
                errors.append(_issue(
                    line, f'Duplicate option "{key}:" on {command}.',
                    "Give each option once."))
                continue
            options.values[key] = "true"
            options.quoted[key] = False
            continue
        if match is None:
            positional.append(token)
            continue
        key, value = match.group(1), match.group(2)
        key = _KEY_ALIASES.get(key, key)
        if key not in allowed:
            errors.append(_issue(
                line, f'Unknown option "{key}:" on {command}.',
                _did_you_mean(key, allowed)
                or f"Valid options: {', '.join(sorted(allowed))}."))
            continue
        if key in options.values:
            errors.append(_issue(line, f'Duplicate option "{key}:" on {command}.',
                                 "Give each option once."))
            continue
        if value == "none" and not token.value_quoted:
            if key not in clearable:
                errors.append(_issue(
                    line, f'"{key}:none" is not allowed here.',
                    "none only clears a defaulted property "
                    f"({', '.join(sorted(clearable)) or 'none on this command'})."))
                continue
            options.values[key] = _CLEAR
        else:
            options.values[key] = value
        options.quoted[key] = token.value_quoted
    return positional, options


class _Parser:
    """Collects declarations, then finalizes them into a project dict."""

    def __init__(self, script: str) -> None:
        self.script = script
        self.errors: list[dict[str, Any]] = []
        self.warnings: list[dict[str, Any]] = []
        self.project_name: str | None = None
        self.project_line = 1
        self.project_seen = False
        self.active_ref: str | None = None
        self.active_by_id = False
        self.project_id: str | None = None
        self.project_created: str | None = None
        self.project_updated: str | None = None
        self.project_code: str | None = None
        self.project_props: dict[str, Any] | None = None
        self.pages: list[dict[str, Any]] = []
        self.page_groups: list[dict[str, Any]] = []
        self.current: dict[str, Any] | None = None
        self.last_structure: dict[str, Any] | None = None
        self.last_item: dict[str, Any] | None = None
        self.last_equation: dict[str, Any] | None = None

    # -- diagnostics ---------------------------------------------------------
    def error(self, line: int, message: str, suggestion: str | None = None) -> None:
        self.errors.append(_issue(line, message, suggestion))

    def warn(self, line: int, message: str, suggestion: str | None = None) -> None:
        self.warnings.append(_issue(line, message, suggestion))

    def fail(self, line: int, err: Exception, suggestion: str | None = None) -> None:
        self.error(line, str(err), suggestion)

    # -- value coercion ------------------------------------------------------
    def number(self, value: Any, line: int, key: str) -> int | float | None:
        try:
            number = float(value)
        except (TypeError, ValueError):
            self.error(line, f'"{key}:" must be a number, got "{value}".',
                       f"Example: {key}:120")
            return None
        if not math.isfinite(number):
            self.error(line, f'"{key}:" must be a finite number.')
            return None
        return _num(number)

    def boolean(self, value: Any, line: int, key: str) -> bool | None:
        lowered = str(value).lower()
        if lowered in ("true", "yes", "on", "1"):
            return True
        if lowered in ("false", "no", "off", "0"):
            return False
        self.error(line, f'"{key}:" must be true or false, got "{value}".')
        return None

    def json_object(self, value: Any, line: int, key: str) -> dict[str, Any] | None:
        try:
            parsed = json.loads(str(value))
        except ValueError as err:
            self.error(line, f'"{key}:" is not valid JSON ({err}).',
                       'Example: props-json:{"custom": 1}')
            return None
        if not isinstance(parsed, dict):
            self.error(line, f'"{key}:" must be a JSON object {{...}}.')
            return None
        return parsed

    def alias(self, value: Any, line: int, taken: set[str],
              what: str) -> str | None:
        name = str(value)
        if not name:
            self.error(line, f'Invalid {what} name "{name}".',
                       "Use letters, digits, - and _ (no spaces): id:my-name")
            return None
        if name in taken:
            self.error(line, f'Duplicate {what} name "{name}".',
                       "Names must be unique so references stay unambiguous.")
            return None
        taken.add(name)
        return name

    # -- page scaffolding ----------------------------------------------------
    def new_page(self, name: str, line: int) -> dict[str, Any]:
        page: dict[str, Any] = {
            "name": name, "line": line, "alias": None, "layout": "flow",
            "kind": "canvas", "markdown": None, "background": None,
            "parent_ref": None, "group_ref": None, "props": None,
            "parent_by_id": False, "group_by_id": False, "active": False,
            "objects": [], "aliases": {}, "pending": [],
            "dict": None,
        }
        self.pages.append(page)
        self.current = page
        self.last_structure = None
        self.last_item = None
        self.last_equation = None
        return page

    def require_page(self, line: int, what: str) -> dict[str, Any]:
        if self.current is None:
            self.warn(line, f'{what} before any page line; '
                            'created an implicit page "Page 1".',
                      'Start with: page "Page 1"')
            return self.new_page("Page 1", line)
        return self.current

    # -- declaration parsing ---------------------------------------------------
    def parse(self) -> None:
        statements = _statements(self.script, self.errors)
        if not statements and not self.errors:
            self.error(1, "Empty DOMMAND script.",
                       'Start with: project "My Project" then page "Intro"')
        for statement in statements:
            if not statement.tokens:
                if statement.block is not None:
                    self.error(statement.line, "A \"\"\" block needs a command "
                                               "before it, like: code hero \"\"\"",
                               "See the EXAMPLE script for block forms.")
                continue
            command = statement.tokens[0].text.lower()
            command = _COMMAND_ALIASES.get(command, command)
            if command not in ("state", "equation", "connect", "group",
                               "step", "animate", "keyframes", "trigger",
                               "portal", "code", "trigger-json"):
                self.last_equation = None
            rest = statement.tokens[1:]
            line = statement.line
            if command == "project":
                self._declare_project(rest, statement)
            elif command in ("page", "note-page"):
                self._declare_page(rest, statement, force_note=command == "note-page")
            elif command == "page-group":
                self._declare_page_group(rest, statement)
            elif command in _OBJECT_COMMANDS:
                if command == "text" and self._maybe_set_text(rest, statement):
                    continue
                self._declare_object(command, rest, statement)
            elif command == "item":
                self._declare_item(rest, statement)
            elif command == "state":
                self._declare_state(rest, statement)
            elif command in ("connect", "group", "step", "animate",
                             "keyframes", "trigger", "portal"):
                self._declare_pending(command, rest, statement)
            elif command == "background":
                self._declare_background(rest, statement)
            elif command == "trigger-json":
                self._declare_trigger_json(rest, statement)
            elif command == "code":
                self._declare_code(rest, statement)
            elif command == "markdown":
                self._declare_markdown(rest, statement)
            elif command == "content":
                self._declare_content(rest, statement)
            else:
                self.error(line, f'Unknown command "{statement.tokens[0].text}".',
                           _did_you_mean(command, _COMMANDS)
                           or "Commands: " + ", ".join(_COMMANDS) + ".")

    @staticmethod
    def _label(positional: list[_Token]) -> str | None:
        if not positional:
            return None
        return " ".join(token.text for token in positional)

    def _declare_project(self, rest: list[_Token], st: _Statement) -> None:
        positional, options = _split_options(
            rest, {"id", "active", "active-id", "created", "updated",
                   "version", "format", "props-json"},
            st.line, "project", self.errors)
        if self.project_seen:
            self.error(st.line, "Duplicate project line.",
                       "A DOMMAND script describes one project.")
            return
        self.project_seen = True
        self.project_line = st.line
        self.project_name = self._label(positional)
        if options.has("id"):
            self.project_id = str(options.get("id"))
        if options.has("created"):
            self.project_created = str(options.get("created"))
        if options.has("updated"):
            self.project_updated = str(options.get("updated"))
        if options.has("active") and options.has("active-id"):
            self.error(st.line, "Give only one of active: / active-id:.")
        if options.has("active"):
            self.active_ref = str(options.get("active"))
        if options.has("active-id"):
            self.active_ref = str(options.get("active-id"))
            self.active_by_id = True
        if options.has("props-json"):
            self.project_props = self.json_object(
                options.get("props-json"), st.line, "props-json")
        if st.block is not None:
            self.project_code = st.block

    def _declare_page(self, rest: list[_Token], st: _Statement,
                      force_note: bool = False) -> None:
        allowed = {"id", "bg", "pattern", "pattern-color", "gradient",
                   "gradient-from", "gradient-to", "gradient-angle",
                   "layout", "group", "group-id", "parent", "parent-id",
                   "kind", "markdown", "active", "props-json"}
        positional, options = _split_options(
            rest, allowed, st.line, "page", self.errors)
        name = self._label(positional)
        if not name:
            self.error(st.line, "A page needs a name.", 'Example: page "Intro"')
            name = f"Page {len(self.pages) + 1}"
        page = self.new_page(name, st.line)
        if options.has("id"):
            taken = {p["alias"] for p in self.pages if p["alias"]}
            page["alias"] = self.alias(options.get("id"), st.line, taken, "page")
        kind_value = str(options.get("kind", "note" if force_note else "canvas")).lower()
        if kind_value not in _PAGE_KINDS:
            self.error(st.line, f'Unknown page kind "{kind_value}".',
                       _did_you_mean(kind_value, _PAGE_KINDS)
                       or "kind:canvas (objects) or kind:note (Markdown).")
        else:
            page["kind"] = _PAGE_KINDS[kind_value]
        layout = str(options.get("layout", "flow")).lower()
        if layout not in _LAYOUTS:
            self.error(st.line, f'Unknown layout "{layout}".',
                       _did_you_mean(layout, _LAYOUTS)
                       or "layout:flow, layout:grid, or layout:radial.")
        else:
            page["layout"] = layout
        background: dict[str, Any] = {}
        if options.has("bg"):
            background["color"] = options.get("bg")
        if options.has("pattern"):
            background["pattern"] = str(options.get("pattern")).lower()
        if options.has("pattern-color"):
            background["patternColor"] = options.get("pattern-color")
        gradient = self._gradient(options, st.line)
        if gradient is not None:
            background["gradient"] = gradient
        page["background"] = background or None
        if options.has("parent") and options.has("parent-id"):
            self.error(st.line, "Give only one of parent: / parent-id:.")
        if options.has("parent"):
            page["parent_ref"] = str(options.get("parent"))
        if options.has("parent-id"):
            page["parent_ref"] = str(options.get("parent-id"))
            page["parent_by_id"] = True
        if options.has("group") and options.has("group-id"):
            self.error(st.line, "Give only one of group: / group-id:.")
        if options.has("group"):
            page["group_ref"] = str(options.get("group"))
        if options.has("group-id"):
            page["group_ref"] = str(options.get("group-id"))
            page["group_by_id"] = True
        if options.has("active"):
            active = self.boolean(options.get("active"), st.line, "active")
            page["active"] = bool(active)
        if options.has("markdown"):
            if page["kind"] != "document":
                self.error(st.line, "markdown: on a canvas page.",
                           'Add kind:note to the page line, e.g. page "Notes" kind:note')
            page["markdown"] = str(options.get("markdown"))
        if options.has("props-json"):
            page["props"] = self.json_object(
                options.get("props-json"), st.line, "props-json")
        if st.block is not None:
            if page["kind"] != "document":
                self.error(st.line, "A Markdown block on a canvas page.",
                           'Add kind:note to the page line, e.g. page "Notes" kind:note')
            if page["markdown"] is not None:
                self.error(st.line, "Markdown given twice (markdown: and block).")
            page["markdown"] = st.block
        if any(p is not page and p["name"] == name for p in self.pages):
            self.warn(st.line, f'Duplicate page name "{name}".',
                      "References by name become ambiguous; give pages id: names.")

    def _gradient(self, options: _Options, line: int) -> dict[str, Any] | None:
        if options.has("gradient"):
            raw = str(options.get("gradient"))
            # Canonical: gradient:#171d38-#0c0f1e@135. Legacy Python
            # gradient:"#a>#b@135" and gradient:#a->#b@135 also accepted.
            match = (re.match(r"^(.+?)->(.+?)(?:@(-?[\d.]+))?$", raw)
                     or re.match(r"^(.+?)>(.+?)(?:@(-?[\d.]+))?$", raw)
                     or re.match(r"^(.+)-([^-]+)@(-?[\d.]+)$", raw)
                     or re.match(r"^(#[0-9a-fA-F]+)-(#[0-9a-fA-F]+)$", raw))
            if not match:
                self.error(line, f'Bad gradient "{raw}".',
                           "Example: gradient:#171d38-#0c0f1e@135")
                return None
            angle = match.group(3) if match.lastindex and match.lastindex >= 3 else None
            return {"from": match.group(1), "to": match.group(2),
                    "angle": float(angle) if angle else 90}
        if options.has("gradient-from") or options.has("gradient-to"):
            if not (options.has("gradient-from") and options.has("gradient-to")):
                self.error(line, "gradient-from: and gradient-to: go together.")
                return None
            angle = self.number(options.get("gradient-angle", 90), line,
                                "gradient-angle")
            return {"from": options.get("gradient-from"),
                    "to": options.get("gradient-to"),
                    "angle": angle if angle is not None else 90}
        return None

    def _declare_background(self, rest: list[_Token], st: _Statement) -> None:
        """``background [bg:..] [pattern:..] [gradient:..]`` restyles the
        current page (canonical TS command)."""
        allowed = {"bg", "color", "pattern", "pattern-color", "gradient",
                   "gradient-from", "gradient-to", "gradient-angle"}
        positional, options = _split_options(
            rest, allowed, st.line, "background", self.errors)
        if positional:
            self.error(st.line, "background takes only key:value props.",
                       "Example: background bg:#0f172a pattern:dots")
        page = self.require_page(st.line, "A background statement")
        background = dict(page["background"] or {})
        if options.has("bg"):
            background["color"] = options.get("bg")
        if options.has("color"):
            background["color"] = options.get("color")
        if options.has("pattern"):
            background["pattern"] = str(options.get("pattern")).lower()
        if options.has("pattern-color"):
            background["patternColor"] = options.get("pattern-color")
        gradient = self._gradient(options, st.line)
        if gradient is not None:
            background["gradient"] = gradient
        if not background:
            self.warn(st.line, "background line with no bg:/pattern:/"
                               "gradient: props; nothing changed.")
        page["background"] = background or None

    def _declare_trigger_json(self, rest: list[_Token],
                              st: _Statement) -> None:
        """``trigger-json A "<json>"`` — a whole trigger entry verbatim."""
        positional, _options = _split_options(
            rest, set(), st.line, "trigger-json", self.errors)
        if len(positional) < 2:
            self.error(st.line, "trigger-json needs an object and a JSON "
                                "trigger.",
                       'Example: trigger-json hero "{\\"event\\":\\"click\\",'
                       '\\"action\\":{\\"type\\":\\"animate\\"}}"')
            return
        raw = positional[1].text
        try:
            trigger = json.loads(raw)
        except ValueError as err:
            self.error(st.line, f"trigger-json is not valid JSON ({err}).")
            return
        if not isinstance(trigger, dict):
            self.error(st.line, "trigger-json must be a JSON object {...}.")
            return
        page = self.require_page(st.line, "A trigger-json statement")
        page["pending"].append({
            "kind": "trigger-json", "line": st.line,
            "ref": positional[0].text, "trigger": trigger,
        })

    def _declare_page_group(self, rest: list[_Token], st: _Statement) -> None:
        positional, options = _split_options(
            rest, {"id", "color", "collapsed", "props-json"},
            st.line, "page-group", self.errors)
        name = self._label(positional)
        if not name:
            self.error(st.line, "A page-group needs a name.",
                       'Example: page-group "Guides" color:#7c5cff')
            return
        group: dict[str, Any] = {"name": name, "line": st.line, "alias": None,
                                 "color": options.get("color"),
                                 "collapsed": None, "props": None, "dict": None}
        if options.has("id"):
            taken = {g["alias"] for g in self.page_groups if g["alias"]}
            group["alias"] = self.alias(options.get("id"), st.line, taken,
                                        "page-group")
        if options.has("collapsed"):
            group["collapsed"] = self.boolean(
                options.get("collapsed"), st.line, "collapsed")
        if options.has("props-json"):
            group["props"] = self.json_object(
                options.get("props-json"), st.line, "props-json")
        if any(g["name"] == name for g in self.page_groups):
            self.warn(st.line, f'Duplicate page-group name "{name}".',
                      "References by name become ambiguous; use id: names.")
        self.page_groups.append(group)

    _OBJECT_COMMON = {"id", "x", "y", "w", "h", "fill", "color", "size",
                      "rotation", "visible", "locked", "props-json",
                      "meta-json", "children", "right-of", "below",
                      "left-of", "above", "gap", "code", "code-trigger",
                      "animate", "anim-delay", "anim-duration",
                      "anim-easing", "anim-repeat", "anim-direction",
                      "text", "label", "group", "group-id", "exploded-from"}
    _OBJECT_EXTRA = {
        "rect": {"shape"}, "circle": {"shape"}, "shape": {"shape"},
        "text": set(), "note": set(),
        "container": {"portal", "linked-page", "linked-page-id"},
        "image": {"src", "alt"},
        "drawing": {"stroke", "stroke-width", "points"},
        "plugin": {"plugin-id", "plugin-type", "plugin-title", "plugin-icon",
                   "plugin", "type", "title", "icon"},
        "structure": {"kind", "items", "direction", "variant", "accent",
                      "center", "show-title", "reveal", "reveal-ms",
                      "reveal-effect", "reveal-order", "structure-json"},
        "quiz": {"answer", "kind", "choices", "hint", "explanation",
                 "shape"},
        "chart": {"kind", "data", "data-json", "x-label", "y-label",
                  "values", "chart-json"},
        "slider": {"name", "value", "min", "max", "step", "unit",
                   "slider-json"},
        "equation": {"states", "latex", "display", "align", "state-index",
                     "equation-json"},
    }
    _OBJECT_CLEARABLE = {"fill", "color", "size", "text", "shape", "src",
                         "alt", "stroke", "stroke-width", "points",
                         "plugin-id", "plugin-type", "plugin-title",
                         "plugin-icon"}

    def _declare_object(self, command: str, rest: list[_Token],
                        st: _Statement) -> None:
        page = self.require_page(st.line, f"A {command} object")
        if page["kind"] == "document":
            self.error(st.line,
                       f'Cannot put a {command} object on note page '
                       f'"{page["name"]}" — it holds Markdown.',
                       "Add a canvas page first: page \"Canvas\"")
            return
        allowed = self._OBJECT_COMMON | self._OBJECT_EXTRA[command]
        positional, options = _split_options(
            rest, allowed, st.line, command, self.errors,
            clearable=self._OBJECT_CLEARABLE & allowed)
        obj_type = {"rect": "shape", "circle": "shape"}.get(command, command)
        shape_kind = command if command in ("rect", "circle") else None
        if command == "quiz":
            # quiz "Q" answer:"A" creates a text object (text = question);
            # shape:rect|circle makes it a shape block instead.
            obj_type = "text"
            if options.has("shape"):
                if options.get("shape") in ("rect", "circle"):
                    obj_type = "shape"
                    shape_kind = str(options.get("shape"))
                elif not options.is_clear("shape"):
                    self.error(st.line,
                               f'Unknown shape "{options.get("shape")}".',
                               "shape:rect or shape:circle.")
        structure_kind = None
        if command == "shape" and positional and not positional[0].quoted \
                and positional[0].text in ("rect", "circle"):
            shape_kind = positional[0].text
            positional = positional[1:]
        if command == "structure":
            if positional and not positional[0].quoted \
                    and (len(positional) > 1 or not options.has("kind")):
                structure_kind = positional[0].text.lower()
                positional = positional[1:]
            if options.has("kind"):
                if structure_kind and structure_kind != str(options.get("kind")).lower():
                    self.error(st.line, "Structure kind given twice "
                                        f'("{structure_kind}" and kind:).')
                structure_kind = str(options.get("kind")).lower()
            if not structure_kind:
                self.error(st.line, "A structure needs a kind.",
                           "Example: structure cycle \"Plan\" items:\"A|B|C\" — kinds: "
                           + ", ".join(domain.STRUCTURE_KINDS) + ".")
            elif structure_kind not in domain.STRUCTURE_KINDS:
                self.error(st.line, f'Unknown structure kind "{structure_kind}".',
                           _did_you_mean(structure_kind, domain.STRUCTURE_KINDS)
                           or "Kinds: " + ", ".join(domain.STRUCTURE_KINDS) + ".")
        label = self._label(positional)
        decl: dict[str, Any] = {
            "command": command, "type": obj_type, "shape": shape_kind,
            "structure_kind": structure_kind, "label": label,
            "line": st.line, "options": options, "alias": None,
            "items": [], "states": [], "block_text": st.block, "dict": None,
            "placed": False, "position": None,
        }
        if options.has("id"):
            taken = {o["alias"] for o in page["objects"] if o["alias"]}
            decl["alias"] = self.alias(options.get("id"), st.line, taken,
                                       "object")
        page["objects"].append(decl)
        if command == "structure":
            self.last_structure = decl
            self.last_item = None
        if command == "equation":
            self.last_equation = decl

    def _declare_item(self, rest: list[_Token], st: _Statement) -> None:
        if self.last_structure is None:
            self.error(st.line, "An item line with no structure before it.",
                       'Put item lines right after a structure line.')
            return
        allowed = {"id", "description", "color", "icon", "children",
                   "content-type", "content", "page", "page-id", "steps",
                   "label", "props-json"}
        positional, options = _split_options(
            rest, allowed, st.line, "item", self.errors)
        label = self._label(positional)
        if not label and options.has("label"):
            label = str(options.get("label"))
        if not label:
            self.error(st.line, "A structure item needs a label.",
                       'Example: item "Plan" description:"Decide first"')
            return
        item = {"label": label, "line": st.line, "options": options,
                "block_content": st.block}
        self.last_structure["items"].append(item)
        self.last_item = item

    def _declare_state(self, rest: list[_Token], st: _Statement) -> None:
        if self.last_equation is None:
            self.error(st.line, "A state line with no equation before it.",
                       'Put state lines right after an equation line: '
                       'equation "Derivation" then state "x^2 = 1".')
            return
        positional, _options = _split_options(
            rest, set(), st.line, "state", self.errors)
        latex = st.block if st.block is not None else self._label(positional)
        if not latex:
            self.error(st.line, "A state needs quoted LaTeX.",
                       'Example: state "x^2 + 1 = 0"')
            return
        self.last_equation["states"].append(latex)

    def _declare_pending(self, command: str, rest: list[_Token],
                         st: _Statement) -> None:
        page = self.require_page(st.line, f"A {command} statement")
        if page["kind"] == "document":
            self.error(st.line,
                       f'Cannot use {command} on note page "{page["name"]}" '
                       "— it holds Markdown.",
                       "Add a canvas page first: page \"Canvas\"")
            return
        allowed = {
            "connect": {"id", "label", "props-json"},
            "group": {"id", "members", "visible", "locked", "props-json",
                      "exploded-from"},
            "step": {"id", "objects", "note", "camera", "props-json"},
            "animate": {"duration", "delay", "easing", "repeat",
                        "direction", "preset"},
            "keyframes": {"duration", "delay", "repeat", "opacity", "x",
                          "y", "scale", "rotation", "keyframes-json"},
            "trigger": {"delay", "preset", "keyframes-json", "id", "event",
                        "target", "kf-duration", "kf-delay", "kf-repeat",
                        "kf-opacity", "kf-x", "kf-y", "kf-scale",
                        "kf-rotation"},
            "portal": {"page", "page-id", "to"},
        }[command]
        positional, options = _split_options(
            rest, allowed, st.line, command, self.errors)
        page["pending"].append({
            "kind": command, "line": st.line, "positional": positional,
            "options": options, "block": st.block,
        })

    def _declare_code(self, rest: list[_Token], st: _Statement) -> None:
        positional, options = _split_options(
            rest, {"code-trigger", "trigger"}, st.line, "code", self.errors)
        if not positional:
            self.error(st.line, "code needs a target.",
                       'Example: code hero click """ ... """ or code project """ ... """')
            return
        target = positional[0].text
        tail = positional[1:]
        trigger = options.get("trigger", options.get("code-trigger"))
        source = st.block
        if tail and not tail[0].quoted and tail[0].text in domain.CODE_TRIGGERS:
            trigger = tail[0].text
            tail = tail[1:]
        if tail and tail[0].quoted:
            if source is not None:
                self.error(st.line, "Code given twice (quoted and \"\"\" block).")
            source = tail[0].text
            tail = tail[1:]
        if tail:
            self.error(st.line, "Unexpected extra text on code line.",
                       "Form: code <target> [trigger:click] \"\"\"...\"\"\"")
        if source is None:
            self.error(st.line, "code needs a source block or quoted string.",
                       'Example: code hero click """ studio.log(1) """')
            return
        if trigger is not None and trigger not in domain.CODE_TRIGGERS:
            self.error(st.line, f'Unknown code trigger "{trigger}".',
                       _did_you_mean(str(trigger), domain.CODE_TRIGGERS)
                       or "manual, click, or present-step.")
            return
        if target == "project":
            if trigger is not None:
                self.warn(st.line, "Project code has no trigger; ignoring it.")
            if self.project_code is not None:
                self.error(st.line, "Project code given twice.")
                return
            self.project_code = source
            return
        page = self.require_page(st.line, "A code statement")
        page["pending"].append({
            "kind": "code", "line": st.line, "ref": target,
            "trigger": trigger, "source": source,
        })

    def _declare_markdown(self, rest: list[_Token], st: _Statement) -> None:
        positional, _options = _split_options(
            rest, {"text"}, st.line, "markdown", self.errors)
        content = st.block
        if content is None and _options.has("text"):
            content = str(_options.get("text"))
        if positional and positional[0].quoted:
            if content is not None:
                self.error(st.line, "Markdown given twice (quoted and block).")
            content = positional[0].text
        if content is None:
            self.error(st.line, "markdown needs a \"\"\" block or quoted string.",
                       'Example: markdown """ # Notes """')
            return
        if self.current is None:
            self.warn(st.line, "Markdown before any page line; created a "
                               'note page "Notes".',
                      'Start with: page "Notes" kind:note')
            page = self.new_page("Notes", st.line)
            page["kind"] = "document"
        else:
            page = self.current
        if page["kind"] != "document":
            self.error(st.line,
                       f'Markdown on canvas page "{page["name"]}".',
                       'Make it a note page: page "Notes" kind:note')
            return
        if page["markdown"] is not None:
            self.error(st.line, f'Page "{page["name"]}" already has Markdown.')
            return
        page["markdown"] = content

    def _declare_content(self, rest: list[_Token], st: _Statement) -> None:
        positional, _options = _split_options(
            rest, set(), st.line, "content", self.errors)
        content = st.block
        if positional and positional[0].quoted:
            content = positional[0].text
        if self.last_item is None:
            self.error(st.line, "A content block with no structure item "
                                "before it.",
                       "Put it right after an item line.")
            return
        if content is None:
            self.error(st.line, "content needs a \"\"\" block or quoted string.")
            return
        self.last_item["block_content"] = content

    def _maybe_set_text(self, rest: list[_Token], st: _Statement) -> bool:
        """`text <ref> \"\"\"...\"\"\"` sets an object's text (long/multiline)."""
        if not rest or rest[0].quoted:
            return False
        if _OPTION_RE.match(rest[0].text):
            return False  # text id:x """...""" is a text object with props
        page = self.current
        ref = rest[0].text
        known = page is not None and any(
            o["alias"] == ref or o["label"] == ref for o in page["objects"])
        if st.block is None and not known:
            return False
        if page is None:
            self.error(st.line, f'No page yet, so no object "{ref}" to set text on.')
            return True
        content = st.block
        tail = rest[1:]
        if tail and tail[0].quoted:
            content = tail[0].text
            tail = tail[1:]
        if tail:
            self.error(st.line, "Unexpected extra text on text line.",
                       'Form: text <name> """..."""')
        if content is None:
            self.error(st.line, "text needs a \"\"\" block or quoted string.",
                       'Form: text <name> """..."""')
            return True
        page["pending"].append({"kind": "set-text", "line": st.line,
                                "ref": ref, "text": content})
        return True

    # -- reference resolution --------------------------------------------------
    def _resolve_named(self, items: list[dict[str, Any]], ref: str, line: int,
                       what: str, by_id: bool = False) -> dict[str, Any] | None:
        for item in items:
            if item["alias"] == ref:
                return item
        if by_id:
            return None  # a raw stored id; caller keeps it verbatim
        named = [item for item in items
                 if item["name"] == ref or _slug(item["name"], "") == ref]
        if len(named) == 1:
            return named[0]
        if len(named) > 1:
            self.error(line, f'{what} reference "{ref}" is ambiguous '
                             f'({len(named)} named "{ref}").',
                       "Give them id: names and reference those.")
            return None
        candidates = [item["alias"] for item in items] + \
                     [item["name"] for item in items]
        self.error(line, f'Unknown {what} "{ref}".',
                   _did_you_mean(ref, candidates)
                   or f"Known {what}s: {', '.join(candidates) or 'none'}.")
        return None

    def _resolve_object(self, page: dict[str, Any], ref: str,
                        line: int) -> dict[str, Any] | None:
        for decl in page["objects"]:
            if decl["alias"] == ref:
                return decl
        labelled = [d for d in page["objects"]
                    if d["label"] == ref
                    or (d["dict"] or {}).get("properties", {}).get("text") == ref
                    or (d["label"] and _slug(d["label"], "") == ref)]
        if len(labelled) == 1:
            return labelled[0]
        if len(labelled) > 1:
            self.error(line, f'Object reference "{ref}" is ambiguous '
                             f'({len(labelled)} objects labelled "{ref}").',
                       "Give them id: names and reference those.")
            return None
        candidates = [d["alias"] for d in page["objects"]] + \
                     [d["label"] for d in page["objects"] if d["label"]]
        self.error(line, f'Unknown object "{ref}" on page "{page["name"]}".',
                   _did_you_mean(ref, candidates)
                   or "Objects here: " + (", ".join(candidates) or "none") + ".")
        return None

    def _resolve_refs(self, page: dict[str, Any], raw: str, line: int,
                      what: str) -> list[dict[str, Any]]:
        decls: list[dict[str, Any]] = []
        refs = _list_value(raw)
        for ref in refs:
            decl = self._resolve_object(page, ref, line)
            if decl is not None and decl not in decls:
                decls.append(decl)
        return decls

    # -- finalize --------------------------------------------------------------
    def finalize(self) -> dict[str, Any] | None:
        if not self.pages:
            self.warn(1, "No page line; created an implicit page \"Page 1\".",
                      'Start with: page "Page 1"')
            self.new_page("Page 1", 1)
        self._assign_auto_aliases()
        page_dicts = [self._build_page(page) for page in self.pages]
        group_dicts = [self._build_page_group(g) for g in self.page_groups]
        skeleton: dict[str, Any] = {"pages": page_dicts}
        for page, page_dict in zip(self.pages, page_dicts):
            page["dict"] = page_dict
            if page["group_ref"] is not None:
                group = self._resolve_named(
                    self.page_groups, page["group_ref"], page["line"],
                    "page-group", by_id=page.get("group_by_id", False))
                if group is not None:
                    page_dict["groupId"] = group["dict"]["id"]
                elif page.get("group_by_id"):
                    page_dict["groupId"] = page["group_ref"]
            if page["parent_ref"] is not None:
                parent = self._resolve_named(
                    self.pages, page["parent_ref"], page["line"], "page",
                    by_id=page.get("parent_by_id", False))
                if parent is not None:
                    if parent is page:
                        self.error(page["line"],
                                   f'Page "{page["name"]}" cannot be its own parent.')
                    else:
                        page_dict["parentPageId"] = parent["dict"]["id"]
                elif page.get("parent_by_id"):
                    page_dict["parentPageId"] = page["parent_ref"]
        self._check_page_tree()
        for page in self.pages:
            for decl in page["objects"]:
                self._build_object(skeleton, page, decl)
            self._layout_page(page)
        for page in self.pages:
            self._apply_pending(skeleton, page)
        project = self._assemble(page_dicts, group_dicts)
        self.errors.sort(key=lambda issue: issue["line"])
        self.warnings.sort(key=lambda issue: issue["line"])
        return None if self.errors else project

    def stats(self, project: dict[str, Any] | None) -> dict[str, int]:
        if project is not None:
            pages = project["pages"]
            return {
                "lines": len(self.script.splitlines()),
                "pages": len(pages),
                "pageGroups": len(project.get("pageGroups", [])),
                "objects": sum(len(p["objects"]) for p in pages),
                "connections": sum(len(p["connections"]) for p in pages),
                "groups": sum(len(p["groups"]) for p in pages),
                "steps": sum(len(p.get("steps", [])) for p in pages),
                "structures": sum(
                    1 for p in pages for o in p["objects"]
                    if o["type"] == "structure"),
            }
        pending = [a for page in self.pages for a in page["pending"]]
        return {
            "lines": len(self.script.splitlines()),
            "pages": len(self.pages),
            "pageGroups": len(self.page_groups),
            "objects": sum(len(p["objects"]) for p in self.pages),
            "connections": sum(1 for a in pending if a["kind"] == "connect"),
            "groups": sum(1 for a in pending if a["kind"] == "group"),
            "steps": sum(1 for a in pending if a["kind"] == "step"),
            "structures": sum(1 for p in self.pages for o in p["objects"]
                              if o["type"] == "structure"),
        }

    def _assign_auto_aliases(self) -> None:
        taken = {p["alias"] for p in self.pages if p["alias"]}
        for page in self.pages:
            if not page["alias"]:
                page["alias"] = _unique_alias(_slug(page["name"], "page"), taken)
        taken = {g["alias"] for g in self.page_groups if g["alias"]}
        for group in self.page_groups:
            if not group["alias"]:
                group["alias"] = _unique_alias(
                    _slug(group["name"], "folder"), taken)
        for page in self.pages:
            taken = {o["alias"] for o in page["objects"] if o["alias"]}
            for decl in page["objects"]:
                if not decl["alias"]:
                    base = _slug(decl["label"] or "", decl["type"])
                    decl["alias"] = _unique_alias(base, taken)

    def _apply_extra(self, record: dict[str, Any], extra: dict[str, Any] | None,
                     protected: set[str], line: int, what: str) -> None:
        for key, value in (extra or {}).items():
            if key in protected:
                self.error(line, f'props-json cannot set "{key}" on {what}; '
                                 "it is managed by DOMMAND.")
            else:
                record[key] = value

    def _build_page(self, page: dict[str, Any]) -> dict[str, Any]:
        try:
            name = domain.validate_name(page["name"], "page name")
        except ValidationError as err:
            self.fail(page["line"], err)
            name = page["name"][:200] or "Page"
        page_dict: dict[str, Any] = {
            "id": uid("page"), "name": name, "objects": [],
            "connections": [], "groups": [], "steps": [],
        }
        if page["kind"] == "document":
            page_dict["kind"] = "document"
            markdown = page["markdown"] if page["markdown"] is not None else ""
            try:
                page_dict["markdown"] = domain.validate_markdown(markdown)
            except ValidationError as err:
                self.fail(page["line"], err)
                page_dict["markdown"] = markdown[:domain.MAX_MARKDOWN_LENGTH]
        if page["background"] is not None:
            try:
                background = domain.validate_background(page["background"])
            except ValidationError as err:
                self.fail(page["line"], err,
                          "Example: bg:#0f172a pattern:dots")
                background = None
            if background is not None:
                page_dict["background"] = background
        self._apply_extra(
            page_dict, page["props"],
            {"id", "name", "objects", "connections", "groups", "steps",
             "parentPageId", "groupId", "background", "kind", "markdown"},
            page["line"], "a page")
        return page_dict

    def _build_page_group(self, group: dict[str, Any]) -> dict[str, Any]:
        try:
            name = domain.validate_name(group["name"], "group name")
        except ValidationError as err:
            self.fail(group["line"], err)
            name = group["name"][:200] or "Folder"
        group_dict: dict[str, Any] = {"id": uid("pagegroup"), "name": name}
        if group["color"] is not None:
            try:
                group_dict["color"] = domain._validate_color(group["color"], "color")
            except ValidationError as err:
                self.fail(group["line"], err, "Example: color:#7c5cff")
        if group["collapsed"]:
            group_dict["collapsed"] = True
        self._apply_extra(group_dict, group["props"],
                          {"id", "name", "color", "collapsed"},
                          group["line"], "a page-group")
        group["dict"] = group_dict
        return group_dict

    def _check_page_tree(self) -> None:
        by_id = {p["dict"]["id"]: p for p in self.pages}
        for page in self.pages:
            seen: set[str] = set()
            depth, current = 0, page
            while current is not None:
                if current["dict"]["id"] in seen:
                    self.error(page["line"],
                               f'Page parent cycle through "{page["name"]}".',
                               "parent: must form a tree, not a loop.")
                    break
                seen.add(current["dict"]["id"])
                depth += 1
                parent_id = current["dict"].get("parentPageId")
                current = by_id.get(parent_id) if parent_id else None
            if depth > domain.MAX_PAGE_DEPTH:
                self.error(page["line"],
                           f'Page "{page["name"]}" is nested {depth} deep; '
                           f"maximum is {domain.MAX_PAGE_DEPTH}.")

    def _assemble(self, page_dicts: list[dict[str, Any]],
                  group_dicts: list[dict[str, Any]]) -> dict[str, Any]:
        name = self.project_name
        if not name:
            self.warn(self.project_line,
                      "No project name; using \"Untitled Explanation\".",
                      'Start with: project "My Project"')
            name = "Untitled Explanation"
        try:
            name = domain.validate_name(name, "project name")
        except ValidationError as err:
            self.fail(self.project_line, err)
            name = name[:200]
        active = page_dicts[0]
        for page in self.pages:
            if page.get("active"):
                active = page["dict"]
        active_id_override: str | None = None
        if self.active_ref is not None:
            resolved = self._resolve_named(
                self.pages, self.active_ref, self.project_line, "page",
                by_id=self.active_by_id)
            if resolved is not None:
                active = resolved["dict"]
            elif self.active_by_id:
                active_id_override = self.active_ref
        stamp = now()
        project: dict[str, Any] = {
            "format": PROJECT_FORMAT,
            "version": PROJECT_FORMAT_VERSION,
            "id": self.project_id or uid("project"),
            "name": name,
            "createdAt": self.project_created or stamp,
            "updatedAt": self.project_updated or stamp,
            "pages": page_dicts,
            "activePageId": active_id_override or active["id"],
        }
        if group_dicts:
            project["pageGroups"] = group_dicts
        if self.project_code is not None:
            try:
                project["code"] = domain._validate_text(
                    self.project_code, "code", domain.MAX_CODE_LENGTH)
            except ValidationError as err:
                self.fail(self.project_line, err)
                project["code"] = self.project_code[:domain.MAX_CODE_LENGTH]
        self._apply_extra(
            project, self.project_props,
            {"format", "version", "id", "name", "createdAt", "updatedAt",
             "pages", "activePageId", "pageGroups", "code"},
            self.project_line, "the project")
        return project

    # -- object construction ---------------------------------------------------
    def _default_size(self, decl: dict[str, Any]) -> dict[str, Any]:
        if decl["type"] == "plugin":
            return dict(_PLUGIN_SIZE)
        if decl["type"] == "structure" and decl["structure_kind"] \
                in domain.STRUCTURE_KINDS:
            return dict(domain.STRUCTURE_KINDS[decl["structure_kind"]][3])
        defaults = domain._TYPE_DEFAULTS.get(decl["type"], {})
        return dict(defaults.get("size", {"width": 200, "height": 120}))

    def _structure_config(self, decl: dict[str, Any]) -> dict[str, Any] | None:
        options: _Options = decl["options"]
        if options.has("structure-json"):
            config = self.json_object(options.get("structure-json"),
                                      decl["line"], "structure-json")
            if config is None:
                return None
            if decl["items"]:
                self.error(decl["line"], "structure-json carries the whole "
                                         "config; item lines cannot extend it.")
            try:
                return domain.validate_structure(config)
            except ValidationError as err:
                self.fail(decl["line"], err)
                return None
        items: list[dict[str, Any]] = []
        item_lines: list[int] = []
        if options.has("items"):
            for segment in str(options.get("items")).split("|"):
                segment = segment.strip()
                if not segment:
                    self.error(decl["line"], "Empty label in items: list.",
                               'Example: items:"Plan|Build|Learn"')
                    continue
                # Canonical inline children: items:"A: a1, a2 | B"
                label, colon, rest = segment.partition(":")
                item: dict[str, Any] = {"label": label.strip()}
                if colon:
                    children = [part.strip() for part in rest.split(",")
                                if part.strip()]
                    if children:
                        item["children"] = children
                items.append(item)
                item_lines.append(decl["line"])
        for item_decl in decl["items"]:
            item = self._structure_item(item_decl)
            if item is not None:
                items.append(item)
                item_lines.append(item_decl["line"])
        config: dict[str, Any] = {"kind": decl["structure_kind"], "items": items}
        if decl["label"]:
            config["title"] = decl["label"]
        structure_options: dict[str, Any] = {}
        for key, target in (("direction", "direction"), ("variant", "variant"),
                            ("accent", "accent"), ("center", "centerLabel")):
            if options.has(key):
                structure_options[target] = options.get(key)
        if options.has("show-title"):
            show = self.boolean(options.get("show-title"), decl["line"],
                                "show-title")
            if show is not None:
                structure_options["showTitle"] = show
        if structure_options:
            config["options"] = structure_options
        if any(options.has(k) for k in
               ("reveal", "reveal-ms", "reveal-effect", "reveal-order")):
            # Canonical reveal:all | reveal:stagger[:ms][:effect] |
            # reveal:click-steps[:effect]; reveal-ms:/reveal-effect:/
            # reveal-order: remain as separate-prop aliases.
            reveal_parts = str(options.get("reveal", "stagger")).split(":")
            reveal: dict[str, Any] = {"mode": reveal_parts[0]}
            for part in reveal_parts[1:]:
                if part.isdigit():
                    reveal["staggerMs"] = int(part)
                elif part:
                    reveal["effect"] = part
            if options.has("reveal-ms"):
                stagger = self.number(options.get("reveal-ms"), decl["line"],
                                      "reveal-ms")
                if stagger is not None:
                    reveal["staggerMs"] = stagger
            if options.has("reveal-effect"):
                reveal["effect"] = options.get("reveal-effect")
            if options.has("reveal-order"):
                reveal["order"] = options.get("reveal-order")
            config["reveal"] = reveal
        try:
            return domain.validate_structure(config)
        except ValidationError as err:
            line = decl["line"]
            match = re.search(r"items\[(\d+)\]", str(err))
            if match and int(match.group(1)) < len(item_lines):
                line = item_lines[int(match.group(1))]
            self.fail(line, err,
                      'Example: structure cycle "Plan" items:"A|B|C"')
            return None

    def _structure_item(self, item_decl: dict[str, Any]) -> dict[str, Any] | None:
        options: _Options = item_decl["options"]
        line = item_decl["line"]
        item: dict[str, Any] = {"label": item_decl["label"]}
        if options.has("id"):
            item["id"] = str(options.get("id"))
        for key in ("description", "color", "icon"):
            if options.has(key):
                item[key] = options.get(key)
        if options.has("children"):
            # Canonical children:"a,b,c" (JSON array if a child has a
            # comma); the older pipe form children:"a|b" still works.
            raw_children = str(options.get("children"))
            item["children"] = (_list_value(raw_children)
                                if raw_children.strip().startswith("[")
                                else [part.strip() for part in
                                      re.split(r"[,|]", raw_children)
                                      if part.strip()])
        if options.has("steps"):
            raw_steps = str(options.get("steps"))
            item["steps"] = (_list_value(raw_steps)
                             if raw_steps.strip().startswith("[")
                             else [part.strip() for part in
                                   raw_steps.split("|") if part.strip()])
        if options.has("content-type"):
            item["contentType"] = options.get("content-type")
        content = options.get("content") if options.has("content") else None
        if item_decl["block_content"] is not None:
            if content:
                self.error(line, "Item content given twice (content: and block).")
            content = item_decl["block_content"]
        if content is not None:
            item["content"] = content
        if options.has("page"):
            page = self._resolve_named(self.pages, str(options.get("page")),
                                       line, "page")
            if page is not None:
                item["pageId"] = page["dict"]["id"]
        if options.has("page-id"):
            if "pageId" in item:
                self.error(line, "Give only one of page: / page-id:.")
            page = self._resolve_named(self.pages,
                                       str(options.get("page-id")),
                                       line, "page", by_id=True)
            item["pageId"] = (page["dict"]["id"] if page is not None
                              else str(options.get("page-id")))
        if options.has("props-json"):
            extra = self.json_object(options.get("props-json"), line,
                                     "props-json")
            for key, value in (extra or {}).items():
                if key == "label":
                    self.error(line, 'props-json cannot set "label" on an item.')
                else:
                    item[key] = value
        return item

    def _points(self, raw: Any, line: int) -> list[dict[str, Any]] | None:
        points: list[dict[str, Any]] = []
        for chunk in re.split(r"[\s;]+", str(raw).strip()):
            if not chunk:
                continue
            pair = chunk.split(",")
            if len(pair) != 2:
                self.error(line, f'Bad drawing point "{chunk}".',
                           'Example: points:"0,0 40,10 80,0"')
                return None
            x = self.number(pair[0], line, "points")
            y = self.number(pair[1], line, "points")
            if x is None or y is None:
                return None
            points.append({"x": x, "y": y})
        return points


    def _chart_config(self, decl: dict[str, Any]) -> dict[str, Any] | None:
        options: _Options = decl["options"]
        line = decl["line"]
        fallback = {"kind": "bar",
                    "title": decl["label"] or "Chart",
                    "rows": [{"label": "A", "value": 10},
                             {"label": "B", "value": 25},
                             {"label": "C", "value": 15}]}
        if options.has("chart-json"):
            raw = self.json_object(options.get("chart-json"), line, "chart-json")
            if raw is None:
                return fallback
            try:
                return domain.validate_chart(raw)
            except ValidationError as err:
                self.fail(line, err)
                return fallback
        title = decl["label"] or options.get("text") or options.get("label") or "Chart"
        kind = str(options.get("kind", "bar"))
        rows: Any = [{"label": "A", "value": 10}, {"label": "B", "value": 25},
                     {"label": "C", "value": 15}]
        if options.has("data-json"):
            try:
                rows = json.loads(str(options.get("data-json")))
            except ValueError:
                self.error(line, 'Prop "data-json:" does not hold valid JSON.')
                return fallback
        elif options.has("data"):
            try:
                rows = domain.decode_chart_data(str(options.get("data")))
            except ValidationError as err:
                self.fail(line, err)
                return fallback
        config: dict[str, Any] = {"kind": kind, "title": title, "rows": rows}
        if options.has("x-label"):
            config["xLabel"] = options.get("x-label")
        if options.has("y-label"):
            config["yLabel"] = options.get("y-label")
        if options.has("values"):
            values = self.boolean(options.get("values"), line, "values")
            if values is False:
                config["showValues"] = False
        try:
            return domain.validate_chart(config)
        except ValidationError as err:
            self.fail(line, err,
                      'Example: chart "Audience" kind:bar '
                      'data:"Visitors:users|Active:round(users * 0.4)"')
            return fallback

    def _slider_config(self, decl: dict[str, Any]) -> dict[str, Any] | None:
        options: _Options = decl["options"]
        line = decl["line"]
        fallback = {"name": "value", "label": decl["label"] or "Value",
                    "value": 50, "min": 0, "max": 100, "step": 1}
        if options.has("slider-json"):
            raw = self.json_object(options.get("slider-json"), line, "slider-json")
            if raw is None:
                return fallback
            try:
                return domain.validate_slider(raw)
            except ValidationError as err:
                self.fail(line, err)
                return fallback
        name = options.get("name")
        if not name:
            self.error(line, "slider needs a variable name.",
                       'Example: slider "Users" name:users value:120 '
                       "min:0 max:500 step:10")
            return fallback
        label = decl["label"] or options.get("text") or options.get("label") or name
        config: dict[str, Any] = {"name": name, "label": label}
        for key, default in (("value", 50), ("min", 0), ("max", 100), ("step", 1)):
            value = self.number(options.get(key), line, key) \
                if options.has(key) else default
            config[key] = value if value is not None else default
        if options.has("unit"):
            config["unit"] = options.get("unit")
        try:
            return domain.validate_slider(config)
        except ValidationError as err:
            self.fail(line, err,
                      'Example: slider "Users" name:users value:120 '
                      "min:0 max:500 step:10")
            return fallback


    def _equation_config(self, decl: dict[str, Any]) -> dict[str, Any] | None:
        options: _Options = decl["options"]
        line = decl["line"]
        fallback = {"states": ["E = mc^2"]}
        if options.has("equation-json"):
            raw = self.json_object(options.get("equation-json"), line,
                                   "equation-json")
            if raw is None:
                return fallback
            try:
                config = domain.validate_equation(raw)
            except ValidationError as err:
                self.fail(line, err)
                return fallback
            if decl["states"]:
                config = {**config,
                          "states": [*config["states"], *decl["states"]]}
                try:
                    config = domain.validate_equation(config)
                except ValidationError as err:
                    self.fail(line, err)
                    return fallback
            return config
        states: list[str] = []
        if options.has("states"):
            states = [part.strip() for part in
                      str(options.get("states")).split(";;") if part.strip()]
        elif options.has("latex"):
            states = [str(options.get("latex"))]
        elif decl["block_text"] is not None:
            states = [decl["block_text"]]
        states = [*states, *decl["states"]]
        if not states:
            # No states anywhere: the label itself is the LaTeX.
            states = [decl["label"] or "E = mc^2"]
        config: dict[str, Any] = {"states": states}
        if options.has("display"):
            display = self.boolean(options.get("display"), line, "display")
            if display is not None:
                config["display"] = display
        if options.has("align"):
            config["align"] = str(options.get("align"))
        if options.has("state-index"):
            index = self.number(options.get("state-index"), line,
                                "state-index")
            if index is not None:
                config["stateIndex"] = int(index)
        if options.has("color"):
            config["color"] = options.get("color")
        if options.has("size"):
            size = self.number(options.get("size"), line, "size")
            if size is not None:
                config["fontSize"] = size
        try:
            return domain.validate_equation(config)
        except ValidationError as err:
            self.fail(line, err,
                      'Example: equation "Derivation" then '
                      'state "ax^2 + bx + c = 0" lines (escape '
                      'backslashes: \\\\frac).')
            return fallback

    def _build_object(self, skeleton: dict[str, Any], page: dict[str, Any],
                      decl: dict[str, Any]) -> None:
        options: _Options = decl["options"]
        line = decl["line"]
        size = self._default_size(decl)
        for key, target in (("w", "width"), ("h", "height")):
            if options.has(key):
                value = self.number(options.get(key), line, key)
                if value is not None:
                    size[target] = value
        clears: set[str] = set()
        spec: dict[str, Any] = {"type": decl["type"],
                                "width": size["width"], "height": size["height"]}
        # text / label
        if options.is_clear("text"):
            clears.add("text")
        elif decl["block_text"] is not None and decl["type"] != "equation":
            spec["text"] = decl["block_text"]
        elif options.has("text"):
            spec["text"] = options.get("text")
        elif options.has("label"):
            spec["text"] = options.get("label")
        elif decl["type"] != "structure" and decl["label"] is not None:
            spec["text"] = decl["label"]
        # common properties
        for key, target in (("fill", "fill"), ("color", "color")):
            if options.is_clear(key):
                clears.add(target)
            elif options.has(key):
                spec[target] = options.get(key)
        if options.is_clear("size"):
            clears.add("fontSize")
        elif options.has("size"):
            value = self.number(options.get("size"), line, "size")
            if value is not None:
                spec["fontSize"] = value
        if options.has("rotation"):
            value = self.number(options.get("rotation"), line, "rotation")
            if value is not None:
                spec["rotation"] = value
        for key in ("visible", "locked"):
            if options.has(key):
                value = self.boolean(options.get(key), line, key)
                if value is not None:
                    spec[key] = value
        anim_keys = ("anim-delay", "anim-duration", "anim-easing",
                     "anim-repeat", "anim-direction")
        if options.has("animate"):
            preset = str(options.get("animate"))
            if any(options.has(key) for key in anim_keys):
                try:
                    animation: dict[str, Any] = dict(
                        domain._validate_animation(preset) or {})
                except ValidationError:
                    animation = {"preset": preset}
                for key, target in (("anim-delay", "delayMs"),
                                    ("anim-duration", "durationMs")):
                    if options.has(key):
                        value = self.number(options.get(key), line, key)
                        if value is not None:
                            animation[target] = value
                if options.has("anim-easing"):
                    animation["easing"] = options.get("anim-easing")
                if options.has("anim-repeat"):
                    repeat = self._repeat(options.get("anim-repeat"), line)
                    if repeat is not None:
                        animation["repeat"] = repeat
                if options.has("anim-direction"):
                    animation["direction"] = options.get("anim-direction")
                spec["animation"] = animation
            else:
                spec["animation"] = preset
        elif any(options.has(key) for key in anim_keys):
            self.error(line, "anim-* props need an animate:<preset> to "
                             "modify.",
                       "Example: animate:slide-in anim-direction:left")
        if options.has("code"):
            spec["code"] = options.get("code")
        if options.has("code-trigger"):
            spec["codeTrigger"] = options.get("code-trigger")
        # type-specific
        if decl["type"] == "shape":
            if options.is_clear("shape"):
                clears.add("shape")
            else:
                spec["shape"] = options.get("shape", decl["shape"] or "rect")
        elif decl["type"] == "image":
            for key in ("src", "alt"):
                if options.is_clear(key):
                    clears.add(key)
                elif options.has(key):
                    spec[key] = options.get(key)
        elif decl["type"] == "drawing":
            if options.is_clear("stroke"):
                clears.add("stroke")
            elif options.has("stroke"):
                spec["stroke"] = options.get("stroke")
            if options.is_clear("stroke-width"):
                clears.add("strokeWidth")
            elif options.has("stroke-width"):
                value = self.number(options.get("stroke-width"), line,
                                    "stroke-width")
                if value is not None:
                    spec["strokeWidth"] = value
            if options.is_clear("points"):
                clears.add("points")
            elif options.has("points"):
                points = self._points(options.get("points"), line)
                if points is not None:
                    spec["points"] = points
        elif decl["type"] == "container":
            portal_ref = options.get("portal", options.get("linked-page"))
            decl["portal_ref"] = (str(portal_ref)
                                  if portal_ref is not None else None)
            if options.has("linked-page-id"):
                decl["portal_id_ref"] = str(options.get("linked-page-id"))
        elif decl["type"] == "structure":
            config = self._structure_config(decl)
            if config is not None:
                spec["structure"] = config
        elif decl["type"] == "chart":
            config = self._chart_config(decl)
            if config is not None:
                spec["chart"] = config
        elif decl["type"] == "slider":
            config = self._slider_config(decl)
            if config is not None:
                spec["slider"] = config
        elif decl["type"] == "equation":
            config = self._equation_config(decl)
            if config is not None:
                spec["equation"] = config
        if decl["command"] == "quiz":
            question = decl["block_text"] or decl["label"]
            if not question:
                self.error(line, "quiz needs a quoted question.",
                           'Example: quiz "Question?" answer:"Answer"')
            if not options.has("answer"):
                self.error(line, "quiz needs an answer.",
                           'Example: quiz "Question?" answer:"Answer" '
                           'kind:choice choices:"a|b|c"')
            choices = None
            if options.has("choices"):
                raw_choices = str(options.get("choices"))
                if raw_choices.lstrip().startswith("["):
                    try:
                        parsed = json.loads(raw_choices)
                        choices = [c for c in parsed if isinstance(c, str)] \
                            if isinstance(parsed, list) else None
                        if choices is None:
                            self.error(line, "choices: JSON form must be "
                                             "an array of strings.")
                    except ValueError:
                        self.error(line, "choices: is not valid JSON.")
                else:
                    choices = [c.strip() for c in raw_choices.split("|")
                               if c.strip()]
            if question and options.has("answer"):
                quiz: dict[str, Any] = {
                    "question": question,
                    "kind": str(options.get("kind", "flashcard")),
                    "answer": options.get("answer"),
                }
                if choices is not None:
                    quiz["choices"] = choices
                for key in ("hint", "explanation"):
                    if options.has(key):
                        quiz[key] = options.get(key)
                try:
                    spec["quiz"] = domain.validate_quiz(quiz)
                except ValidationError as err:
                    self.fail(line, err,
                              'Example: quiz "Ich ___ müde." answer:"bin" '
                              'kind:choice choices:"bin|bist|ist"')
        decl.setdefault("portal_ref", None)
        decl.setdefault("portal_id_ref", None)
        decl["children_refs"] = (
            _list_value(options.get("children"))
            if options.has("children") else [])
        decl["group_ref"] = (str(options.get("group"))
                             if options.has("group") else None)
        decl["group_id_ref"] = (str(options.get("group-id"))
                                if options.has("group-id") else None)
        if options.has("group") and options.has("group-id"):
            self.error(line, "Give only one of group: / group-id:.")
        decl["raw_triggers"] = []
        decl["raw_linked_page_id"] = None

        if decl["type"] == "plugin":
            obj = self._build_plugin(decl, spec, size, clears)
        else:
            try:
                obj = domain.build_object(skeleton, page["dict"], spec,
                                          context=decl["command"])
            except ValidationError as err:
                self.fail(line, err)
                obj = {"id": uid(decl["type"]), "type": decl["type"],
                       "position": {"x": 120, "y": 120}, "size": size,
                       "properties": {}, "children": [], "connections": []}
        for key in clears:
            obj["properties"].pop(key, None)
        self._apply_props_json(page, decl, obj)
        if options.has("exploded-from"):
            exploded = self.json_object(options.get("exploded-from"), line,
                                        "exploded-from")
            if exploded is not None:
                obj["properties"]["explodedFrom"] = exploded
        # Keep integral numbers integral (260, not 260.0) in stored JSON.
        for record in (obj["size"], obj["position"]):
            for key, value in record.items():
                if _is_number(value):
                    record[key] = _num(value)
        for key in ("fontSize", "strokeWidth", "rotation"):
            if _is_number(obj["properties"].get(key)):
                obj["properties"][key] = _num(obj["properties"][key])
        if options.has("meta-json"):
            extra = self.json_object(options.get("meta-json"), line, "meta-json")
            self._apply_extra(
                obj, extra,
                {"id", "type", "position", "size", "properties", "children",
                 "connections", "groupId", "visible", "locked"},
                line, "an object")
        decl["dict"] = obj
        page["dict"]["objects"].append(obj)

    def _build_plugin(self, decl: dict[str, Any], spec: dict[str, Any],
                      size: dict[str, Any], clears: set[str]) -> dict[str, Any]:
        options: _Options = decl["options"]
        line = decl["line"]
        properties: dict[str, Any] = dict(_PLUGIN_DEFAULTS)
        # Validated common properties (animation/keyframes/code/rotation/...).
        routed = {k: spec[k] for k in
                  ("text", "fill", "color", "fontSize", "rotation",
                   "animation", "code", "codeTrigger") if k in spec}
        try:
            for key, value in domain._spec_properties(
                    routed, obj_type="plugin").items():
                if value is None:
                    properties.pop(key, None)
                else:
                    properties[key] = value
        except ValidationError as err:
            self.fail(line, err)
        for keys, target in ((("plugin-id", "plugin"), "pluginId"),
                             (("plugin-type", "type"), "pluginType"),
                             (("plugin-title", "title"), "pluginTitle"),
                             (("plugin-icon", "icon"), "pluginIcon")):
            for key in keys:
                if options.is_clear(key):
                    clears.add(target)
                elif options.has(key):
                    properties[target] = str(options.get(key))
        # Frontend identity normalization (src/core/plugins.ts).
        plugin_id = properties.get("pluginId")
        if plugin_id is not None and not (
                _PLUGIN_ID_RE.match(str(plugin_id))
                and 2 <= len(str(plugin_id)) <= 64):
            self.warn(line, f'Invalid plugin-id "{plugin_id}"; '
                            'labeled "unknown" (content preserved).',
                      "plugin-id: lowercase letters/digits/hyphens, 2-64 chars.")
            properties["pluginId"] = "unknown"
        plugin_type = properties.get("pluginType")
        if plugin_type is not None and not (
                _PLUGIN_ID_RE.match(str(plugin_type))
                and len(str(plugin_type)) <= 64):
            self.warn(line, f'Invalid plugin-type "{plugin_type}"; '
                            'labeled "card".')
            properties["pluginType"] = "card"
        title = properties.get("pluginTitle")
        if title is not None:
            if not str(title):
                properties.pop("pluginTitle", None)
            elif len(str(title)) > 80:
                self.warn(line, "plugin-title truncated to 80 chars.")
                properties["pluginTitle"] = str(title)[:80]
        icon = properties.get("pluginIcon")
        if icon is not None:
            cleaned = re.sub(r"[\x00-\x1f<>&\"']", "", str(icon)).strip()[:8]
            properties["pluginIcon"] = cleaned or "🧩"
        obj: dict[str, Any] = {
            "id": uid("plugin"), "type": "plugin",
            "position": {"x": 120, "y": 120}, "size": size,
            "properties": properties, "children": [], "connections": [],
        }
        for key in ("visible", "locked"):
            if key in spec:
                obj[key] = spec[key]
        return obj

    _PROPS_JSON_ROUTED = {"text", "alt", "fill", "color", "fontSize", "shape",
                          "src", "stroke", "strokeWidth", "points",
                          "animation", "keyframes", "rotation", "code",
                          "codeTrigger"}

    def _apply_props_json(self, page: dict[str, Any], decl: dict[str, Any],
                          obj: dict[str, Any]) -> None:
        options: _Options = decl["options"]
        if not options.has("props-json"):
            return
        line = decl["line"]
        extra = self.json_object(options.get("props-json"), line, "props-json")
        if extra is None:
            return
        routed: dict[str, Any] = {}
        for key, value in extra.items():
            if key in self._PROPS_JSON_ROUTED:
                routed[key] = value
            elif key == "structure":
                if decl["type"] != "structure":
                    # Escape hatch: preserve verbatim (the app ignores a
                    # structure config on a non-structure object).
                    self.warn(line, 'props-json "structure" on a '
                                    f'{decl["type"]} object; preserved as-is.')
                    obj["properties"]["structure"] = value
                else:
                    try:
                        obj["properties"]["structure"] = \
                            domain.validate_structure(value)
                    except ValidationError as err:
                        self.fail(line, err)
            elif key in ("chart", "slider", "equation"):
                if decl["type"] != key:
                    meta = self.json_object(options.get("meta-json"), line,
                                            "meta-json") \
                        if options.has("meta-json") else None
                    if not meta or meta.get("type") != key:
                        self.warn(line, f'props-json "{key}" on a '
                                        f'{decl["type"]} object; preserved as-is.')
                    obj["properties"][key] = value
                else:
                    try:
                        validate = {"chart": domain.validate_chart,
                                    "slider": domain.validate_slider,
                                    "equation": domain.validate_equation}[key]
                        obj["properties"][key] = validate(value)
                    except ValidationError as err:
                        self.fail(line, err)
            elif key == "quiz":
                try:
                    validated = domain.validate_quiz(value)
                except ValidationError as err:
                    self.fail(line, err)
                else:
                    if validated is None:
                        obj["properties"].pop("quiz", None)
                    else:
                        obj["properties"]["quiz"] = validated
            elif key == "triggers":
                if isinstance(value, list):
                    decl["raw_triggers"].extend(value)
                else:
                    self.error(line, 'props-json "triggers" must be an array.')
            elif key == "linkedPageId":
                decl["raw_linked_page_id"] = value
            elif key in ("visible", "locked"):
                if isinstance(value, bool):
                    obj[key] = value
                else:
                    self.error(line, f'props-json "{key}" must be true or false.')
            elif key in ("id", "type", "position", "size", "properties",
                         "children", "connections", "groupId"):
                self.error(line, f'props-json cannot set "{key}"; it is '
                                 "managed by DOMMAND (see meta-json/children:).")
            else:
                obj["properties"][key] = value
        if routed:
            try:
                for key, value in domain._spec_properties(
                        routed, obj_type=decl["type"]).items():
                    if value is None:
                        obj["properties"].pop(key, None)
                    else:
                        obj["properties"][key] = value
            except ValidationError as err:
                self.fail(line, err)

    # -- layout ------------------------------------------------------------------
    def _placement(self, decl: dict[str, Any]) -> dict[str, Any]:
        options: _Options = decl["options"]
        line = decl["line"]
        info: dict[str, Any] = {"x": None, "y": None, "rel": None,
                                "ref": None, "gap": 60}
        for key in ("x", "y", "gap"):
            if options.has(key):
                value = self.number(options.get(key), line, key)
                if value is not None:
                    info[key] = value
        rels = [key for key in ("right-of", "below", "left-of", "above")
                if options.has(key)]
        if len(rels) > 1:
            self.error(line, "Give only one of right-of:/below:/left-of:/above:.")
        if rels:
            info["rel"] = rels[0]
            info["ref"] = str(options.get(rels[0]))
        return info

    @staticmethod
    def _auto_positions(decls: list[dict[str, Any]],
                        layout: str) -> list[tuple[float, float]]:
        sizes = [(d["dict"]["size"]["width"], d["dict"]["size"]["height"])
                 for d in decls]
        if not decls:
            return []
        if layout == "grid":
            cols = math.ceil(math.sqrt(len(decls)))
            cell_w = max(w for w, _ in sizes) + 48
            cell_h = max(h for _, h in sizes) + 48
            return [(60 + (i % cols) * cell_w, 60 + (i // cols) * cell_h)
                    for i in range(len(decls))]
        if layout == "radial":
            if len(decls) == 1:
                w, h = sizes[0]
                return [(640 - w / 2, 460 - h / 2)]
            max_dim = max(max(w, h) for w, h in sizes)
            ring = len(decls) - 1
            radius = max(300.0, max_dim + 72)
            if ring > 1:
                radius = max(radius, (max_dim + 56)
                             / (2 * math.sin(math.pi / ring)))
            centers = [(640.0, 460.0)]
            for i in range(ring):
                angle = -math.pi / 2 + i * 2 * math.pi / ring
                centers.append((640 + radius * math.cos(angle),
                                460 + radius * math.sin(angle)))
            positions = [(cx - w / 2, cy - h / 2)
                         for (cx, cy), (w, h) in zip(centers, sizes)]
            shift_x = max(0.0, 40 - min(x for x, _ in positions))
            shift_y = max(0.0, 40 - min(y for _, y in positions))
            return [(x + shift_x, y + shift_y) for x, y in positions]
        # flow: rows left-to-right, wrapping at a readable width.
        positions = []
        x = y = 60.0
        row_h = 0.0
        for w, h in sizes:
            if x > 60 and x + w > 1300:
                x, y, row_h = 60.0, y + row_h + 48, 0.0
            positions.append((x, y))
            x += w + 48
            row_h = max(row_h, h)
        return positions

    def _layout_page(self, page: dict[str, Any]) -> None:
        decls = page["objects"]
        for decl in decls:
            decl["placement"] = self._placement(decl)
        auto = [d for d in decls if not d["placement"]["rel"]
                and not (d["placement"]["x"] is not None
                         and d["placement"]["y"] is not None)]
        candidates = {id(d): pos for d, pos in
                      zip(auto, self._auto_positions(auto, page["layout"]))}
        placed: list[dict[str, Any]] = []

        def rect(decl: dict[str, Any], pos: tuple[float, float]) -> tuple:
            size = decl["dict"]["size"]
            return (pos[0], pos[1], pos[0] + size["width"],
                    pos[1] + size["height"])

        def overlaps(decl: dict[str, Any], pos: tuple[float, float],
                     pad: float = 8) -> list[dict[str, Any]]:
            x1, y1, x2, y2 = rect(decl, pos)
            hits = []
            for other in placed:
                ox1, oy1, ox2, oy2 = rect(other, other["position"])
                if x1 < ox2 + pad and ox1 < x2 + pad \
                        and y1 < oy2 + pad and oy1 < y2 + pad:
                    hits.append(other)
            return hits

        def nudge(decl: dict[str, Any], pos: tuple[float, float],
                  axis: str) -> tuple[float, float]:
            x, y = pos
            for _ in range(500):
                hits = overlaps(decl, (x, y))
                if not hits:
                    break
                if axis == "y":
                    y = max(rect(h, h["position"])[3] for h in hits) + 24
                else:
                    x = max(rect(h, h["position"])[2] for h in hits) + 24
            return x, y

        def place(decl: dict[str, Any], stack: tuple[int, ...]) -> None:
            if decl["placed"]:
                return
            info = decl["placement"]
            size = decl["dict"]["size"]
            if info["rel"]:
                ref = self._resolve_object(page, info["ref"], decl["line"])
                if ref is decl:
                    self.error(decl["line"],
                               f'An object cannot be {info["rel"]} itself.')
                    ref = None
                elif ref is not None and id(ref) in stack:
                    self.error(decl["line"],
                               "Relative placement cycle: "
                               + " -> ".join(
                                   [d["alias"] for d in decls
                                    if id(d) in stack] + [decl["alias"]]) + ".",
                               "Break the cycle with explicit x:/y:.")
                    ref = None
                if ref is not None:
                    place(ref, stack + (id(decl),))
                    rx, ry = ref["position"]
                    rw = ref["dict"]["size"]["width"]
                    rh = ref["dict"]["size"]["height"]
                    gap = info["gap"]
                    if info["rel"] == "right-of":
                        pos = (rx + rw + gap, ry)
                    elif info["rel"] == "left-of":
                        pos = (rx - gap - size["width"], ry)
                    elif info["rel"] == "below":
                        pos = (rx, ry + rh + gap)
                    else:  # above
                        pos = (rx, ry - gap - size["height"])
                    if info["x"] is not None:
                        pos = (info["x"], pos[1])
                    if info["y"] is not None:
                        pos = (pos[0], info["y"])
                    axis = "y" if info["rel"] in ("right-of", "left-of") else "x"
                    explicit_axis = info["y"] is not None if axis == "y" \
                        else info["x"] is not None
                    if explicit_axis:
                        if overlaps(decl, pos, pad=0):
                            self.warn(decl["line"],
                                      f'"{decl["alias"]}" overlaps another '
                                      "object at its explicit position.")
                    else:
                        pos = nudge(decl, pos, axis)
                else:
                    bottom = max((rect(d, d["position"])[3] for d in placed),
                                 default=12)
                    pos = nudge(decl, (60.0, bottom + 48), "y")
            elif info["x"] is not None and info["y"] is not None:
                pos = (float(info["x"]), float(info["y"]))
                if overlaps(decl, pos, pad=0):
                    self.warn(decl["line"],
                              f'"{decl["alias"]}" overlaps another object '
                              "at its explicit x:/y:.")
            else:
                pos = candidates[id(decl)]
                if info["x"] is not None:
                    pos = nudge(decl, (float(info["x"]), pos[1]), "y")
                elif info["y"] is not None:
                    pos = nudge(decl, (pos[0], float(info["y"])), "x")
                else:
                    pos = nudge(decl, pos, "y")
            decl["position"] = pos
            decl["placed"] = True
            placed.append(decl)
            decl["dict"]["position"] = {
                "x": _num(round(pos[0], 2)), "y": _num(round(pos[1], 2))}

        for decl in decls:
            place(decl, ())

    # -- pending statements ------------------------------------------------------
    def _apply_pending(self, skeleton: dict[str, Any],
                       page: dict[str, Any]) -> None:
        page_dict = page["dict"]
        triggers_by_decl: dict[int, list[dict[str, Any]]] = {}
        portals: dict[int, tuple[str, int]] = {}
        for decl in page["objects"]:
            if decl.get("portal_ref"):
                portals[id(decl)] = (decl["portal_ref"], decl["line"])
            if decl.get("portal_id_ref"):
                target = self._resolve_named(
                    self.pages, decl["portal_id_ref"], decl["line"],
                    "page", by_id=True)
                if target is not None:
                    portals[id(decl)] = (target["name"], decl["line"])
                else:
                    self._set_portal(skeleton, page, decl,
                                     decl["portal_id_ref"], decl["line"],
                                     by_id=True)
            if decl.get("raw_linked_page_id") is not None:
                self._set_portal(skeleton, page, decl,
                                 str(decl["raw_linked_page_id"]), decl["line"],
                                 by_id=True)
            if decl.get("raw_triggers"):
                triggers_by_decl.setdefault(id(decl), []).extend(
                    decl["raw_triggers"])
            if decl.get("children_refs"):
                children = []
                for ref in decl["children_refs"]:
                    child = self._resolve_object(page, ref, decl["line"])
                    if child is decl:
                        self.error(decl["line"],
                                   "An object cannot be its own child.")
                    elif child is not None:
                        children.append(child["dict"]["id"])
                decl["dict"]["children"] = children

        for action in page["pending"]:
            kind, line = action["kind"], action["line"]
            positional: list[_Token] = action.get("positional", [])
            options: _Options = action.get("options", _Options())
            if kind == "connect":
                self._apply_connect(page, positional, options, line)
            elif kind == "group":
                self._apply_group(page, positional, options, line)
            elif kind == "step":
                self._apply_step(page, positional, options, line)
            elif kind == "animate":
                self._apply_animate(page, action)
            elif kind == "keyframes":
                self._apply_keyframes(page, action)
            elif kind == "trigger":
                self._collect_trigger(page, action, triggers_by_decl)
            elif kind == "trigger-json":
                decl = self._resolve_object(page, action["ref"], line)
                if decl is not None:
                    triggers_by_decl.setdefault(id(decl), []).append(
                        action["trigger"])
            elif kind == "portal":
                decl = self._portal_target(page, positional, options, line)
                if decl is not None:
                    target_decl, ref = decl
                    if id(target_decl) in portals:
                        self.error(line, f'Portal for "{target_decl["alias"]}" '
                                         "given twice.")
                    portals[id(target_decl)] = (ref, line)
            elif kind == "code":
                decl = self._resolve_object(page, action["ref"], line)
                if decl is not None:
                    try:
                        decl["dict"]["properties"]["code"] = \
                            domain._validate_text(
                                action["source"], "code",
                                domain.MAX_CODE_LENGTH)
                    except ValidationError as err:
                        self.fail(line, err)
                    if action["trigger"] is not None:
                        decl["dict"]["properties"]["codeTrigger"] = \
                            action["trigger"]
            elif kind == "set-text":
                decl = self._resolve_object(page, action["ref"], line)
                if decl is not None:
                    try:
                        decl["dict"]["properties"]["text"] = \
                            domain._validate_text(action["text"])
                    except ValidationError as err:
                        self.fail(line, err)

        for decl in page["objects"]:
            group_ref = decl.get("group_ref")
            group_id_ref = decl.get("group_id_ref")
            if group_ref is None and group_id_ref is None:
                continue
            existing = next(
                (g for g in page_dict["groups"]
                 if g["id"] == decl["dict"].get("groupId")), None)
            if existing is not None:
                if group_ref is not None and existing["name"] != group_ref:
                    self.error(decl["line"],
                               f'Object "{decl["alias"]}" already belongs '
                               "to another group; groups cannot overlap.")
                continue
            group = next(
                (g for g in page_dict["groups"]
                 if (group_id_ref is not None and g["id"] == group_id_ref)
                 or (group_ref is not None
                     and g["name"] == group_ref)), None)
            if group is None:
                group = {"id": group_id_ref or uid("group"),
                         "name": group_ref or group_id_ref,
                         "visible": True, "locked": False}
                page_dict["groups"].append(group)
            decl["dict"]["groupId"] = group["id"]

        for decl in page["objects"]:
            if id(decl) in portals:
                ref, line = portals[id(decl)]
                self._set_portal(skeleton, page, decl, ref, line)
            raw = triggers_by_decl.get(id(decl))
            if raw:
                valid_ids = {d["dict"]["id"] for d in page["objects"]}
                try:
                    triggers = domain._validate_triggers(
                        raw, valid_target_ids=valid_ids,
                        self_id=decl["dict"]["id"])
                except ValidationError as err:
                    self.fail(decl["line"], err)
                    triggers = None
                if triggers:
                    decl["dict"]["properties"]["triggers"] = triggers

    def _set_portal(self, skeleton: dict[str, Any], page: dict[str, Any],
                    decl: dict[str, Any], ref: str, line: int,
                    by_id: bool = False) -> None:
        if by_id:
            target_id = ref
        else:
            target = self._resolve_named(self.pages, ref, line, "page")
            if target is None:
                return
            target_id = target["dict"]["id"]
        try:
            domain._validate_portal(skeleton, page["dict"], decl["type"],
                                    target_id)
        except ValidationError as err:
            self.fail(line, err,
                      'Example: container "Deep dive" portal:"Resolvers"')
            return
        decl["dict"]["properties"]["linkedPageId"] = target_id

    def _portal_target(self, page: dict[str, Any], positional: list[_Token],
                       options: _Options, line: int,
                       ) -> tuple[dict[str, Any], str] | None:
        refs = [t.text for t in positional if t.text != "->"]
        if options.has("page-id"):
            page_ref = self._resolve_named(
                self.pages, str(options.get("page-id")), line, "page",
                by_id=True)
            refs.append(page_ref["name"] if page_ref is not None
                        else str(options.get("page-id")))
        elif options.has("page") or options.has("to"):
            refs.append(str(options.get("page", options.get("to"))))
        if len(refs) != 2:
            self.error(line, "portal needs a container and a target page.",
                       'Example: portal box -> "Deep dive"')
            return None
        decl = self._resolve_object(page, refs[0], line)
        return (decl, refs[1]) if decl is not None else None

    def _apply_connect(self, page: dict[str, Any], positional: list[_Token],
                       options: _Options, line: int) -> None:
        refs: list[str] = []
        label = options.get("label") if options.has("label") else None
        for token in positional:
            if token.text == "->" and not token.quoted:
                continue
            if token.quoted and len(refs) >= 2:
                label = token.text
            else:
                refs.append(token.text)
        if len(refs) != 2:
            self.error(line, "connect needs two objects.",
                       'Example: connect start -> node "then"')
            return
        source = self._resolve_object(page, refs[0], line)
        target = self._resolve_object(page, refs[1], line)
        if source is None or target is None:
            return
        try:
            connection = domain.add_connection(
                page["dict"], source["dict"]["id"], target["dict"]["id"], label)
        except ValidationError as err:
            self.fail(line, err)
            return
        if options.has("id"):
            old_id = connection["id"]
            connection["id"] = str(options.get("id"))
            for decl in (source, target):
                decl["dict"]["connections"] = [
                    connection["id"] if cid == old_id else cid
                    for cid in decl["dict"]["connections"]]
        if options.has("props-json"):
            extra = self.json_object(options.get("props-json"), line,
                                     "props-json")
            self._apply_extra(connection, extra,
                              {"id", "fromId", "toId", "label"},
                              line, "a connection")

    def _apply_group(self, page: dict[str, Any], positional: list[_Token],
                     options: _Options, line: int) -> None:
        label: str | None = None
        member_refs: list[str] = []
        if positional and positional[0].quoted:
            label = positional[0].text
            member_refs = [t.text for t in positional[1:]]
        elif positional and "," in positional[0].text:
            member_refs = [t.text for t in positional]
        elif positional:
            label = self._label(positional)
        raw_members = options.get("members") if options.has("members") else None
        if raw_members is None and member_refs:
            raw_members = ",".join(member_refs)
        if raw_members is None:
            self.error(line, "group needs members:.",
                       'Example: group "Pair" members:start,node')
            return
        members = self._resolve_refs(page, str(raw_members), line, "group")
        if len(members) < 2:
            self.warn(line, f'Group "{label or "Group"}" has '
                            f"{len(members)} member(s); the app dissolves "
                            "groups with fewer than 2 members.",
                      "Add another member: members:a,b")
        for decl in members:
            if decl["dict"].get("groupId"):
                self.error(line, f'Object "{decl["alias"]}" already belongs '
                                 "to another group; groups cannot overlap.")
                return
        group: dict[str, Any] = {
            "id": str(options.get("id")) if options.has("id") else uid("group"),
            "name": label or f"Group {len(page['dict']['groups']) + 1}",
            "visible": True, "locked": False,
        }
        try:
            group["name"] = domain.validate_name(group["name"], "group name")
        except ValidationError as err:
            self.fail(line, err)
        for key in ("visible", "locked"):
            if options.has(key):
                value = self.boolean(options.get(key), line, key)
                if value is not None:
                    group[key] = value
        if options.has("exploded-from"):
            exploded = self.json_object(options.get("exploded-from"), line,
                                        "exploded-from")
            if exploded is not None:
                group["explodedFrom"] = exploded
        if options.has("props-json"):
            extra = self.json_object(options.get("props-json"), line,
                                     "props-json")
            self._apply_extra(group, extra,
                              {"id", "name", "visible", "locked"},
                              line, "a group")
        page["dict"]["groups"].append(group)
        for decl in members:
            decl["dict"]["groupId"] = group["id"]

    def _apply_step(self, page: dict[str, Any], positional: list[_Token],
                    options: _Options, line: int) -> None:
        title: str | None = None
        member_refs: list[str] = []
        if positional and positional[0].quoted:
            title = positional[0].text
            member_refs = [t.text for t in positional[1:]]
        elif positional:
            title = self._label(positional)
        if not title:
            self.error(line, "A step needs a title.",
                       'Example: step "Opening" objects:title,start')
            return
        raw_objects = options.get("objects") if options.has("objects") else None
        if raw_objects is None and member_refs:
            raw_objects = ",".join(member_refs)
        members = self._resolve_refs(page, str(raw_objects or ""), line, "step")
        try:
            step = domain.create_step(
                page["dict"], title, [d["dict"]["id"] for d in members],
                options.get("note") if options.has("note") else None)
        except ValidationError as err:
            self.fail(line, err)
            return
        if options.has("camera"):
            parts = str(options.get("camera")).split(",")
            values = [self.number(part, line, "camera") for part in parts]
            if len(parts) != 3 or any(v is None for v in values):
                self.error(line, "camera: must be x,y,zoom.",
                           "Example: camera:0,0,1")
            elif values[2] <= 0:
                self.error(line, "camera zoom must be positive.")
            else:
                step["camera"] = {"x": values[0], "y": values[1],
                                  "zoom": values[2]}
        if options.has("id"):
            step["id"] = str(options.get("id"))
        if options.has("props-json"):
            extra = self.json_object(options.get("props-json"), line,
                                     "props-json")
            self._apply_extra(step, extra,
                              {"id", "title", "objectIds", "note", "camera"},
                              line, "a step")

    def _repeat(self, value: Any, line: int) -> Any:
        if str(value).lower() == "infinite":
            return "infinite"
        number = self.number(value, line, "repeat")
        return int(number) if number is not None else None

    def _apply_animate(self, page: dict[str, Any], action: dict[str, Any]) -> None:
        line = action["line"]
        positional, options = action["positional"], action["options"]
        if not positional:
            self.error(line, "animate needs an object.",
                       "Example: animate start preset:fade-in duration:700")
            return
        decl = self._resolve_object(page, positional[0].text, line)
        if decl is None:
            return
        if action["block"] is not None:
            config = self.json_object(action["block"], line, "animate block")
            if config is None:
                return
        else:
            preset = options.get("preset") if options.has("preset") else None
            if len(positional) > 1:
                if preset is not None:
                    self.error(line, "Animate preset given twice.")
                preset = positional[1].text
            if len(positional) > 2:
                self.error(line, "Unexpected extra text on animate line.")
            if not preset:
                self.error(line, "animate needs a preset.",
                           "Presets: " + ", ".join(domain.ANIMATION_PRESETS) + ".")
                return
            config = {"preset": str(preset)}
            for key, target in (("duration", "durationMs"),
                                ("delay", "delayMs")):
                if options.has(key):
                    value = self.number(options.get(key), line, key)
                    if value is not None:
                        config[target] = value
            if options.has("easing"):
                config["easing"] = options.get("easing")
            if options.has("repeat"):
                repeat = self._repeat(options.get("repeat"), line)
                if repeat is not None:
                    config["repeat"] = repeat
            if options.has("direction"):
                config["direction"] = options.get("direction")
        try:
            animation = domain._validate_animation(config)
        except ValidationError as err:
            self.fail(line, err,
                      "Presets: " + ", ".join(domain.ANIMATION_PRESETS) + ".")
            return
        if animation is not None:
            decl["dict"]["properties"]["animation"] = animation

    def _keyframe_tracks(self, get: Any, prefix: str,
                         line: int) -> dict[str, list[dict[str, Any]]]:
        """Parse track specs: canonical ``value@t[:easing]`` entries
        (``opacity:"0@0,1@1:ease-out"``), legacy ``t:value[:easing]``
        also accepted. ``get(key)`` returns the raw option or None."""
        tracks: dict[str, list[dict[str, Any]]] = {}
        for track in domain.KEYFRAME_TRACK_RANGES:
            raw = get(prefix + track)
            if raw is None:
                continue
            entries: list[dict[str, Any]] = []
            for chunk in str(raw).split(","):
                chunk = chunk.strip()
                if not chunk:
                    continue
                match = (re.match(r"^(-?[\d.]+)@(-?[\d.]+)(?::([a-z-]+))?$",
                                  chunk)
                         or re.match(r"^(-?[\d.]+):(-?[\d.]+)(?::([a-z-]+))?$",
                                     chunk))
                if not match:
                    self.error(line, f'Bad keyframe "{chunk}" on '
                                     f"{track}: track.",
                               f'Example: {track}:"0@0,1@0.5:ease-out,1@1"')
                    continue
                first, second = float(match.group(1)), float(match.group(2))
                if "@" in chunk:
                    value, t = first, second
                else:
                    t, value = first, second
                entry: dict[str, Any] = {"t": _num(t), "value": _num(value)}
                if match.group(3):
                    entry["easing"] = match.group(3)
                entries.append(entry)
            if entries:
                tracks[track] = entries
        return tracks

    def _keyframes_config(self, options: _Options, prefix: str,
                          line: int) -> dict[str, Any] | None:
        """A keyframes config from duration/delay/repeat + track options
        (prefix ``""`` for keyframes lines, ``"kf-"`` inside triggers)."""
        tracks = self._keyframe_tracks(
            lambda key: options.get(key) if options.has(key) else None,
            prefix, line)
        if not tracks:
            return None
        config: dict[str, Any] = {"tracks": tracks}
        for key, target in ((prefix + "duration", "durationMs"),
                            (prefix + "delay", "delayMs")):
            if options.has(key):
                value = self.number(options.get(key), line, key)
                if value is not None:
                    config[target] = value
        if options.has(prefix + "repeat"):
            repeat = self._repeat(options.get(prefix + "repeat"), line)
            if repeat is not None:
                config["repeat"] = repeat
        return config

    def _apply_keyframes(self, page: dict[str, Any],
                         action: dict[str, Any]) -> None:
        line = action["line"]
        positional, options = action["positional"], action["options"]
        if not positional:
            self.error(line, "keyframes needs an object.",
                       'Example: keyframes node duration:1200 opacity:"0@0,1@1"')
            return
        decl = self._resolve_object(page, positional[0].text, line)
        if decl is None:
            return
        if action["block"] is not None:
            config = self.json_object(action["block"], line, "keyframes block")
            if config is None:
                return
        elif options.has("keyframes-json"):
            config = self.json_object(options.get("keyframes-json"), line,
                                      "keyframes-json")
            if config is None:
                return
        else:
            config = self._keyframes_config(options, "", line)
            if config is None:
                self.error(line, "keyframes needs at least one track.",
                           "Tracks: " + ", ".join(domain.KEYFRAME_TRACK_RANGES)
                           + ' — example: opacity:"0@0,1@1"')
                return
        try:
            keyframes = domain._validate_keyframes(config)
        except ValidationError as err:
            self.fail(line, err)
            return
        if keyframes is not None:
            decl["dict"]["properties"]["keyframes"] = keyframes

    def _collect_trigger(self, page: dict[str, Any], action: dict[str, Any],
                         by_decl: dict[int, list[dict[str, Any]]]) -> None:
        line = action["line"]
        positional, options = action["positional"], action["options"]
        if not positional:
            self.error(line, "trigger needs an object and an event.",
                       "Example: trigger start event:click target:node "
                       "preset:pulse delay:150")
            return
        decl = self._resolve_object(page, positional[0].text, line)
        if decl is None:
            return
        # Canonical: trigger A event:click target:B preset:pop delay:150
        # Legacy:    trigger A click -> B pop delay:150
        event = (str(options.get("event")).lower()
                 if options.has("event") else None)
        tail = [t.text for t in positional[1:]]
        if tail and tail[0] != "->" and tail[0].lower() in domain.TRIGGER_EVENTS:
            if event is not None:
                self.error(line, "Trigger event given twice.")
            event, tail = tail[0].lower(), tail[1:]
        elif tail and tail[0] != "->" and event is None \
                and not options.has("target") and not options.has("preset"):
            event, tail = tail[0].lower(), tail[1:]  # validated below
        if event is None:
            self.error(line, "trigger needs an event.",
                       "Example: trigger start event:click preset:pulse — "
                       "events: " + ", ".join(domain.TRIGGER_EVENTS) + ".")
            return
        if event not in domain.TRIGGER_EVENTS:
            self.error(line, f'Unknown trigger event "{event}".',
                       _did_you_mean(event, domain.TRIGGER_EVENTS)
                       or "Events: " + ", ".join(domain.TRIGGER_EVENTS) + ".")
            return
        target_ref = (str(options.get("target"))
                      if options.has("target") else None)
        preset = options.get("preset") if options.has("preset") else None
        if tail and tail[0] == "->":
            if len(tail) < 2:
                self.error(line, "trigger -> needs a target object.")
                return
            if target_ref is not None:
                self.error(line, "Trigger target given twice.")
            target_ref, tail = tail[1], tail[2:]
        if tail:
            if preset is not None:
                self.error(line, "Trigger preset given twice.")
            preset, tail = tail[0], tail[1:]
        if tail:
            self.error(line, "Unexpected extra text on trigger line.",
                       "Form: trigger <source> event:click "
                       "[target:<object>] [preset:<preset>] [delay:ms]")
            return
        trigger_action: dict[str, Any] = {"type": "animate"}
        if target_ref is not None:
            target = self._resolve_object(page, target_ref, line)
            if target is None:
                return
            if target is not decl:
                trigger_action["targetId"] = target["dict"]["id"]
        if preset is not None:
            trigger_action["preset"] = str(preset)
        keyframes_raw = self._keyframes_config(options, "kf-", line)
        if keyframes_raw is None and any(
                options.has(key) for key in
                ("kf-duration", "kf-delay", "kf-repeat")):
            self.error(line, "kf-duration:/kf-delay:/kf-repeat: need a "
                             "kf-<track>: to time.",
                       'Example: kf-duration:900 kf-opacity:"0@0,1@1"')
        if options.has("keyframes-json"):
            if keyframes_raw is not None:
                self.error(line, "Trigger keyframes given twice "
                                 "(kf-* and keyframes-json:).")
            keyframes_raw = self.json_object(options.get("keyframes-json"),
                                             line, "keyframes-json")
        if action["block"] is not None:
            if keyframes_raw is not None:
                self.error(line, "Trigger keyframes given twice.")
            keyframes_raw = self.json_object(action["block"], line,
                                             "trigger block")
        if keyframes_raw is not None:
            if preset is not None:
                self.error(line, "Give only one of preset / keyframes on a trigger.")
                return
            trigger_action["keyframes"] = keyframes_raw
        trigger: dict[str, Any] = {"event": event, "action": trigger_action}
        if options.has("id"):
            trigger["id"] = str(options.get("id"))
        if options.has("delay"):
            delay = self.number(options.get("delay"), line, "delay")
            if delay is not None:
                trigger["delayMs"] = delay
        by_decl.setdefault(id(decl), []).append(trigger)


# --- exporter -----------------------------------------------------------------


def _block_lines(head: str, content: str) -> list[str]:
    if not content or '"""' in content:
        return [f"{head} {_quote(content)}"]
    return [f'{head} """', content, '"""']


def _json_option(key: str, value: dict[str, Any]) -> str:
    return f"{key}:{json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True)}"


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) \
        and math.isfinite(value)


class _Exporter:
    def __init__(self, project: dict[str, Any]) -> None:
        self.project = project
        self.pages = [p for p in project.get("pages", []) or []
                      if isinstance(p, dict)]
        self.page_groups = [g for g in project.get("pageGroups", []) or []
                            if isinstance(g, dict)]
        self.page_alias: dict[str, str] = {}
        self.group_alias: dict[str, str] = {}
        taken: set[str] = set()
        for page in self.pages:
            alias = _unique_alias(_slug(str(page.get("name", "")), "page"), taken)
            if isinstance(page.get("id"), str):
                self.page_alias[page["id"]] = alias
            page["_dommand_alias"] = alias
        taken = set()
        for group in self.page_groups:
            alias = _unique_alias(_slug(str(group.get("name", "")), "folder"),
                                  taken)
            if isinstance(group.get("id"), str):
                self.group_alias[group["id"]] = alias
            group["_dommand_alias"] = alias
        self.object_alias: dict[str, dict[str, str]] = {}  # page id -> obj id -> alias
        for page in self.pages:
            taken = set()
            mapping: dict[str, str] = {}
            for obj in page.get("objects", []) or []:
                if not isinstance(obj, dict):
                    continue
                props = obj.get("properties") or {}
                label = ""
                if obj.get("type") == "structure" and isinstance(
                        props.get("structure"), dict):
                    label = str(props["structure"].get("title", ""))
                label = label or str(props.get("text") or
                                     props.get("pluginTitle") or "")
                label = label.splitlines()[0] if label.splitlines() else ""
                alias = _unique_alias(
                    _slug(label, str(obj.get("type", "object"))), taken)
                if isinstance(obj.get("id"), str):
                    mapping[obj["id"]] = alias
                obj["_dommand_alias"] = alias
            self.object_alias[str(page.get("id"))] = mapping

    def export(self) -> str:
        lines: list[str] = ["# DOMMAND — Leklaro project"]
        project = self.project
        parts = [f"project {_quote(project.get('name', 'Untitled Explanation'))}"]
        active_id = project.get("activePageId")
        if self.pages and active_id != self.pages[0].get("id") \
                and active_id in self.page_alias:
            parts.append(f"active:{self.page_alias[active_id]}")
        extra = {k: v for k, v in project.items() if k not in {
            "format", "version", "id", "name", "createdAt", "updatedAt",
            "pages", "activePageId", "pageGroups", "code"}}
        if extra:
            parts.append(_json_option("props-json", extra))
        lines.append(" ".join(parts))
        if isinstance(project.get("code"), str):
            lines.extend(_block_lines("code project", project["code"]))
        if self.page_groups:
            lines.append("")
            for group in self.page_groups:
                lines.append(self._page_group_line(group))
        for page in self.pages:
            lines.append("")
            lines.extend(self._page_lines(page))
        # Strip the temporary alias markers back off the caller's dicts.
        for record in self.pages + self.page_groups:
            record.pop("_dommand_alias", None)
        for page in self.pages:
            for obj in page.get("objects", []) or []:
                if isinstance(obj, dict):
                    obj.pop("_dommand_alias", None)
        return "\n".join(lines).rstrip() + "\n"

    def _page_group_line(self, group: dict[str, Any]) -> str:
        parts = [f"page-group {_quote(group.get('name', 'Folder'))}",
                 f"id:{group['_dommand_alias']}"]
        if group.get("color") is not None:
            parts.append(f"color:{_bare_or_quote(group['color'])}")
        if group.get("collapsed"):
            parts.append("collapsed:true")
        extra = {k: v for k, v in group.items()
                 if k not in {"id", "name", "color", "collapsed",
                              "_dommand_alias"}}
        if extra:
            parts.append(_json_option("props-json", extra))
        return " ".join(parts)

    def _page_lines(self, page: dict[str, Any]) -> list[str]:
        parts = [f"page {_quote(page.get('name', 'Page'))}",
                 f"id:{page['_dommand_alias']}"]
        is_document = page.get("kind") == "document"
        if is_document:
            parts.append("kind:note")
        background = page.get("background")
        extra: dict[str, Any] = {}
        if isinstance(background, dict):
            if background.get("color") is not None:
                parts.append(f"bg:{_bare_or_quote(background['color'])}")
            if background.get("pattern") is not None:
                parts.append(f"pattern:{background['pattern']}")
            if background.get("patternColor") is not None:
                parts.append(
                    f"pattern-color:{_bare_or_quote(background['patternColor'])}")
            gradient = background.get("gradient")
            if isinstance(gradient, dict):
                grad_from = str(gradient.get("from"))
                grad_to = str(gradient.get("to"))
                grad_angle = _fmt_num(gradient.get("angle", 90))
                if re.match(r"^[A-Za-z0-9#%.,()]+$", grad_from) \
                        and re.match(r"^[A-Za-z0-9#%.,()]+$", grad_to):
                    # Canonical gradient:#from-#to@angle
                    parts.append(
                        f"gradient:{grad_from}-{grad_to}@{grad_angle}")
                else:
                    parts.append(f"gradient-from:{_bare_or_quote(grad_from)}")
                    parts.append(f"gradient-to:{_bare_or_quote(grad_to)}")
                    parts.append(f"gradient-angle:{grad_angle}")
            bg_extra = {k: v for k, v in background.items()
                        if k not in {"color", "pattern", "patternColor",
                                     "gradient"}}
            if bg_extra:
                extra["background"] = {**background}
                parts = [p for p in parts if not p.startswith(
                    ("bg:", "pattern:", "pattern-color:", "gradient:"))]
        elif background is not None:
            extra["background"] = background
        parent_id = page.get("parentPageId")
        if parent_id:
            if parent_id in self.page_alias:
                parts.append(f"parent:{self.page_alias[parent_id]}")
            else:
                parts.append(f"# (dangling parentPageId {parent_id} omitted)")
        group_id = page.get("groupId")
        if group_id:
            if group_id in self.group_alias:
                parts.append(f"group:{self.group_alias[group_id]}")
            else:
                parts.append(f"# (dangling groupId {group_id} omitted)")
        for key, value in page.items():
            if key in {"id", "name", "parentPageId", "groupId", "background",
                       "objects", "connections", "groups", "steps",
                       "_dommand_alias"}:
                continue
            if key == "kind" and value in ("canvas", "document"):
                continue
            if key == "markdown" and is_document:
                continue
            extra[key] = value
        if extra:
            parts.append(_json_option("props-json", extra))
        lines = [" ".join(parts)]
        if is_document and isinstance(page.get("markdown"), str):
            lines.extend(_block_lines("markdown", page["markdown"]))
        aliases = self.object_alias.get(str(page.get("id")), {})
        for obj in page.get("objects", []) or []:
            if isinstance(obj, dict):
                lines.extend(self._object_lines(page, obj, aliases))
        for connection in page.get("connections", []) or []:
            if isinstance(connection, dict):
                line = self._connection_line(connection, aliases)
                if line:
                    lines.append(line)
        for group in page.get("groups", []) or []:
            if isinstance(group, dict):
                lines.append(self._group_line(page, group, aliases))
        for step in page.get("steps", []) or []:
            if isinstance(step, dict):
                lines.append(self._step_line(step, aliases))
        return lines

    def _connection_line(self, connection: dict[str, Any],
                         aliases: dict[str, str]) -> str | None:
        source = aliases.get(str(connection.get("fromId")))
        target = aliases.get(str(connection.get("toId")))
        if source is None or target is None:
            return "# (connection to a missing object omitted)"
        parts = [f"connect {source} -> {target}"]
        if connection.get("label") is not None:
            parts.append(_quote(connection["label"]))
        extra = {k: v for k, v in connection.items()
                 if k not in {"id", "fromId", "toId", "label"}}
        if extra:
            parts.append(_json_option("props-json", extra))
        return " ".join(parts)

    def _group_line(self, page: dict[str, Any], group: dict[str, Any],
                    aliases: dict[str, str]) -> str:
        members = [aliases[obj["id"]] for obj in page.get("objects", []) or []
                   if isinstance(obj, dict)
                   and obj.get("groupId") == group.get("id")
                   and obj.get("id") in aliases]
        parts = [f"group {_quote(group.get('name', 'Group'))}",
                 f"members:{','.join(members)}"]
        if group.get("visible") is False:
            parts.append("visible:false")
        if group.get("locked") is True:
            parts.append("locked:true")
        extra = {k: v for k, v in group.items()
                 if k not in {"id", "name", "visible", "locked"}}
        if extra:
            parts.append(_json_option("props-json", extra))
        return " ".join(parts)

    def _step_line(self, step: dict[str, Any], aliases: dict[str, str]) -> str:
        members = [aliases[oid] for oid in step.get("objectIds", []) or []
                   if oid in aliases]
        parts = [f"step {_quote(step.get('title', 'Step'))}",
                 f"objects:{','.join(members)}"]
        if step.get("note"):
            parts.append(f"note:{_quote(step['note'])}")
        camera = step.get("camera")
        if isinstance(camera, dict):
            parts.append("camera:" + ",".join(
                _fmt_num(camera.get(key, 0)) for key in ("x", "y", "zoom")))
        extra = {k: v for k, v in step.items()
                 if k not in {"id", "title", "objectIds", "note", "camera"}}
        if extra:
            parts.append(_json_option("props-json", extra))
        return " ".join(parts)

    def _object_lines(self, page: dict[str, Any], obj: dict[str, Any],
                      aliases: dict[str, str]) -> list[str]:
        obj_type = str(obj.get("type", "text"))
        props: dict[str, Any] = dict(obj.get("properties") or {})
        alias = obj["_dommand_alias"]
        if obj_type not in domain.ALL_TYPES:
            return [f"# (object {obj.get('id')} of unknown type "
                    f'"{obj_type}" omitted)']
        handled: set[str] = set()
        attachments: list[str] = []

        # Decide native vs props-json for the complex properties first.
        animation = props.get("animation")
        animation_native = isinstance(animation, dict) \
            and animation.get("preset") in domain.ANIMATION_PRESETS \
            and set(animation) <= {"preset", "delayMs", "durationMs",
                                   "easing", "repeat", "direction"}
        keyframes = props.get("keyframes")
        keyframes_native = self._keyframes_native(keyframes)
        triggers = props.get("triggers")
        triggers_native = isinstance(triggers, list) and all(
            isinstance(t, dict) and t.get("event") in domain.TRIGGER_EVENTS
            and isinstance(t.get("action"), dict)
            and t["action"].get("type") == "animate"
            for t in triggers)
        code_native = isinstance(props.get("code"), str)

        # A valid authored quiz serializes as a native quiz line (any
        # object type; non-text/shape types ride in meta-json,
        # type-specific props in props-json). Invalid quiz -> props-json.
        quiz = props.get("quiz")
        quiz_native = None
        if isinstance(quiz, dict):
            try:
                quiz_native = domain.validate_quiz(quiz)
            except ValidationError:
                quiz_native = None
        structure = props.get("structure") if obj_type == "structure" else None
        chart_native = None
        if obj_type == "chart" and isinstance(props.get("chart"), dict):
            try:
                chart_native = domain.validate_chart(props["chart"])
            except ValidationError:
                chart_native = None
        slider_native = None
        if obj_type == "slider" and isinstance(props.get("slider"), dict):
            try:
                slider_native = domain.validate_slider(props["slider"])
            except ValidationError:
                slider_native = None
        equation_native = None
        if obj_type == "equation" and isinstance(props.get("equation"), dict):
            try:
                equation_native = domain.validate_equation(props["equation"])
            except ValidationError:
                equation_native = None
        if quiz_native is not None:
            command = "quiz"
            label = quiz_native["question"]
            handled.add("quiz")
        elif obj_type == "structure" and isinstance(structure, dict):
            command = f"structure {structure.get('kind', 'cycle')}"
            title = str(structure.get("title", ""))
            label: str | None = title
            handled.add("structure")
        elif chart_native is not None:
            command = "chart"
            label = chart_native["title"]
            handled.add("chart")
        elif slider_native is not None:
            command = "slider"
            label = slider_native["label"]
            handled.add("slider")
        elif equation_native is not None:
            command = "equation"
            label = props.get("text") if isinstance(props.get("text"), str) \
                and props.get("text") else "Equation"
            handled.add("equation")
        elif obj_type == "shape":
            shape = props.get("shape", "rect")
            command = shape if shape in ("rect", "circle") else "rect"
            label = props.get("text") if isinstance(props.get("text"), str) else None
        else:
            command = obj_type
            label = props.get("text") if isinstance(props.get("text"), str) else None
        handled.add("text")

        # Long/multiline text rides in a following text block.
        text_block: str | None = None
        if quiz_native is not None:
            pass  # question rides quoted on the quiz line, however long
        elif (obj_type == "structure" and isinstance(structure, dict)) \
                or chart_native is not None or slider_native is not None \
                or equation_native is not None:
            text_value = props.get("text")
            if isinstance(text_value, str) and text_value != label:
                if ("\n" in text_value or len(text_value) > 140) \
                        and '"""' not in text_value:
                    text_block = text_value
                else:
                    attachments.append(f"__TEXT_OPTION__{_quote(text_value)}")
        elif label is not None and ("\n" in label or len(label) > 140) \
                and '"""' not in label:
            text_block = label
            label = label.splitlines()[0][:60] if label.splitlines() else ""

        position = obj.get("position") or {}
        size = obj.get("size") or {}
        parts = [command]
        if label is not None:
            parts.append(_quote(label))
        if quiz_native is not None:
            parts.append(f"answer:{_quote(quiz_native['answer'])}")
            parts.append(f"kind:{quiz_native['kind']}")
            if quiz_native.get("choices"):
                choices = quiz_native["choices"]
                rendered = "|".join(choices) if all(
                    "|" not in c for c in choices) else json.dumps(
                        choices, ensure_ascii=False)
                parts.append(f"choices:{_quote(rendered)}")
            if quiz_native.get("hint"):
                parts.append(f"hint:{_quote(quiz_native['hint'])}")
            if quiz_native.get("explanation"):
                parts.append(
                    f"explanation:{_quote(quiz_native['explanation'])}")
            text_value = props.get("text")
            if isinstance(text_value, str) and text_value != label:
                parts.append(f"text:{_quote(text_value)}")
        parts.append(f"id:{alias}")
        parts.append(f"x:{_fmt_num(position.get('x', 120))}")
        parts.append(f"y:{_fmt_num(position.get('y', 120))}")
        parts.append(f"w:{_fmt_num(size.get('width', 200))}")
        parts.append(f"h:{_fmt_num(size.get('height', 120))}")

        defaults = dict(_PLUGIN_DEFAULTS) if obj_type == "plugin" else dict(
            domain._TYPE_DEFAULTS.get(obj_type, {}).get("properties", {}))
        if obj_type == "structure":
            defaults = {}
        if "text" not in props:
            parts.append("text:none")
        for key, option in (("fill", "fill"), ("color", "color"),
                            ("fontSize", "size")):
            handled.add(key)
            if key in props:
                if props[key] != defaults.get(key):
                    value = _fmt_num(props[key]) if key == "fontSize" \
                        else _bare_or_quote(props[key])
                    parts.append(f"{option}:{value}")
            elif key in defaults:
                parts.append(f"{option}:none")
        if obj_type == "shape":
            handled.add("shape")
            if "shape" not in props:
                parts.append("shape:none")
            elif props["shape"] not in ("rect", "circle"):
                handled.discard("shape")  # preserve via props-json
            elif quiz_native is not None:
                parts.append(f"shape:{props['shape']}")
        if obj_type == "image" and quiz_native is None:
            for key in ("src", "alt"):
                handled.add(key)
                if key in props:
                    if props[key] != defaults.get(key):
                        parts.append(f"{key}:{_bare_or_quote(props[key])}"
                                     if key == "src"
                                     else f"alt:{_quote(props[key])}")
                elif key in defaults:
                    parts.append(f"{key}:none")
        if obj_type == "drawing" and quiz_native is None:
            handled.update({"stroke", "strokeWidth", "points"})
            if "stroke" in props:
                if props["stroke"] != defaults.get("stroke"):
                    parts.append(f"stroke:{_bare_or_quote(props['stroke'])}")
            elif "stroke" in defaults:
                parts.append("stroke:none")
            if "strokeWidth" in props:
                if props["strokeWidth"] != defaults.get("strokeWidth"):
                    parts.append(
                        f"stroke-width:{_fmt_num(props['strokeWidth'])}")
            elif "strokeWidth" in defaults:
                parts.append("stroke-width:none")
            if "points" in props:
                points = props["points"]
                if isinstance(points, list) and points and all(
                        isinstance(p, dict) and _is_number(p.get("x"))
                        and _is_number(p.get("y")) for p in points):
                    rendered = ";".join(
                        f"{_fmt_num(p['x'])},{_fmt_num(p['y'])}" for p in points)
                    parts.append(f"points:{_quote(rendered)}")
                elif points:
                    handled.discard("points")
            elif "points" in defaults:
                parts.append("points:none")
        if obj_type == "plugin" and quiz_native is None:
            for key, option in (("pluginId", "plugin-id"),
                                ("pluginType", "plugin-type"),
                                ("pluginTitle", "plugin-title"),
                                ("pluginIcon", "plugin-icon")):
                handled.add(key)
                if key in props:
                    parts.append(f"{option}:{_quote(props[key])}"
                                 if option in ("plugin-title", "plugin-icon")
                                 else f"{option}:{_bare_or_quote(props[key])}")
                else:
                    parts.append(f"{option}:none")
        if obj_type == "structure" and isinstance(structure, dict) \
                and quiz_native is None:
            parts.extend(self._structure_options(structure))
            item_lines, items_option = self._structure_items(
                structure, toggles=structure.get("kind") == "toggles")
            if items_option is not None:
                parts.append(items_option)
            attachments.extend(item_lines)
        if chart_native is not None and quiz_native is None:
            parts.append(f"kind:{chart_native['kind']}")
            encoded = domain.encode_chart_data(chart_native["rows"])
            if encoded is not None:
                parts.append(f"data:{_quote(encoded)}")
            else:
                parts.append(_json_option("data-json", chart_native["rows"]))
            if chart_native.get("xLabel") is not None:
                parts.append(f"x-label:{_quote(chart_native['xLabel'])}")
            if chart_native.get("yLabel") is not None:
                parts.append(f"y-label:{_quote(chart_native['yLabel'])}")
            if chart_native.get("showValues") is False:
                parts.append("values:false")
        if slider_native is not None and quiz_native is None:
            parts.append(f"name:{slider_native['name']}")
            for key in ("value", "min", "max", "step"):
                parts.append(f"{key}:{_fmt_num(slider_native[key])}")
            if slider_native.get("unit") is not None:
                parts.append(f"unit:{_quote(slider_native['unit'])}")
        if equation_native is not None and quiz_native is None:
            if equation_native.get("display") is False:
                parts.append("display:false")
            if equation_native.get("align") not in (None, "center"):
                parts.append(f"align:{equation_native['align']}")
            if equation_native.get("stateIndex"):
                parts.append(
                    f"state-index:{_fmt_num(equation_native['stateIndex'])}")
            # color:/size: double as config color/fontSize on parse;
            # state lines round-trip exactly only when they agree (or
            # the common prop is the elided type default).
            color_differs = (
                equation_native["color"] != props.get("color")
                if "color" in equation_native
                else props.get("color") not in (None, defaults.get("color")))
            font_differs = (
                equation_native["fontSize"] != props.get("fontSize")
                if "fontSize" in equation_native
                else props.get("fontSize") not in (None, defaults.get("fontSize")))
            if color_differs or font_differs:
                parts.append(_json_option("equation-json", equation_native))
            else:
                # color:/size: double as equation color/fontSize; when
                # they equal the type defaults they were elided above,
                # so re-emit them to keep the config exact.
                if "color" in equation_native and \
                        props.get("color") == defaults.get("color"):
                    parts.append(f"color:{_bare_or_quote(props['color'])}")
                if "fontSize" in equation_native and \
                        props.get("fontSize") == defaults.get("fontSize"):
                    parts.append(f"size:{_fmt_num(props['fontSize'])}")
                attachments.extend(
                    f"state {_quote(state)}"
                    for state in equation_native["states"])
        children = [aliases[cid] for cid in obj.get("children", []) or []
                    if cid in aliases]
        if children:
            parts.append(f"children:{','.join(children)}")
        if obj_type == "container" and props.get("linkedPageId") \
                and quiz_native is None:
            handled.add("linkedPageId")
            target = self.page_alias.get(str(props["linkedPageId"]))
            if target:
                parts.append(f"portal:{target}")
            else:
                attachments.append(
                    f"# (portal to missing page {props['linkedPageId']} omitted)")
        if _is_number(props.get("rotation")) and props["rotation"] != 0:
            handled.add("rotation")
            parts.append(f"rotation:{_fmt_num(props['rotation'])}")
        elif "rotation" in props and props["rotation"] == 0:
            handled.add("rotation")  # canonical absence
        if obj.get("visible") is False:
            parts.append("visible:false")
        if obj.get("locked") is True:
            parts.append("locked:true")
        if props.get("codeTrigger") is not None and not code_native:
            handled.add("codeTrigger")
            parts.append(f"code-trigger:{props['codeTrigger']}")
        if animation_native:
            handled.add("animation")
        if keyframes_native:
            handled.add("keyframes")
        if triggers_native:
            handled.add("triggers")
        if code_native:
            handled.add("code")
            if props.get("codeTrigger") is not None:
                handled.add("codeTrigger")
        extra_props = {k: v for k, v in props.items() if k not in handled}
        if extra_props:
            parts.append(_json_option("props-json", extra_props))
        extra_meta = {k: v for k, v in obj.items() if k not in {
            "id", "type", "position", "size", "properties", "children",
            "connections", "groupId", "visible", "locked", "_dommand_alias"}}
        if quiz_native is not None and (
                obj_type not in ("text", "shape")
                or (obj_type == "shape"
                    and props.get("shape") not in ("rect", "circle"))):
            extra_meta["type"] = obj_type
        if extra_meta:
            parts.append(_json_option("meta-json", extra_meta))

        lines = [" ".join(parts)]
        for attachment in attachments:
            if attachment.startswith("__TEXT_OPTION__"):
                # Distinct structure text: fold into the object line.
                lines[0] += " text:" + attachment[len("__TEXT_OPTION__"):]
            else:
                lines.append(attachment)
        if text_block is not None:
            lines.extend(_block_lines(f"text {alias}", text_block))
        if animation_native:
            lines.append(self._animate_line(alias, animation))
        if keyframes_native:
            lines.append(self._keyframes_line(alias, keyframes))
        if triggers_native:
            for trigger in triggers:
                line = self._trigger_line(alias, trigger, aliases)
                if line:
                    lines.append(line)
        if code_native:
            trigger = props.get("codeTrigger")
            head = f"code {alias}" + (f" trigger:{trigger}" if trigger else "")
            lines.extend(_block_lines(head, props["code"]))
        return lines

    @staticmethod
    def _keyframes_native(keyframes: Any) -> bool:
        if not isinstance(keyframes, dict):
            return False
        if set(keyframes) - {"durationMs", "delayMs", "repeat", "tracks"}:
            return False
        tracks = keyframes.get("tracks")
        if not isinstance(tracks, dict) or not tracks:
            return False
        for name, entries in tracks.items():
            if name not in domain.KEYFRAME_TRACK_RANGES \
                    or not isinstance(entries, list) or not entries:
                return False
            for entry in entries:
                if not isinstance(entry, dict) \
                        or set(entry) - {"t", "value", "easing"} \
                        or not _is_number(entry.get("t")) \
                        or not _is_number(entry.get("value")):
                    return False
        return True

    def _animate_line(self, alias: str, animation: dict[str, Any]) -> str:
        parts = [f"animate {alias} preset:{animation['preset']}"]
        if "durationMs" in animation:
            parts.append(f"duration:{_fmt_num(animation['durationMs'])}")
        if "delayMs" in animation:
            parts.append(f"delay:{_fmt_num(animation['delayMs'])}")
        if "easing" in animation:
            parts.append(f"easing:{animation['easing']}")
        if "repeat" in animation:
            parts.append(f"repeat:{animation['repeat']}")
        if "direction" in animation:
            parts.append(f"direction:{animation['direction']}")
        return " ".join(parts)

    def _keyframes_line(self, alias: str, keyframes: dict[str, Any]) -> str:
        parts = [f"keyframes {alias}"]
        if "durationMs" in keyframes:
            parts.append(f"duration:{_fmt_num(keyframes['durationMs'])}")
        if "delayMs" in keyframes:
            parts.append(f"delay:{_fmt_num(keyframes['delayMs'])}")
        if "repeat" in keyframes:
            parts.append(f"repeat:{keyframes['repeat']}")
        for track in domain.KEYFRAME_TRACK_RANGES:
            entries = keyframes["tracks"].get(track)
            if not entries:
                continue
            rendered = ",".join(
                f"{_fmt_num(e['value'])}@{_fmt_num(e['t'])}"
                + (f":{e['easing']}" if e.get("easing") else "")
                for e in entries)
            parts.append(f"{track}:{_quote(rendered)}")
        return " ".join(parts)

    def _trigger_line(self, alias: str, trigger: dict[str, Any],
                      aliases: dict[str, str]) -> str | None:
        action = trigger["action"]
        parts = [f"trigger {alias} event:{trigger['event']}"]
        target_id = action.get("targetId")
        if target_id:
            target = aliases.get(str(target_id))
            if target is None:
                return "# (trigger to a missing object omitted)"
            parts.append(f"target:{target}")
        if action.get("preset"):
            parts.append(f"preset:{action['preset']}")
        if trigger.get("delayMs"):
            parts.append(f"delay:{_fmt_num(trigger['delayMs'])}")
        if trigger.get("id"):
            parts.append(f"id:{_bare_or_quote(trigger['id'])}")
        keyframes = action.get("keyframes")
        if isinstance(keyframes, dict):
            if self._keyframes_native(keyframes):
                if "durationMs" in keyframes:
                    parts.append(
                        f"kf-duration:{_fmt_num(keyframes['durationMs'])}")
                if "delayMs" in keyframes:
                    parts.append(f"kf-delay:{_fmt_num(keyframes['delayMs'])}")
                if "repeat" in keyframes:
                    parts.append(f"kf-repeat:{keyframes['repeat']}")
                for track in domain.KEYFRAME_TRACK_RANGES:
                    entries = keyframes["tracks"].get(track)
                    if not entries:
                        continue
                    rendered = ",".join(
                        f"{_fmt_num(e['value'])}@{_fmt_num(e['t'])}"
                        + (f":{e['easing']}" if e.get("easing") else "")
                        for e in entries)
                    parts.append(f"kf-{track}:{_quote(rendered)}")
            else:
                parts.append(_json_option("keyframes-json", keyframes))
        return " ".join(parts)

    def _structure_options(self, structure: dict[str, Any]) -> list[str]:
        parts: list[str] = []
        options = structure.get("options") or {}
        if isinstance(options, dict):
            if options.get("direction"):
                parts.append(f"direction:{options['direction']}")
            if options.get("variant"):
                parts.append(f"variant:{_bare_or_quote(options['variant'])}")
            if options.get("accent"):
                parts.append(f"accent:{_bare_or_quote(options['accent'])}")
            if options.get("centerLabel"):
                parts.append(f"center:{_quote(options['centerLabel'])}")
            if "showTitle" in options:
                parts.append(
                    f"show-title:{str(bool(options['showTitle'])).lower()}")
        reveal = structure.get("reveal")
        if isinstance(reveal, dict) and reveal.get("mode"):
            if reveal["mode"] == "all":
                parts.append("reveal:all")
            else:
                # Canonical reveal:stagger:250:fade / reveal:click-steps:pop
                spec = str(reveal["mode"])
                if "staggerMs" in reveal:
                    spec += f":{_fmt_num(reveal['staggerMs'])}"
                if reveal.get("effect"):
                    spec += f":{reveal['effect']}"
                parts.append(f"reveal:{spec}")
                if reveal.get("order"):
                    parts.append(f"reveal-order:{reveal['order']}")
        return parts

    def _structure_items(self, structure: dict[str, Any],
                         toggles: bool = False,
                         ) -> tuple[list[str], str | None]:
        items = structure.get("items") or []
        simple = bool(items) and all(
            isinstance(item, dict)
            and set(item) <= {"id", "label", "color"}
            and item.get("color") == domain.STRUCTURE_PALETTE[
                i % len(domain.STRUCTURE_PALETTE)]
            and "|" not in str(item.get("label", ""))
            and "\n" not in str(item.get("label", ""))
            for i, item in enumerate(items))
        if simple:
            joined = "|".join(str(item["label"]) for item in items)
            return [], f"items:{_quote(joined)}"
        lines: list[str] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            command = "toggle-item" if toggles else "item"
            parts = [f"{command} {_quote(item.get('label', ''))}"]
            extra: dict[str, Any] = {}
            if item.get("id"):
                parts.append(f"id:{_bare_or_quote(item['id'])}")
            if item.get("description"):
                parts.append(f"desc:{_quote(item['description'])}")
            if item.get("color"):
                parts.append(f"color:{_bare_or_quote(item['color'])}")
            if item.get("icon"):
                parts.append(f"icon:{_quote(item['icon'])}")
            children = item.get("children")
            if isinstance(children, list) and children:
                if all("," not in str(v) and "|" not in str(v)
                       for v in children):
                    parts.append("children:" + _quote(
                        ",".join(str(v) for v in children)))
                else:
                    extra["children"] = children
            steps = item.get("steps")
            if isinstance(steps, list) and steps:
                if all("|" not in str(v) for v in steps):
                    parts.append(
                        f"steps:{_quote('|'.join(str(v) for v in steps))}")
                else:
                    extra["steps"] = steps
            if item.get("contentType"):
                parts.append(f"content-type:{item['contentType']}")
            content = item.get("content")
            content_block = None
            if isinstance(content, str) and content:
                if ("\n" in content or len(content) > 140) \
                        and '"""' not in content:
                    content_block = content
                else:
                    parts.append(f"content:{_quote(content)}")
            if item.get("pageId"):
                target = self.page_alias.get(str(item["pageId"]))
                if target:
                    parts.append(f"page:{target}")
                else:
                    parts.append(f"page-id:{_bare_or_quote(item['pageId'])}")
            for key, value in item.items():
                if key not in {"id", "label", "description", "color", "icon",
                               "children", "steps", "contentType", "content",
                               "pageId"}:
                    extra[key] = value
            if extra:
                parts.append(_json_option("props-json", extra))
            if content_block is not None:
                lines.append(" ".join(parts) + ' content:"""')
                lines.append(content_block)
                lines.append('"""')
            else:
                lines.append(" ".join(parts))
        return lines, None


# --- public API -----------------------------------------------------------------


def parse_dommand(script: str) -> tuple[dict[str, Any] | None,
                                         list[dict[str, Any]],
                                         list[dict[str, Any]]]:
    """Parse a DOMMAND script into a full project dict.

    Returns ``(project, errors, warnings)``. ``project`` is ``None``
    when ``errors`` is non-empty; each error/warning is
    ``{"line": int, "message": str, "suggestion": str | None}``.
    The project dict is in the stored format (format/version/id/name/
    createdAt/updatedAt/pages/activePageId, plus pageGroups/code when
    present) and passes ``app.objects`` validation by construction.
    """
    if not isinstance(script, str):
        raise TypeError(f"DOMMAND script must be a string, got "
                        f"{type(script).__name__}.")
    parser = _Parser(script)
    parser.parse()
    project = parser.finalize()
    return project, parser.errors, parser.warnings


def validate_dommand(script: str) -> dict[str, Any]:
    """Validate a DOMMAND script without keeping the project.

    Returns ``{"ok": bool, "errors": [...], "warnings": [...],
    "stats": {"lines", "pages", "pageGroups", "objects",
    "connections", "groups", "steps", "structures"}}``.
    """
    if not isinstance(script, str):
        raise TypeError(f"DOMMAND script must be a string, got "
                        f"{type(script).__name__}.")
    parser = _Parser(script)
    parser.parse()
    project = parser.finalize()
    return {
        "ok": not parser.errors,
        "errors": parser.errors,
        "warnings": parser.warnings,
        "stats": parser.stats(project),
    }


def project_to_dommand(project: dict[str, Any]) -> str:
    """Export a project dict as a faithful DOMMAND script.

    Pages (parent/group/background/kind/Markdown), page groups, every
    object type (drawing points, plugin identity, full structure
    config), connections, groups, steps, animation/keyframes/triggers/
    code, rotation/visible/locked, and project code are all emitted;
    anything without a native form rides in ``props-json:{...}``.
    Re-parsing the result reproduces the project semantically (ids and
    timestamps are regenerated).
    """
    if not isinstance(project, dict):
        raise TypeError(f"project must be a dict, got {type(project).__name__}.")
    return _Exporter(project).export()
