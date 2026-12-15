"""Bearer-token auth, scopes, and HTTP hardening for the MCP server.

Stdio transport is trusted-local: whoever can launch the process already
has the library file, so no token is checked there (an optional session
scope can still narrow what that one agent may do — see
``VES_MCP_SCOPE``). The streamable-HTTP transport is a network listener,
so it is secure by default: it refuses to start without configured tokens
unless explicitly told to serve unauthenticated on loopback only.

Tokens come from the environment, never from code or the database:

- ``VES_MCP_TOKENS`` — JSON object mapping token -> {"name": ..., "scopes":
  [...]} (or token -> [scopes]). Use this for several agents with
  different access.
- ``VES_MCP_TOKEN`` + optional ``VES_MCP_SCOPES`` (comma list, default
  ``read,write,admin``) and ``VES_MCP_TOKEN_NAME`` — the single-token
  shortcut.

Scopes are hierarchical (admin > write > read):

- ``read``  — guide, list/get, search, export, backup, resources.
- ``write`` — read plus create/update/rename/reorder/ungroup.
- ``admin`` — write plus deletes and restore (still confirm-gated).

Token comparison is constant-time, tokens are never logged, and the ASGI
middleware here adds per-token rate limiting and restrictive CORS (no
``Access-Control-Allow-Origin`` unless the origin is explicitly
allowlisted via ``VES_MCP_CORS_ORIGINS``).

Stdlib only, like ``app.store``: the middleware speaks raw ASGI so it can
wrap the SDK's Starlette app without importing Starlette itself.
"""

from __future__ import annotations

import contextvars
import hashlib
import hmac
import json
import os
import threading
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

SCOPES = ("read", "write", "admin")
_SCOPE_RANK = {scope: rank for rank, scope in enumerate(SCOPES)}
MIN_TOKEN_LENGTH = 16

DEFAULT_RATE_LIMIT_PER_MINUTE = 300


class AuthConfigError(ValueError):
    """Token/scope configuration is invalid; message says how to fix it."""


@dataclass(frozen=True)
class Principal:
    """Who is calling: a token name plus its granted scopes."""

    name: str
    scopes: frozenset[str]

    def has_scope(self, required: str) -> bool:
        if required not in _SCOPE_RANK:
            raise ValueError(f"Unknown scope {required!r}")
        granted_rank = max((_SCOPE_RANK[s] for s in self.scopes), default=-1)
        return granted_rank >= _SCOPE_RANK[required]

    @property
    def scope_label(self) -> str:
        return ", ".join(s for s in SCOPES if s in self.scopes) or "none"


@dataclass(frozen=True)
class TokenRecord:
    token: str
    principal: Principal


# The principal for the request/session currently executing a tool.
# None means trusted local (stdio without a session scope): full access.
_current_principal: contextvars.ContextVar[Principal | None] = contextvars.ContextVar(
    "ves_mcp_principal", default=None
)


def current_principal() -> Principal | None:
    return _current_principal.get()


def set_principal(principal: Principal | None) -> contextvars.Token:
    return _current_principal.set(principal)


def reset_principal(token: contextvars.Token) -> None:
    _current_principal.reset(token)


def parse_scopes(raw: Any, *, context: str) -> frozenset[str]:
    """Parse a scope list/comma-string into a validated frozenset."""
    if isinstance(raw, str):
        items = [part.strip() for part in raw.split(",") if part.strip()]
    elif isinstance(raw, (list, tuple)):
        items = [str(part).strip() for part in raw]
    else:
        raise AuthConfigError(
            f"{context}: scopes must be a list or comma-separated string, "
            f"e.g. [\"read\"] or \"read,write\"."
        )
    unknown = [item for item in items if item not in _SCOPE_RANK]
    if unknown:
        raise AuthConfigError(
            f"{context}: unknown scope(s) {', '.join(unknown)}. "
            f"Valid scopes: {', '.join(SCOPES)} (admin > write > read)."
        )
    if not items:
        raise AuthConfigError(f"{context}: at least one scope is required.")
    return frozenset(items)


def _validate_token(token: Any, *, context: str) -> str:
    if not isinstance(token, str) or len(token) < MIN_TOKEN_LENGTH:
        raise AuthConfigError(
            f"{context}: token is too short (min {MIN_TOKEN_LENGTH} chars). "
            "Generate a long random one, e.g. `python -c \"import secrets; "
            "print(secrets.token_urlsafe(32))\"`."
        )
    if any(ch.isspace() for ch in token):
        raise AuthConfigError(f"{context}: token must not contain whitespace.")
    return token


def load_tokens(env: dict[str, str] | None = None) -> list[TokenRecord]:
    """Load configured bearer tokens from the environment (may be empty)."""
    env = os.environ if env is None else env
    records: list[TokenRecord] = []

    raw_multi = env.get("VES_MCP_TOKENS", "").strip()
    if raw_multi:
        try:
            parsed = json.loads(raw_multi)
        except ValueError as err:
            raise AuthConfigError(
                "VES_MCP_TOKENS is not valid JSON. Expected an object like "
                '{"<token>": {"name": "reader", "scopes": ["read"]}}.'
            ) from err
        if not isinstance(parsed, dict) or not parsed:
            raise AuthConfigError(
                "VES_MCP_TOKENS must be a non-empty JSON object mapping "
                "token -> {name, scopes}."
            )
        for token, spec in parsed.items():
            token = _validate_token(token, context="VES_MCP_TOKENS")
            if isinstance(spec, dict):
                name = str(spec.get("name") or "agent")
                scopes = parse_scopes(
                    spec.get("scopes", ["read"]), context=f"VES_MCP_TOKENS[{name}]"
                )
            else:
                name = "agent"
                scopes = parse_scopes(spec, context="VES_MCP_TOKENS")
            records.append(TokenRecord(token, Principal(name, scopes)))

    single = env.get("VES_MCP_TOKEN", "").strip()
    if single:
        token = _validate_token(single, context="VES_MCP_TOKEN")
        scopes = parse_scopes(
            env.get("VES_MCP_SCOPES", "read,write,admin"), context="VES_MCP_SCOPES"
        )
        name = env.get("VES_MCP_TOKEN_NAME", "").strip() or "agent"
        records.append(TokenRecord(token, Principal(name, scopes)))

    seen: set[str] = set()
    for record in records:
        if record.token in seen:
            raise AuthConfigError(
                "The same token is configured twice (VES_MCP_TOKENS / "
                "VES_MCP_TOKEN); give each agent its own token."
            )
        seen.add(record.token)
    return records


def session_scope_principal(env: dict[str, str] | None = None) -> Principal | None:
    """Optional stdio session scope from VES_MCP_SCOPE (read|write|admin)."""
    env = os.environ if env is None else env
    raw = env.get("VES_MCP_SCOPE", "").strip()
    if not raw:
        return None
    scopes = parse_scopes(raw, context="VES_MCP_SCOPE")
    if len(scopes) != 1:
        raise AuthConfigError(
            "VES_MCP_SCOPE takes one scope (read, write, or admin); "
            "scopes are hierarchical, so the highest one is enough."
        )
    return Principal("stdio", scopes)


def authenticate(records: list[TokenRecord], presented: str | None) -> Principal | None:
    """Constant-time token check. Returns the principal or None.

    Every configured token is compared, so timing does not reveal which
    (or whether any) token was close.
    """
    if not presented:
        return None
    presented_bytes = presented.encode("utf-8")
    matched: Principal | None = None
    for record in records:
        if hmac.compare_digest(record.token.encode("utf-8"), presented_bytes):
            matched = record.principal
    return matched


def cors_origins(env: dict[str, str] | None = None) -> list[str]:
    env = os.environ if env is None else env
    raw = env.get("VES_MCP_CORS_ORIGINS", "")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


def rate_limit_per_minute(env: dict[str, str] | None = None) -> int:
    env = os.environ if env is None else env
    raw = env.get("VES_MCP_RATE_LIMIT", "").strip()
    if not raw:
        return DEFAULT_RATE_LIMIT_PER_MINUTE
    try:
        value = int(raw)
    except ValueError as err:
        raise AuthConfigError(
            "VES_MCP_RATE_LIMIT must be an integer (requests per minute per "
            "token; 0 disables rate limiting)."
        ) from err
    if value < 0:
        raise AuthConfigError("VES_MCP_RATE_LIMIT must not be negative.")
    return value


class _TokenBucket:
    """Per-key token bucket: ``limit`` requests/minute, burst = limit."""

    def __init__(self, limit_per_minute: int) -> None:
        self._limit = limit_per_minute
        self._lock = threading.Lock()
        self._buckets: dict[str, tuple[float, float]] = {}  # key -> (tokens, updated)

    def allow(self, key: str) -> tuple[bool, float]:
        """(allowed, retry_after_seconds)."""
        if self._limit <= 0:
            return True, 0.0
        now = time.monotonic()
        refill_per_second = self._limit / 60.0
        with self._lock:
            tokens, updated = self._buckets.get(key, (float(self._limit), now))
            tokens = min(float(self._limit), tokens + (now - updated) * refill_per_second)
            if tokens >= 1.0:
                self._buckets[key] = (tokens - 1.0, now)
                return True, 0.0
            self._buckets[key] = (tokens, now)
            return False, (1.0 - tokens) / refill_per_second


def _json_response(status: int, payload: dict[str, Any], headers: list[tuple[bytes, bytes]]):
    body = json.dumps(payload).encode("utf-8")
    return status, body, [(b"content-type", b"application/json")] + headers


class McpHttpMiddleware:
    """ASGI middleware: bearer auth, rate limit, restrictive CORS, /health.

    Wraps the SDK's streamable-HTTP Starlette app. Authentication happens
    before the MCP layer sees the request; the authenticated principal is
    published in a contextvar the tool layer checks per scope. With
    ``records`` empty the middleware runs unauthenticated (only reachable
    when the operator explicitly opted into loopback-only serving).
    """

    def __init__(
        self,
        app: Callable[..., Awaitable[None]],
        records: list[TokenRecord],
        *,
        allowed_origins: list[str] | None = None,
        rate_limit: int = DEFAULT_RATE_LIMIT_PER_MINUTE,
    ) -> None:
        self.app = app
        self.records = records
        self.allowed_origins = allowed_origins or []
        self._bucket = _TokenBucket(rate_limit)

    def _cors_headers(self, origin: str | None) -> list[tuple[bytes, bytes]]:
        if origin and origin in self.allowed_origins:
            return [
                (b"access-control-allow-origin", origin.encode("latin-1")),
                (b"vary", b"Origin"),
            ]
        return []

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        headers = {
            key.decode("latin-1").lower(): value.decode("latin-1")
            for key, value in scope.get("headers", [])
        }
        origin = headers.get("origin")
        cors = self._cors_headers(origin)
        method = scope.get("method", "GET")
        path = scope.get("path", "")

        async def respond(status: int, payload: dict[str, Any], extra: list) -> None:
            status, body, response_headers = _json_response(status, payload, extra + cors)
            await send(
                {
                    "type": "http.response.start",
                    "status": status,
                    "headers": response_headers
                    + [(b"content-length", str(len(body)).encode())],
                }
            )
            await send({"type": "http.response.body", "body": body})

        # Liveness probe: no auth, no library data.
        if method == "GET" and path in ("/health", "/healthz"):
            await respond(
                200,
                {"status": "ok", "service": "visual-explanation-studio-mcp"},
                [],
            )
            return

        # CORS preflight only for explicitly allowlisted origins.
        if method == "OPTIONS" and origin:
            if cors:
                await send(
                    {
                        "type": "http.response.start",
                        "status": 204,
                        "headers": cors
                        + [
                            (b"access-control-allow-methods", b"GET, POST, DELETE, OPTIONS"),
                            (
                                b"access-control-allow-headers",
                                b"Authorization, Content-Type, Mcp-Session-Id, "
                                b"MCP-Protocol-Version, Last-Event-ID",
                            ),
                            (b"access-control-max-age", b"600"),
                            (b"content-length", b"0"),
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": b""})
            else:
                await respond(403, {"error": "Origin not allowlisted"}, [])
            return

        principal: Principal | None = None
        rate_key: str
        if self.records:
            authorization = headers.get("authorization", "")
            scheme, _, presented = authorization.partition(" ")
            principal = (
                authenticate(self.records, presented.strip())
                if scheme.lower() == "bearer"
                else None
            )
            if principal is None:
                await respond(
                    401,
                    {
                        "jsonrpc": "2.0",
                        "error": {
                            "code": -32001,
                            "message": (
                                "Unauthorized: send a valid bearer token in "
                                "the Authorization header."
                            ),
                        },
                        "id": None,
                    },
                    [(b"www-authenticate", b'Bearer realm="visual-explanation-studio"')],
                )
                return
            rate_key = "token:" + hashlib.sha256(
                presented.strip().encode("utf-8")
            ).hexdigest()[:16]
        else:
            client = scope.get("client") or ("unknown", 0)
            rate_key = f"ip:{client[0]}"

        allowed, retry_after = self._bucket.allow(rate_key)
        if not allowed:
            await respond(
                429,
                {
                    "jsonrpc": "2.0",
                    "error": {
                        "code": -32029,
                        "message": "Rate limit exceeded; slow down and retry.",
                    },
                    "id": None,
                },
                [(b"retry-after", str(max(1, round(retry_after))).encode())],
            )
            return

        token = set_principal(principal)
        try:
            if cors:

                async def send_with_cors(message: dict[str, Any]) -> None:
                    if message.get("type") == "http.response.start":
                        message = {
                            **message,
                            "headers": list(message.get("headers", [])) + cors,
                        }
                    await send(message)

                await self.app(scope, receive, send_with_cors)
            else:
                await self.app(scope, receive, send)
        finally:
            reset_principal(token)
