"""WattWatch companion API.

Optional Flask backend supporting CSV-driven validation, anomaly detection,
recommendations, forecasting, billing, carbon benchmarking, and persistent
SQLite storage for datasets, readings, alerts, inspections, planning settings,
and activity logs.

The React frontend continues to work standalone without this service.
"""

from __future__ import annotations

import json
import math
import os
import re
import time
from datetime import datetime, timedelta, timezone
from fnmatch import fnmatch
from pathlib import Path
from typing import Any

from flask import Flask, Response, jsonify, redirect, request

import ai_service
import analytics
import db
import demo_data
from docs_ui import render_docs_html
from openapi_spec import OPENAPI_SPEC

try:
    import ml_engine
except ImportError:
    ml_engine = None  # type: ignore[assignment]

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).parent / ".env")
except ImportError:
    pass

SAMPLE_CSV_FILE = Path(__file__).parent.parent / "public" / "wattwatch-mock-energy-data.csv"


def now_ms() -> int:
    return int(time.time() * 1000)


def api_error(message: str, status: int = 400):
    return jsonify({"error": message}), status


def extract_csv_payload() -> tuple[str | None, str, dict[str, Any], tuple[Any, int] | None]:
    if request.content_type and "multipart/form-data" in request.content_type:
        uploaded = request.files.get("file")
        if not uploaded:
            return None, "", {}, api_error("Attach a CSV file in the 'file' form field.")
        try:
            text = uploaded.read().decode("utf-8")
        except UnicodeDecodeError:
            return None, "", {}, api_error("CSV file must be valid UTF-8 text.")
        return text, uploaded.filename or "meter-readings.csv", {}, None

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return None, "", {}, api_error("Send a JSON object with a csv field or upload a multipart CSV file.")
    if not isinstance(payload.get("csv"), str):
        return None, "", {}, api_error("The csv field must be a string.")
    return payload["csv"], str(payload.get("fileName") or "meter-readings.csv"), payload, None


def load_stored_context(conn) -> tuple[dict[str, Any] | None, list[dict[str, Any]], list[dict[str, Any]], int]:
    dataset = db.current_dataset(conn)
    if not dataset:
        return None, [], [], 0
    dataset_id = dataset["id"]
    readings = [
        db.row_to_reading(row)
        for row in conn.execute(
            "SELECT * FROM readings WHERE dataset_id = ? ORDER BY t_ms, building",
            (dataset_id,),
        )
    ]
    alerts = [
        db.row_to_alert(row)
        for row in conn.execute(
            "SELECT * FROM alerts WHERE dataset_id = ? ORDER BY t_ms, building",
            (dataset_id,),
        )
    ]
    latest = max((item["t"] for item in readings), default=0)
    return db.row_to_dataset_info(dataset), readings, alerts, latest


def persist_analysis(conn, dataset_id: int, analyzed: list[dict[str, Any]], previous_statuses: dict[str, str], duration_ms: float, ts_ms: int) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    alerts = analytics.build_alerts(analyzed, previous_statuses)
    summary = analytics.summarize_analysis(analyzed, alerts, duration_ms)

    conn.execute("DELETE FROM alerts WHERE dataset_id = ?", (dataset_id,))
    conn.executemany(
        """
        INSERT INTO alerts (
            id, dataset_id, alert_key, t_ms, building, actual, expected,
            deviation, excess, severity, status, explanation,
            investigation_json, occupancy, basis_count, method,
            night, weekend, low_occupancy, sudden
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                a["id"],
                dataset_id,
                a["key"],
                a["t"],
                a["building"],
                a["actual"],
                a["expected"],
                a["deviation"],
                a["excess"],
                a["severity"],
                a["status"],
                a["explanation"],
                json.dumps(a["investigation"]),
                a["occupancy"],
                a["basisCount"],
                a["method"],
                int(a["night"]),
                int(a["weekend"]),
                int(a["lowOccupancy"]),
                int(a["sudden"]),
            )
            for a in alerts
        ],
    )
    conn.execute(
        """
        INSERT INTO analysis_runs (
            dataset_id, processed, with_baseline, insufficient, alerts,
            by_severity_json, excess, buildings, duration_ms, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            dataset_id,
            summary["processed"],
            summary["withBaseline"],
            summary["insufficient"],
            summary["alerts"],
            json.dumps(summary["bySeverity"]),
            summary["excess"],
            summary["buildings"],
            summary["ms"],
            ts_ms,
        ),
    )
    return alerts, summary


def create_app(db_path: str | None = None) -> Flask:
    flask_app = Flask(__name__)
    flask_app.config["MAX_CONTENT_LENGTH"] = 5 * 1024 * 1024
    flask_app.config["WATTWATCH_DB_PATH"] = db_path or db.db_path()
    db.init_db(flask_app.config["WATTWATCH_DB_PATH"])

    def get_conn():
        return db.connect(flask_app.config["WATTWATCH_DB_PATH"])

    @flask_app.after_request
    def cors(response):
        configured = [
            item.strip().rstrip("/")
            for item in os.getenv("CORS_ORIGINS", "").split(",")
            if item.strip()
        ]
        default_patterns = [
            "http://127.0.0.1:8080",
            "http://localhost:8080",
            "https://energy-tracer.vercel.app",
            "https://energy-tracer-*.vercel.app",
            "https://*.lovable.app",
        ]
        origin = (request.headers.get("Origin") or "").rstrip("/")
        if origin and any(
            pattern == "*" or fnmatch(origin, pattern)
            for pattern in [*configured, *default_patterns]
        ):
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
        response.headers["Access-Control-Max-Age"] = "600"
        return response

    @flask_app.errorhandler(413)
    def too_large(_error):
        return api_error("CSV payload exceeds the 5 MB prototype limit.", 413)

    @flask_app.get("/")
    @flask_app.get("/api")
    @flask_app.get("/api/")
    @flask_app.get("/docs")
    def docs_redirect():
        return redirect("/api/docs")

    @flask_app.get("/api/health")
    def health():
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
        return jsonify(
            {
                "status": "ok",
                "service": "wattwatch-flask-api",
                "version": "2.0.0",
                "storage": db.storage_backend(flask_app.config["WATTWATCH_DB_PATH"]),
                "hasDataset": dataset is not None,
                "mlAvailable": ml_engine is not None,
                "aiConfigured": ai_service.is_configured(),
            }
        )

    @flask_app.get("/api/ai/status")
    def get_ai_status():
        return jsonify(ai_service.ai_status())

    @flask_app.get("/api/ml/status")
    def get_ml_status():
        if ml_engine is None:
            return jsonify({"available": False, "sklearnVersion": None, "numpyVersion": None, "models": []})
        return jsonify(ml_engine.ml_status())

    @flask_app.get("/api/openapi.json")
    def openapi():
        # Match the live request origin (respecting Render's HTTPS proxy header)
        # so Swagger UI "Try it out" works on both localhost and Render.
        proto = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip()
        live_url = f"{proto}://{request.host}"
        spec = {**OPENAPI_SPEC, "servers": [{"url": live_url, "description": "Current server"}]}
        return jsonify(spec)

    @flask_app.get("/api/docs")
    def docs():
        return Response(render_docs_html(), mimetype="text/html")

    # ── Datasets & CSV ingestion ──────────────────────────────────────────

    @flask_app.get("/api/datasets/current")
    def get_current_dataset():
        with get_conn() as conn:
            dataset, readings, alerts, latest = load_stored_context(conn)
            if not dataset:
                return jsonify({"dataset": None, "buildings": [], "latest": None, "alertCount": 0})
            buildings = sorted({r["building"] for r in readings})
            return jsonify(
                {
                    **dataset,
                    "buildings": buildings,
                    "latest": latest,
                    "alertCount": len(alerts),
                }
            )

    @flask_app.get("/api/datasets/sample.csv")
    def download_sample_csv():
        content = (
            SAMPLE_CSV_FILE.read_text(encoding="utf-8")
            if SAMPLE_CSV_FILE.exists()
            else analytics.sample_csv_path_fallback()
        )
        return Response(
            content,
            mimetype="text/csv",
            headers={"Content-Disposition": 'attachment; filename="wattwatch-sample.csv"'},
        )

    @flask_app.post("/api/validate")
    def validate():
        text, file_name, _payload, err = extract_csv_payload()
        if err:
            return err
        result = analytics.validate_csv(text or "", file_name)
        limit = min(max(request.args.get("limit", 500, type=int), 1), 5000)
        offset = max(request.args.get("offset", 0, type=int), 0)
        return jsonify(
            {
                "fileError": result["fileError"],
                "headers": result["headers"],
                "buildings": result["buildings"],
                "summary": result["summary"],
                "rows": result["rows"][offset : offset + limit],
                "totalRowsReturned": len(result["rows"][offset : offset + limit]),
                "hasMore": offset + limit < len(result["rows"]),
            }
        )

    @flask_app.post("/api/datasets/import")
    def import_dataset():
        text, file_name, payload, err = extract_csv_payload()
        if err:
            return err
        result = analytics.validate_csv(text or "", file_name)
        if result["fileError"]:
            return jsonify({"validation": result["summary"], "error": result["fileError"]}), 422

        source = str(payload.get("source") or "upload")
        if source not in ("demo", "upload"):
            source = "upload"
        reset_inspections = bool(payload.get("resetInspections", False))

        started = time.perf_counter()
        analyzed = analytics.analyze_readings(result["valid"])
        duration_ms = (time.perf_counter() - started) * 1000
        ts_ms = now_ms()
        s = result["summary"]

        with get_conn() as conn:
            # Keep one active dataset so alert IDs (WW-001...) never collide across imports.
            conn.execute("DELETE FROM datasets")
            conn.execute("DELETE FROM ai_explanations")
            if reset_inspections:
                conn.execute("DELETE FROM inspections")
                conn.execute("DELETE FROM activity_logs")
            dataset_id = db.insert_returning_id(
                conn,
                """
                INSERT INTO datasets (
                    file_name, source, total_rows, valid_rows, invalid_rows,
                    duplicate_rows, missing_values, gaps, headers_json, imported_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    s["fileName"],
                    source,
                    s["total"],
                    s["valid"],
                    s["invalid"],
                    s["duplicates"],
                    s["missingValues"],
                    s["gaps"],
                    json.dumps(result["headers"]),
                    ts_ms,
                ),
            )
            for building in result["buildings"]:
                conn.execute(
                    "INSERT INTO buildings (name, area_sqm) VALUES (?, NULL) ON CONFLICT(name) DO NOTHING",
                    (building,),
                )

            conn.executemany(
                """
                INSERT INTO readings (
                    dataset_id, building, t_ms, kwh, occupancy, temperature,
                    expected, deviation, excess, severity, basis_json, method
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        dataset_id,
                        r["building"],
                        r["t"],
                        r["kwh"],
                        r["occupancy"],
                        r["temperature"],
                        r["expected"],
                        r["deviation"],
                        r["excess"],
                        r["severity"],
                        json.dumps(r["basis"]),
                        r["method"],
                    )
                    for r in analyzed
                ],
            )
            alerts, summary = persist_analysis(conn, dataset_id, analyzed, {}, duration_ms, ts_ms)
            db.record_dataset_history(conn, s, source, len(alerts), ts_ms)
            db.log_activity(
                conn,
                f"{'Demo dataset' if source == 'demo' else s['fileName']} loaded: {s['valid']:,} valid readings",
                "data",
                ts_ms,
            )
            db.log_activity(
                conn,
                f"Anomaly analysis completed: {len(alerts)} alerts generated",
                "analysis",
                ts_ms,
            )
            conn.commit()
            dataset_row = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()

        latest = max((r["t"] for r in analyzed), default=0)
        return (
            jsonify(
                {
                    "dataset": db.row_to_dataset_info(dataset_row),
                    "validation": s,
                    "buildings": result["buildings"],
                    "latest": latest,
                    "analysis": summary,
                }
            ),
            201,
        )

    @flask_app.get("/api/datasets/history")
    def dataset_history():
        limit = min(max(request.args.get("limit", 25, type=int), 1), 100)
        with get_conn() as conn:
            items = [
                db.row_to_history_item(row)
                for row in conn.execute(
                    "SELECT * FROM dataset_history ORDER BY imported_at DESC, id DESC LIMIT ?",
                    (limit,),
                )
            ]
        return jsonify({"items": items})

    @flask_app.delete("/api/datasets/current")
    def delete_current_dataset():
        clear_inspections = request.args.get("clearInspections", "false").lower() in ("1", "true", "yes")
        with get_conn() as conn:
            conn.execute("DELETE FROM datasets")
            conn.execute("DELETE FROM ai_explanations")
            if clear_inspections:
                conn.execute("DELETE FROM inspections")
            db.log_activity(conn, "Active dataset cleared", "data", now_ms())
            conn.commit()
        return jsonify({"deleted": True, "clearedInspections": clear_inspections})

    @flask_app.post("/api/demo/reset")
    def reset_demo():
        result = analytics.validate_csv(demo_data.build_demo_csv(), demo_data.DEMO_FILE_NAME)
        started = time.perf_counter()
        analyzed = analytics.analyze_readings(result["valid"])
        duration_ms = (time.perf_counter() - started) * 1000
        ts_ms = now_ms()
        s = result["summary"]

        def due(days: int) -> str:
            return (datetime.now(timezone.utc) + timedelta(days=days)).strftime("%Y-%m-%d")

        with get_conn() as conn:
            conn.execute("DELETE FROM datasets")
            conn.execute("DELETE FROM ai_explanations")
            conn.execute("DELETE FROM inspections")
            conn.execute("DELETE FROM activity_logs")
            conn.execute(
                "UPDATE planning_settings SET tariff = ?, fixed_charge = ?, carbon_factor = ?, updated_at = ? WHERE id = 1",
                (
                    db.DEFAULT_PLANNING["tariff"],
                    db.DEFAULT_PLANNING["fixedCharge"],
                    db.DEFAULT_PLANNING["carbonFactor"],
                    ts_ms,
                ),
            )
            conn.execute("UPDATE buildings SET area_sqm = NULL")
            dataset_id = db.insert_returning_id(
                conn,
                """
                INSERT INTO datasets (
                    file_name, source, total_rows, valid_rows, invalid_rows,
                    duplicate_rows, missing_values, gaps, headers_json, imported_at
                ) VALUES (?, 'demo', ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    s["fileName"],
                    s["total"],
                    s["valid"],
                    s["invalid"],
                    s["duplicates"],
                    s["missingValues"],
                    s["gaps"],
                    json.dumps(result["headers"]),
                    ts_ms,
                ),
            )
            for building in result["buildings"]:
                conn.execute(
                    "INSERT INTO buildings (name, area_sqm) VALUES (?, NULL) ON CONFLICT(name) DO NOTHING",
                    (building,),
                )
            conn.executemany(
                """
                INSERT INTO readings (
                    dataset_id, building, t_ms, kwh, occupancy, temperature,
                    expected, deviation, excess, severity, basis_json, method
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        dataset_id,
                        r["building"],
                        r["t"],
                        r["kwh"],
                        r["occupancy"],
                        r["temperature"],
                        r["expected"],
                        r["deviation"],
                        r["excess"],
                        r["severity"],
                        json.dumps(r["basis"]),
                        r["method"],
                    )
                    for r in analyzed
                ],
            )
            alerts, summary = persist_analysis(conn, dataset_id, analyzed, {}, duration_ms, ts_ms)
            db.record_dataset_history(conn, s, "demo", len(alerts), ts_ms)
            db.log_activity(conn, f"Demo dataset loaded: {s['valid']:,} valid readings", "data", ts_ms)
            db.log_activity(conn, f"Anomaly analysis completed: {len(alerts)} alerts generated", "analysis", ts_ms)

            critical = next((a for a in alerts if a["severity"] == "Critical"), None)
            high = next((a for a in alerts if a["severity"] == "High"), None)
            seeded_inspections: list[dict[str, Any]] = []
            seeds = []
            if critical:
                seeds.append(
                    (
                        critical["id"],
                        critical["building"],
                        "Night-time load check on air handling units",
                        "Electrical Maintenance Team",
                        "Critical",
                        due(2),
                        "Walk the plant rooms after hours and note any equipment still running.",
                        "",
                        "In Progress",
                        "Investigating",
                    )
                )
            if high:
                seeds.append(
                    (
                        high["id"],
                        high["building"],
                        "Review late-evening lighting schedule",
                        "Facilities Operations",
                        "High",
                        due(-1),
                        "Compare the lighting timer programme with the building's closing time.",
                        "Corridor lighting timer was set an hour later than the closing time. Timer corrected; follow-up readings to be compared with the baseline.",
                        "Resolved",
                        "Resolved",
                    )
                )
            for idx, seed in enumerate(seeds, start=1):
                ins_id = f"INS-{idx:03d}"
                alert_id, building, title, assigned, priority, due_date, notes, findings, ins_status, alert_status = seed
                conn.execute(
                    """
                    INSERT INTO inspections (
                        id, dataset_id, alert_id, building, title, assigned_to,
                        priority, due_date, notes, findings, status, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        ins_id,
                        dataset_id,
                        alert_id,
                        building,
                        title,
                        assigned,
                        priority,
                        due_date,
                        notes,
                        findings,
                        ins_status,
                        ts_ms,
                        ts_ms,
                    ),
                )
                conn.execute(
                    "UPDATE alerts SET status = ? WHERE id = ? AND dataset_id = ?",
                    (alert_status, alert_id, dataset_id),
                )
                db.log_activity(conn, f"Inspection {ins_id} created for alert {alert_id}", "inspection", ts_ms)
                seeded_inspections.append(
                    db.row_to_inspection(conn.execute("SELECT * FROM inspections WHERE id = ?", (ins_id,)).fetchone())
                )
            conn.commit()
            dataset_row = conn.execute("SELECT * FROM datasets WHERE id = ?", (dataset_id,)).fetchone()

        return jsonify(
            {
                "dataset": db.row_to_dataset_info(dataset_row),
                "analysis": summary,
                "alertCount": len(alerts),
                "inspections": seeded_inspections,
            }
        )

    # ── Auth & Profile ────────────────────────────────────────────────────

    def extract_token() -> str | None:
        header = request.headers.get("Authorization", "")
        if header.lower().startswith("bearer "):
            return header[7:].strip() or None
        return request.cookies.get("wattwatch_session") or None

    @flask_app.post("/api/auth/register")
    def auth_register():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return api_error("Send a JSON object with email, password and name.")
        email = str(payload.get("email", "")).strip().lower()
        password = str(payload.get("password", ""))
        name = str(payload.get("name", "")).strip()
        role = str(payload.get("role", "Facility Manager")).strip() or "Facility Manager"
        if not email or "@" not in email:
            return api_error("Enter a valid email address.")
        if len(password) < 6:
            return api_error("Password must be at least 6 characters long.")
        if not name:
            return api_error("Enter your name.")
        ts_ms = now_ms()
        with get_conn() as conn:
            existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
            if existing:
                return api_error("An account with this email already exists.", 409)
            user_id = db.insert_returning_id(
                conn,
                "INSERT INTO users (email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                (email, name, role, db.hash_password(password), ts_ms),
            )
            token = db.create_session(conn, user_id, ts_ms)
            user_row = conn.execute(
                "SELECT id, email, name, role, created_at FROM users WHERE id = ?", (user_id,)
            ).fetchone()
            conn.commit()
        resp = jsonify({"token": token, "user": db.row_to_user(user_row)})
        resp.set_cookie("wattwatch_session", token, httponly=True, samesite="Lax")
        return resp, 201

    @flask_app.post("/api/auth/login")
    def auth_login():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return api_error("Send a JSON object with email and password.")
        email = str(payload.get("email", "")).strip().lower()
        password = str(payload.get("password", ""))
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            if not row or not db.verify_password(password, row["password_hash"]):
                return api_error("Invalid email or password.", 401)
            token = db.create_session(conn, row["id"], now_ms())
            conn.commit()
        resp = jsonify({"token": token, "user": db.row_to_user(row)})
        resp.set_cookie("wattwatch_session", token, httponly=True, samesite="Lax")
        return resp

    @flask_app.post("/api/auth/logout")
    def auth_logout():
        token = extract_token()
        if token:
            with get_conn() as conn:
                conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
                conn.commit()
        resp = jsonify({"loggedOut": True})
        resp.delete_cookie("wattwatch_session")
        return resp

    @flask_app.get("/api/auth/me")
    def auth_me():
        token = extract_token()
        if not token:
            return api_error("Authentication required.", 401)
        with get_conn() as conn:
            user = db.user_by_token(conn, token)
        if not user:
            return api_error("Invalid or expired session token.", 401)
        return jsonify({"user": db.row_to_user(user)})

    # ── Buildings & Planning Settings ─────────────────────────────────────

    @flask_app.get("/api/buildings")
    def list_buildings():
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            counts: dict[str, int] = {}
            if dataset:
                for row in conn.execute(
                    "SELECT building, COUNT(*) AS cnt FROM readings WHERE dataset_id = ? GROUP BY building",
                    (dataset["id"],),
                ):
                    counts[row["building"]] = row["cnt"]
            items = [
                {"name": row["name"], "area": row["area_sqm"], "readingCount": counts.get(row["name"], 0)}
                for row in conn.execute("SELECT name, area_sqm FROM buildings ORDER BY name")
            ]
        return jsonify({"items": items})

    @flask_app.patch("/api/buildings/<path:name>")
    def update_building(name: str):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or "area" not in payload:
            return api_error("Send a JSON object with an area field.")
        raw_area = payload["area"]
        area: float | None
        if raw_area is None or raw_area == "":
            area = None
        else:
            parsed = analytics.as_number(str(raw_area))
            if parsed is None or parsed < 0:
                return api_error("Floor area must be a non-negative number.")
            area = parsed if parsed > 0 else None
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO buildings (name, area_sqm) VALUES (?, ?) "
                "ON CONFLICT(name) DO UPDATE SET area_sqm = excluded.area_sqm",
                (name, area),
            )
            conn.commit()
        return jsonify({"name": name, "area": area})

    @flask_app.get("/api/settings/planning")
    def get_planning():
        with get_conn() as conn:
            return jsonify(db.get_planning_settings(conn))

    @flask_app.patch("/api/settings/planning")
    def patch_planning():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return api_error("Send a JSON object with fields to update.")
        with get_conn() as conn:
            current = db.get_planning_settings(conn)
            tariff = current["tariff"]
            fixed_charge = current["fixedCharge"]
            carbon_factor = current["carbonFactor"]
            for key, target_name in (
                ("tariff", "tariff"),
                ("fixedCharge", "fixed charge"),
                ("carbonFactor", "carbon factor"),
            ):
                if key in payload:
                    val = analytics.as_number(str(payload[key]))
                    if val is None or val < 0:
                        return api_error(f"Invalid {target_name}: must be a non-negative number.")
                    if key == "tariff":
                        tariff = val
                    elif key == "fixedCharge":
                        fixed_charge = val
                    else:
                        carbon_factor = val
            conn.execute(
                "UPDATE planning_settings SET tariff = ?, fixed_charge = ?, carbon_factor = ?, updated_at = ? WHERE id = 1",
                (tariff, fixed_charge, carbon_factor, now_ms()),
            )
            if isinstance(payload.get("areas"), dict):
                for name, raw_area in payload["areas"].items():
                    if raw_area is None or str(raw_area).strip() == "":
                        area_val = None
                    else:
                        parsed = analytics.as_number(str(raw_area))
                        if parsed is None or parsed < 0:
                            return api_error(f"Invalid floor area for '{name}'.")
                        area_val = parsed if parsed > 0 else None
                    conn.execute(
                        "INSERT INTO buildings (name, area_sqm) VALUES (?, ?) "
                        "ON CONFLICT(name) DO UPDATE SET area_sqm = excluded.area_sqm",
                        (str(name), area_val),
                    )
            conn.commit()
            return jsonify(db.get_planning_settings(conn))

    # ── Analysis (stateless + stored) ─────────────────────────────────────

    @flask_app.post("/api/analyze")
    def analysis_stateless():
        text, file_name, _payload, err = extract_csv_payload()
        if err:
            return err
        result = analytics.validate_csv(text or "", file_name)
        if result["fileError"]:
            return jsonify({"validation": result["summary"], "error": result["fileError"]}), 422
        started = time.perf_counter()
        analyzed = analytics.analyze_readings(result["valid"])
        alerts = analytics.build_alerts(analyzed)
        duration_ms = (time.perf_counter() - started) * 1000
        return jsonify(
            {
                "validation": result["summary"],
                "readings": analytics.serialise_readings(analyzed),
                "alerts": alerts,
                "summary": analytics.summarize_analysis(analyzed, alerts, duration_ms),
            }
        )

    @flask_app.post("/api/analysis/run")
    def analysis_stored():
        method = request.args.get("method", "rule").lower()
        contamination = request.args.get("contamination", 0.05, type=float)
        if method == "isolation_forest" and ml_engine is None:
            return api_error("scikit-learn is not installed. Run: py -m pip install -r backend/requirements.txt", 503)
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            if not dataset:
                return api_error("No dataset imported yet. Upload one via POST /api/datasets/import.", 404)
            dataset_id = dataset["id"]
            raw_readings = [
                {
                    "t": row["t_ms"],
                    "kwh": row["kwh"],
                    "building": row["building"],
                    "occupancy": row["occupancy"],
                    "temperature": row["temperature"],
                }
                for row in conn.execute(
                    "SELECT t_ms, kwh, building, occupancy, temperature FROM readings WHERE dataset_id = ? ORDER BY t_ms, building",
                    (dataset_id,),
                )
            ]
            previous_statuses = {
                row["alert_key"]: row["status"]
                for row in conn.execute(
                    "SELECT alert_key, status FROM alerts WHERE dataset_id = ?", (dataset_id,)
                )
            }
            started = time.perf_counter()
            analyzed = (
                ml_engine.detect_anomalies_ml(raw_readings, contamination=contamination)
                if method == "isolation_forest" and ml_engine is not None
                else analytics.analyze_readings(raw_readings)
            )
            duration_ms = (time.perf_counter() - started) * 1000
            ts_ms = now_ms()

            conn.execute("DELETE FROM readings WHERE dataset_id = ?", (dataset_id,))
            conn.executemany(
                """
                INSERT INTO readings (
                    dataset_id, building, t_ms, kwh, occupancy, temperature,
                    expected, deviation, excess, severity, basis_json, method
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        dataset_id,
                        r["building"],
                        r["t"],
                        r["kwh"],
                        r["occupancy"],
                        r["temperature"],
                        r["expected"],
                        r["deviation"],
                        r["excess"],
                        r["severity"],
                        json.dumps(r["basis"]),
                        r["method"],
                    )
                    for r in analyzed
                ],
            )
            alerts, summary = persist_analysis(conn, dataset_id, analyzed, previous_statuses, duration_ms, ts_ms)
            db.log_activity(
                conn,
                f"Anomaly analysis completed ({'Isolation Forest ML' if method == 'isolation_forest' else 'rule-based'}): {len(alerts)} alerts from {len(analyzed):,} readings",
                "analysis",
                ts_ms,
            )
            conn.commit()
        return jsonify({"summary": summary, "alertCount": len(alerts)})

    # ── Overview, Readings & Analytics ────────────────────────────────────

    @flask_app.get("/api/overview")
    def overview():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "7d")
        with get_conn() as conn:
            dataset, readings, alerts, latest = load_stored_context(conn)
            activity = [
                {"id": str(r["id"]), "at": r["at_ms"], "text": r["text"], "kind": r["kind"]}
                for r in conn.execute("SELECT * FROM activity_logs ORDER BY at_ms DESC, id DESC LIMIT 7")
            ]
        if not dataset:
            return jsonify(
                {
                    "dataset": None,
                    "latest": 0,
                    "kpis": {"total": 0, "expected": 0, "anomalies": 0, "excess": 0},
                    "openAlerts": 0,
                    "series": [],
                    "severityCounts": analytics.severity_counts([]),
                    "recentAlerts": [],
                    "activity": activity,
                }
            )
        from_ms = analytics.range_start_ms(range_key, latest)
        rows = analytics.filter_rows(readings, building, from_ms)
        scoped_alerts = analytics.filter_rows(alerts, building, from_ms)
        recent = sorted(scoped_alerts, key=lambda item: item["t"], reverse=True)[:6]
        return jsonify(
            {
                "dataset": dataset,
                "latest": latest,
                "kpis": analytics.compute_kpis(rows, scoped_alerts),
                "openAlerts": sum(1 for a in scoped_alerts if a["status"] == "Open"),
                "series": analytics.series_by_time(rows),
                "severityCounts": analytics.severity_counts(scoped_alerts),
                "recentAlerts": recent,
                "activity": activity,
            }
        )

    @flask_app.get("/api/readings")
    def get_readings():
        building = request.args.get("building", "all")
        from_ms = request.args.get("from", type=int)
        to_ms = request.args.get("to", type=int)
        max_points = min(max(request.args.get("maxPoints", 900, type=int), 10), 5000)
        with get_conn() as conn:
            dataset, readings, _alerts, _latest = load_stored_context(conn)
        if not dataset:
            return jsonify({"items": [], "series": []})
        filtered = analytics.filter_rows(
            readings,
            building,
            -math.inf if from_ms is None else from_ms,
            math.inf if to_ms is None else to_ms,
        )
        return jsonify(
            {
                "items": analytics.serialise_readings(filtered),
                "series": analytics.series_by_time(filtered, max_points=max_points),
            }
        )

    @flask_app.get("/api/analytics")
    def get_analytics():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "7d")
        grain = request.args.get("grain", "daily")
        if grain not in ("daily", "weekly", "monthly"):
            grain = "daily"
        with get_conn() as conn:
            dataset, readings, alerts, latest = load_stored_context(conn)
        if not dataset:
            return jsonify(
                {
                    "kpis": {"total": 0, "expected": 0, "anomalies": 0, "excess": 0},
                    "totals": [],
                    "series": [],
                    "byBuilding": [],
                    "hourlyProfile": [],
                    "trend": [],
                    "insights": ["There are no readings in the selected period."],
                }
            )
        from_ms = analytics.range_start_ms(range_key, latest)
        rows = analytics.filter_rows(readings, building, from_ms)
        scoped_alerts = analytics.filter_rows(alerts, building, from_ms)
        all_building_rows = analytics.filter_rows(readings, "all", from_ms)
        span = analytics.RANGE_MS.get(range_key, math.inf)
        has_previous = math.isfinite(span)
        previous_rows = (
            analytics.filter_rows(readings, building, from_ms - span, from_ms - analytics.HOUR_MS)
            if has_previous
            else []
        )
        covered = has_previous and len(previous_rows) >= len(rows) * 0.9
        return jsonify(
            {
                "kpis": analytics.compute_kpis(rows, scoped_alerts),
                "totals": analytics.totals_by(rows, grain),
                "series": analytics.series_by_time(rows),
                "byBuilding": analytics.by_building(all_building_rows),
                "hourlyProfile": analytics.hourly_profile(rows),
                "trend": analytics.trend_series(rows),
                "insights": analytics.build_insights(
                    rows,
                    previous_rows,
                    scoped_alerts,
                    analytics.RANGE_LABEL.get(range_key, "All data"),
                    covered,
                ),
            }
        )

    # ── Alerts & Notifications ────────────────────────────────────────────

    @flask_app.get("/api/alerts")
    def list_alerts():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "all")
        sev = request.args.get("severity")
        status = request.args.get("status")
        with get_conn() as conn:
            dataset, _readings, alerts, latest = load_stored_context(conn)
        if not dataset:
            return jsonify({"items": []})
        from_ms = analytics.range_start_ms(range_key, latest)
        items = analytics.filter_rows(alerts, building, from_ms)
        if sev:
            items = [a for a in items if a["severity"].lower() == sev.lower()]
        if status:
            items = [a for a in items if a["status"].lower() == status.lower()]
        items.sort(key=lambda a: a["t"], reverse=True)
        return jsonify({"items": items})

    @flask_app.get("/api/alerts/<alert_id>")
    def get_alert(alert_id: str):
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            if not dataset:
                return api_error("Alert not found.", 404)
            row = conn.execute(
                "SELECT * FROM alerts WHERE id = ? AND dataset_id = ?", (alert_id, dataset["id"])
            ).fetchone()
            if not row:
                return api_error("Alert not found.", 404)
            alert = db.row_to_alert(row)
            window_rows = [
                db.row_to_reading(r)
                for r in conn.execute(
                    "SELECT * FROM readings WHERE dataset_id = ? AND building = ? AND t_ms BETWEEN ? AND ? ORDER BY t_ms",
                    (
                        dataset["id"],
                        alert["building"],
                        alert["t"] - analytics.DAY_MS,
                        alert["t"] + analytics.DAY_MS,
                    ),
                )
            ]
            linked = [
                db.row_to_inspection(i)
                for i in conn.execute(
                    "SELECT * FROM inspections WHERE alert_id = ? ORDER BY updated_at DESC", (alert_id,)
                )
            ]
        return jsonify(
            {
                "alert": alert,
                "windowSeries": analytics.series_by_time(window_rows),
                "linkedInspections": linked,
            }
        )

    @flask_app.patch("/api/alerts/<alert_id>")
    def update_alert(alert_id: str):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or payload.get("status") not in analytics.ALERT_STATUSES:
            return api_error(f"status must be one of: {', '.join(analytics.ALERT_STATUSES)}.")
        new_status = payload["status"]
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            if not dataset:
                return api_error("Alert not found.", 404)
            row = conn.execute(
                "SELECT * FROM alerts WHERE id = ? AND dataset_id = ?", (alert_id, dataset["id"])
            ).fetchone()
            if not row:
                return api_error("Alert not found.", 404)
            conn.execute(
                "UPDATE alerts SET status = ? WHERE id = ? AND dataset_id = ?",
                (new_status, alert_id, dataset["id"]),
            )
            db.log_activity(conn, f"Alert {alert_id} marked as {new_status}", "alert", now_ms())
            conn.commit()
            updated = conn.execute(
                "SELECT * FROM alerts WHERE id = ? AND dataset_id = ?", (alert_id, dataset["id"])
            ).fetchone()
        return jsonify(db.row_to_alert(updated))

    @flask_app.get("/api/alerts/export.csv")
    def export_alerts_csv():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "all")
        sev = request.args.get("severity")
        status = request.args.get("status")
        with get_conn() as conn:
            dataset, _readings, alerts, latest = load_stored_context(conn)
        items: list[dict[str, Any]] = []
        if dataset:
            from_ms = analytics.range_start_ms(range_key, latest)
            items = analytics.filter_rows(alerts, building, from_ms)
            if sev:
                items = [a for a in items if a["severity"].lower() == sev.lower()]
            if status:
                items = [a for a in items if a["status"].lower() == status.lower()]
            items.sort(key=lambda a: a["t"], reverse=True)
        return Response(
            analytics.alerts_to_csv(items),
            mimetype="text/csv",
            headers={"Content-Disposition": 'attachment; filename="wattwatch-alerts.csv"'},
        )

    @flask_app.get("/api/notifications")
    def notifications():
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            if not dataset:
                return jsonify({"count": 0, "items": []})
            urgent = [
                db.row_to_alert(row)
                for row in conn.execute(
                    """
                    SELECT * FROM alerts
                    WHERE dataset_id = ? AND status = 'Open' AND severity IN ('Critical', 'High')
                    ORDER BY t_ms DESC
                    """,
                    (dataset["id"],),
                )
            ]
        return jsonify({"count": len(urgent), "items": urgent[:5]})

    # ── Recommendations ───────────────────────────────────────────────────

    @flask_app.get("/api/recommendations")
    def list_recommendations():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "all")
        with get_conn() as conn:
            dataset, _readings, alerts, latest = load_stored_context(conn)
            if not dataset:
                return jsonify({"items": []})
            statuses = {
                row["rec_id"]: row["status"]
                for row in conn.execute(
                    "SELECT rec_id, status FROM recommendation_statuses WHERE dataset_id = ?",
                    (dataset["id"],),
                )
            }
        from_ms = analytics.range_start_ms(range_key, latest)
        scoped_alerts = analytics.filter_rows(alerts, building, from_ms)
        return jsonify({"items": analytics.build_recommendations(scoped_alerts, statuses)})

    @flask_app.patch("/api/recommendations/<rec_id>")
    def update_recommendation(rec_id: str):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or payload.get("status") not in analytics.REC_STATUSES:
            return api_error(f"status must be one of: {', '.join(analytics.REC_STATUSES)}.")
        new_status = payload["status"]
        ts_ms = now_ms()
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            if not dataset:
                return api_error("No active dataset.", 404)
            conn.execute(
                """
                INSERT INTO recommendation_statuses (rec_id, dataset_id, status, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(rec_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
                """,
                (rec_id, dataset["id"], new_status, ts_ms),
            )
            conn.commit()
        return jsonify({"id": rec_id, "status": new_status, "updatedAt": ts_ms})

    # ── Inspections (full CRUD + alert sync + activity log) ───────────────

    @flask_app.get("/api/inspections/export.csv")
    def export_inspections_csv():
        with get_conn() as conn:
            items = [
                db.row_to_inspection(row)
                for row in conn.execute("SELECT * FROM inspections ORDER BY updated_at DESC, id DESC")
            ]
        return Response(
            analytics.inspections_to_csv(items),
            mimetype="text/csv",
            headers={"Content-Disposition": 'attachment; filename="wattwatch-inspections.csv"'},
        )

    @flask_app.get("/api/inspections/<inspection_id>")
    def get_inspection(inspection_id: str):
        with get_conn() as conn:
            row = conn.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
        if not row:
            return api_error("Inspection not found.", 404)
        return jsonify(db.row_to_inspection(row))

    @flask_app.route("/api/inspections", methods=["GET", "POST"])
    def inspections():
        if request.method == "GET":
            with get_conn() as conn:
                items = [
                    db.row_to_inspection(row)
                    for row in conn.execute("SELECT * FROM inspections ORDER BY updated_at DESC, id DESC")
                ]
            return jsonify({"items": items})

        payload = request.get_json(silent=True) or {}
        required = ("building", "title", "assignedTo", "priority", "dueDate")
        missing = [key for key in required if not str(payload.get(key, "")).strip()]
        if missing:
            return api_error(f"Missing required inspection fields: {', '.join(missing)}.")
        if payload["priority"] not in analytics.SEVERITIES:
            return api_error(f"priority must be one of: {', '.join(analytics.SEVERITIES)}.")
        status = payload.get("status", "Open")
        if status not in analytics.INSPECTION_STATUSES:
            return api_error(f"status must be one of: {', '.join(analytics.INSPECTION_STATUSES)}.")

        ts_ms = now_ms()
        alert_id = payload.get("alertId") or None
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            dataset_id = dataset["id"] if dataset else None
            ins_id = db.next_inspection_id(conn)
            conn.execute(
                """
                INSERT INTO inspections (
                    id, dataset_id, alert_id, building, title, assigned_to,
                    priority, due_date, notes, findings, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ins_id,
                    dataset_id,
                    alert_id,
                    str(payload["building"]).strip(),
                    str(payload["title"]).strip(),
                    str(payload["assignedTo"]).strip(),
                    payload["priority"],
                    str(payload["dueDate"]).strip(),
                    str(payload.get("notes", "")).strip(),
                    str(payload.get("findings", "")).strip(),
                    status,
                    ts_ms,
                    ts_ms,
                ),
            )
            if alert_id and dataset_id:
                alert_row = conn.execute(
                    "SELECT status FROM alerts WHERE id = ? AND dataset_id = ?", (alert_id, dataset_id)
                ).fetchone()
                if alert_row and alert_row["status"] == "Open":
                    conn.execute(
                        "UPDATE alerts SET status = 'Investigating' WHERE id = ? AND dataset_id = ?",
                        (alert_id, dataset_id),
                    )
            suffix = f" for alert {alert_id}" if alert_id else ""
            db.log_activity(conn, f"Inspection {ins_id} created{suffix}", "inspection", ts_ms)
            conn.commit()
            created = conn.execute("SELECT * FROM inspections WHERE id = ?", (ins_id,)).fetchone()
        return jsonify(db.row_to_inspection(created)), 201

    @flask_app.patch("/api/inspections/<inspection_id>")
    def update_inspection(inspection_id: str):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return api_error("Send a JSON object with the fields to update.")
        if "status" in payload and payload["status"] not in analytics.INSPECTION_STATUSES:
            return api_error(f"status must be one of: {', '.join(analytics.INSPECTION_STATUSES)}.")
        if "priority" in payload and payload["priority"] not in analytics.SEVERITIES:
            return api_error(f"priority must be one of: {', '.join(analytics.SEVERITIES)}.")

        field_map = {
            "assignedTo": "assigned_to",
            "dueDate": "due_date",
            "notes": "notes",
            "findings": "findings",
            "status": "status",
            "priority": "priority",
            "title": "title",
            "building": "building",
            "alertId": "alert_id",
        }
        ts_ms = now_ms()
        with get_conn() as conn:
            before = conn.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
            if not before:
                return api_error("Inspection not found.", 404)
            updates = {col: payload[key] for key, col in field_map.items() if key in payload}
            updates["updated_at"] = ts_ms
            set_clause = ", ".join(f"{col} = ?" for col in updates)
            conn.execute(
                f"UPDATE inspections SET {set_clause} WHERE id = ?",
                [*updates.values(), inspection_id],
            )
            after = conn.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()

            if after["status"] != before["status"]:
                db.log_activity(conn, f"Inspection {inspection_id} moved to {after['status']}", "inspection", ts_ms)
                dataset = db.current_dataset(conn)
                if after["alert_id"] and dataset:
                    target = (
                        "Resolved"
                        if after["status"] in ("Resolved", "Not an Issue")
                        else "Investigating"
                    )
                    alert_row = conn.execute(
                        "SELECT status FROM alerts WHERE id = ? AND dataset_id = ?",
                        (after["alert_id"], dataset["id"]),
                    ).fetchone()
                    if alert_row and alert_row["status"] != target:
                        conn.execute(
                            "UPDATE alerts SET status = ? WHERE id = ? AND dataset_id = ?",
                            (target, after["alert_id"], dataset["id"]),
                        )
                        db.log_activity(
                            conn, f"Alert {after['alert_id']} marked as {target}", "alert", ts_ms
                        )
            else:
                db.log_activity(conn, f"Inspection {inspection_id} updated", "inspection", ts_ms)
            conn.commit()
        return jsonify(db.row_to_inspection(after))

    @flask_app.delete("/api/inspections/<inspection_id>")
    def delete_inspection(inspection_id: str):
        ts_ms = now_ms()
        with get_conn() as conn:
            target = conn.execute("SELECT * FROM inspections WHERE id = ?", (inspection_id,)).fetchone()
            if not target:
                return api_error("Inspection not found.", 404)
            conn.execute("DELETE FROM inspections WHERE id = ?", (inspection_id,))
            alert_id = target["alert_id"]
            if alert_id:
                still_linked = conn.execute(
                    "SELECT 1 FROM inspections WHERE alert_id = ? LIMIT 1", (alert_id,)
                ).fetchone()
                dataset = db.current_dataset(conn)
                if not still_linked and dataset:
                    conn.execute(
                        "UPDATE alerts SET status = 'Open' WHERE id = ? AND dataset_id = ? AND status = 'Investigating'",
                        (alert_id, dataset["id"]),
                    )
            db.log_activity(conn, f"Inspection {inspection_id} deleted", "inspection", ts_ms)
            conn.commit()
        return jsonify({"deleted": inspection_id})

    # ── Planning, Forecast & Sustainability ───────────────────────────────

    @flask_app.post("/api/planning")
    def plan_stateless():
        text, file_name, payload, err = extract_csv_payload()
        if err:
            return err
        result = analytics.validate_csv(text or "", file_name)
        if result["fileError"]:
            return jsonify({"validation": result["summary"], "error": result["fileError"]}), 422
        return jsonify({"validation": result["summary"], **analytics.planning_summary(result["valid"], payload)})

    @flask_app.get("/api/forecast")
    def get_forecast():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "all")
        model_mode = request.args.get("model", "profile").lower()
        horizon = min(max(request.args.get("horizonHours", 168, type=int), 1), 24 * 31)
        if model_mode == "ml" and ml_engine is None:
            return api_error("scikit-learn is not installed. Run: py -m pip install -r backend/requirements.txt", 503)
        with get_conn() as conn:
            dataset, readings, _alerts, latest = load_stored_context(conn)
            settings = db.get_planning_settings(conn)
        if not dataset:
            return jsonify({"model": model_mode, "forecast": [], "dailyForecast": [], "weekTotal": 0, "averageSamples": 0, "metrics": None, "bill": analytics.project_bill(0, settings["tariff"], settings["fixedCharge"]), "settings": settings})
        from_ms = analytics.range_start_ms(range_key, latest)
        selected = analytics.filter_rows(readings, building, from_ms)
        if model_mode == "ml" and ml_engine is not None:
            ml_res = ml_engine.forecast_demand_ml(selected, horizon)
            points = ml_res["forecast"]
            daily = ml_res["dailyForecast"]
            month_kwh = (
                analytics.round_to((sum(p["kwh"] for p in daily) / len(daily)) * 30, 1)
                if daily
                else 0.0
            )
            return jsonify(
                {
                    "model": ml_res["model"],
                    "forecast": points,
                    "dailyForecast": daily,
                    "weekTotal": ml_res["weekTotal"],
                    "averageSamples": ml_res["averageSamples"],
                    "metrics": ml_res["metrics"],
                    "bill": analytics.project_bill(month_kwh, settings["tariff"], settings["fixedCharge"]),
                    "settings": settings,
                }
            )
        points = analytics.forecast_demand(selected, horizon)
        daily = analytics.daily_forecast(points)
        month_kwh = (
            analytics.round_to((sum(p["kwh"] for p in daily) / len(daily)) * 30, 1)
            if daily
            else 0.0
        )
        avg_samples = (
            analytics.round_to(sum(p["samples"] for p in points) / len(points), 1)
            if points
            else 0.0
        )
        return jsonify(
            {
                "model": "profile",
                "forecast": points,
                "dailyForecast": daily,
                "weekTotal": analytics.round_to(sum(p["kwh"] for p in daily), 1),
                "averageSamples": avg_samples,
                "metrics": None,
                "bill": analytics.project_bill(month_kwh, settings["tariff"], settings["fixedCharge"]),
                "settings": settings,
            }
        )

    @flask_app.get("/api/sustainability")
    def get_sustainability():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "all")
        with get_conn() as conn:
            dataset, readings, _alerts, latest = load_stored_context(conn)
            settings = db.get_planning_settings(conn)
        if not dataset:
            return jsonify({"totalKwh": 0, "carbon": {"kg": 0, "tonnes": 0, "factor": settings["carbonFactor"]}, "benchmark": [], "settings": settings})
        from_ms = analytics.range_start_ms(range_key, latest)
        selected = analytics.filter_rows(readings, building, from_ms)
        total_kwh = sum(item["kwh"] for item in selected)
        carbon = analytics.carbon_impact(total_kwh, settings["carbonFactor"])
        return jsonify(
            {
                "totalKwh": analytics.round_to(total_kwh, 1),
                "carbon": {**carbon, "factor": settings["carbonFactor"]},
                "benchmark": analytics.benchmark_buildings(selected, settings["areas"]),
                "settings": settings,
            }
        )

    # ── Activity & Utilities ──────────────────────────────────────────────

    @flask_app.get("/api/activity")
    def get_activity():
        limit = min(max(request.args.get("limit", 20, type=int), 1), 100)
        with get_conn() as conn:
            items = [
                {"id": str(row["id"]), "at": row["at_ms"], "text": row["text"], "kind": row["kind"]}
                for row in conn.execute(
                    "SELECT * FROM activity_logs ORDER BY at_ms DESC, id DESC LIMIT ?", (limit,)
                )
            ]
        return jsonify({"items": items})

    @flask_app.post("/api/ai/explain-alert/<alert_id>")
    def ai_explain_alert(alert_id: str):
        refresh = request.args.get("refresh", "false").lower() in ("1", "true", "yes")
        with get_conn() as conn:
            dataset = db.current_dataset(conn)
            if not dataset:
                return api_error("No active dataset.", 404)
            cache_key = f"alert:{dataset['id']}:{alert_id}"
            if not refresh:
                cached_row = conn.execute(
                    "SELECT * FROM ai_explanations WHERE cache_key = ?", (cache_key,)
                ).fetchone()
                if cached_row:
                    cached = json.loads(cached_row["response_json"])
                    return jsonify({**cached, "cached": True})
            alert_row = conn.execute(
                "SELECT * FROM alerts WHERE id = ? AND dataset_id = ?", (alert_id, dataset["id"])
            ).fetchone()
            if not alert_row:
                return api_error("Alert not found.", 404)
            alert = db.row_to_alert(alert_row)
            alert["timestamp"] = analytics.fmt_timestamp(alert["t"])
            window_rows = conn.execute(
                "SELECT kwh, expected FROM readings WHERE dataset_id = ? AND building = ? AND t_ms BETWEEN ? AND ?",
                (dataset["id"], alert["building"], alert["t"] - analytics.DAY_MS, alert["t"] + analytics.DAY_MS),
            ).fetchall()
            window_stats = None
            if window_rows:
                vals = [float(r["kwh"]) for r in window_rows]
                window_stats = {
                    "minKwh": analytics.round_to(min(vals), 1),
                    "maxKwh": analytics.round_to(max(vals), 1),
                    "avgKwh": analytics.round_to(sum(vals) / len(vals), 1),
                }
            result = ai_service.explain_alert(alert, window_stats)
            if result.get("provider") == "cloudflare-workers-ai":
                conn.execute(
                    """
                    INSERT INTO ai_explanations (cache_key, kind, model, provider, response_json, latency_ms, created_at)
                    VALUES (?, 'alert', ?, ?, ?, ?, ?)
                    ON CONFLICT(cache_key) DO UPDATE SET
                        model = excluded.model,
                        provider = excluded.provider,
                        response_json = excluded.response_json,
                        latency_ms = excluded.latency_ms,
                        created_at = excluded.created_at
                    """,
                    (
                        cache_key,
                        result["model"],
                        result["provider"],
                        json.dumps(result),
                        int(result.get("latencyMs", 0)),
                        now_ms(),
                    ),
                )
                conn.commit()
        return jsonify(result)

    @flask_app.get("/api/ai/summary")
    def ai_executive_summary():
        building = request.args.get("building", "all")
        range_key = request.args.get("range", "7d")
        refresh = request.args.get("refresh", "false").lower() in ("1", "true", "yes")
        with get_conn() as conn:
            dataset, readings, alerts, latest = load_stored_context(conn)
            if not dataset:
                return api_error("No active dataset.", 404)
            cache_key = f"summary:{dataset['id']}:{building}:{range_key}"
            if not refresh:
                cached_row = conn.execute(
                    "SELECT * FROM ai_explanations WHERE cache_key = ?", (cache_key,)
                ).fetchone()
                if cached_row:
                    cached = json.loads(cached_row["response_json"])
                    return jsonify({**cached, "cached": True})
            from_ms = analytics.range_start_ms(range_key, latest)
            rows = analytics.filter_rows(readings, building, from_ms)
            scoped_alerts = analytics.filter_rows(alerts, building, from_ms)
            top_alerts = sorted(scoped_alerts, key=lambda a: a["deviation"], reverse=True)[:4]
            context = {
                "buildingLabel": "All buildings" if building == "all" else building,
                "rangeLabel": analytics.RANGE_LABEL.get(range_key, "All data"),
                "kpis": analytics.compute_kpis(rows, scoped_alerts),
                "severityCounts": analytics.severity_counts(scoped_alerts),
                "openAlerts": sum(1 for a in scoped_alerts if a["status"] == "Open"),
                "topAlerts": [
                    {
                        "id": a["id"],
                        "building": a["building"],
                        "deviation": a["deviation"],
                        "excess": a["excess"],
                        "severity": a["severity"],
                        "night": a["night"],
                    }
                    for a in top_alerts
                ],
            }
            result = ai_service.generate_executive_summary(context)
            if result.get("provider") == "cloudflare-workers-ai":
                conn.execute(
                    """
                    INSERT INTO ai_explanations (cache_key, kind, model, provider, response_json, latency_ms, created_at)
                    VALUES (?, 'summary', ?, ?, ?, ?, ?)
                    ON CONFLICT(cache_key) DO UPDATE SET
                        model = excluded.model,
                        provider = excluded.provider,
                        response_json = excluded.response_json,
                        latency_ms = excluded.latency_ms,
                        created_at = excluded.created_at
                    """,
                    (
                        cache_key,
                        result["model"],
                        result["provider"],
                        json.dumps(result),
                        int(result.get("latencyMs", 0)),
                        now_ms(),
                    ),
                )
                conn.commit()
        return jsonify(result)

    @flask_app.post("/api/ai/chat")
    def ai_chat():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return api_error("Send a JSON object with a message field.")
        message = str(payload.get("message") or "").strip()
        if not message:
            return api_error("Please enter a question.")
        if len(message) > ai_service.MAX_QUESTION_CHARS:
            return api_error(f"Message must be {ai_service.MAX_QUESTION_CHARS} characters or fewer.")
        history = payload.get("history") if isinstance(payload.get("history"), list) else []
        building = str(payload.get("building") or "all")
        range_key = str(payload.get("range") or "all")
        if range_key not in analytics.RANGE_MS:
            range_key = "all"

        with get_conn() as conn:
            dataset, readings, alerts, latest = load_stored_context(conn)
            if not dataset:
                return api_error("No dataset loaded yet. Upload a CSV on Data Management first.", 404)
            settings = db.get_planning_settings(conn)
            inspections = [
                db.row_to_inspection(row)
                for row in conn.execute("SELECT * FROM inspections ORDER BY updated_at DESC, id DESC")
            ]

        from_ms = analytics.range_start_ms(range_key, latest)
        scoped_rows = analytics.filter_rows(readings, building, from_ms)
        scoped_alerts = analytics.filter_rows(alerts, building, from_ms)
        all_rows = readings
        scope_kpis = analytics.compute_kpis(scoped_rows, scoped_alerts)
        scope_total = float(scope_kpis["total"]) or 0.0

        # Campus-wide per-building breakdown so comparison questions always work accurately.
        b_totals: dict[str, float] = {}
        b_alerts: dict[str, int] = {}
        for r in all_rows:
            b_totals[r["building"]] = b_totals.get(r["building"], 0.0) + float(r["kwh"])
        for a in alerts:
            b_alerts[a["building"]] = b_alerts.get(a["building"], 0) + 1
        campus_total = sum(b_totals.values()) or 1.0
        benchmarks = {
            item["building"]: item
            for item in analytics.benchmark_buildings(all_rows, settings["areas"])
        }
        buildings_summary = [
            {
                "name": name,
                "kwh": analytics.round_to(kwh, 1),
                "sharePct": analytics.round_to((kwh / campus_total) * 100, 1),
                "alerts": b_alerts.get(name, 0),
                "areaSqm": benchmarks.get(name, {}).get("area"),
                "intensityKwhPerSqm": benchmarks.get(name, {}).get("intensity"),
            }
            for name, kwh in sorted(b_totals.items(), key=lambda pair: pair[1], reverse=True)
        ]

        profile = analytics.hourly_profile(scoped_rows)
        peak_hours = [
            {"label": h["label"], "avg": h["avg"]}
            for h in sorted(profile, key=lambda item: item["avg"], reverse=True)[:3]
            if h["avg"] > 0
        ]

        days = analytics.totals_by(scoped_rows, "daily")
        wd = [d["actual"] for d in days if not analytics.is_weekend(d["t"])]
        we = [d["actual"] for d in days if analytics.is_weekend(d["t"])]
        wd_avg = analytics.round_to(sum(wd) / len(wd), 1) if wd else None
        we_avg = analytics.round_to(sum(we) / len(we), 1) if we else None

        points = analytics.forecast_demand(scoped_rows, 168)
        daily_fc = analytics.daily_forecast(points)
        week_fc = analytics.round_to(sum(p["kwh"] for p in daily_fc), 1)
        month_kwh = (
            analytics.round_to((sum(p["kwh"] for p in daily_fc) / len(daily_fc)) * 30, 1)
            if daily_fc
            else 0.0
        )
        bill = analytics.project_bill(month_kwh, settings["tariff"], settings["fixedCharge"])
        carbon = analytics.carbon_impact(scope_total, settings["carbonFactor"])

        sev_map = {item["severity"]: item["count"] for item in analytics.severity_counts(scoped_alerts)}
        top_alerts = [
            {
                "id": a["id"],
                "building": a["building"],
                "timestamp": analytics.fmt_timestamp(a["t"]),
                "actual": a["actual"],
                "expected": a["expected"],
                "deviation": a["deviation"],
                "excess": a["excess"],
                "severity": a["severity"],
                "status": a["status"],
                "night": a["night"],
            }
            for a in sorted(scoped_alerts, key=lambda item: item["deviation"], reverse=True)[:8]
        ]

        # Targeted lookup: specific alert ID (e.g. "WW-004")
        matched_alert = None
        alert_match = re.search(r"\b(WW-\d{3,})\b", message, re.IGNORECASE)
        if alert_match:
            target_id = alert_match.group(1).upper()
            found = next((a for a in alerts if a["id"].upper() == target_id), None)
            if found:
                matched_alert = {
                    "id": found["id"],
                    "building": found["building"],
                    "timestamp": analytics.fmt_timestamp(found["t"]),
                    "actual": found["actual"],
                    "expected": found["expected"],
                    "deviation": found["deviation"],
                    "excess": found["excess"],
                    "severity": found["severity"],
                    "status": found["status"],
                    "occupancy": found["occupancy"],
                    "method": found["method"],
                    "explanation": found["explanation"],
                }

        # Targeted lookup: specific date (YYYY-MM-DD)
        matched_date = None
        date_match = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", message)
        if date_match:
            target_date = date_match.group(1)
            day_rows = [
                r for r in all_rows if analytics.dt_from_ms(r["t"]).strftime("%Y-%m-%d") == target_date
            ]
            day_alerts = [
                a for a in alerts if analytics.dt_from_ms(a["t"]).strftime("%Y-%m-%d") == target_date
            ]
            if day_rows:
                peak_row = max(day_rows, key=lambda r: r["kwh"])
                matched_date = {
                    "date": target_date,
                    "readingsCount": len(day_rows),
                    "totalKwh": analytics.round_to(sum(r["kwh"] for r in day_rows), 1),
                    "peakKwh": peak_row["kwh"],
                    "peakTime": analytics.fmt_timestamp(peak_row["t"]),
                    "peakBuilding": peak_row["building"],
                    "alertCount": len(day_alerts),
                }

        earliest = min((r["t"] for r in all_rows), default=0)
        ds_summary = dataset["summary"]
        temps = [float(r["temperature"]) for r in scoped_rows if r["temperature"] is not None]
        occs = [float(r["occupancy"]) for r in scoped_rows if r["occupancy"] is not None]
        active_inspections = [i for i in inspections if i["status"] in ("Open", "In Progress")]

        fact_sheet: dict[str, Any] = {
            "scopeLabel": f"{'All buildings' if building == 'all' else building} · {analytics.RANGE_LABEL.get(range_key, 'All data')}",
            "dataset": {
                "fileName": ds_summary["fileName"],
                "dateRange": f"{analytics.fmt_timestamp(earliest)} to {analytics.fmt_timestamp(latest)}" if all_rows else "empty",
                "valid": ds_summary["valid"],
                "invalid": ds_summary["invalid"],
                "duplicates": ds_summary["duplicates"],
                "gaps": ds_summary["gaps"],
            },
            "scopeKpis": scope_kpis,
            "severityCounts": sev_map,
            "alertStatusCounts": {
                st: sum(1 for a in scoped_alerts if a["status"] == st)
                for st in analytics.ALERT_STATUSES
            },
            "buildings": buildings_summary,
            "peakHours": peak_hours,
            "weekdayAvgKwh": wd_avg,
            "weekendAvgKwh": we_avg,
            "avgTemperatureC": analytics.round_to(sum(temps) / len(temps), 1) if temps else None,
            "avgOccupancy": round(sum(occs) / len(occs)) if occs else None,
            "topAlerts": top_alerts,
            "weekForecastKwh": week_fc,
            "tariffPerKwh": settings["tariff"],
            "bill": bill,
            "carbon": {**carbon, "factor": settings["carbonFactor"]},
            "inspections": {
                "total": len(inspections),
                "open": sum(1 for i in inspections if i["status"] == "Open"),
                "inProgress": sum(1 for i in inspections if i["status"] == "In Progress"),
                "resolved": sum(1 for i in inspections if i["status"] == "Resolved"),
                "active": [
                    {
                        "id": i["id"],
                        "title": i["title"],
                        "building": i["building"],
                        "assignedTo": i["assignedTo"],
                        "dueDate": i["dueDate"],
                        "status": i["status"],
                    }
                    for i in active_inspections[:5]
                ],
            },
        }
        if matched_alert:
            fact_sheet["matchedAlert"] = matched_alert
        if matched_date:
            fact_sheet["matchedDate"] = matched_date

        result = ai_service.answer_data_question(message, history, fact_sheet)
        return jsonify({**result, "scope": fact_sheet["scopeLabel"]})

    @flask_app.get("/api/evaluation")
    def evaluation():
        return jsonify(analytics.run_evaluation())

    @flask_app.post("/api/impact")
    def impact():
        payload = request.get_json(silent=True) or {}
        actual = analytics.as_number(str(payload.get("actual", 0))) or 0.0
        expected = analytics.as_number(str(payload.get("expected", 0))) or 0.0
        tariff = analytics.as_number(str(payload.get("tariff", 0))) or 0.0
        return jsonify(analytics.calculate_impact(actual, expected, tariff))

    return flask_app


app = create_app()


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.getenv("PORT", "5000")), debug=True)
