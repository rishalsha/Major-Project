#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHON_BIN="${ROOT_DIR}/.venv/bin/python"
if [[ ! -x "$PYTHON_BIN" ]]; then
  PYTHON_BIN="$(command -v python3)"
fi

DB_FILE="${HIREIQ_DB_PATH:-${ROOT_DIR}/recruitment.db}"
INCLUDE_USERS="0"

for arg in "$@"; do
  case "$arg" in
    --all|--include-users)
      INCLUDE_USERS="1"
      ;;
    -h|--help)
      echo "Usage: ./clear_db.sh [--all|--include-users]"
      echo "  Default: clears all sessions, candidates, workflow runs, review queue, audit logs, and interview slots (keeps users)."
      echo "  --all:   also clears users and re-seeds the default admin user."
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

exec "$PYTHON_BIN" - "$DB_FILE" "$INCLUDE_USERS" "$ROOT_DIR" <<'PY'
import os
import sqlite3
import sys

db_path, include_users_flag, root_dir = sys.argv[1], sys.argv[2] == "1", sys.argv[3]
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)

os.environ["HIREIQ_DB_PATH"] = db_path
import database as db  # noqa: E402

db.DB_PATH = db_path
if not os.path.exists(db_path):
    db.init_database()

conn = sqlite3.connect(db_path)
conn.execute("PRAGMA foreign_keys = ON")

data_tables = [
    "interview_slots",
    "audit_logs",
    "manual_review_queue",
    "workflow_runs",
    "candidates",
    "recruitment_sessions",
]

existing = {
    row[0]
    for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
}

for tbl in data_tables:
    if tbl in existing:
        conn.execute(f"DELETE FROM {tbl}")

if include_users_flag and "users" in existing:
    conn.execute("DELETE FROM users")
    if "sqlite_sequence" in existing:
        conn.execute("DELETE FROM sqlite_sequence")
elif "sqlite_sequence" in existing:
    conn.execute("DELETE FROM sqlite_sequence WHERE name != 'users'")

conn.commit()
conn.close()

if include_users_flag:
    db.init_database()

verify = sqlite3.connect(db_path)
counts = {
    row[0]: verify.execute(f"SELECT COUNT(*) FROM {row[0]}").fetchone()[0]
    for row in verify.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
}
verify.close()

print(f"✅ Cleared database: {db_path}")
for table, count in counts.items():
    print(f"   • {table}: {count}")
PY
