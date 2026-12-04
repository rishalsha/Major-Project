#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

find_free_port() {
  local start_port="$1"
  "$ROOT_DIR/.venv/bin/python" -c "
import socket, sys
port = int(sys.argv[1])
while port < 65535:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex(('127.0.0.1', port)) != 0:
            print(port)
            break
    port += 1
" "$start_port"
}

BACKEND_HOST="${HIREIQ_BACKEND_HOST:-127.0.0.1}"
BACKEND_PORT="${HIREIQ_BACKEND_PORT:-$(find_free_port 8000)}"
FRONTEND_PORT="${HIREIQ_FRONTEND_PORT:-$(find_free_port 3000)}"

UVICORN_BIN="$ROOT_DIR/.venv/bin/uvicorn"
if [[ ! -x "$UVICORN_BIN" ]]; then
  echo "❌ Missing $UVICORN_BIN. Create/install the Python .venv first."
  exit 1
fi

if [[ ! -d "$ROOT_DIR/frontend/node_modules" ]]; then
  echo "📦 Installing frontend dependencies..."
  (cd "$ROOT_DIR/frontend" && npm install)
fi

BACKEND_PID=""
FRONTEND_PID=""

kill_tree() {
  local pid="$1"
  if [[ -z "$pid" ]]; then
    return
  fi
  pkill -TERM -P "$pid" 2>/dev/null || true
  kill -TERM "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
}

cleanup() {
  local exit_code=$?
  trap - INT TERM EXIT
  echo ""
  echo "🛑 Stopping HireIQ backend and frontend..."
  kill_tree "$FRONTEND_PID"
  kill_tree "$BACKEND_PID"
  exit "$exit_code"
}

trap cleanup INT TERM EXIT

echo "🚀 Starting HireIQ FastAPI backend on http://${BACKEND_HOST}:${BACKEND_PORT} ..."
(
  cd "$ROOT_DIR"
  exec "$UVICORN_BIN" api.server:app --host "$BACKEND_HOST" --port "$BACKEND_PORT"
) &
BACKEND_PID=$!

for _ in $(seq 1 40); do
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "❌ Backend exited unexpectedly."
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:${BACKEND_PORT}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

echo "🌐 Starting HireIQ Vite frontend on http://localhost:${FRONTEND_PORT} (proxying /api -> http://127.0.0.1:${BACKEND_PORT}) ..."
(
  cd "$ROOT_DIR/frontend"
  VITE_API_PROXY_TARGET="http://127.0.0.1:${BACKEND_PORT}" exec npx vite --port "$FRONTEND_PORT" --host 0.0.0.0
) &
FRONTEND_PID=$!

echo ""
echo "✅ HireIQ is running:"
echo "   • Frontend UI:  http://localhost:${FRONTEND_PORT}"
echo "   • Backend API:  http://127.0.0.1:${BACKEND_PORT}/docs"
echo "   Press Ctrl+C to stop both."
echo ""

wait -n "$BACKEND_PID" "$FRONTEND_PID"
