"""Database persistence layer for the WattWatch companion Flask API.

Supports **Supabase / PostgreSQL** via ``psycopg`` when ``SUPABASE_DB_URL``
(or ``DATABASE_URL``) is configured, and automatically falls back to Python's
stdlib ``sqlite3`` when no Postgres URI is set.

All timestamps are stored as UTC epoch milliseconds (``BIGINT``) so records
match the frontend contract in ``src/lib/wattwatch/types.ts``.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DB_PATH = Path(__file__).parent / "wattwatch.db"
DEFAULT_DEMO_EMAIL = "manager@wattwatch.local"
DEFAULT_DEMO_PASSWORD = os.getenv("WATTWATCH_DEMO_PASSWORD", "wattwatch-demo")
DEFAULT_PLANNING = {
    "tariff": 8.0,
    "fixedCharge": 0.0,
    "carbonFactor": 0.71,
}

POSTGRES_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS datasets (
    id BIGSERIAL PRIMARY KEY,
    file_name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'upload',
    total_rows INTEGER NOT NULL,
    valid_rows INTEGER NOT NULL,
    invalid_rows INTEGER NOT NULL,
    duplicate_rows INTEGER NOT NULL,
    missing_values INTEGER NOT NULL,
    gaps INTEGER NOT NULL,
    headers_json TEXT NOT NULL,
    imported_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS buildings (
    name TEXT PRIMARY KEY,
    area_sqm DOUBLE PRECISION
);

CREATE TABLE IF NOT EXISTS readings (
    id BIGSERIAL PRIMARY KEY,
    dataset_id BIGINT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    building TEXT NOT NULL,
    t_ms BIGINT NOT NULL,
    kwh DOUBLE PRECISION NOT NULL,
    occupancy DOUBLE PRECISION,
    temperature DOUBLE PRECISION,
    expected DOUBLE PRECISION,
    deviation DOUBLE PRECISION,
    excess DOUBLE PRECISION NOT NULL DEFAULT 0,
    severity TEXT NOT NULL,
    basis_json TEXT NOT NULL,
    method TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_readings_dataset_time
    ON readings(dataset_id, building, t_ms);

CREATE TABLE IF NOT EXISTS analysis_runs (
    id BIGSERIAL PRIMARY KEY,
    dataset_id BIGINT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    processed INTEGER NOT NULL,
    with_baseline INTEGER NOT NULL,
    insufficient INTEGER NOT NULL,
    alerts INTEGER NOT NULL,
    by_severity_json TEXT NOT NULL,
    excess DOUBLE PRECISION NOT NULL,
    buildings INTEGER NOT NULL,
    duration_ms DOUBLE PRECISION NOT NULL,
    completed_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    dataset_id BIGINT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    alert_key TEXT NOT NULL,
    t_ms BIGINT NOT NULL,
    building TEXT NOT NULL,
    actual DOUBLE PRECISION NOT NULL,
    expected DOUBLE PRECISION NOT NULL,
    deviation DOUBLE PRECISION NOT NULL,
    excess DOUBLE PRECISION NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    explanation TEXT NOT NULL,
    investigation_json TEXT NOT NULL,
    occupancy DOUBLE PRECISION,
    basis_count INTEGER NOT NULL,
    method TEXT NOT NULL,
    night INTEGER NOT NULL,
    weekend INTEGER NOT NULL,
    low_occupancy INTEGER NOT NULL,
    sudden INTEGER NOT NULL,
    UNIQUE (dataset_id, alert_key)
);

CREATE INDEX IF NOT EXISTS idx_alerts_dataset_time
    ON alerts(dataset_id, building, t_ms);

CREATE TABLE IF NOT EXISTS recommendation_statuses (
    rec_id TEXT PRIMARY KEY,
    dataset_id BIGINT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS inspections (
    id TEXT PRIMARY KEY,
    dataset_id BIGINT,
    alert_id TEXT,
    building TEXT NOT NULL,
    title TEXT NOT NULL,
    assigned_to TEXT NOT NULL,
    priority TEXT NOT NULL,
    due_date TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    findings TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Open',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS planning_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    tariff DOUBLE PRECISION NOT NULL,
    fixed_charge DOUBLE PRECISION NOT NULL,
    carbon_factor DOUBLE PRECISION NOT NULL,
    updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
    id BIGSERIAL PRIMARY KEY,
    at_ms BIGINT NOT NULL,
    text TEXT NOT NULL,
    kind TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_history (
    id BIGSERIAL PRIMARY KEY,
    file_name TEXT NOT NULL,
    source TEXT NOT NULL,
    total_rows INTEGER NOT NULL,
    valid_rows INTEGER NOT NULL,
    invalid_rows INTEGER NOT NULL,
    duplicate_rows INTEGER NOT NULL,
    missing_values INTEGER NOT NULL,
    gaps INTEGER NOT NULL,
    alert_count INTEGER NOT NULL DEFAULT 0,
    imported_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Facility Manager',
    password_hash TEXT NOT NULL,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_explanations (
    cache_key TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    model TEXT NOT NULL,
    provider TEXT NOT NULL,
    response_json TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
);
"""

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS datasets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'upload',
    total_rows INTEGER NOT NULL,
    valid_rows INTEGER NOT NULL,
    invalid_rows INTEGER NOT NULL,
    duplicate_rows INTEGER NOT NULL,
    missing_values INTEGER NOT NULL,
    gaps INTEGER NOT NULL,
    headers_json TEXT NOT NULL,
    imported_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS buildings (
    name TEXT PRIMARY KEY,
    area_sqm REAL
);

CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id INTEGER NOT NULL,
    building TEXT NOT NULL,
    t_ms INTEGER NOT NULL,
    kwh REAL NOT NULL,
    occupancy REAL,
    temperature REAL,
    expected REAL,
    deviation REAL,
    excess REAL NOT NULL DEFAULT 0,
    severity TEXT NOT NULL,
    basis_json TEXT NOT NULL,
    method TEXT NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_readings_dataset_time
    ON readings(dataset_id, building, t_ms);

CREATE TABLE IF NOT EXISTS analysis_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id INTEGER NOT NULL,
    processed INTEGER NOT NULL,
    with_baseline INTEGER NOT NULL,
    insufficient INTEGER NOT NULL,
    alerts INTEGER NOT NULL,
    by_severity_json TEXT NOT NULL,
    excess REAL NOT NULL,
    buildings INTEGER NOT NULL,
    duration_ms REAL NOT NULL,
    completed_at INTEGER NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    dataset_id INTEGER NOT NULL,
    alert_key TEXT NOT NULL,
    t_ms INTEGER NOT NULL,
    building TEXT NOT NULL,
    actual REAL NOT NULL,
    expected REAL NOT NULL,
    deviation REAL NOT NULL,
    excess REAL NOT NULL,
    severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    explanation TEXT NOT NULL,
    investigation_json TEXT NOT NULL,
    occupancy REAL,
    basis_count INTEGER NOT NULL,
    method TEXT NOT NULL,
    night INTEGER NOT NULL,
    weekend INTEGER NOT NULL,
    low_occupancy INTEGER NOT NULL,
    sudden INTEGER NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE,
    UNIQUE (dataset_id, alert_key)
);

CREATE INDEX IF NOT EXISTS idx_alerts_dataset_time
    ON alerts(dataset_id, building, t_ms);

CREATE TABLE IF NOT EXISTS recommendation_statuses (
    rec_id TEXT PRIMARY KEY,
    dataset_id INTEGER NOT NULL,
    status TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS inspections (
    id TEXT PRIMARY KEY,
    dataset_id INTEGER,
    alert_id TEXT,
    building TEXT NOT NULL,
    title TEXT NOT NULL,
    assigned_to TEXT NOT NULL,
    priority TEXT NOT NULL,
    due_date TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    findings TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Open',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS planning_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    tariff REAL NOT NULL,
    fixed_charge REAL NOT NULL,
    carbon_factor REAL NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at_ms INTEGER NOT NULL,
    text TEXT NOT NULL,
    kind TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name TEXT NOT NULL,
    source TEXT NOT NULL,
    total_rows INTEGER NOT NULL,
    valid_rows INTEGER NOT NULL,
    invalid_rows INTEGER NOT NULL,
    duplicate_rows INTEGER NOT NULL,
    missing_values INTEGER NOT NULL,
    gaps INTEGER NOT NULL,
    alert_count INTEGER NOT NULL DEFAULT 0,
    imported_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'Facility Manager',
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ai_explanations (
    cache_key TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    model TEXT NOT NULL,
    provider TEXT NOT NULL,
    response_json TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
"""


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt_bytes = salt or secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt_bytes, n=16384, r=8, p=1)
    return f"{salt_bytes.hex()}:{derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_hex, expected_hex = stored_hash.split(":", 1)
        salt_bytes = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(expected_hex)
    except ValueError:
        return False
    actual = hashlib.scrypt(password.encode("utf-8"), salt=salt_bytes, n=16384, r=8, p=1)
    return hmac.compare_digest(actual, expected)


def create_session(conn: sqlite3.Connection, user_id: int, ts_ms: int) -> str:
    token = secrets.token_urlsafe(32)
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
        (token, user_id, ts_ms),
    )
    return token


def user_by_token(conn: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    return conn.execute(
        """
        SELECT u.id, u.email, u.name, u.role, u.created_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
        """,
        (token,),
    ).fetchone()


def row_to_user(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "role": row["role"],
        "createdAt": row["created_at"],
    }


def record_dataset_history(
    conn: sqlite3.Connection,
    summary: dict[str, Any],
    source: str,
    alert_count: int,
    imported_at: int,
) -> None:
    conn.execute(
        """
        INSERT INTO dataset_history (
            file_name, source, total_rows, valid_rows, invalid_rows,
            duplicate_rows, missing_values, gaps, alert_count, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            summary["fileName"],
            source,
            summary["total"],
            summary["valid"],
            summary["invalid"],
            summary["duplicates"],
            summary["missingValues"],
            summary["gaps"],
            alert_count,
            imported_at,
        ),
    )


def row_to_history_item(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "source": row["source"],
        "alertCount": row["alert_count"],
        "importedAt": row["imported_at"],
        "summary": {
            "fileName": row["file_name"],
            "total": row["total_rows"],
            "valid": row["valid_rows"],
            "invalid": row["invalid_rows"],
            "duplicates": row["duplicate_rows"],
            "missingValues": row["missing_values"],
            "gaps": row["gaps"],
        },
    }


def is_postgres_target(target: str) -> bool:
    return target.startswith("postgres://") or target.startswith("postgresql://")


def translate_sql(sql: str, is_postgres: bool) -> str:
    """Convert SQLite ``?`` parameter placeholders to psycopg ``%s`` on Postgres."""
    if not is_postgres:
        return sql
    return sql.replace("?", "%s")


class _PostgresConnection:
    """Thin adapter giving psycopg connections the same API used by sqlite3 callers."""

    is_postgres = True

    def __init__(self, raw_conn: Any):
        self._conn = raw_conn

    def execute(self, sql: str, params: tuple[Any, ...] | list[Any] = ()):
        cur = self._conn.cursor()
        cur.execute(translate_sql(sql, True), params)
        return cur

    def executemany(self, sql: str, seq_of_params: Any):
        cur = self._conn.cursor()
        cur.executemany(translate_sql(sql, True), seq_of_params)
        return cur

    def executescript(self, script: str):
        for stmt in script.split(";"):
            cleaned = stmt.strip()
            if cleaned:
                self._conn.cursor().execute(cleaned)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


def db_path() -> str:
    pg_url = (os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or "").strip()
    if pg_url:
        return pg_url
    return os.getenv("WATTWATCH_DB_PATH", str(DEFAULT_DB_PATH))


def storage_backend(target: str | None = None) -> str:
    return "postgres" if is_postgres_target(target or db_path()) else "sqlite"


def insert_returning_id(conn: Any, sql: str, params: tuple[Any, ...] | list[Any]) -> int:
    if getattr(conn, "is_postgres", False):
        row = conn.execute(f"{sql.rstrip()} RETURNING id", params).fetchone()
        return int(row["id"])
    cursor = conn.execute(sql, params)
    return int(cursor.lastrowid)


@contextmanager
def connect(path: str | None = None) -> Iterator[Any]:
    target = path or db_path()
    if is_postgres_target(target):
        try:
            import psycopg
            from psycopg.rows import dict_row
        except ImportError as exc:
            raise RuntimeError(
                "SUPABASE_DB_URL is set, but psycopg is not installed. "
                "Run: py -m pip install -r backend/requirements.txt"
            ) from exc
        # prepare_threshold=None ensures compatibility with Supabase Transaction Pooler (PgBouncer).
        raw = psycopg.connect(target, row_factory=dict_row, prepare_threshold=None)
        conn: Any = _PostgresConnection(raw)
    else:
        conn = sqlite3.connect(target)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(path: str | None = None) -> None:
    target = path or db_path()
    pg = is_postgres_target(target)
    if not pg and target != ":memory:":
        Path(target).parent.mkdir(parents=True, exist_ok=True)
    with connect(target) as conn:
        conn.executescript(POSTGRES_SCHEMA_SQL if pg else SCHEMA_SQL)
        conn.execute(
            """
            INSERT INTO planning_settings (id, tariff, fixed_charge, carbon_factor, updated_at)
            VALUES (1, ?, ?, ?, 0)
            ON CONFLICT(id) DO NOTHING
            """,
            (
                DEFAULT_PLANNING["tariff"],
                DEFAULT_PLANNING["fixedCharge"],
                DEFAULT_PLANNING["carbonFactor"],
            ),
        )
        conn.execute(
            """
            INSERT INTO users (email, name, role, password_hash, created_at)
            VALUES (?, ?, ?, ?, 0)
            ON CONFLICT(email) DO NOTHING
            """,
            (
                DEFAULT_DEMO_EMAIL,
                "Facility Manager",
                "Campus operations",
                hash_password(DEFAULT_DEMO_PASSWORD),
            ),
        )
        conn.commit()


def log_activity(conn: sqlite3.Connection, text: str, kind: str, at_ms: int) -> None:
    conn.execute(
        "INSERT INTO activity_logs (at_ms, text, kind) VALUES (?, ?, ?)",
        (at_ms, text, kind),
    )


def current_dataset(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM datasets ORDER BY id DESC LIMIT 1"
    ).fetchone()


def row_to_dataset_info(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "source": row["source"],
        "importedAt": row["imported_at"],
        "headers": json.loads(row["headers_json"]),
        "summary": {
            "fileName": row["file_name"],
            "total": row["total_rows"],
            "valid": row["valid_rows"],
            "invalid": row["invalid_rows"],
            "duplicates": row["duplicate_rows"],
            "missingValues": row["missing_values"],
            "gaps": row["gaps"],
        },
    }


def row_to_reading(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "t": row["t_ms"],
        "kwh": row["kwh"],
        "building": row["building"],
        "occupancy": row["occupancy"],
        "temperature": row["temperature"],
        "expected": row["expected"],
        "deviation": row["deviation"],
        "excess": row["excess"],
        "severity": row["severity"],
        "basis": json.loads(row["basis_json"]),
        "method": row["method"],
    }


def row_to_alert(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "key": row["alert_key"],
        "t": row["t_ms"],
        "building": row["building"],
        "actual": row["actual"],
        "expected": row["expected"],
        "deviation": row["deviation"],
        "excess": row["excess"],
        "severity": row["severity"],
        "status": row["status"],
        "explanation": row["explanation"],
        "investigation": json.loads(row["investigation_json"]),
        "occupancy": row["occupancy"],
        "basisCount": row["basis_count"],
        "method": row["method"],
        "night": bool(row["night"]),
        "weekend": bool(row["weekend"]),
        "lowOccupancy": bool(row["low_occupancy"]),
        "sudden": bool(row["sudden"]),
    }


def row_to_inspection(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "alertId": row["alert_id"],
        "building": row["building"],
        "title": row["title"],
        "assignedTo": row["assigned_to"],
        "priority": row["priority"],
        "dueDate": row["due_date"],
        "notes": row["notes"],
        "findings": row["findings"],
        "status": row["status"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def get_planning_settings(conn: sqlite3.Connection) -> dict[str, Any]:
    row = conn.execute("SELECT * FROM planning_settings WHERE id = 1").fetchone()
    areas: dict[str, float] = {}
    for b in conn.execute("SELECT name, area_sqm FROM buildings ORDER BY name"):
        if b["area_sqm"] is not None and b["area_sqm"] > 0:
            areas[b["name"]] = b["area_sqm"]
    if not row:
        return {**DEFAULT_PLANNING, "areas": areas}
    return {
        "tariff": row["tariff"],
        "fixedCharge": row["fixed_charge"],
        "carbonFactor": row["carbon_factor"],
        "areas": areas,
    }


def next_inspection_id(conn: sqlite3.Connection) -> str:
    rows = conn.execute("SELECT id FROM inspections").fetchall()
    highest = 0
    for row in rows:
        raw = str(row["id"])
        if raw.startswith("INS-"):
            suffix = raw[4:]
            if suffix.isdigit():
                highest = max(highest, int(suffix))
    return f"INS-{highest + 1:03d}"
