#!/usr/bin/env bash
# Start both WattWatch servers (Flask backend + Vite frontend) together.
# Works in Git Bash (Windows), WSL, macOS, and Linux.
# Press Ctrl+C to stop both servers cleanly.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

# Detect Python interpreter (prefers python3, then py on Windows, then python).
if command -v python3 >/dev/null 2>&1; then
  PYTHON_CMD=(python3)
elif command -v py >/dev/null 2>&1; then
  PYTHON_CMD=(py)
elif command -v python >/dev/null 2>&1; then
  PYTHON_CMD=(python)
else
  echo "Error: Python is not installed or not in PATH." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm (Node.js) is not installed or not in PATH." >&2
  exit 1
fi

# Ensure frontend dependencies exist.
if [ ! -d "$ROOT_DIR/node_modules" ]; then
  echo "Installing frontend dependencies..."
  npm install
fi

# Show active database mode without exposing any secret values.
if [ -f "$ROOT_DIR/backend/.env" ] && grep -Eq '^[[:space:]]*(SUPABASE_DB_URL|DATABASE_URL)=' "$ROOT_DIR/backend/.env"; then
  echo "Backend DB: Supabase / PostgreSQL (from backend/.env)"
else
  echo "Backend DB: Local SQLite fallback (set SUPABASE_DB_URL in backend/.env to use Supabase)"
fi

BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  echo ""
  echo "Stopping WattWatch servers..."
  if [ -n "$FRONTEND_PID" ] && kill -0 "$FRONTEND_PID" >/dev/null 2>&1; then
    kill "$FRONTEND_PID" >/dev/null 2>&1 || true
  fi
  if [ -n "$BACKEND_PID" ] && kill -0 "$BACKEND_PID" >/dev/null 2>&1; then
    kill "$BACKEND_PID" >/dev/null 2>&1 || true
  fi
  wait >/dev/null 2>&1 || true
  echo "Stopped."
}

trap cleanup EXIT INT TERM

echo "Starting Flask backend (http://127.0.0.1:5000 | docs: /api/docs)..."
"${PYTHON_CMD[@]}" "$ROOT_DIR/backend/app.py" &
BACKEND_PID=$!

echo "Starting Vite frontend (http://localhost:8080/)..."
npm run dev &
FRONTEND_PID=$!

echo ""
echo "WattWatch is running:"
echo "  Frontend:   http://localhost:8080/"
echo "  API Docs:   http://127.0.0.1:5000/api/docs"
echo "  API Health: http://127.0.0.1:5000/api/health"
echo "  ML Status:  http://127.0.0.1:5000/api/ml/status"
echo "Press Ctrl+C to stop both."
echo ""

wait "$BACKEND_PID" "$FRONTEND_PID"
