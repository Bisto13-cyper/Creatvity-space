"""HTTP transport + auth tests for the MCP server.

Spawns the real server with ``--transport http`` on a throwaway DB and
speaks raw JSON-RPC to it, pinning the security contract: no token -> 401,
read tokens cannot write, write tokens cannot delete, admin + confirm can,
unauthenticated HTTP refuses to start, and config parsing rejects bad
tokens/scopes. Run from backend/:

    pip install -r requirements-dev.txt
    python -m pytest tests/ -q
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import httpx
import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
SERVER_SCRIPT = BACKEND_DIR / "mcp_server.py"
sys.path.insert(0, str(BACKEND_DIR))

from app import mcp_auth  # noqa: E402

READ_TOKEN = "read-token-0123456789abcdef"
WRITE_TOKEN = "write-token-0123456789abcdef"
ADMIN_TOKEN = "admin-token-0123456789abcdef"
TOKENS_ENV = json.dumps(
    {
        READ_TOKEN: {"name": "reader", "scopes": ["read"]},
        WRITE_TOKEN: {"name": "builder", "scopes": ["write"]},
        ADMIN_TOKEN: {"name": "boss", "scopes": ["admin"]},
    }
)


# trust_env=False: a stray http_proxy in the environment must not route
# loopback test traffic through a proxy.
_http = httpx.Client(trust_env=False)


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _clean_env(tmp_path: Path, **overrides: str) -> dict[str, str]:
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith("VES_MCP") and k != "VES_DB_PATH"
    }
    env["VES_DB_PATH"] = str(tmp_path / "studio.db")
    env.update(overrides)
    return env


class HttpServer:
    def __init__(self, tmp_path: Path, **env_overrides: str) -> None:
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.proc = subprocess.Popen(
            [
                sys.executable, str(SERVER_SCRIPT),
                "--transport", "http", "--port", str(self.port),
            ],
            env=_clean_env(tmp_path, **env_overrides),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        deadline = time.time() + 20
        while time.time() < deadline:
            if self.proc.poll() is not None:
                out = self.proc.stdout.read() if self.proc.stdout else ""
                raise AssertionError(f"HTTP server exited early:\n{out}")
            try:
                if _http.get(f"{self.base}/health").status_code == 200:
                    return
            except httpx.HTTPError:
                time.sleep(0.1)
        raise AssertionError("HTTP server did not become healthy in 20s")

    def stop(self) -> str:
        self.proc.terminate()
        try:
            out, _ = self.proc.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            out, _ = self.proc.communicate(timeout=10)
        return out or ""

    def rpc(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        token: str | None = None,
    ) -> httpx.Response:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        return _http.post(
            f"{self.base}/mcp",
            headers=headers,
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            timeout=10,
        )

    def call_tool(
        self, name: str, args: dict[str, Any] | None = None, token: str | None = None
    ) -> dict[str, Any]:
        response = self.rpc(
            "tools/call", {"name": name, "arguments": args or {}}, token=token
        )
        assert response.status_code == 200, response.text
        payload = _parse_rpc(response)
        result = payload["result"]
        text = result["content"][0]["text"]
        return {"isError": result.get("isError", False), "text": text,
                "data": None if result.get("isError") else json.loads(text)}


def _parse_rpc(response: httpx.Response) -> dict[str, Any]:
    """Parse a JSON or SSE (event: message / data: ...) JSON-RPC response."""
    text = response.text.strip()
    if text.startswith("{"):
        return json.loads(text)
    for line in text.splitlines():
        if line.startswith("data:"):
            return json.loads(line[len("data:"):].strip())
    raise AssertionError(f"Unparseable RPC response: {text[:300]}")


@pytest.fixture()
def http_server(tmp_path: Path):
    server = HttpServer(tmp_path, VES_MCP_TOKENS=TOKENS_ENV)
    yield server
    logs = server.stop()
    # Tokens must never appear in server logs.
    for token in (READ_TOKEN, WRITE_TOKEN, ADMIN_TOKEN):
        assert token not in logs


def test_http_auth_and_scopes(http_server: HttpServer) -> None:
    # Health is open and data-free; MCP without/with a bad token is 401.
    health = _http.get(f"{http_server.base}/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert http_server.rpc("tools/list").status_code == 401
    bad = http_server.rpc("tools/list", token="wrong-token-0123456789")
    assert bad.status_code == 401
    assert bad.headers.get("www-authenticate", "").startswith("Bearer")

    # Read token: list works (hierarchy: write/admin also read), create denied.
    listed = http_server.call_tool("list_projects", token=READ_TOKEN)
    assert listed["data"]["count"] == 0
    denied = http_server.call_tool(
        "create_project", {"name": "Nope"}, token=READ_TOKEN
    )
    assert denied["isError"]
    assert 'requires the "write" scope' in denied["text"]
    assert '"reader"' in denied["text"]

    # Write token: create works, delete is admin-only even with confirm.
    created = http_server.call_tool(
        "create_project", {"name": "Built over HTTP"}, token=WRITE_TOKEN
    )
    assert not created["isError"], created["text"]
    project_id = created["data"]["id"]
    assert created["data"]["stepCount"] == 0
    denied = http_server.call_tool(
        "delete_project",
        {"project_id": project_id, "confirm": True},
        token=WRITE_TOKEN,
    )
    assert denied["isError"]
    assert 'requires the "admin" scope' in denied["text"]
    # The project is still there, readable by the read token.
    got = http_server.call_tool(
        "get_project", {"project_id": project_id}, token=READ_TOKEN
    )
    assert got["data"]["name"] == "Built over HTTP"

    # Admin token: delete still needs confirm, then performs.
    refused = http_server.call_tool(
        "delete_project", {"project_id": project_id}, token=ADMIN_TOKEN
    )
    assert refused["data"]["performed"] is False
    done = http_server.call_tool(
        "delete_project",
        {"project_id": project_id, "confirm": True},
        token=ADMIN_TOKEN,
    )
    assert done["data"]["performed"] is True
    assert http_server.call_tool("list_projects", token=ADMIN_TOKEN)["data"]["count"] == 0


def test_http_refuses_unauthenticated_startup(tmp_path: Path) -> None:
    # No tokens, no opt-in flag: refuse, explain, exit non-zero.
    proc = subprocess.run(
        [sys.executable, str(SERVER_SCRIPT), "--transport", "http",
         "--port", str(_free_port())],
        env=_clean_env(tmp_path),
        capture_output=True, text=True, timeout=20,
    )
    assert proc.returncode == 2
    assert "Refusing to serve HTTP without authentication" in proc.stderr
    assert "VES_MCP_TOKEN" in proc.stderr

    # The localhost opt-in does not extend to non-loopback binds.
    proc = subprocess.run(
        [sys.executable, str(SERVER_SCRIPT), "--transport", "http",
         "--host", "0.0.0.0", "--port", str(_free_port()),
         "--allow-unauthenticated-localhost"],
        env=_clean_env(tmp_path),
        capture_output=True, text=True, timeout=20,
    )
    assert proc.returncode == 2
    assert "loopback" in proc.stderr


def test_http_unauthenticated_localhost_opt_in(tmp_path: Path) -> None:
    port = _free_port()
    proc = subprocess.Popen(
        [sys.executable, str(SERVER_SCRIPT), "--transport", "http",
         "--port", str(port), "--allow-unauthenticated-localhost"],
        env=_clean_env(tmp_path),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    try:
        deadline = time.time() + 20
        while time.time() < deadline:
            try:
                if _http.get(f"http://127.0.0.1:{port}/health").status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.1)
        response = _http.post(
            f"http://127.0.0.1:{port}/mcp",
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                  "params": {"name": "list_projects", "arguments": {}}},
            timeout=10,
        )
        assert response.status_code == 200
        assert _parse_rpc(response)["result"]["isError"] is False
    finally:
        proc.terminate()
        proc.communicate(timeout=10)


def test_http_rate_limit(tmp_path: Path) -> None:
    server = HttpServer(
        tmp_path, VES_MCP_TOKENS=TOKENS_ENV, VES_MCP_RATE_LIMIT="3"
    )
    try:
        statuses = [
            server.rpc("tools/list", token=READ_TOKEN).status_code
            for _ in range(5)
        ]
        assert statuses[:3] == [200, 200, 200]
        assert 429 in statuses[3:]
        # A different token has its own bucket.
        assert server.rpc("tools/list", token=ADMIN_TOKEN).status_code == 200
    finally:
        server.stop()


def test_token_config_parsing() -> None:
    # Multi-token JSON, list shorthand, single-token shortcut, hierarchy.
    records = mcp_auth.load_tokens(
        {"VES_MCP_TOKENS": json.dumps({READ_TOKEN: ["read"]})}
    )
    assert records[0].principal.has_scope("read")
    assert not records[0].principal.has_scope("write")
    records = mcp_auth.load_tokens(
        {"VES_MCP_TOKEN": ADMIN_TOKEN, "VES_MCP_SCOPES": "write"}
    )
    assert records[0].principal.has_scope("read")  # hierarchy
    assert records[0].principal.has_scope("write")
    assert not records[0].principal.has_scope("admin")
    assert mcp_auth.authenticate(records, ADMIN_TOKEN) is not None
    assert mcp_auth.authenticate(records, "nope-nope-nope-nope") is None
    assert mcp_auth.authenticate(records, None) is None

    with pytest.raises(mcp_auth.AuthConfigError, match="too short"):
        mcp_auth.load_tokens({"VES_MCP_TOKEN": "short"})
    with pytest.raises(mcp_auth.AuthConfigError, match="unknown scope"):
        mcp_auth.load_tokens(
            {"VES_MCP_TOKEN": ADMIN_TOKEN, "VES_MCP_SCOPES": "superuser"}
        )
    with pytest.raises(mcp_auth.AuthConfigError, match="not valid JSON"):
        mcp_auth.load_tokens({"VES_MCP_TOKENS": "{oops"})
    with pytest.raises(mcp_auth.AuthConfigError, match="twice"):
        mcp_auth.load_tokens(
            {
                "VES_MCP_TOKENS": json.dumps({READ_TOKEN: ["read"]}),
                "VES_MCP_TOKEN": READ_TOKEN,
            }
        )
    with pytest.raises(mcp_auth.AuthConfigError, match="one scope"):
        mcp_auth.session_scope_principal({"VES_MCP_SCOPE": "read,write"})
    principal = mcp_auth.session_scope_principal({"VES_MCP_SCOPE": "read"})
    assert principal is not None and not principal.has_scope("write")
