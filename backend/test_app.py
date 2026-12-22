import io
import tempfile
import unittest
from pathlib import Path

from app import create_app

CSV_PATH = Path(__file__).parent.parent / "public" / "wattwatch-mock-energy-data.csv"


class WattWatchApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db_file = str(Path(self.tmp.name) / "test.db")
        self.app = create_app(self.db_file)
        self.client = self.app.test_client()
        self.csv = CSV_PATH.read_text(encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def _import_mock(self):
        resp = self.client.post(
            "/api/datasets/import",
            json={"csv": self.csv, "fileName": "wattwatch-mock-energy-data.csv"},
        )
        self.assertEqual(resp.status_code, 201)
        return resp.json

    def test_health_docs_and_openapi(self):
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json["status"], "ok")
        self.assertEqual(health.json["storage"], "sqlite")
        self.assertFalse(health.json["hasDataset"])

        spec = self.client.get("/api/openapi.json")
        self.assertEqual(spec.status_code, 200)
        doc = spec.json
        self.assertIn("/api/datasets/import", doc["paths"])
        self.assertIn("/api/inspections/{inspection_id}", doc["paths"])

        # Every local $ref in the OpenAPI document must resolve cleanly.
        def check_refs(node):
            if isinstance(node, dict):
                if "$ref" in node:
                    parts = node["$ref"].lstrip("#/").split("/")
                    target = doc
                    for part in parts:
                        self.assertIn(part, target, f"Broken $ref: {node['$ref']}")
                        target = target[part]
                for value in node.values():
                    check_refs(value)
            elif isinstance(node, list):
                for item in node:
                    check_refs(item)

        check_refs(doc)
        for path, methods in doc["paths"].items():
            for method, op in methods.items():
                self.assertIn("summary", op, f"Missing summary for {method.upper()} {path}")
                self.assertIn("responses", op, f"Missing responses for {method.upper()} {path}")

        docs = self.client.get("/api/docs")
        self.assertEqual(docs.status_code, 200)
        self.assertIn(b"swagger-ui", docs.data)
        self.assertIn(b"SwaggerUIBundle", docs.data)
        self.assertIn(b"/api/openapi.json", docs.data)

        for shortcut in ("/", "/api", "/api/", "/docs"):
            r = self.client.get(shortcut)
            self.assertEqual(r.status_code, 302)
            self.assertEqual(r.headers["Location"], "/api/docs")

    def test_stateless_validate_analyze_and_planning(self):
        val = self.client.post("/api/validate", json={"csv": self.csv, "fileName": "mock.csv"})
        self.assertEqual(val.status_code, 200)
        self.assertIn("headers", val.json)
        self.assertEqual(val.json["summary"]["valid"], 30)

        analyzed = self.client.post("/api/analyze", json={"csv": self.csv, "fileName": "mock.csv"})
        self.assertEqual(analyzed.status_code, 200)
        self.assertEqual(analyzed.json["validation"]["valid"], 30)
        self.assertGreaterEqual(analyzed.json["summary"]["alerts"], 1)
        self.assertIn("withBaseline", analyzed.json["summary"])
        self.assertIn("bySeverity", analyzed.json["summary"])
        alert = analyzed.json["alerts"][0]
        self.assertIsInstance(alert["t"], int)
        self.assertIn("investigation", alert)
        self.assertIn("basisCount", alert)
        self.assertIn("method", alert)

        plan = self.client.post(
            "/api/planning",
            json={"csv": self.csv, "tariff": 8, "areas": {"Academic Block": 2500}},
        )
        self.assertEqual(plan.status_code, 200)
        self.assertGreater(len(plan.json["forecast"]), 0)
        self.assertGreater(plan.json["bill"]["total"], 0)
        self.assertEqual(plan.json["benchmark"][0]["building"], "Academic Block")

    def test_multipart_validate_and_sample_download(self):
        sample = self.client.get("/api/datasets/sample.csv")
        self.assertEqual(sample.status_code, 200)
        self.assertIn(b"timestamp,kwh", sample.data)

        resp = self.client.post(
            "/api/validate",
            data={"file": (io.BytesIO(self.csv.encode("utf-8")), "upload.csv")},
            content_type="multipart/form-data",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json["summary"]["valid"], 30)

    def test_import_overview_analytics_and_rerun(self):
        imported = self._import_mock()
        self.assertEqual(imported["validation"]["valid"], 30)

        current = self.client.get("/api/datasets/current")
        self.assertEqual(current.status_code, 200)
        self.assertEqual(current.json["summary"]["valid"], 30)
        self.assertGreaterEqual(current.json["alertCount"], 1)

        # Re-importing a dataset must replace cleanly without WW-001 PK collisions.
        reimported = self.client.post(
            "/api/datasets/import",
            json={"csv": self.csv, "fileName": "second.csv", "source": "demo", "resetInspections": True},
        )
        self.assertEqual(reimported.status_code, 201)
        self.assertEqual(reimported.json["validation"]["fileName"], "second.csv")

        overview = self.client.get("/api/overview?building=all&range=all")
        self.assertEqual(overview.status_code, 200)
        self.assertGreater(overview.json["kpis"]["total"], 0)
        self.assertGreater(len(overview.json["series"]), 0)
        self.assertGreater(len(overview.json["activity"]), 0)

        analytics_resp = self.client.get("/api/analytics?building=all&range=all&grain=daily")
        self.assertEqual(analytics_resp.status_code, 200)
        self.assertEqual(len(analytics_resp.json["hourlyProfile"]), 24)
        self.assertGreater(len(analytics_resp.json["insights"]), 0)

        readings_resp = self.client.get("/api/readings?maxPoints=10")
        self.assertEqual(readings_resp.status_code, 200)
        self.assertLessEqual(len(readings_resp.json["series"]), 10)

        alerts = self.client.get("/api/alerts").json["items"]
        first_id = alerts[0]["id"]
        self.client.patch(f"/api/alerts/{first_id}", json={"status": "Resolved"})

        rerun = self.client.post("/api/analysis/run")
        self.assertEqual(rerun.status_code, 200)
        after = self.client.get(f"/api/alerts/{first_id}").json["alert"]
        self.assertEqual(after["status"], "Resolved")

    def test_inspections_sync_alert_status_and_activity(self):
        self._import_mock()
        alerts = self.client.get("/api/alerts").json["items"]
        alert_id = alerts[0]["id"]
        building = alerts[0]["building"]

        # Create inspection -> moves Open alert to Investigating
        created = self.client.post(
            "/api/inspections",
            json={
                "alertId": alert_id,
                "building": building,
                "title": "Inspect overnight HVAC",
                "assignedTo": "Electrical Team",
                "priority": "High",
                "dueDate": "2026-12-30",
            },
        )
        self.assertEqual(created.status_code, 201)
        ins_id = created.json["id"]
        self.assertTrue(ins_id.startswith("INS-"))

        detail = self.client.get(f"/api/alerts/{alert_id}")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.json["alert"]["status"], "Investigating")
        self.assertEqual(len(detail.json["linkedInspections"]), 1)
        self.assertGreater(len(detail.json["windowSeries"]), 0)

        # Resolve inspection -> moves alert to Resolved
        updated = self.client.patch(
            f"/api/inspections/{ins_id}",
            json={"status": "Resolved", "findings": "Timer adjusted"},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(self.client.get(f"/api/alerts/{alert_id}").json["alert"]["status"], "Resolved")

        # Move back to In Progress then delete -> reverts Investigating alert to Open
        self.client.patch(f"/api/inspections/{ins_id}", json={"status": "In Progress"})
        self.assertEqual(self.client.get(f"/api/alerts/{alert_id}").json["alert"]["status"], "Investigating")

        deleted = self.client.delete(f"/api/inspections/{ins_id}")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.get(f"/api/alerts/{alert_id}").json["alert"]["status"], "Open")

    def test_recommendations_settings_forecast_sustainability_and_impact(self):
        self._import_mock()
        recs = self.client.get("/api/recommendations").json["items"]
        self.assertGreaterEqual(len(recs), 1)
        rec_id = recs[0]["id"]
        patched = self.client.patch(f"/api/recommendations/{rec_id}", json={"status": "In Review"})
        self.assertEqual(patched.status_code, 200)
        recs_after = self.client.get("/api/recommendations").json["items"]
        self.assertEqual(next(r for r in recs_after if r["id"] == rec_id)["status"], "In Review")

        settings = self.client.patch(
            "/api/settings/planning",
            json={"tariff": 10, "fixedCharge": 250, "carbonFactor": 0.8, "areas": {"Academic Block": 2000}},
        )
        self.assertEqual(settings.status_code, 200)
        self.assertEqual(settings.json["tariff"], 10.0)
        self.assertEqual(settings.json["areas"]["Academic Block"], 2000.0)

        forecast = self.client.get("/api/forecast?horizonHours=48")
        self.assertEqual(forecast.status_code, 200)
        self.assertEqual(len(forecast.json["forecast"]), 48)
        self.assertEqual(forecast.json["bill"]["fixedCharge"], 250.0)

        sust = self.client.get("/api/sustainability")
        self.assertEqual(sust.status_code, 200)
        self.assertEqual(sust.json["carbon"]["factor"], 0.8)
        self.assertIsNotNone(sust.json["benchmark"][0]["intensity"])

        impact = self.client.post("/api/impact", json={"actual": 150, "expected": 100, "tariff": 8})
        self.assertEqual(impact.status_code, 200)
        self.assertEqual(impact.json["excess"], 50.0)
        self.assertEqual(impact.json["cost"], 400.0)

        notifs = self.client.get("/api/notifications")
        self.assertEqual(notifs.status_code, 200)
        self.assertIn("count", notifs.json)

        buildings = self.client.get("/api/buildings")
        self.assertEqual(buildings.status_code, 200)
        self.assertGreaterEqual(len(buildings.json["items"]), 1)

        patched_b = self.client.patch("/api/buildings/Academic%20Block", json={"area": 3000})
        self.assertEqual(patched_b.status_code, 200)
        self.assertEqual(patched_b.json["area"], 3000.0)

    def test_auth_demo_reset_history_evaluation_and_exports(self):
        # Auth flow with seeded demo account + registration + logout
        unauth = self.client.get("/api/auth/me")
        self.assertEqual(unauth.status_code, 401)

        login = self.client.post(
            "/api/auth/login",
            json={"email": "manager@wattwatch.local", "password": "wattwatch-demo"},
        )
        self.assertEqual(login.status_code, 200)
        token = login.json["token"]
        me = self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.json["user"]["email"], "manager@wattwatch.local")

        reg = self.client.post(
            "/api/auth/register",
            json={"email": "ops@campus.edu", "password": "secret-password", "name": "Ops Lead"},
        )
        self.assertEqual(reg.status_code, 201)
        dup = self.client.post(
            "/api/auth/register",
            json={"email": "ops@campus.edu", "password": "secret-password", "name": "Ops Lead"},
        )
        self.assertEqual(dup.status_code, 409)

        logout = self.client.post("/api/auth/logout", headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(logout.status_code, 200)
        self.assertEqual(
            self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code,
            401,
        )

        # One-click demo reset seeds 30-day campus dataset + 2 inspections
        reset = self.client.post("/api/demo/reset")
        self.assertEqual(reset.status_code, 200)
        self.assertGreater(reset.json["analysis"]["processed"], 1000)
        self.assertGreater(reset.json["alertCount"], 5)
        self.assertEqual(len(reset.json["inspections"]), 2)

        # Single inspection fetch
        ins_id = reset.json["inspections"][0]["id"]
        one = self.client.get(f"/api/inspections/{ins_id}")
        self.assertEqual(one.status_code, 200)
        self.assertEqual(one.json["id"], ins_id)
        self.assertEqual(self.client.get("/api/inspections/INS-999").status_code, 404)

        # CSV exports
        alerts_csv = self.client.get("/api/alerts/export.csv")
        self.assertEqual(alerts_csv.status_code, 200)
        self.assertIn(b"id,timestamp,building,actual_kwh", alerts_csv.data)
        self.assertIn(b"WW-001", alerts_csv.data)

        inspections_csv = self.client.get("/api/inspections/export.csv")
        self.assertEqual(inspections_csv.status_code, 200)
        self.assertIn(b"id,alert_id,building,title", inspections_csv.data)
        self.assertIn(ins_id.encode("utf-8"), inspections_csv.data)

        # Dataset history records imports even after replacing/clearing active dataset
        self._import_mock()
        history = self.client.get("/api/datasets/history")
        self.assertEqual(history.status_code, 200)
        self.assertGreaterEqual(len(history.json["items"]), 2)

        cleared = self.client.delete("/api/datasets/current?clearInspections=true")
        self.assertEqual(cleared.status_code, 200)
        self.assertTrue(cleared.json["deleted"])
        self.assertFalse(self.client.get("/api/health").json["hasDataset"])
        self.assertEqual(len(self.client.get("/api/inspections").json["items"]), 0)

        # Evaluation benchmark
        ev = self.client.get("/api/evaluation")
        self.assertEqual(ev.status_code, 200)
        self.assertGreater(ev.json["records"], 400)
        self.assertGreater(ev.json["labelled"], 0)
        self.assertIn("precision", ev.json["wattwatch"])
        self.assertIn("recall", ev.json["statistical"])

    def test_postgres_adapter_helpers(self):
        import db as db_mod

        self.assertTrue(db_mod.is_postgres_target("postgresql://user:pass@host:6543/postgres"))
        self.assertTrue(db_mod.is_postgres_target("postgres://user:pass@host:5432/postgres"))
        self.assertFalse(db_mod.is_postgres_target("backend/wattwatch.db"))
        self.assertEqual(db_mod.storage_backend("postgresql://user:pass@host/db"), "postgres")
        self.assertEqual(db_mod.storage_backend("backend/wattwatch.db"), "sqlite")
        self.assertEqual(
            db_mod.translate_sql("SELECT * FROM alerts WHERE id = ? AND building = ?", True),
            "SELECT * FROM alerts WHERE id = %s AND building = %s",
        )
        self.assertEqual(
            db_mod.translate_sql("SELECT * FROM alerts WHERE id = ?", False),
            "SELECT * FROM alerts WHERE id = ?",
        )

    def test_ml_isolation_forest_forecast_and_evaluation(self):
        status = self.client.get("/api/ml/status")
        self.assertEqual(status.status_code, 200)
        self.assertTrue(status.json["available"])
        self.assertEqual(len(status.json["models"]), 2)

        # Seed full 30-day campus dataset so both ML models have rich history
        self.assertEqual(self.client.post("/api/demo/reset").status_code, 200)

        run_ml = self.client.post("/api/analysis/run?method=isolation_forest&contamination=0.04")
        self.assertEqual(run_ml.status_code, 200)
        self.assertGreaterEqual(run_ml.json["alertCount"], 1)
        alerts = self.client.get("/api/alerts").json["items"]
        self.assertTrue(all(a["method"] == "isolation_forest" for a in alerts))

        fc = self.client.get("/api/forecast?model=ml&horizonHours=48")
        self.assertEqual(fc.status_code, 200)
        self.assertEqual(fc.json["model"], "hist_gradient_boosting")
        self.assertEqual(len(fc.json["forecast"]), 48)
        self.assertIn("lower", fc.json["forecast"][0])
        self.assertIn("upper", fc.json["forecast"][0])
        self.assertIsNotNone(fc.json["metrics"]["mae"])

        ev = self.client.get("/api/evaluation")
        self.assertEqual(ev.status_code, 200)
        self.assertTrue(ev.json["mlAvailable"])
        self.assertIsNotNone(ev.json["isolationForest"])
        self.assertIn("f1", ev.json["isolationForest"])

    def test_ai_explanations_cache_and_fallback(self):
        from unittest.mock import patch

        self.assertEqual(self.client.post("/api/demo/reset").status_code, 200)
        status = self.client.get("/api/ai/status")
        self.assertEqual(status.status_code, 200)
        self.assertIn("configured", status.json)
        self.assertIn("model", status.json)

        alert_id = self.client.get("/api/alerts").json["items"][0]["id"]
        mock_ai = {
            "summary": "Mocked Cloudflare Workers AI explanation.",
            "likelyCauses": ["After-hours HVAC left running."],
            "checks": ["Inspect plant room timer."],
            "priorityNote": "High priority verification.",
            "provider": "cloudflare-workers-ai",
            "model": "@cf/meta/llama-3.1-8b-instruct-fast",
            "cached": False,
            "latencyMs": 321,
        }
        with patch("ai_service.explain_alert", return_value=mock_ai) as mock_fn:
            first = self.client.post(f"/api/ai/explain-alert/{alert_id}")
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.json["provider"], "cloudflare-workers-ai")
            self.assertFalse(first.json["cached"])
            self.assertEqual(mock_fn.call_count, 1)

            # Second request must come straight from DB cache without re-calling Worker
            second = self.client.post(f"/api/ai/explain-alert/{alert_id}")
            self.assertEqual(second.status_code, 200)
            self.assertTrue(second.json["cached"])
            self.assertEqual(mock_fn.call_count, 1)

            # refresh=true bypasses cache
            refreshed = self.client.post(f"/api/ai/explain-alert/{alert_id}?refresh=true")
            self.assertEqual(refreshed.status_code, 200)
            self.assertFalse(refreshed.json["cached"])
            self.assertEqual(mock_fn.call_count, 2)

        # Fallback path when Worker is unconfigured
        with patch.dict("os.environ", {"CF_AI_URL": "", "CF_AI_KEY": ""}):
            fb = self.client.get("/api/ai/summary?building=all&range=all")
            self.assertEqual(fb.status_code, 200)
            self.assertEqual(fb.json["provider"], "rule-based-fallback")
            self.assertIn("headline", fb.json)

    def test_ai_chatbot_validation_lookup_and_fallback(self):
        from unittest.mock import patch

        # Empty message rejected
        self.assertEqual(self.client.post("/api/ai/chat", json={"message": "   "}).status_code, 400)
        # No dataset -> 404
        self.assertEqual(self.client.post("/api/ai/chat", json={"message": "Total kWh?"}).status_code, 404)

        self.assertEqual(self.client.post("/api/demo/reset").status_code, 200)
        alert_id = self.client.get("/api/alerts").json["items"][0]["id"]

        # Mocked Cloudflare Workers AI path
        mock_reply = {
            "reply": "Academic Block used the most energy in the selected period.",
            "provider": "cloudflare-workers-ai",
            "model": "@cf/meta/llama-3.1-8b-instruct-fast",
            "latencyMs": 280,
            "suggestedFollowUps": ["What time of day does demand peak?"],
        }
        with patch("ai_service.answer_data_question", return_value=mock_reply) as mock_fn:
            resp = self.client.post(
                "/api/ai/chat",
                json={
                    "message": f"Tell me about {alert_id} on 2026-12-01",
                    "building": "all",
                    "range": "all",
                    "history": [{"role": "user", "content": "Hi"}],
                },
            )
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.json["provider"], "cloudflare-workers-ai")
            self.assertIn("scope", resp.json)
            sent_context = mock_fn.call_args.args[2]
            self.assertEqual(sent_context["matchedAlert"]["id"], alert_id)
            self.assertEqual(sent_context["matchedDate"]["date"], "2026-12-01")
            self.assertGreaterEqual(len(sent_context["buildings"]), 2)

        # Fallback path answers accurately without calling Worker
        with patch.dict("os.environ", {"CF_AI_URL": "", "CF_AI_KEY": ""}):
            bldg = self.client.post("/api/ai/chat", json={"message": "Which building used the most energy?"})
            self.assertEqual(bldg.status_code, 200)
            self.assertEqual(bldg.json["provider"], "rule-based-fallback")
            self.assertIn("kWh", bldg.json["reply"])

            alert_q = self.client.post("/api/ai/chat", json={"message": f"Explain {alert_id}"})
            self.assertEqual(alert_q.status_code, 200)
            self.assertIn(alert_id, alert_q.json["reply"])

    def test_cors_allows_vercel_and_local_origins(self):
        vercel_preview = "https://energy-tracer-caf8-4gihrv2um-susanthratnala99-7017s-projects.vercel.app"
        resp = self.client.get("/api/health", headers={"Origin": vercel_preview})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), vercel_preview)

        blocked = self.client.get("/api/health", headers={"Origin": "https://evil.example.com"})
        self.assertIsNone(blocked.headers.get("Access-Control-Allow-Origin"))


if __name__ == "__main__":
    unittest.main()
