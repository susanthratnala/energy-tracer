# WattWatch Flask API (v2)

An optional Flask companion API for WattWatch. It connects to **Supabase / PostgreSQL** via `psycopg` when `SUPABASE_DB_URL` (or `DATABASE_URL`) is set, and falls back automatically to local stdlib `sqlite3` (`backend/wattwatch.db`) when unset.

The browser frontend in `src/` continues to run standalone without this backend.

## Supabase Setup (Optional — defaults to SQLite when unset)

1. Copy `backend/.env.example` to `backend/.env`.
2. In your Supabase project, open **Connect → Transaction pooler URI** and paste it into `SUPABASE_DB_URL` (never commit `backend/.env`).
3. Install dependencies and start Flask:

```powershell
py -m pip install -r backend/requirements.txt
py backend/app.py
```

`GET /api/health` will report `"storage": "postgres"` when connected to Supabase (or `"storage": "sqlite"` when using the local fallback). Tables are auto-created with `CREATE TABLE IF NOT EXISTS` on startup, or you can apply the schema via Lovable / Supabase SQL Editor.

## Run locally

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python app.py
```

The API starts at `http://127.0.0.1:5000`:

- **Swagger UI:** `http://127.0.0.1:5000/api/docs` (redirects also work from `/`, `/api`, and `/docs`)
- **OpenAPI 3.0.3 spec:** `http://127.0.0.1:5000/api/openapi.json` (defined in `backend/openapi_spec.py`)
- **Health check:** `http://127.0.0.1:5000/api/health`

Configure storage path via `WATTWATCH_DB_PATH` (defaults to `backend/wattwatch.db`) and CORS origins via `CORS_ORIGINS`.

## Endpoint groups

| Group | Method | Path | Purpose |
| --- | --- | --- | --- |
| System | `GET` | `/api/health` | Health and SQLite storage check |
| Auth | `POST` | `/api/auth/register` | Create user account and session token |
| Auth | `POST` | `/api/auth/login` | Sign in (demo: `manager@wattwatch.local` / `wattwatch-demo`) |
| Auth | `POST` | `/api/auth/logout` | Revoke active session token |
| Auth | `GET` | `/api/auth/me` | Return authenticated user profile |
| Datasets | `GET`, `DELETE` | `/api/datasets/current` | Read or clear active dataset |
| Datasets | `GET` | `/api/datasets/history` | Audit trail of dataset imports |
| Datasets | `POST` | `/api/demo/reset` | Seed/reset the 30-day campus demo dataset and inspections |
| Datasets | `GET` | `/api/datasets/sample.csv` | Download sample CSV |
| Datasets | `POST` | `/api/validate` | Validate CSV (JSON `{"csv":"..."}` or `multipart/form-data`) |
| Datasets | `POST` | `/api/datasets/import` | Import CSV into SQLite, run analysis, persist alerts |
| Buildings | `GET` | `/api/buildings` | List buildings with floor area and reading counts |
| Buildings | `PATCH` | `/api/buildings/<name>` | Update building floor area (m²) |
| Planning | `GET`, `PATCH` | `/api/settings/planning` | Read/update `tariff`, `fixedCharge`, `carbonFactor`, `areas` |
| Analysis | `POST` | `/api/analyze` | Stateless CSV analysis (aligned frontend contract) |
| Analysis | `POST` | `/api/analysis/run` | Re-run detection on stored dataset (preserves alert statuses) |
| Analytics | `GET` | `/api/overview` | KPIs, time series, severity counts, recent alerts, activity |
| Analytics | `GET` | `/api/readings` | Stored analyzed readings and downsampled series |
| Analytics | `GET` | `/api/analytics` | Period totals, building totals, hourly profile, trend, insights |
| Alerts | `GET` | `/api/alerts` | List persisted alerts with filters |
| Alerts | `GET`, `PATCH` | `/api/alerts/<id>` | Alert detail (±24h window + linked inspections) / update status |
| Alerts | `GET` | `/api/alerts/export.csv` | Export filtered alerts as CSV |
| Alerts | `GET` | `/api/notifications` | Open Critical and High alerts |
| Recommendations | `GET` | `/api/recommendations` | Rule-based recommendations with persisted statuses |
| Recommendations | `PATCH` | `/api/recommendations/<id>` | Update recommendation status |
| Inspections | `GET`, `POST` | `/api/inspections` | List or create inspection (auto-updates linked alert) |
| Inspections | `GET` | `/api/inspections/export.csv` | Export all inspections as CSV |
| Inspections | `GET`, `PATCH`, `DELETE` | `/api/inspections/<id>` | Read/update/delete inspection (syncs linked alert status) |
| Planning | `POST` | `/api/planning` | Stateless forecast, bill, carbon and benchmarking |
| Planning | `GET` | `/api/forecast` | Forecast & 30-day bill from stored dataset & settings |
| Planning | `GET` | `/api/sustainability` | Carbon & floor-area benchmarking from stored dataset |
| Activity | `GET` | `/api/activity` | Recent workspace activity log |
| Utilities | `GET` | `/api/evaluation` | Synthetic detector evaluation and confusion matrices |
| Utilities | `POST` | `/api/impact` | Excess kWh and cost calculator |

## Run tests

```powershell
cd backend
py -m unittest discover -v
```
