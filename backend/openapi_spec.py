"""Full OpenAPI 3.0.3 specification for the WattWatch Flask API v2.

Every path, parameter, request body, status code, and response schema mirrors
the live handlers in ``backend/app.py``, ``backend/analytics.py``, and
``backend/db.py``.
"""

from __future__ import annotations

from typing import Any

SAMPLE_CSV_EXAMPLE = (
    "timestamp,kwh,building,occupancy,temperature\n"
    "2026-12-01 00:00,30.2,Academic Block,10,23.5\n"
    "2026-12-01 01:00,29.8,Academic Block,8,23.2\n"
    "2026-12-01 02:00,30.5,Academic Block,8,22.9\n"
    "2026-12-01 03:00,30.0,Academic Block,7,22.8\n"
    "2026-12-01 04:00,72.4,Academic Block,7,22.7"
)


def _json_response(description: str, schema_ref: str) -> dict[str, Any]:
    return {
        "description": description,
        "content": {"application/json": {"schema": {"$ref": schema_ref}}},
    }


def _err(description: str) -> dict[str, Any]:
    return _json_response(description, "#/components/schemas/ErrorResponse")


def _query_building() -> dict[str, Any]:
    return {
        "name": "building",
        "in": "query",
        "description": "Building name or 'all' for the whole campus.",
        "schema": {"type": "string", "default": "all"},
    }


def _query_range(default: str = "7d") -> dict[str, Any]:
    return {
        "name": "range",
        "in": "query",
        "description": "Time window measured back from the latest reading in the dataset.",
        "schema": {"type": "string", "enum": ["24h", "7d", "30d", "all"], "default": default},
    }


OPENAPI_SPEC: dict[str, Any] = {
    "openapi": "3.0.3",
    "info": {
        "title": "WattWatch Flask API",
        "version": "2.0.0",
        "description": (
            "Persistent SQLite-backed and stateless CSV building energy analytics API "
            "aligned with the WattWatch frontend data model (`src/lib/wattwatch/types.ts`).\n\n"
            "**Quick start with live data:** expand `POST /api/datasets/import`, run the "
            "example payload (or upload `public/wattwatch-mock-energy-data.csv`), then query "
            "`GET /api/overview`, `GET /api/alerts`, `GET /api/analytics`, `GET /api/forecast`, "
            "and `GET /api/recommendations`."
        ),
    },
    "servers": [{"url": "http://127.0.0.1:5000", "description": "Local Flask dev server"}],
    "tags": [
        {"name": "System", "description": "Service health and readiness."},
        {"name": "Auth", "description": "Session-based user registration, login, logout, and profile."},
        {"name": "Datasets", "description": "CSV validation, import, history, clear, sample download, and demo reset."},
        {"name": "Buildings", "description": "Metered buildings and floor area values."},
        {"name": "Planning", "description": "Tariff/carbon settings, demand forecasting, bills, and benchmarking."},
        {"name": "Analysis", "description": "Stateless CSV analysis and stored dataset re-analysis."},
        {"name": "Analytics", "description": "Overview KPIs, time-series readings, trends, and calculated insights."},
        {"name": "Alerts", "description": "Anomaly alerts, detail windows, status updates, exports, and urgent notifications."},
        {"name": "Recommendations", "description": "Rule-based investigation recommendations and statuses."},
        {"name": "Inspections", "description": "On-site inspection CRUD with exports and automatic alert status sync."},
        {"name": "Activity", "description": "Workspace audit/activity log."},
        {"name": "AI", "description": "Cloudflare Workers AI alert explanations and executive summaries (with DB caching and rule-based fallback)."},
        {"name": "Utilities", "description": "Standalone evaluation and impact calculators."},
    ],
    "paths": {
        "/api/health": {
            "get": {
                "tags": ["System"],
                "operationId": "getHealth",
                "summary": "Health, storage backend, and ML availability check",
                "responses": {
                    "200": _json_response("Service is healthy.", "#/components/schemas/HealthResponse")
                },
            }
        },
        "/api/ml/status": {
            "get": {
                "tags": ["Analysis"],
                "operationId": "getMlStatus",
                "summary": "Report local scikit-learn ML availability and loaded model definitions",
                "responses": {
                    "200": _json_response("ML engine metadata.", "#/components/schemas/MlStatusResponse")
                },
            }
        },
        "/api/datasets/current": {
            "get": {
                "tags": ["Datasets"],
                "operationId": "getCurrentDataset",
                "summary": "Get active dataset summary and metadata",
                "responses": {
                    "200": _json_response(
                        "Current dataset metadata (or empty shape when no dataset is imported).",
                        "#/components/schemas/CurrentDatasetResponse",
                    )
                },
            },
            "delete": {
                "tags": ["Datasets"],
                "operationId": "deleteCurrentDataset",
                "summary": "Clear active dataset (and optionally inspections)",
                "parameters": [
                    {
                        "name": "clearInspections",
                        "in": "query",
                        "schema": {"type": "boolean", "default": False},
                    }
                ],
                "responses": {
                    "200": _json_response("Dataset cleared.", "#/components/schemas/DeleteDatasetResponse")
                },
            },
        },
        "/api/datasets/history": {
            "get": {
                "tags": ["Datasets"],
                "operationId": "getDatasetHistory",
                "summary": "Audit trail of previous dataset imports",
                "parameters": [
                    {"name": "limit", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 100, "default": 25}}
                ],
                "responses": {
                    "200": _json_response("Import history.", "#/components/schemas/DatasetHistoryResponse")
                },
            }
        },
        "/api/demo/reset": {
            "post": {
                "tags": ["Datasets"],
                "operationId": "resetDemo",
                "summary": "One-click seed/reset of the 30-day synthetic campus dataset and sample inspections",
                "responses": {
                    "200": _json_response("Demo dataset restored.", "#/components/schemas/DemoResetResponse")
                },
            }
        },
        "/api/auth/register": {
            "post": {
                "tags": ["Auth"],
                "operationId": "registerUser",
                "summary": "Register a new user account and open a session",
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/RegisterRequest"},
                            "example": {"email": "ops@campus.edu", "password": "change-me-123", "name": "Ops Lead"},
                        }
                    },
                },
                "responses": {
                    "201": _json_response("User registered.", "#/components/schemas/AuthResponse"),
                    "400": _err("Validation error."),
                    "409": _err("Email already registered."),
                },
            }
        },
        "/api/auth/login": {
            "post": {
                "tags": ["Auth"],
                "operationId": "loginUser",
                "summary": "Authenticate with email and password (demo: manager@wattwatch.local / wattwatch-demo)",
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/LoginRequest"},
                            "example": {"email": "manager@wattwatch.local", "password": "wattwatch-demo"},
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Authenticated session.", "#/components/schemas/AuthResponse"),
                    "401": _err("Invalid credentials."),
                },
            }
        },
        "/api/auth/logout": {
            "post": {
                "tags": ["Auth"],
                "operationId": "logoutUser",
                "summary": "Revoke the active Bearer token or session cookie",
                "security": [{"bearerAuth": []}],
                "responses": {
                    "200": _json_response("Logged out.", "#/components/schemas/LogoutResponse")
                },
            }
        },
        "/api/auth/me": {
            "get": {
                "tags": ["Auth"],
                "operationId": "getCurrentUser",
                "summary": "Return the currently authenticated user profile",
                "security": [{"bearerAuth": []}],
                "responses": {
                    "200": _json_response("Authenticated profile.", "#/components/schemas/MeResponse"),
                    "401": _err("Authentication required or token expired."),
                },
            }
        },
        "/api/datasets/sample.csv": {
            "get": {
                "tags": ["Datasets"],
                "operationId": "downloadSampleCsv",
                "summary": "Download sample meter-reading CSV",
                "responses": {
                    "200": {
                        "description": "UTF-8 CSV file.",
                        "content": {"text/csv": {"schema": {"type": "string"}}},
                    }
                },
            }
        },
        "/api/validate": {
            "post": {
                "tags": ["Datasets"],
                "operationId": "validateCsv",
                "summary": "Validate CSV text or uploaded multipart file without importing",
                "parameters": [
                    {
                        "name": "limit",
                        "in": "query",
                        "description": "Maximum number of row previews to return (1–5000).",
                        "schema": {"type": "integer", "minimum": 1, "maximum": 5000, "default": 500},
                    },
                    {
                        "name": "offset",
                        "in": "query",
                        "description": "Zero-based row offset for pagination.",
                        "schema": {"type": "integer", "minimum": 0, "default": 0},
                    },
                ],
                "requestBody": {"$ref": "#/components/requestBodies/CsvOrMultipart"},
                "responses": {
                    "200": _json_response("Validation result.", "#/components/schemas/ValidateResponse"),
                    "400": _err("Invalid request payload or encoding."),
                    "413": _err("CSV payload exceeds the 5 MB prototype limit."),
                },
            }
        },
        "/api/datasets/import": {
            "post": {
                "tags": ["Datasets"],
                "operationId": "importDataset",
                "summary": "Validate CSV, persist readings to SQLite, run analysis and save alerts",
                "requestBody": {"$ref": "#/components/requestBodies/CsvOrMultipart"},
                "responses": {
                    "201": _json_response("Dataset imported and analysed.", "#/components/schemas/ImportDatasetResponse"),
                    "400": _err("Invalid request payload or encoding."),
                    "413": _err("CSV payload exceeds the 5 MB prototype limit."),
                    "422": _json_response(
                        "CSV validation failed with no valid readings.",
                        "#/components/schemas/ValidationErrorResponse",
                    ),
                },
            }
        },
        "/api/buildings": {
            "get": {
                "tags": ["Buildings"],
                "operationId": "listBuildings",
                "summary": "List buildings with floor area and reading counts",
                "responses": {
                    "200": _json_response("Buildings list.", "#/components/schemas/BuildingsResponse")
                },
            }
        },
        "/api/buildings/{name}": {
            "patch": {
                "tags": ["Buildings"],
                "operationId": "updateBuildingArea",
                "summary": "Update a building's usable floor area (m²)",
                "parameters": [
                    {
                        "name": "name",
                        "in": "path",
                        "required": True,
                        "description": "Building name (URL-encoded if it contains spaces).",
                        "schema": {"type": "string"},
                        "example": "Academic Block",
                    }
                ],
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/BuildingUpdateRequest"},
                            "example": {"area": 2500},
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Updated building.", "#/components/schemas/BuildingUpdateResponse"),
                    "400": _err("Missing or invalid floor area."),
                },
            }
        },
        "/api/settings/planning": {
            "get": {
                "tags": ["Planning"],
                "operationId": "getPlanningSettings",
                "summary": "Get tariff, fixed charge, carbon factor and building floor areas",
                "responses": {
                    "200": _json_response("Saved planning settings.", "#/components/schemas/PlanningSettings")
                },
            },
            "patch": {
                "tags": ["Planning"],
                "operationId": "updatePlanningSettings",
                "summary": "Update tariff, fixed charge, carbon factor and/or building areas",
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/PlanningSettingsPatch"},
                            "example": {
                                "tariff": 8.5,
                                "fixedCharge": 250,
                                "carbonFactor": 0.71,
                                "areas": {"Academic Block": 2500},
                            },
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Updated planning settings.", "#/components/schemas/PlanningSettings"),
                    "400": _err("Invalid numeric value."),
                },
            },
        },
        "/api/analyze": {
            "post": {
                "tags": ["Analysis"],
                "operationId": "analyzeCsvStateless",
                "summary": "Stateless: validate and analyse CSV without modifying SQLite",
                "requestBody": {"$ref": "#/components/requestBodies/CsvJson"},
                "responses": {
                    "200": _json_response("Analysis results.", "#/components/schemas/AnalyzeResponse"),
                    "400": _err("Invalid request payload."),
                    "413": _err("CSV payload exceeds the 5 MB prototype limit."),
                    "422": _json_response(
                        "CSV validation failed.",
                        "#/components/schemas/ValidationErrorResponse",
                    ),
                },
            }
        },
        "/api/analysis/run": {
            "post": {
                "tags": ["Analysis"],
                "operationId": "runStoredAnalysis",
                "summary": "Re-run anomaly detection on the stored dataset (rule-based or Isolation Forest ML)",
                "parameters": [
                    {
                        "name": "method",
                        "in": "query",
                        "schema": {"type": "string", "enum": ["rule", "isolation_forest"], "default": "rule"},
                    },
                    {
                        "name": "contamination",
                        "in": "query",
                        "description": "Expected outlier fraction for Isolation Forest (0.01–0.25).",
                        "schema": {"type": "number", "minimum": 0.01, "maximum": 0.25, "default": 0.05},
                    },
                ],
                "responses": {
                    "200": _json_response("Analysis summary.", "#/components/schemas/AnalysisRunResponse"),
                    "404": _err("No dataset imported yet."),
                    "503": _err("scikit-learn is not installed."),
                },
            }
        },
        "/api/overview": {
            "get": {
                "tags": ["Analytics"],
                "operationId": "getOverview",
                "summary": "KPIs, chart series, severity counts, recent alerts and activity",
                "parameters": [_query_building(), _query_range("7d")],
                "responses": {
                    "200": _json_response("Overview payload.", "#/components/schemas/OverviewResponse")
                },
            }
        },
        "/api/readings": {
            "get": {
                "tags": ["Analytics"],
                "operationId": "getReadings",
                "summary": "Query stored analyzed readings with optional downsampling",
                "parameters": [
                    _query_building(),
                    {"name": "from", "in": "query", "description": "Start timestamp (UTC epoch ms).", "schema": {"type": "integer", "format": "int64"}},
                    {"name": "to", "in": "query", "description": "End timestamp (UTC epoch ms).", "schema": {"type": "integer", "format": "int64"}},
                    {"name": "maxPoints", "in": "query", "description": "Maximum series points (10–5000).", "schema": {"type": "integer", "minimum": 10, "maximum": 5000, "default": 900}},
                ],
                "responses": {
                    "200": _json_response("Readings and chart series.", "#/components/schemas/ReadingsResponse")
                },
            }
        },
        "/api/analytics": {
            "get": {
                "tags": ["Analytics"],
                "operationId": "getAnalytics",
                "summary": "Period totals, building comparison, hourly profile, trend and insights",
                "parameters": [
                    _query_building(),
                    _query_range("7d"),
                    {"name": "grain", "in": "query", "schema": {"type": "string", "enum": ["daily", "weekly", "monthly"], "default": "daily"}},
                ],
                "responses": {
                    "200": _json_response("Analytics payload.", "#/components/schemas/AnalyticsResponse")
                },
            }
        },
        "/api/alerts": {
            "get": {
                "tags": ["Alerts"],
                "operationId": "listAlerts",
                "summary": "List persisted alerts filtered by building, range, severity and status",
                "parameters": [
                    _query_building(),
                    _query_range("all"),
                    {"name": "severity", "in": "query", "schema": {"type": "string", "enum": ["Critical", "High", "Medium", "Low"]}},
                    {"name": "status", "in": "query", "schema": {"type": "string", "enum": ["Open", "Investigating", "Resolved"]}},
                ],
                "responses": {
                    "200": _json_response("Filtered alerts.", "#/components/schemas/AlertsResponse")
                },
            }
        },
        "/api/alerts/{alert_id}": {
            "get": {
                "tags": ["Alerts"],
                "operationId": "getAlertDetail",
                "summary": "Alert details with ±24h readings and linked inspections",
                "parameters": [
                    {"name": "alert_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "WW-001"}
                ],
                "responses": {
                    "200": _json_response("Alert detail payload.", "#/components/schemas/AlertDetailResponse"),
                    "404": _err("Alert not found."),
                },
            },
            "patch": {
                "tags": ["Alerts"],
                "operationId": "updateAlertStatus",
                "summary": "Update alert status and record activity log entry",
                "parameters": [
                    {"name": "alert_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "WW-001"}
                ],
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/AlertPatchRequest"},
                            "example": {"status": "Investigating"},
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Updated alert.", "#/components/schemas/Alert"),
                    "400": _err("Invalid status."),
                    "404": _err("Alert not found."),
                },
            },
        },
        "/api/notifications": {
            "get": {
                "tags": ["Alerts"],
                "operationId": "getNotifications",
                "summary": "Open Critical and High alerts for the top-bar bell",
                "responses": {
                    "200": _json_response("Notification summary.", "#/components/schemas/NotificationsResponse")
                },
            }
        },
        "/api/recommendations": {
            "get": {
                "tags": ["Recommendations"],
                "operationId": "listRecommendations",
                "summary": "Rule-based recommendations merged with persisted statuses",
                "parameters": [_query_building(), _query_range("all")],
                "responses": {
                    "200": _json_response("Recommendations list.", "#/components/schemas/RecommendationsResponse")
                },
            }
        },
        "/api/recommendations/{rec_id}": {
            "patch": {
                "tags": ["Recommendations"],
                "operationId": "updateRecommendationStatus",
                "summary": "Update recommendation status",
                "parameters": [
                    {"name": "rec_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "REC-001"}
                ],
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/RecommendationPatchRequest"},
                            "example": {"status": "In Review"},
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Updated recommendation status.", "#/components/schemas/RecommendationPatchResponse"),
                    "400": _err("Invalid status."),
                    "404": _err("No active dataset."),
                },
            }
        },
        "/api/inspections": {
            "get": {
                "tags": ["Inspections"],
                "operationId": "listInspections",
                "summary": "List inspections sorted by most recently updated",
                "responses": {
                    "200": _json_response("Inspections list.", "#/components/schemas/InspectionsResponse")
                },
            },
            "post": {
                "tags": ["Inspections"],
                "operationId": "createInspection",
                "summary": "Create inspection and move open linked alert to Investigating",
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/InspectionCreateRequest"},
                            "example": {
                                "alertId": "WW-001",
                                "building": "Academic Block",
                                "title": "Night-time HVAC load check",
                                "assignedTo": "Electrical Maintenance Team",
                                "priority": "High",
                                "dueDate": "2026-12-30",
                                "notes": "Check plant room schedules after closing time.",
                            },
                        }
                    },
                },
                "responses": {
                    "201": _json_response("Created inspection.", "#/components/schemas/Inspection"),
                    "400": _err("Missing required fields or invalid priority/status."),
                },
            },
        },
        "/api/alerts/export.csv": {
            "get": {
                "tags": ["Alerts"],
                "operationId": "exportAlertsCsv",
                "summary": "Download filtered alerts as CSV",
                "parameters": [
                    _query_building(),
                    _query_range("all"),
                    {"name": "severity", "in": "query", "schema": {"type": "string", "enum": ["Critical", "High", "Medium", "Low"]}},
                    {"name": "status", "in": "query", "schema": {"type": "string", "enum": ["Open", "Investigating", "Resolved"]}},
                ],
                "responses": {
                    "200": {"description": "UTF-8 CSV file.", "content": {"text/csv": {"schema": {"type": "string"}}}}
                },
            }
        },
        "/api/inspections/export.csv": {
            "get": {
                "tags": ["Inspections"],
                "operationId": "exportInspectionsCsv",
                "summary": "Download all inspections as CSV",
                "responses": {
                    "200": {"description": "UTF-8 CSV file.", "content": {"text/csv": {"schema": {"type": "string"}}}}
                },
            }
        },
        "/api/inspections/{inspection_id}": {
            "get": {
                "tags": ["Inspections"],
                "operationId": "getInspection",
                "summary": "Fetch a single inspection by ID",
                "parameters": [
                    {"name": "inspection_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "INS-001"}
                ],
                "responses": {
                    "200": _json_response("Inspection record.", "#/components/schemas/Inspection"),
                    "404": _err("Inspection not found."),
                },
            },
            "patch": {
                "tags": ["Inspections"],
                "operationId": "updateInspection",
                "summary": "Update inspection fields/status and sync linked alert",
                "parameters": [
                    {"name": "inspection_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "INS-001"}
                ],
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/InspectionPatchRequest"},
                            "example": {
                                "status": "Resolved",
                                "findings": "Corridor lighting timer corrected.",
                            },
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Updated inspection.", "#/components/schemas/Inspection"),
                    "400": _err("Invalid payload, priority, or status."),
                    "404": _err("Inspection not found."),
                },
            },
            "delete": {
                "tags": ["Inspections"],
                "operationId": "deleteInspection",
                "summary": "Delete inspection and revert linked alert to Open if unlinked",
                "parameters": [
                    {"name": "inspection_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "INS-001"}
                ],
                "responses": {
                    "200": _json_response("Deletion confirmation.", "#/components/schemas/InspectionDeleteResponse"),
                    "404": _err("Inspection not found."),
                },
            },
        },
        "/api/planning": {
            "post": {
                "tags": ["Planning"],
                "operationId": "planningStateless",
                "summary": "Stateless: forecast, bill, carbon and benchmarking from CSV payload",
                "requestBody": {"$ref": "#/components/requestBodies/CsvJson"},
                "responses": {
                    "200": _json_response("Planning calculations.", "#/components/schemas/PlanningResponse"),
                    "400": _err("Invalid request payload."),
                    "413": _err("CSV payload exceeds the 5 MB prototype limit."),
                    "422": _json_response(
                        "CSV validation failed.",
                        "#/components/schemas/ValidationErrorResponse",
                    ),
                },
            }
        },
        "/api/forecast": {
            "get": {
                "tags": ["Planning"],
                "operationId": "getForecast",
                "summary": "Demand forecast (profile or HistGradientBoosting ML) and projected 30-day bill",
                "parameters": [
                    _query_building(),
                    _query_range("all"),
                    {"name": "model", "in": "query", "schema": {"type": "string", "enum": ["profile", "ml"], "default": "profile"}},
                    {"name": "horizonHours", "in": "query", "description": "Forecast horizon in hours (1–744).", "schema": {"type": "integer", "minimum": 1, "maximum": 744, "default": 168}},
                ],
                "responses": {
                    "200": _json_response("Forecast and bill projection.", "#/components/schemas/ForecastResponse"),
                    "503": _err("scikit-learn is not installed."),
                },
            }
        },
        "/api/sustainability": {
            "get": {
                "tags": ["Planning"],
                "operationId": "getSustainability",
                "summary": "Carbon emissions and floor-area benchmarking from stored data",
                "parameters": [_query_building(), _query_range("all")],
                "responses": {
                    "200": _json_response("Carbon and benchmark report.", "#/components/schemas/SustainabilityResponse")
                },
            }
        },
        "/api/activity": {
            "get": {
                "tags": ["Activity"],
                "operationId": "getActivity",
                "summary": "Recent workspace activity log entries",
                "parameters": [
                    {"name": "limit", "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20}}
                ],
                "responses": {
                    "200": _json_response("Activity items.", "#/components/schemas/ActivityResponse")
                },
            }
        },
        "/api/ai/status": {
            "get": {
                "tags": ["AI"],
                "operationId": "getAiStatus",
                "summary": "Check Cloudflare Workers AI configuration status (never returns secret keys)",
                "responses": {
                    "200": _json_response("AI status.", "#/components/schemas/AiStatusResponse")
                },
            }
        },
        "/api/ai/explain-alert/{alert_id}": {
            "post": {
                "tags": ["AI"],
                "operationId": "explainAlertWithAi",
                "summary": "Generate (or return cached) AI explanation and checklist for an alert",
                "parameters": [
                    {"name": "alert_id", "in": "path", "required": True, "schema": {"type": "string"}, "example": "WW-001"},
                    {"name": "refresh", "in": "query", "schema": {"type": "boolean", "default": False}},
                ],
                "responses": {
                    "200": _json_response("Structured AI explanation.", "#/components/schemas/AiAlertExplanation"),
                    "404": _err("Alert or dataset not found."),
                },
            }
        },
        "/api/ai/summary": {
            "get": {
                "tags": ["AI"],
                "operationId": "getAiExecutiveSummary",
                "summary": "Generate (or return cached) AI executive energy summary for the selected scope",
                "parameters": [
                    _query_building(),
                    _query_range("7d"),
                    {"name": "refresh", "in": "query", "schema": {"type": "boolean", "default": False}},
                ],
                "responses": {
                    "200": _json_response("Structured AI executive summary.", "#/components/schemas/AiSummaryResponse"),
                    "404": _err("No active dataset."),
                },
            }
        },
        "/api/ai/chat": {
            "post": {
                "tags": ["AI"],
                "operationId": "chatWithData",
                "summary": "Ask natural-language questions grounded in the active CSV/Supabase dataset fact sheet",
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/AiChatRequest"},
                            "example": {
                                "message": "Which building used the most energy?",
                                "building": "all",
                                "range": "all",
                                "history": [],
                            },
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Grounded chatbot reply.", "#/components/schemas/AiChatResponse"),
                    "400": _err("Missing or too-long message."),
                    "404": _err("No active dataset loaded."),
                },
            }
        },
        "/api/evaluation": {
            "get": {
                "tags": ["Utilities"],
                "operationId": "getEvaluation",
                "summary": "Compare global statistical threshold vs WattWatch detector on synthetic labelled data",
                "responses": {
                    "200": _json_response("Confusion matrix and metrics.", "#/components/schemas/EvaluationResponse")
                },
            }
        },
        "/api/impact": {
            "post": {
                "tags": ["Utilities"],
                "operationId": "calculateImpact",
                "summary": "Calculate excess kWh and cost estimate",
                "requestBody": {
                    "required": True,
                    "content": {
                        "application/json": {
                            "schema": {"$ref": "#/components/schemas/ImpactRequest"},
                            "example": {"actual": 150, "expected": 100, "tariff": 8},
                        }
                    },
                },
                "responses": {
                    "200": _json_response("Impact calculation.", "#/components/schemas/ImpactResponse")
                },
            }
        },
    },
    "components": {
        "securitySchemes": {
            "bearerAuth": {
                "type": "http",
                "scheme": "bearer",
                "description": "Session token returned by `POST /api/auth/login` or `POST /api/auth/register`.",
            }
        },
        "requestBodies": {
            "CsvJson": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": {"$ref": "#/components/schemas/CsvRequest"},
                        "example": {
                            "csv": SAMPLE_CSV_EXAMPLE,
                            "fileName": "wattwatch-sample.csv",
                            "tariff": 8,
                            "fixedCharge": 0,
                            "carbonFactor": 0.71,
                            "areas": {"Academic Block": 2500},
                        },
                    }
                },
            },
            "CsvOrMultipart": {
                "required": True,
                "content": {
                    "application/json": {
                        "schema": {"$ref": "#/components/schemas/CsvRequest"},
                        "example": {
                            "csv": SAMPLE_CSV_EXAMPLE,
                            "fileName": "wattwatch-sample.csv",
                            "source": "upload",
                        },
                    },
                    "multipart/form-data": {
                        "schema": {
                            "type": "object",
                            "required": ["file"],
                            "properties": {
                                "file": {"type": "string", "format": "binary", "description": "UTF-8 CSV file (max 5 MB)."}
                            },
                        }
                    },
                },
            },
        },
        "schemas": {
            "ErrorResponse": {
                "type": "object",
                "required": ["error"],
                "properties": {"error": {"type": "string"}},
            },
            "Severity": {"type": "string", "enum": ["Critical", "High", "Medium", "Low"]},
            "ReadingClass": {"type": "string", "enum": ["Critical", "High", "Medium", "Low", "Normal", "Insufficient"]},
            "AlertStatus": {"type": "string", "enum": ["Open", "Investigating", "Resolved"]},
            "InspectionStatus": {"type": "string", "enum": ["Open", "In Progress", "Resolved", "Not an Issue"]},
            "RecStatus": {"type": "string", "enum": ["Open", "In Review", "Completed", "Dismissed"]},
            "BaselineMethod": {"type": "string", "enum": ["comparable", "sequential", "isolation_forest"]},
            "HealthResponse": {
                "type": "object",
                "properties": {
                    "status": {"type": "string", "example": "ok"},
                    "service": {"type": "string", "example": "wattwatch-flask-api"},
                    "version": {"type": "string", "example": "2.0.0"},
                    "storage": {"type": "string", "example": "postgres"},
                    "hasDataset": {"type": "boolean"},
                    "mlAvailable": {"type": "boolean"},
                    "aiConfigured": {"type": "boolean"},
                },
            },
            "AiStatusResponse": {
                "type": "object",
                "properties": {
                    "configured": {"type": "boolean"},
                    "provider": {"type": "string"},
                    "workerHost": {"type": "string", "nullable": True},
                    "model": {"type": "string"},
                },
            },
            "AiAlertExplanation": {
                "type": "object",
                "properties": {
                    "summary": {"type": "string"},
                    "likelyCauses": {"type": "array", "items": {"type": "string"}},
                    "checks": {"type": "array", "items": {"type": "string"}},
                    "priorityNote": {"type": "string"},
                    "provider": {"type": "string"},
                    "model": {"type": "string"},
                    "cached": {"type": "boolean"},
                    "latencyMs": {"type": "integer"},
                    "fallbackReason": {"type": "string"},
                },
            },
            "AiSummaryResponse": {
                "type": "object",
                "properties": {
                    "headline": {"type": "string"},
                    "summary": {"type": "string"},
                    "topDrivers": {"type": "array", "items": {"type": "string"}},
                    "nextActions": {"type": "array", "items": {"type": "string"}},
                    "provider": {"type": "string"},
                    "model": {"type": "string"},
                    "cached": {"type": "boolean"},
                    "latencyMs": {"type": "integer"},
                    "fallbackReason": {"type": "string"},
                },
            },
            "MlStatusResponse": {
                "type": "object",
                "properties": {
                    "available": {"type": "boolean"},
                    "sklearnVersion": {"type": "string", "nullable": True},
                    "numpyVersion": {"type": "string", "nullable": True},
                    "models": {"type": "array", "items": {"type": "object"}},
                },
            },
            "CsvRequest": {
                "type": "object",
                "required": ["csv"],
                "properties": {
                    "csv": {"type": "string", "description": "CSV text containing at least `timestamp` and `kwh` columns."},
                    "fileName": {"type": "string", "default": "meter-readings.csv"},
                    "source": {"type": "string", "enum": ["demo", "upload"], "default": "upload"},
                    "resetInspections": {"type": "boolean", "default": False, "description": "Clear existing inspections and activity when replacing the dataset."},
                    "building": {"type": "string", "default": "all"},
                    "horizonHours": {"type": "integer", "minimum": 1, "maximum": 744, "default": 168},
                    "tariff": {"type": "number", "minimum": 0, "default": 8},
                    "fixedCharge": {"type": "number", "minimum": 0, "default": 0},
                    "carbonFactor": {"type": "number", "minimum": 0, "default": 0.71},
                    "areas": {"type": "object", "additionalProperties": {"type": "number"}},
                },
            },
            "ValidationSummary": {
                "type": "object",
                "properties": {
                    "fileName": {"type": "string"},
                    "total": {"type": "integer"},
                    "valid": {"type": "integer"},
                    "invalid": {"type": "integer"},
                    "duplicates": {"type": "integer"},
                    "missingValues": {"type": "integer"},
                    "gaps": {"type": "integer"},
                },
            },
            "ValidationErrorResponse": {
                "type": "object",
                "properties": {
                    "validation": {"$ref": "#/components/schemas/ValidationSummary"},
                    "error": {"type": "string"},
                },
            },
            "ValidationRow": {
                "type": "object",
                "properties": {
                    "line": {"type": "integer"},
                    "timestamp": {"type": "string"},
                    "kwh": {"type": "string"},
                    "building": {"type": "string"},
                    "kind": {"type": "string", "enum": ["valid", "invalid", "duplicate"]},
                    "issues": {"type": "array", "items": {"type": "string"}},
                },
            },
            "ValidateResponse": {
                "type": "object",
                "properties": {
                    "fileError": {"type": "string", "nullable": True},
                    "headers": {"type": "array", "items": {"type": "string"}},
                    "buildings": {"type": "array", "items": {"type": "string"}},
                    "summary": {"$ref": "#/components/schemas/ValidationSummary"},
                    "rows": {"type": "array", "items": {"$ref": "#/components/schemas/ValidationRow"}},
                    "totalRowsReturned": {"type": "integer"},
                    "hasMore": {"type": "boolean"},
                },
            },
            "DatasetInfo": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "source": {"type": "string", "enum": ["demo", "upload"]},
                    "importedAt": {"type": "integer", "format": "int64"},
                    "headers": {"type": "array", "items": {"type": "string"}},
                    "summary": {"$ref": "#/components/schemas/ValidationSummary"},
                },
            },
            "CurrentDatasetResponse": {
                "type": "object",
                "properties": {
                    "dataset": {"$ref": "#/components/schemas/DatasetInfo", "nullable": True},
                    "id": {"type": "integer"},
                    "source": {"type": "string"},
                    "importedAt": {"type": "integer", "format": "int64"},
                    "headers": {"type": "array", "items": {"type": "string"}},
                    "summary": {"$ref": "#/components/schemas/ValidationSummary"},
                    "buildings": {"type": "array", "items": {"type": "string"}},
                    "latest": {"type": "integer", "format": "int64", "nullable": True},
                    "alertCount": {"type": "integer"},
                },
            },
            "ImportDatasetResponse": {
                "type": "object",
                "properties": {
                    "dataset": {"$ref": "#/components/schemas/DatasetInfo"},
                    "validation": {"$ref": "#/components/schemas/ValidationSummary"},
                    "buildings": {"type": "array", "items": {"type": "string"}},
                    "latest": {"type": "integer", "format": "int64"},
                    "analysis": {"$ref": "#/components/schemas/AnalysisSummary"},
                },
            },
            "BuildingItem": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "area": {"type": "number", "nullable": True},
                    "readingCount": {"type": "integer"},
                },
            },
            "BuildingsResponse": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {"$ref": "#/components/schemas/BuildingItem"}}},
            },
            "BuildingUpdateRequest": {
                "type": "object",
                "required": ["area"],
                "properties": {"area": {"type": "number", "nullable": True, "minimum": 0}},
            },
            "BuildingUpdateResponse": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "area": {"type": "number", "nullable": True},
                },
            },
            "PlanningSettings": {
                "type": "object",
                "properties": {
                    "tariff": {"type": "number"},
                    "fixedCharge": {"type": "number"},
                    "carbonFactor": {"type": "number"},
                    "areas": {"type": "object", "additionalProperties": {"type": "number"}},
                },
            },
            "PlanningSettingsPatch": {
                "type": "object",
                "properties": {
                    "tariff": {"type": "number", "minimum": 0},
                    "fixedCharge": {"type": "number", "minimum": 0},
                    "carbonFactor": {"type": "number", "minimum": 0},
                    "areas": {"type": "object", "additionalProperties": {"type": "number", "nullable": True}},
                },
            },
            "AnalyzedReading": {
                "type": "object",
                "properties": {
                    "t": {"type": "integer", "format": "int64"},
                    "timestamp": {"type": "string"},
                    "kwh": {"type": "number"},
                    "building": {"type": "string"},
                    "occupancy": {"type": "number", "nullable": True},
                    "temperature": {"type": "number", "nullable": True},
                    "expected": {"type": "number", "nullable": True},
                    "deviation": {"type": "number", "nullable": True},
                    "excess": {"type": "number"},
                    "severity": {"$ref": "#/components/schemas/ReadingClass"},
                    "basis": {"type": "array", "items": {"type": "number"}},
                    "method": {"$ref": "#/components/schemas/BaselineMethod"},
                },
            },
            "SeriesPoint": {
                "type": "object",
                "properties": {
                    "t": {"type": "integer", "format": "int64"},
                    "actual": {"type": "number"},
                    "expected": {"type": "number", "nullable": True},
                    "anomaly": {"type": "number", "nullable": True},
                },
            },
            "ReadingsResponse": {
                "type": "object",
                "properties": {
                    "items": {"type": "array", "items": {"$ref": "#/components/schemas/AnalyzedReading"}},
                    "series": {"type": "array", "items": {"$ref": "#/components/schemas/SeriesPoint"}},
                },
            },
            "Alert": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "example": "WW-001"},
                    "key": {"type": "string"},
                    "t": {"type": "integer", "format": "int64"},
                    "timestamp": {"type": "string"},
                    "building": {"type": "string"},
                    "actual": {"type": "number"},
                    "expected": {"type": "number"},
                    "deviation": {"type": "number"},
                    "excess": {"type": "number"},
                    "severity": {"$ref": "#/components/schemas/Severity"},
                    "status": {"$ref": "#/components/schemas/AlertStatus"},
                    "explanation": {"type": "string"},
                    "investigation": {"type": "array", "items": {"type": "string"}},
                    "occupancy": {"type": "number", "nullable": True},
                    "basisCount": {"type": "integer"},
                    "method": {"$ref": "#/components/schemas/BaselineMethod"},
                    "night": {"type": "boolean"},
                    "weekend": {"type": "boolean"},
                    "lowOccupancy": {"type": "boolean"},
                    "sudden": {"type": "boolean"},
                },
            },
            "AlertsResponse": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {"$ref": "#/components/schemas/Alert"}}},
            },
            "AlertDetailResponse": {
                "type": "object",
                "properties": {
                    "alert": {"$ref": "#/components/schemas/Alert"},
                    "windowSeries": {"type": "array", "items": {"$ref": "#/components/schemas/SeriesPoint"}},
                    "linkedInspections": {"type": "array", "items": {"$ref": "#/components/schemas/Inspection"}},
                },
            },
            "AlertPatchRequest": {
                "type": "object",
                "required": ["status"],
                "properties": {"status": {"$ref": "#/components/schemas/AlertStatus"}},
            },
            "NotificationsResponse": {
                "type": "object",
                "properties": {
                    "count": {"type": "integer"},
                    "items": {"type": "array", "items": {"$ref": "#/components/schemas/Alert"}},
                },
            },
            "SeverityCount": {
                "type": "object",
                "properties": {
                    "severity": {"$ref": "#/components/schemas/Severity"},
                    "count": {"type": "integer"},
                },
            },
            "AnalysisSummary": {
                "type": "object",
                "properties": {
                    "processed": {"type": "integer"},
                    "withBaseline": {"type": "integer"},
                    "insufficient": {"type": "integer"},
                    "alerts": {"type": "integer"},
                    "bySeverity": {
                        "type": "object",
                        "properties": {
                            "Critical": {"type": "integer"},
                            "High": {"type": "integer"},
                            "Medium": {"type": "integer"},
                            "Low": {"type": "integer"},
                        },
                    },
                    "excess": {"type": "number"},
                    "buildings": {"type": "integer"},
                    "ms": {"type": "number"},
                },
            },
            "AnalyzeResponse": {
                "type": "object",
                "properties": {
                    "validation": {"$ref": "#/components/schemas/ValidationSummary"},
                    "readings": {"type": "array", "items": {"$ref": "#/components/schemas/AnalyzedReading"}},
                    "alerts": {"type": "array", "items": {"$ref": "#/components/schemas/Alert"}},
                    "summary": {"$ref": "#/components/schemas/AnalysisSummary"},
                },
            },
            "AnalysisRunResponse": {
                "type": "object",
                "properties": {
                    "summary": {"$ref": "#/components/schemas/AnalysisSummary"},
                    "alertCount": {"type": "integer"},
                },
            },
            "Kpis": {
                "type": "object",
                "properties": {
                    "total": {"type": "number"},
                    "expected": {"type": "number"},
                    "anomalies": {"type": "integer"},
                    "excess": {"type": "number"},
                },
            },
            "PeriodBucket": {
                "type": "object",
                "properties": {
                    "t": {"type": "integer", "format": "int64"},
                    "label": {"type": "string"},
                    "actual": {"type": "number"},
                    "expected": {"type": "number"},
                },
            },
            "BuildingTotal": {
                "type": "object",
                "properties": {
                    "building": {"type": "string"},
                    "actual": {"type": "number"},
                    "expected": {"type": "number"},
                },
            },
            "HourlyProfilePoint": {
                "type": "object",
                "properties": {
                    "hour": {"type": "integer"},
                    "label": {"type": "string"},
                    "avg": {"type": "number"},
                    "peak": {"type": "boolean"},
                },
            },
            "TrendPoint": {
                "type": "object",
                "properties": {
                    "t": {"type": "integer", "format": "int64"},
                    "label": {"type": "string"},
                    "actual": {"type": "number"},
                    "average": {"type": "number", "nullable": True},
                },
            },
            "OverviewResponse": {
                "type": "object",
                "properties": {
                    "dataset": {"$ref": "#/components/schemas/DatasetInfo", "nullable": True},
                    "latest": {"type": "integer", "format": "int64"},
                    "kpis": {"$ref": "#/components/schemas/Kpis"},
                    "openAlerts": {"type": "integer"},
                    "series": {"type": "array", "items": {"$ref": "#/components/schemas/SeriesPoint"}},
                    "severityCounts": {"type": "array", "items": {"$ref": "#/components/schemas/SeverityCount"}},
                    "recentAlerts": {"type": "array", "items": {"$ref": "#/components/schemas/Alert"}},
                    "activity": {"type": "array", "items": {"$ref": "#/components/schemas/ActivityItem"}},
                },
            },
            "AnalyticsResponse": {
                "type": "object",
                "properties": {
                    "kpis": {"$ref": "#/components/schemas/Kpis"},
                    "totals": {"type": "array", "items": {"$ref": "#/components/schemas/PeriodBucket"}},
                    "series": {"type": "array", "items": {"$ref": "#/components/schemas/SeriesPoint"}},
                    "byBuilding": {"type": "array", "items": {"$ref": "#/components/schemas/BuildingTotal"}},
                    "hourlyProfile": {"type": "array", "items": {"$ref": "#/components/schemas/HourlyProfilePoint"}},
                    "trend": {"type": "array", "items": {"$ref": "#/components/schemas/TrendPoint"}},
                    "insights": {"type": "array", "items": {"type": "string"}},
                },
            },
            "Recommendation": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "example": "REC-001"},
                    "alertId": {"type": "string", "example": "WW-001"},
                    "building": {"type": "string"},
                    "priority": {"$ref": "#/components/schemas/Severity"},
                    "rule": {"type": "string", "enum": ["after-hours", "low-occupancy", "sudden", "repeated", "general"]},
                    "area": {"type": "string"},
                    "action": {"type": "string"},
                    "rationale": {"type": "string"},
                    "status": {"$ref": "#/components/schemas/RecStatus"},
                },
            },
            "RecommendationsResponse": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {"$ref": "#/components/schemas/Recommendation"}}},
            },
            "RecommendationPatchRequest": {
                "type": "object",
                "required": ["status"],
                "properties": {"status": {"$ref": "#/components/schemas/RecStatus"}},
            },
            "RecommendationPatchResponse": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "status": {"$ref": "#/components/schemas/RecStatus"},
                    "updatedAt": {"type": "integer", "format": "int64"},
                },
            },
            "Inspection": {
                "type": "object",
                "properties": {
                    "id": {"type": "string", "example": "INS-001"},
                    "alertId": {"type": "string", "nullable": True},
                    "building": {"type": "string"},
                    "title": {"type": "string"},
                    "assignedTo": {"type": "string"},
                    "priority": {"$ref": "#/components/schemas/Severity"},
                    "dueDate": {"type": "string", "example": "2026-12-30"},
                    "notes": {"type": "string"},
                    "findings": {"type": "string"},
                    "status": {"$ref": "#/components/schemas/InspectionStatus"},
                    "createdAt": {"type": "integer", "format": "int64"},
                    "updatedAt": {"type": "integer", "format": "int64"},
                },
            },
            "InspectionCreateRequest": {
                "type": "object",
                "required": ["building", "title", "assignedTo", "priority", "dueDate"],
                "properties": {
                    "alertId": {"type": "string", "nullable": True},
                    "building": {"type": "string"},
                    "title": {"type": "string"},
                    "assignedTo": {"type": "string"},
                    "priority": {"$ref": "#/components/schemas/Severity"},
                    "dueDate": {"type": "string", "format": "date"},
                    "notes": {"type": "string"},
                    "findings": {"type": "string"},
                    "status": {"$ref": "#/components/schemas/InspectionStatus"},
                },
            },
            "InspectionPatchRequest": {
                "type": "object",
                "properties": {
                    "alertId": {"type": "string", "nullable": True},
                    "building": {"type": "string"},
                    "title": {"type": "string"},
                    "assignedTo": {"type": "string"},
                    "priority": {"$ref": "#/components/schemas/Severity"},
                    "dueDate": {"type": "string", "format": "date"},
                    "notes": {"type": "string"},
                    "findings": {"type": "string"},
                    "status": {"$ref": "#/components/schemas/InspectionStatus"},
                },
            },
            "InspectionsResponse": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {"$ref": "#/components/schemas/Inspection"}}},
            },
            "InspectionDeleteResponse": {
                "type": "object",
                "properties": {"deleted": {"type": "string"}},
            },
            "ForecastPoint": {
                "type": "object",
                "properties": {
                    "t": {"type": "integer", "format": "int64"},
                    "timestamp": {"type": "string"},
                    "kwh": {"type": "number"},
                    "samples": {"type": "integer"},
                },
            },
            "DailyForecastPoint": {
                "type": "object",
                "properties": {
                    "t": {"type": "integer", "format": "int64"},
                    "date": {"type": "string", "example": "2026-12-23"},
                    "label": {"type": "string", "example": "23 Dec"},
                    "kwh": {"type": "number"},
                },
            },
            "BillProjection": {
                "type": "object",
                "properties": {
                    "projectedKwh": {"type": "number"},
                    "energyCharge": {"type": "number"},
                    "fixedCharge": {"type": "number"},
                    "total": {"type": "number"},
                },
            },
            "CarbonImpact": {
                "type": "object",
                "properties": {
                    "kg": {"type": "number"},
                    "tonnes": {"type": "number"},
                },
            },
            "CarbonSummary": {
                "type": "object",
                "properties": {
                    "kg": {"type": "number"},
                    "tonnes": {"type": "number"},
                    "factor": {"type": "number"},
                },
            },
            "BenchmarkItem": {
                "type": "object",
                "properties": {
                    "building": {"type": "string"},
                    "kwh": {"type": "number"},
                    "area": {"type": "number", "nullable": True},
                    "intensity": {"type": "number", "nullable": True},
                    "peerMedian": {"type": "number", "nullable": True},
                    "variance": {"type": "number", "nullable": True},
                },
            },
            "PlanningResponse": {
                "type": "object",
                "properties": {
                    "validation": {"$ref": "#/components/schemas/ValidationSummary"},
                    "forecast": {"type": "array", "items": {"$ref": "#/components/schemas/ForecastPoint"}},
                    "dailyForecast": {"type": "array", "items": {"$ref": "#/components/schemas/DailyForecastPoint"}},
                    "bill": {"$ref": "#/components/schemas/BillProjection"},
                    "carbon": {"$ref": "#/components/schemas/CarbonImpact"},
                    "benchmark": {"type": "array", "items": {"$ref": "#/components/schemas/BenchmarkItem"}},
                },
            },
            "ForecastResponse": {
                "type": "object",
                "properties": {
                    "forecast": {"type": "array", "items": {"$ref": "#/components/schemas/ForecastPoint"}},
                    "dailyForecast": {"type": "array", "items": {"$ref": "#/components/schemas/DailyForecastPoint"}},
                    "weekTotal": {"type": "number"},
                    "averageSamples": {"type": "number"},
                    "bill": {"$ref": "#/components/schemas/BillProjection"},
                    "settings": {"$ref": "#/components/schemas/PlanningSettings"},
                },
            },
            "SustainabilityResponse": {
                "type": "object",
                "properties": {
                    "totalKwh": {"type": "number"},
                    "carbon": {"$ref": "#/components/schemas/CarbonSummary"},
                    "benchmark": {"type": "array", "items": {"$ref": "#/components/schemas/BenchmarkItem"}},
                    "settings": {"$ref": "#/components/schemas/PlanningSettings"},
                },
            },
            "ActivityItem": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "at": {"type": "integer", "format": "int64"},
                    "text": {"type": "string"},
                    "kind": {"type": "string", "enum": ["data", "analysis", "alert", "inspection"]},
                },
            },
            "ActivityResponse": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {"$ref": "#/components/schemas/ActivityItem"}}},
            },
            "ImpactRequest": {
                "type": "object",
                "required": ["actual", "expected", "tariff"],
                "properties": {
                    "actual": {"type": "number", "minimum": 0},
                    "expected": {"type": "number", "minimum": 0},
                    "tariff": {"type": "number", "minimum": 0},
                },
            },
            "ImpactResponse": {
                "type": "object",
                "properties": {
                    "excess": {"type": "number"},
                    "cost": {"type": "number"},
                },
            },
            "User": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "email": {"type": "string", "format": "email"},
                    "name": {"type": "string"},
                    "role": {"type": "string"},
                    "createdAt": {"type": "integer", "format": "int64"},
                },
            },
            "LoginRequest": {
                "type": "object",
                "required": ["email", "password"],
                "properties": {
                    "email": {"type": "string", "format": "email"},
                    "password": {"type": "string", "format": "password"},
                },
            },
            "RegisterRequest": {
                "type": "object",
                "required": ["email", "password", "name"],
                "properties": {
                    "email": {"type": "string", "format": "email"},
                    "password": {"type": "string", "format": "password", "minLength": 6},
                    "name": {"type": "string"},
                    "role": {"type": "string"},
                },
            },
            "AuthResponse": {
                "type": "object",
                "properties": {
                    "token": {"type": "string"},
                    "user": {"$ref": "#/components/schemas/User"},
                },
            },
            "MeResponse": {
                "type": "object",
                "properties": {"user": {"$ref": "#/components/schemas/User"}},
            },
            "LogoutResponse": {
                "type": "object",
                "properties": {"loggedOut": {"type": "boolean"}},
            },
            "DatasetHistoryItem": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "source": {"type": "string", "enum": ["demo", "upload"]},
                    "alertCount": {"type": "integer"},
                    "importedAt": {"type": "integer", "format": "int64"},
                    "summary": {"$ref": "#/components/schemas/ValidationSummary"},
                },
            },
            "DatasetHistoryResponse": {
                "type": "object",
                "properties": {"items": {"type": "array", "items": {"$ref": "#/components/schemas/DatasetHistoryItem"}}},
            },
            "DeleteDatasetResponse": {
                "type": "object",
                "properties": {
                    "deleted": {"type": "boolean"},
                    "clearedInspections": {"type": "boolean"},
                },
            },
            "DemoResetResponse": {
                "type": "object",
                "properties": {
                    "dataset": {"$ref": "#/components/schemas/DatasetInfo"},
                    "analysis": {"$ref": "#/components/schemas/AnalysisSummary"},
                    "alertCount": {"type": "integer"},
                    "inspections": {"type": "array", "items": {"$ref": "#/components/schemas/Inspection"}},
                },
            },
            "EvaluationMetrics": {
                "type": "object",
                "properties": {
                    "tp": {"type": "integer"},
                    "fp": {"type": "integer"},
                    "tn": {"type": "integer"},
                    "fn": {"type": "integer"},
                    "precision": {"type": "number", "nullable": True},
                    "recall": {"type": "number", "nullable": True},
                    "f1": {"type": "number", "nullable": True},
                    "fpr": {"type": "number", "nullable": True},
                },
            },
            "AiChatMessage": {
                "type": "object",
                "required": ["role", "content"],
                "properties": {
                    "role": {"type": "string", "enum": ["user", "assistant"]},
                    "content": {"type": "string"},
                },
            },
            "AiChatRequest": {
                "type": "object",
                "required": ["message"],
                "properties": {
                    "message": {"type": "string", "maxLength": 600},
                    "history": {"type": "array", "items": {"$ref": "#/components/schemas/AiChatMessage"}},
                    "building": {"type": "string", "default": "all"},
                    "range": {"type": "string", "enum": ["24h", "7d", "30d", "all"], "default": "all"},
                },
            },
            "AiChatResponse": {
                "type": "object",
                "properties": {
                    "reply": {"type": "string"},
                    "provider": {"type": "string"},
                    "model": {"type": "string"},
                    "latencyMs": {"type": "integer"},
                    "scope": {"type": "string"},
                    "suggestedFollowUps": {"type": "array", "items": {"type": "string"}},
                    "fallbackReason": {"type": "string"},
                },
            },
            "EvaluationResponse": {
                "type": "object",
                "properties": {
                    "records": {"type": "integer"},
                    "excluded": {"type": "integer"},
                    "labelled": {"type": "integer"},
                    "thresholdValue": {"type": "number"},
                    "statistical": {"$ref": "#/components/schemas/EvaluationMetrics"},
                    "wattwatch": {"$ref": "#/components/schemas/EvaluationMetrics"},
                    "isolationForest": {"$ref": "#/components/schemas/EvaluationMetrics", "nullable": True},
                    "mlAvailable": {"type": "boolean"},
                },
            },
        },
    },
}
