"""Cloudflare Workers AI explanation & executive summary service.

All inference calls stay server-side in Flask so bearer secrets are never
exposed to browser code.  Strictly matches the deployed Worker contract:
- Endpoint: ``POST {CF_AI_URL}/v1/chat/completions``
- Model: ``@cf/meta/llama-3.1-8b-instruct-fast``
- Allowed fields: ``model``, ``messages``, ``temperature``, ``max_tokens``,
  ``response_format``, ``stream`` (must be ``false``)
- Caps: 16 KB body, 16 messages, 500 output tokens

When unconfigured, rate-limited (429), or unreachable, returns a clean
deterministic rule-based fallback so the UI always remains useful.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

DEFAULT_MODEL = "@cf/meta/llama-3.1-8b-instruct-fast"
MAX_OUTPUT_TOKENS = 420
REQUEST_TIMEOUT_SEC = 20


def _config() -> tuple[str, str, str]:
    url = (os.getenv("CF_AI_URL") or "").strip().rstrip("/")
    key = (os.getenv("CF_AI_KEY") or "").strip()
    model = (os.getenv("CF_AI_MODEL") or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    return url, key, model


def is_configured() -> bool:
    url, key, _ = _config()
    return bool(url and key)


def ai_status() -> dict[str, Any]:
    url, key, model = _config()
    host = urllib.parse.urlparse(url).hostname if url else None
    return {
        "configured": bool(url and key),
        "provider": "cloudflare-workers-ai" if (url and key) else "rule-based-fallback",
        "workerHost": host,
        "model": model,
    }


def _strip_code_fence(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if len(lines) >= 2:
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()
    return cleaned


def _call_worker(
    messages: list[dict[str, str]],
    *,
    json_mode: bool = True,
    max_tokens: int = MAX_OUTPUT_TOKENS,
    temperature: float = 0.2,
) -> tuple[dict[str, Any] | str, int, dict[str, Any] | None]:
    url, key, model = _config()
    if not url or not key:
        raise RuntimeError("Cloudflare Workers AI is not configured (set CF_AI_URL and CF_AI_KEY in backend/.env).")

    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": min(max(int(max_tokens), 1), 500),
        "stream": False,
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}

    body = json.dumps(payload).encode("utf-8")
    if len(body) > 16 * 1024:
        raise ValueError("Prompt exceeds the Worker 16 KB payload limit.")

    req = urllib.request.Request(
        f"{url}/v1/chat/completions",
        data=body,
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "User-Agent": "WattWatch-Backend/2.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SEC) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        raise RuntimeError(f"Worker HTTP {err.code}: {detail[:240]}") from err

    content = raw["choices"][0]["message"]["content"]
    latency_ms = int(raw.get("latency_ms", 0))
    usage = raw.get("usage")
    if json_mode:
        return json.loads(_strip_code_fence(content)), latency_ms, usage
    return content.strip(), latency_ms, usage


def _fallback_alert_explanation(alert: dict[str, Any], error: str | None = None) -> dict[str, Any]:
    causes: list[str] = []
    if alert.get("night"):
        causes.append("Equipment, HVAC, or corridor lighting may have remained active after normal operating hours.")
    elif alert.get("weekend"):
        causes.append("Weekend schedules may not match reduced building occupancy.")
    if alert.get("lowOccupancy"):
        causes.append("Energy demand rose despite low recorded occupancy — possible schedule drift or unmetered base load.")
    if alert.get("sudden"):
        causes.append("Abrupt jump from the previous normal reading suggests a fault, surge load, or meter reading spike.")
    if not causes:
        causes.append("Consumption exceeded its historical median baseline — possibly an unscheduled event or extra plug loads.")

    out: dict[str, Any] = {
        "summary": alert.get("explanation", "Consumption exceeded the building's historical baseline."),
        "likelyCauses": causes[:3],
        "checks": list(alert.get("investigation") or ["Verify meter readings.", "Check HVAC and lighting schedules."])[:4],
        "priorityNote": (
            f"{alert.get('severity', 'Medium')} priority: +{alert.get('deviation', 0)}% "
            f"({alert.get('excess', 0)} kWh above expected baseline). Confirm on-site before claiming savings."
        ),
        "provider": "rule-based-fallback",
        "model": "deterministic-rules",
        "cached": False,
        "latencyMs": 0,
    }
    if error:
        out["fallbackReason"] = error
    return out


def explain_alert(alert: dict[str, Any], window_stats: dict[str, Any] | None = None) -> dict[str, Any]:
    _, _, model = _config()
    if not is_configured():
        return _fallback_alert_explanation(alert)

    compact_alert = {
        "id": alert["id"],
        "building": alert["building"],
        "timestamp": alert.get("timestamp") or alert["t"],
        "actualKwh": alert["actual"],
        "expectedKwh": alert["expected"],
        "deviationPct": alert["deviation"],
        "excessKwh": alert["excess"],
        "severity": alert["severity"],
        "status": alert["status"],
        "occupancy": alert.get("occupancy"),
        "detectionMethod": alert.get("method"),
        "nightHours": bool(alert.get("night")),
        "weekend": bool(alert.get("weekend")),
        "lowOccupancy": bool(alert.get("lowOccupancy")),
        "abruptIncrease": bool(alert.get("sudden")),
    }
    if window_stats:
        compact_alert["contextWindow"] = window_stats

    messages = [
        {
            "role": "system",
            "content": (
                "You are a building energy operations analyst. Reply ONLY with a compact JSON object "
                "using exactly these keys: "
                "summary (string, max 2 sentences, cite actual vs expected kWh), "
                "likelyCauses (array of 2-3 short hypothesis strings, never state as confirmed), "
                "checks (array of 3-4 concise on-site inspection steps), "
                "priorityNote (string, 1 short sentence). "
                "Do not invent numbers not present in the input."
            ),
        },
        {
            "role": "user",
            "content": json.dumps(compact_alert),
        },
    ]

    try:
        parsed, latency_ms, usage = _call_worker(messages, json_mode=True, max_tokens=360, temperature=0.2)
        if not isinstance(parsed, dict):
            raise ValueError("Worker response was not a JSON object.")
        return {
            "summary": str(parsed.get("summary") or alert.get("explanation", "")).strip(),
            "likelyCauses": [str(item) for item in (parsed.get("likelyCauses") or [])][:4] or _fallback_alert_explanation(alert)["likelyCauses"],
            "checks": [str(item) for item in (parsed.get("checks") or [])][:5] or _fallback_alert_explanation(alert)["checks"],
            "priorityNote": str(parsed.get("priorityNote") or "").strip(),
            "provider": "cloudflare-workers-ai",
            "model": model,
            "cached": False,
            "latencyMs": latency_ms,
            "usage": usage,
        }
    except Exception as exc:
        return _fallback_alert_explanation(alert, error=str(exc))


def _fallback_summary(context: dict[str, Any], error: str | None = None) -> dict[str, Any]:
    kpis = context.get("kpis", {})
    total = float(kpis.get("total", 0))
    expected = float(kpis.get("expected", 0))
    diff = ((total - expected) / expected * 100) if expected > 0 else 0.0
    anomalies = int(kpis.get("anomalies", 0))
    excess = float(kpis.get("excess", 0))
    top_alerts = context.get("topAlerts") or []
    drivers = [
        f"{a['id']} in {a['building']} (+{a['deviation']}% · {a['severity']})"
        for a in top_alerts[:3]
    ] or ["No anomalous readings in the selected period."]
    out: dict[str, Any] = {
        "headline": f"{context.get('buildingLabel', 'All buildings')} consumed {total:,.1f} kWh ({diff:+.1f}% vs baseline).",
        "summary": (
            f"Across {context.get('rangeLabel', 'selected period')}, {anomalies} anomalous readings "
            f"contributed {excess:,.1f} kWh above expected baselines."
        ),
        "topDrivers": drivers,
        "nextActions": [
            "Inspect open Critical and High alerts first.",
            "Verify after-hours HVAC and lighting schedules against occupancy.",
            "Log inspection findings to track resolved vs recurring issues.",
        ],
        "provider": "rule-based-fallback",
        "model": "deterministic-rules",
        "cached": False,
        "latencyMs": 0,
    }
    if error:
        out["fallbackReason"] = error
    return out


def generate_executive_summary(context: dict[str, Any]) -> dict[str, Any]:
    _, _, model = _config()
    if not is_configured():
        return _fallback_summary(context)

    messages = [
        {
            "role": "system",
            "content": (
                "You are an energy facility operations assistant. Reply ONLY with a compact JSON object "
                "using exactly these keys: "
                "headline (string, max 14 words), "
                "summary (string, 2 concise sentences using only provided numbers), "
                "topDrivers (array of 2-3 short strings), "
                "nextActions (array of 2-3 short imperative action strings). "
                "Never claim confirmed savings."
            ),
        },
        {
            "role": "user",
            "content": json.dumps(context),
        },
    ]

    try:
        parsed, latency_ms, usage = _call_worker(messages, json_mode=True, max_tokens=340, temperature=0.2)
        if not isinstance(parsed, dict):
            raise ValueError("Worker response was not a JSON object.")
        return {
            "headline": str(parsed.get("headline") or "").strip() or _fallback_summary(context)["headline"],
            "summary": str(parsed.get("summary") or "").strip() or _fallback_summary(context)["summary"],
            "topDrivers": [str(item) for item in (parsed.get("topDrivers") or [])][:4],
            "nextActions": [str(item) for item in (parsed.get("nextActions") or [])][:4],
            "provider": "cloudflare-workers-ai",
            "model": model,
            "cached": False,
            "latencyMs": latency_ms,
            "usage": usage,
        }
    except Exception as exc:
        return _fallback_summary(context, error=str(exc))
