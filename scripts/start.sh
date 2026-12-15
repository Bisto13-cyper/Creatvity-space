#!/usr/bin/env bash
# Visual Explanation Studio — one-command setup + start (Linux / macOS).
#
#   ./scripts/start.sh                set up (first run) and start both servers
#   ./scripts/start.sh --setup-only   install dependencies, don't start
#   ./scripts/start.sh --help         all options
#
# Starts the FastAPI backend (uvicorn, default :8000) and the Vite frontend
# (default :5173), waits until both answer HTTP, prints the URLs, and stops
# both on Ctrl+C. Safe to run from any working directory. Repeat runs are
# fast: dependency installs are skipped while backend/requirements.txt and
# package-lock.json are unchanged (hash stamps in backend/.venv/ and
# node_modules/). Honors VES_DB_PATH (backend SQLite location) and
# VITE_API_URL (frontend -> backend base URL) if already set.
#
# Windows: use scripts\start.ps1 (or scripts\start.bat) instead.
#
# macOS note: written for the stock bash 3.2 — no associative arrays,
# no `wait -n`, no GNU-only flags.

set -u

BACKEND_PORT=8000
FRONTEND_PORT=5173
BACKEND_PORT_SET=0
SETUP_ONLY=0
OPEN_MODE="auto" # auto = open only on an interactive terminal; on/off force it

usage() {
  cat <<'EOF'
Usage: scripts/start.sh [options]

Set up (if needed) and start Visual Explanation Studio:
  backend   FastAPI/uvicorn   http://localhost:8000  (health: /health, docs: /docs)
  frontend  Vite              http://localhost:5173

Options:
  --setup-only            Install dependencies and exit; do not start servers.
  --open                  Open the frontend in your browser once it is up.
  --no-open               Never open a browser (default when not a terminal;
                          on a terminal the browser opens unless --no-open).
  --backend-port <port>   Backend port (default 8000). The frontend is pointed
                          at it automatically via VITE_API_URL.
  --frontend-port <port>  Frontend port (default 5173). Note: backend CORS
                          only allows 5173/4173, so other ports run local-only
                          (no library sync) until CORS is extended.
  -h, --help              Show this help.

Environment:
  VES_DB_PATH             Backend SQLite file (default backend/studio.db).
  VITE_API_URL            Override the backend URL the frontend calls.

Ctrl+C stops both servers. Windows: scripts\start.ps1 or scripts\start.bat.
EOF
}

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

info() {
  printf '==> %s\n' "$*"
}

# ---------- locate repo root (works from any cwd, follows symlinks) ----------
SCRIPT_PATH="$0"
while [ -L "$SCRIPT_PATH" ]; do
  LINK_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
  SCRIPT_PATH="$(readlink "$SCRIPT_PATH")"
  case "$SCRIPT_PATH" in
    /*) ;;
    *) SCRIPT_PATH="$LINK_DIR/$SCRIPT_PATH" ;;
  esac
done
case "$SCRIPT_PATH" in
  /*) ;;
  *) SCRIPT_PATH="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)/$(basename "$SCRIPT_PATH")" ;;
esac
ROOT="$(cd "$(dirname "$SCRIPT_PATH")/.." && pwd)" || die "cannot locate repository root."
[ -f "$ROOT/package.json" ] && [ -f "$ROOT/backend/requirements.txt" ] \
  || die "repository root looks wrong: $ROOT (expected package.json and backend/requirements.txt)"

# If we were launched in the background from a non-interactive shell, SIGINT
# arrives ignored — and a signal ignored on entry cannot be trapped, so
# Ctrl+C cleanup would never run. Detect that and re-exec once with SIGINT
# reset to its default disposition (python3 is a prerequisite anyway).
if [ -z "${VES_START_REEXEC:-}" ] && command -v python3 >/dev/null 2>&1; then
  trap ':' INT
  case "$(trap -p INT)" in
    *"''"*)
      trap - INT
      VES_START_REEXEC=1 exec python3 -c '
import os, signal, sys
signal.signal(signal.SIGINT, signal.SIG_DFL)
os.execv(sys.argv[1], sys.argv[1:])
' "$SCRIPT_PATH" "$@"
      ;;
  esac
  trap - INT
fi

# ---------- arguments ----------
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --setup-only) SETUP_ONLY=1 ;;
    --open) OPEN_MODE="on" ;;
    --no-open) OPEN_MODE="off" ;;
    --backend-port)
      [ $# -ge 2 ] || die "--backend-port needs a value (see --help)."
      BACKEND_PORT="$2"; BACKEND_PORT_SET=1; shift ;;
    --backend-port=*) BACKEND_PORT="${1#--backend-port=}"; BACKEND_PORT_SET=1 ;;
    --frontend-port)
      [ $# -ge 2 ] || die "--frontend-port needs a value (see --help)."
      FRONTEND_PORT="$2"; shift ;;
    --frontend-port=*) FRONTEND_PORT="${1#--frontend-port=}" ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
  shift
done

valid_port() {
  case "$1" in
    ''|*[!0-9]*) return 1 ;;
  esac
  [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}
valid_port "$BACKEND_PORT" || die "invalid --backend-port: $BACKEND_PORT"
valid_port "$FRONTEND_PORT" || die "invalid --frontend-port: $FRONTEND_PORT"
[ "$BACKEND_PORT" != "$FRONTEND_PORT" ] || die "backend and frontend ports must differ."

VENV_DIR="$ROOT/backend/.venv"
VENV_PY="$VENV_DIR/bin/python"

# ---------- prerequisite checks ----------
if ! command -v python3 >/dev/null 2>&1; then
  die "python3 not found. Install Python 3.10+ from https://www.python.org/downloads/ (macOS: 'brew install python3'; Debian/Ubuntu: 'sudo apt install python3 python3-venv'), then re-run."
fi
if ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' 2>/dev/null; then
  die "python3 is too old ($(python3 --version 2>&1)); the backend needs Python 3.10+. Install a newer Python from https://www.python.org/downloads/ and re-run."
fi
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  die "node/npm not found. Install Node.js 18+ (includes npm) from https://nodejs.org/ (macOS: 'brew install node'), then re-run."
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
case "$NODE_MAJOR" in ''|*[!0-9]*) NODE_MAJOR=0 ;; esac
if [ "$NODE_MAJOR" -lt 18 ]; then
  die "node is too old ($(node --version 2>&1)); the frontend needs Node.js 18+. Install a current release from https://nodejs.org/ and re-run."
fi

# Hash one or more files portably (sha256sum on Linux, shasum on macOS).
hash_files() {
  if command -v sha256sum >/dev/null 2>&1; then
    cat "$@" | sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    cat "$@" | shasum -a 256 | awk '{print $1}'
  else
    cat "$@" | cksum | awk '{print $1 "-" $2}'
  fi
}

# ---------- backend dependencies ----------
if [ ! -x "$VENV_PY" ]; then
  info "Creating Python virtual environment in backend/.venv ..."
  if ! python3 -m venv "$VENV_DIR"; then
    die "could not create backend/.venv. On Debian/Ubuntu you may need: sudo apt install python3-venv"
  fi
fi

REQ_HASH="$(hash_files "$ROOT/backend/requirements.txt")"
REQ_STAMP="$VENV_DIR/.ves-requirements.sha256"
STAMP_VALUE=""
[ -f "$REQ_STAMP" ] && STAMP_VALUE="$(cat "$REQ_STAMP" 2>/dev/null || true)"
if [ "$STAMP_VALUE" = "$REQ_HASH" ] \
   && "$VENV_PY" -c 'import fastapi, uvicorn' >/dev/null 2>&1; then
  info "Backend dependencies up to date (skipping pip install)."
else
  info "Installing backend dependencies (pip install -r backend/requirements.txt) ..."
  "$VENV_PY" -m pip install --disable-pip-version-check -r "$ROOT/backend/requirements.txt" \
    || die "pip install failed — see the output above. Check your network connection and re-run."
  printf '%s\n' "$REQ_HASH" > "$REQ_STAMP"
fi

# ---------- frontend dependencies ----------
LOCK_HASH="$(hash_files "$ROOT/package.json" "$ROOT/package-lock.json")"
LOCK_STAMP="$ROOT/node_modules/.ves-package-lock.sha256"
STAMP_VALUE=""
[ -f "$LOCK_STAMP" ] && STAMP_VALUE="$(cat "$LOCK_STAMP" 2>/dev/null || true)"
if [ -d "$ROOT/node_modules" ] && [ "$STAMP_VALUE" = "$LOCK_HASH" ] \
   && [ -x "$ROOT/node_modules/.bin/vite" ]; then
  info "Frontend dependencies up to date (skipping npm install)."
else
  info "Installing frontend dependencies (npm install) ..."
  (cd "$ROOT" && npm install --no-audit --no-fund) \
    || die "npm install failed — see the output above. Check your network connection and re-run."
  # package-lock.json may have been refreshed by npm; stamp what is on disk now.
  LOCK_HASH="$(hash_files "$ROOT/package.json" "$ROOT/package-lock.json")"
  printf '%s\n' "$LOCK_HASH" > "$LOCK_STAMP"
fi

if [ "$SETUP_ONLY" = "1" ]; then
  info "Setup complete. Start the studio with:"
  printf '    %s\n' "$ROOT/scripts/start.sh"
  exit 0
fi

# ---------- port-in-use detection ----------
port_in_use() {
  # Succeeds (0) if something accepts a TCP connection on 127.0.0.1:$1.
  python3 - "$1" <<'PYEOF' >/dev/null 2>&1
import socket, sys
sock = socket.socket()
sock.settimeout(0.5)
try:
    sys.exit(0 if sock.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0 else 1)
finally:
    sock.close()
PYEOF
}

if port_in_use "$BACKEND_PORT"; then
  die "backend port $BACKEND_PORT is already in use. Stop the other process, or pick another port: scripts/start.sh --backend-port 8001"
fi
if port_in_use "$FRONTEND_PORT"; then
  die "frontend port $FRONTEND_PORT is already in use. Stop the other process, or pick another port: scripts/start.sh --frontend-port 5174 (note the CORS caveat in --help)"
fi
if [ "$FRONTEND_PORT" != "5173" ] && [ "$FRONTEND_PORT" != "4173" ]; then
  printf 'warning: frontend port %s is outside the backend CORS allowlist (5173, 4173);\n' "$FRONTEND_PORT" >&2
  printf '         the app will run local-only (no library sync) on this port.\n' >&2
fi

# Point the frontend at the backend we are about to start. An explicit
# --backend-port wins over a stale VITE_API_URL; otherwise honor the env.
if [ "$BACKEND_PORT_SET" = "1" ] || [ -z "${VITE_API_URL:-}" ]; then
  VITE_API_URL="http://localhost:$BACKEND_PORT"
  export VITE_API_URL
fi

# ---------- start both servers ----------
BACKEND_PID=""
FRONTEND_PID=""
CLEANED_UP=0

cleanup() {
  [ "$CLEANED_UP" = "1" ] && return
  CLEANED_UP=1
  trap - INT TERM EXIT
  if [ -n "$FRONTEND_PID" ] && kill -0 "$FRONTEND_PID" 2>/dev/null; then
    kill "$FRONTEND_PID" 2>/dev/null || true
  fi
  if [ -n "$BACKEND_PID" ] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
  # Give them a moment to exit gracefully, then force-kill survivors.
  i=0
  while [ "$i" -lt 5 ]; do
    alive=0
    [ -n "$FRONTEND_PID" ] && kill -0 "$FRONTEND_PID" 2>/dev/null && alive=1
    [ -n "$BACKEND_PID" ] && kill -0 "$BACKEND_PID" 2>/dev/null && alive=1
    [ "$alive" = "0" ] && break
    sleep 1
    i=$((i + 1))
  done
  [ -n "$FRONTEND_PID" ] && kill -9 "$FRONTEND_PID" 2>/dev/null || true
  [ -n "$BACKEND_PID" ] && kill -9 "$BACKEND_PID" 2>/dev/null || true
  [ -n "$FRONTEND_PID" ] && wait "$FRONTEND_PID" 2>/dev/null || true
  [ -n "$BACKEND_PID" ] && wait "$BACKEND_PID" 2>/dev/null || true
}

on_signal() {
  printf '\nStopping Visual Explanation Studio ...\n'
  cleanup
  exit 130
}
trap on_signal INT TERM
trap cleanup EXIT

info "Starting backend  (uvicorn on http://localhost:$BACKEND_PORT) ..."
# VES_DB_PATH, if set, is inherited by the backend as-is.
(cd "$ROOT/backend" && exec "$VENV_PY" -m uvicorn app.main:app \
  --host 127.0.0.1 --port "$BACKEND_PORT") &
BACKEND_PID=$!

info "Starting frontend (vite on http://localhost:$FRONTEND_PORT) ..."
# Run vite directly (not via npm) so Ctrl+C / cleanup reaches the real process.
(cd "$ROOT" && exec "$ROOT/node_modules/.bin/vite" \
  --host 127.0.0.1 --port "$FRONTEND_PORT" --strictPort) &
FRONTEND_PID=$!

# ---------- wait for health ----------
http_ok() {
  # $1 = URL; succeeds on any HTTP response with status < 400.
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 -o /dev/null "$1" 2>/dev/null
  else
    python3 - "$1" <<'PYEOF' >/dev/null 2>&1
import sys, urllib.request
try:
    with urllib.request.urlopen(sys.argv[1], timeout=2) as resp:
        sys.exit(0 if resp.status < 400 else 1)
except Exception:
    sys.exit(1)
PYEOF
  fi
}

wait_healthy() {
  # $1 = label, $2 = URL, $3 = pid, $4 = timeout seconds
  waited=0
  while [ "$waited" -lt "$4" ]; do
    if ! kill -0 "$3" 2>/dev/null; then
      printf 'error: %s exited during startup — see its output above.\n' "$1" >&2
      return 1
    fi
    if http_ok "$2"; then
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
  done
  printf 'error: %s did not answer at %s within %ss — see its output above.\n' "$1" "$2" "$4" >&2
  return 1
}

wait_healthy "backend" "http://127.0.0.1:$BACKEND_PORT/health" "$BACKEND_PID" 30 \
  || die "backend failed to start (frontend stopped too)."
wait_healthy "frontend" "http://127.0.0.1:$FRONTEND_PORT/" "$FRONTEND_PID" 60 \
  || die "frontend failed to start (backend stopped too)."

printf '\n'
info "Visual Explanation Studio is running:"
printf '    Frontend:  http://localhost:%s\n' "$FRONTEND_PORT"
printf '    Backend:   http://localhost:%s  (docs: /docs, health: /health)\n' "$BACKEND_PORT"
printf '    Press Ctrl+C to stop both.\n\n'

# ---------- open browser ----------
SHOULD_OPEN=0
if [ "$OPEN_MODE" = "on" ]; then
  SHOULD_OPEN=1
elif [ "$OPEN_MODE" = "auto" ] && [ -t 1 ]; then
  SHOULD_OPEN=1
fi
if [ "$SHOULD_OPEN" = "1" ]; then
  if command -v open >/dev/null 2>&1; then
    open "http://localhost:$FRONTEND_PORT" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:$FRONTEND_PORT" >/dev/null 2>&1 || true
  fi
fi

# ---------- supervise: if either server dies, stop the other ----------
while :; do
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    wait "$BACKEND_PID" 2>/dev/null
    STATUS=$?
    printf 'error: backend exited (status %s); stopping frontend.\n' "$STATUS" >&2
    cleanup
    [ "$STATUS" = "0" ] && STATUS=1
    exit "$STATUS"
  fi
  if ! kill -0 "$FRONTEND_PID" 2>/dev/null; then
    wait "$FRONTEND_PID" 2>/dev/null
    STATUS=$?
    printf 'error: frontend exited (status %s); stopping backend.\n' "$STATUS" >&2
    cleanup
    [ "$STATUS" = "0" ] && STATUS=1
    exit "$STATUS"
  fi
  sleep 1
done
