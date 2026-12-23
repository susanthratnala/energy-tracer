# WattWatch — Energy Tracer

> **Turning Energy Data into Action**  
> An intelligent building energy monitoring, anomaly detection, ML forecasting, and AI operations platform built by **Team Hack Asthra**.

[![Frontend](https://img.shields.io/badge/Frontend-React%20%2B%20TanStack%20Start-C8792C?style=flat-square)](https://vercel.com)
[![Backend](https://img.shields.io/badge/Backend-Flask%20%2B%20Gunicorn-2E2014?style=flat-square)](https://energy-tracer.onrender.com/api/docs)
[![Database](https://img.shields.io/badge/Database-Supabase%20PostgreSQL-3ECF8E?style=flat-square)](https://supabase.com)
[![ML](https://img.shields.io/badge/ML-scikit--learn%20%2B%20NumPy-F7931E?style=flat-square)](https://scikit-learn.org)
[![AI](https://img.shields.io/badge/AI-Cloudflare%20Workers%20AI-F38020?style=flat-square)](https://developers.cloudflare.com/workers-ai/)

---

## Live Services

- **Backend API (Render):** https://energy-tracer.onrender.com
- **Interactive Swagger UI:** https://energy-tracer.onrender.com/api/docs
- **OpenAPI 3.0.3 Spec:** https://energy-tracer.onrender.com/api/openapi.json
- **Health Check:** https://energy-tracer.onrender.com/api/health
- **ML Engine Status:** https://energy-tracer.onrender.com/api/ml/status
- **AI Status:** https://energy-tracer.onrender.com/api/ai/status

---

## Architecture

```mermaid
flowchart LR
    U["User Browser"] --> FE["React + TanStack Start (Vercel)"]
    FE -- "HTTPS REST API" --> BE["Flask + Gunicorn (Render)"]
    FE -. "Auto-fallback if offline" .-> LS["Built-in Mock Data + localStorage"]
    BE --> DB["Supabase PostgreSQL (SQLite fallback)"]
    BE --> ML["Local scikit-learn ML Engine"]
    BE --> AI["Cloudflare Workers AI (Llama 3.1 8B)"]
```

- **Graceful resilience everywhere:**
  - Frontend automatically falls back to built-in demo data + `localStorage` if the API is unreachable.
  - Backend automatically falls back to local **SQLite** if `SUPABASE_DB_URL` is unset.
  - AI explanations, executive summaries, and chatbot answers are **cached in the database** and fall back to **deterministic rule-based logic** if the Worker hits quota or is offline.

---

## Key Features

- **Building Energy Overview (`/`):** KPI cards, Actual vs Expected time-series chart, severity distribution, recent alerts, activity feed, and **AI Executive Summary**.
- **Energy Analytics (`/analytics`):** Daily/weekly/monthly totals, building comparisons, hourly peak demand profile, 7-day moving average trend, and calculated insights.
- **Demand Forecast & Bill Plan (`/forecast`):** Switch between transparent **Hourly Profile** and **scikit-learn `HistGradientBoostingRegressor` ML** forecasting with **~80% empirical prediction bands** and **Model MAE**, plus live 30-day bill projection.
- **Carbon & Benchmarking (`/sustainability`):** Grid emissions estimator (`kg` / `tCO₂e`) and energy intensity comparison (`kWh/m²`) against peer median.
- **Anomaly Alerts & AI Assistant (`/alerts`):** Filter by severity (`Critical`, `High`, `Medium`, `Low`) or status, run **Rule-based (Rolling Median)** or **`IsolationForest` ML** detection, export CSV, and click **Explain with AI** in the detail drawer for root-cause hypotheses & field checklists.
- **Recommendations (`/recommendations`):** Rule-based next steps (`after-hours`, `low-occupancy`, `sudden`, `repeated`, `general`) with status tracking and one-click inspection creation.
- **Inspections (`/inspections`):** Full CRUD synced with linked alert statuses (`Open` ↔ `Investigating` ↔ `Resolved`), findings notes, and CSV export.
- **Data Management (`/data`):** 3-step drag-and-drop or **paste CSV** upload studio, live column checker, segmented data-quality bar, searchable preview table, sample CSV download, one-click demo reset, and persistent import history.
- **Results & Evaluation (`/results`):** 3-way confusion matrix and precision/recall/F1/FPR comparison across **A. Simple Statistical Threshold**, **B. Rule-based Detector**, and **C. Isolation Forest (ML)**.
- **Impact Calculator (`/impact`):** Estimate excess kWh and excess cost (`₹`) from manual inputs or any alert.
- **Ask WattWatch Chatbot:** Floating chat drawer on every page grounded in a compact verified JSON fact sheet computed from your active CSV/database — supports building comparisons, alerts, bills, carbon, inspections, and targeted lookups (`WW-001`, `YYYY-MM-DD`).
- **Auth & Sessions:** Salted `scrypt` password hashing with Bearer token / cookie sessions (`/api/auth/*`).
- **Warm Glassmorphism Design:** `#F4D9A0` (Honey Sand) and `#C8792C` (Burnished Copper) frosted-glass UI over roasted espresso navigation.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, TanStack Start & Router, Tailwind CSS v4, Radix UI, Recharts, Vitest |
| **Backend** | Python 3.13, Flask 3.1, Gunicorn, OpenAPI 3.0.3 + Swagger UI 5 |
| **Database** | Supabase PostgreSQL (`psycopg` v3, PgBouncer pooler) with automatic SQLite fallback |
| **Machine Learning** | `scikit-learn` (`IsolationForest`, `HistGradientBoostingRegressor`, `StandardScaler`), `numpy` |
| **Generative AI** | Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct-fast`) with DB caching & fallback |
| **Deployment** | Vercel (Frontend), Render (Backend), Supabase (DB), Cloudflare Workers (AI) |

---

## Project Structure

```text
energy-tracer/
├── backend/
│   ├── app.py              # Flask API v2 routes & CORS
│   ├── db.py               # Dual Supabase PostgreSQL / SQLite persistence layer
│   ├── analytics.py        # Pure CSV validation, rolling-median detection, selectors & evaluation
│   ├── ml_engine.py        # scikit-learn IsolationForest & HistGradientBoostingRegressor
│   ├── ai_service.py       # Cloudflare Workers AI explanations, summaries & chatbot
│   ├── demo_data.py        # Deterministic 30-day synthetic campus dataset generator
│   ├── openapi_spec.py     # Full OpenAPI 3.0.3 specification
│   ├── docs_ui.py          # Swagger UI 5 HTML page
│   ├── test_app.py         # Backend, DB, ML, AI, chatbot & CORS unit tests
│   ├── requirements.txt
│   └── .env.example        # Placeholder env template (no secrets)
├── src/
│   ├── routes/             # TanStack file-based pages (10 screens)
│   ├── components/wattwatch/
│   │   ├── app-shell.tsx   # Frosted sidebar, top bar, notifications, auth dialog & chat mount
│   │   ├── chat-drawer.tsx # Ask WattWatch CSV-grounded chatbot drawer
│   │   ├── alert-detail.tsx# Alert drawer with ±24h chart & AI Root-Cause Assistant
│   │   ├── analysis-runner.tsx
│   │   └── ...
│   ├── lib/wattwatch/      # API client, store (with fallback), types & pure helpers
│   ├── styles.css          # Tailwind v4 oklch palette & glassmorphism tokens
│   └── test/               # Vitest unit & routing tests
├── public/                 # Sample CSV datasets
├── start.sh                # One-command launcher for backend + frontend
└── README.md
```

---

## Run Locally

### Option 1: One command (Git Bash / WSL / macOS / Linux)

```bash
./start.sh
```

On Windows PowerShell via Git Bash:
```powershell
& "C:\Program Files\Git\bin\bash.exe" ./start.sh
```

### Option 2: Separate terminals

**Backend (Flask):**
```powershell
cd backend
py -m pip install -r requirements.txt
Copy-Item .env.example .env   # Optional: set SUPABASE_DB_URL, CF_AI_URL, CF_AI_KEY
py app.py
```

**Frontend (Vite):**
```powershell
npm install
# Optional .env.local for local Flask instead of Render:
# VITE_API_BASE_URL=http://127.0.0.1:5000
npm run dev
```

- Frontend: http://localhost:8080/
- Swagger UI: http://127.0.0.1:5000/api/docs

---

## Environment Variables

### Backend (`backend/.env` or Render Environment)

| Variable | Required | Description |
| --- | --- | --- |
| `SUPABASE_DB_URL` | Optional | Supabase Transaction Pooler URI (falls back to SQLite if unset) |
| `CF_AI_URL` | Optional | Cloudflare Workers AI gateway URL (falls back to rule-based AI if unset) |
| `CF_AI_KEY` | Optional | Bearer secret for the Cloudflare Worker |
| `CF_AI_MODEL` | Optional | Defaults to `@cf/meta/llama-3.1-8b-instruct-fast` |
| `CORS_ORIGINS` | Optional | Comma-separated allowed origins or glob patterns |
| `WATTWATCH_DEMO_PASSWORD` | Optional | Password for seeded demo account `manager@wattwatch.local` |

### Frontend (Vercel / `.env.local`)

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Optional | Defaults to `https://energy-tracer.onrender.com` |

> **Security:** Never commit `backend/.env`, database passwords, or AI bearer secrets to git.

---

## API Overview

| Group | Endpoints |
| --- | --- |
| **System** | `GET /api/health`, `GET /api/openapi.json`, `GET /api/docs` |
| **Auth** | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| **Datasets** | `GET/DELETE /api/datasets/current`, `GET /api/datasets/history`, `GET /api/datasets/sample.csv`, `POST /api/validate`, `POST /api/datasets/import`, `POST /api/demo/reset` |
| **Analytics** | `GET /api/overview`, `GET /api/readings`, `GET /api/analytics`, `GET /api/activity` |
| **ML & Analysis** | `GET /api/ml/status`, `POST /api/analyze`, `POST /api/analysis/run?method=rule\|isolation_forest` |
| **AI & Chatbot** | `GET /api/ai/status`, `POST /api/ai/explain-alert/<id>`, `GET /api/ai/summary`, `POST /api/ai/chat` |
| **Alerts & Recs** | `GET /api/alerts`, `GET/PATCH /api/alerts/<id>`, `GET /api/alerts/export.csv`, `GET /api/notifications`, `GET /api/recommendations`, `PATCH /api/recommendations/<id>` |
| **Inspections** | `GET/POST /api/inspections`, `GET/PATCH/DELETE /api/inspections/<id>`, `GET /api/inspections/export.csv` |
| **Planning** | `GET /api/buildings`, `PATCH /api/buildings/<name>`, `GET/PATCH /api/settings/planning`, `POST /api/planning`, `GET /api/forecast?model=profile\|ml`, `GET /api/sustainability` |
| **Utilities** | `GET /api/evaluation`, `POST /api/impact` |

Full request/response schemas are available live in Swagger UI at `/api/docs`.

---

## CSV Upload Format

UTF-8 `.csv` (max **5 MB**). Required columns: `timestamp`, `kwh`. Optional (recommended): `building`, `occupancy`, `temperature`.

```csv
timestamp,kwh,building,occupancy,temperature
2026-12-01 00:00,30.2,Academic Block,10,23.5
2026-12-01 01:00,29.8,Academic Block,8,23.2
2026-12-01 02:00,72.4,Academic Block,8,22.9
```

---

## Running Tests

```powershell
# Backend (12 tests: API, DB, ML, AI cache, Chatbot, CORS & OpenAPI $ref validation)
py -m unittest discover -s backend -v

# Frontend (17 tests: domain logic & routing)
npm test
```

---

## Team — Hack Asthra

| Member |
| --- |
| **RATNALA SAI SUSANTH** |
| **GOTTIPALLI DHANUSH VENKATA SAI** |
| **CH SAI SANDEEP** |
| **T GAGAN** |
