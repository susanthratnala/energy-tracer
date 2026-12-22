"""Local scikit-learn ML models for WattWatch (zero external API keys).

Provides:
1. ``detect_anomalies_ml`` — Multivariate ``IsolationForest`` anomaly detection
   combining consumption, cyclical hour-of-day, weekend flag, occupancy,
   temperature, and hour-over-hour delta.
2. ``forecast_demand_ml`` — ``HistGradientBoostingRegressor`` iterative hourly
   demand forecasting with empirical confidence bands (``lower`` / ``upper``).
3. ``evaluate_isolation_forest`` — Confusion matrix & metrics on the same
   labelled synthetic benchmark used by ``analytics.run_evaluation()``.
"""

from __future__ import annotations

import math
from collections import defaultdict
from statistics import median
from typing import Any

import numpy as np
import sklearn
from sklearn.ensemble import HistGradientBoostingRegressor, IsolationForest
from sklearn.preprocessing import StandardScaler

import analytics


def ml_status() -> dict[str, Any]:
    return {
        "available": True,
        "sklearnVersion": sklearn.__version__,
        "numpyVersion": np.__version__,
        "models": [
            {
                "id": "isolation_forest",
                "name": "Isolation Forest",
                "task": "anomaly-detection",
                "features": [
                    "kwh",
                    "hour_sin",
                    "hour_cos",
                    "is_weekend",
                    "occupancy",
                    "temperature",
                    "delta_kwh",
                ],
            },
            {
                "id": "hist_gradient_boosting",
                "name": "HistGradientBoostingRegressor",
                "task": "demand-forecasting",
                "features": [
                    "hour_sin",
                    "hour_cos",
                    "day_of_week",
                    "is_weekend",
                    "lag_24h",
                    "lag_168h",
                    "rolling_24h_mean",
                ],
            },
        ],
    }


def _baseline_lookup(readings: list[dict[str, Any]]) -> dict[tuple[str, int], dict[str, Any]]:
    """Reuse WattWatch rolling-median baselines for human-readable explanations."""
    analyzed = analytics.analyze_readings(readings)
    return {(row["building"], row["t"]): row for row in analyzed}


def _severity_from_deviation_and_score(deviation: float, norm_score: float) -> str:
    """Blend percentage deviation with Isolation Forest outlier score (0..1)."""
    if deviation >= 60 or (deviation >= 45 and norm_score >= 0.82):
        return "Critical"
    if deviation >= 40 or (deviation >= 28 and norm_score >= 0.68):
        return "High"
    if deviation >= 25 or (deviation >= 16 and norm_score >= 0.50):
        return "Medium"
    return "Low"


def detect_anomalies_ml(
    readings: list[dict[str, Any]],
    contamination: float = 0.05,
) -> list[dict[str, Any]]:
    """Score readings per building using scikit-learn IsolationForest.

    Falls back to the rule-based detector for any building with fewer than 24
    readings so short uploads never crash.
    """
    clean_contamination = min(max(float(contamination), 0.01), 0.25)
    baselines = _baseline_lookup(readings)

    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in readings:
        groups[item["building"]].append(item)

    output: list[dict[str, Any]] = []
    for building, group in groups.items():
        group.sort(key=lambda item: item["t"])
        if len(group) < 24:
            for item in group:
                output.append(baselines[(building, item["t"])])
            continue

        occs = [float(r["occupancy"]) for r in group if r["occupancy"] is not None]
        temps = [float(r["temperature"]) for r in group if r["temperature"] is not None]
        occ_fill = float(median(occs)) if occs else 0.0
        temp_fill = float(median(temps)) if temps else 24.0

        features: list[list[float]] = []
        prev_kwh = group[0]["kwh"]
        for r in group:
            hour = analytics.hour_of(r["t"])
            angle = (2.0 * math.pi * hour) / 24.0
            weekend = 1.0 if analytics.is_weekend(r["t"]) else 0.0
            occ = occ_fill if r["occupancy"] is None else float(r["occupancy"])
            temp = temp_fill if r["temperature"] is None else float(r["temperature"])
            delta = float(r["kwh"]) - float(prev_kwh)
            prev_kwh = r["kwh"]
            features.append(
                [
                    float(r["kwh"]),
                    math.sin(angle),
                    math.cos(angle),
                    weekend,
                    occ,
                    temp,
                    delta,
                ]
            )

        X = StandardScaler().fit_transform(np.asarray(features, dtype=float))
        model = IsolationForest(
            n_estimators=150,
            contamination=clean_contamination,
            random_state=42,
        )
        preds = model.fit_predict(X)
        raw_scores = -model.decision_function(X)  # higher = more anomalous
        s_min = float(np.min(raw_scores))
        s_span = max(float(np.max(raw_scores) - s_min), 1e-9)

        for r, pred, raw_score in zip(group, preds, raw_scores):
            base = baselines[(building, r["t"])]
            expected = base["expected"]
            norm_score = (float(raw_score) - s_min) / s_span

            if expected is None or expected <= 0:
                output.append({**base, "method": "isolation_forest"})
                continue

            deviation = analytics.round_to(((r["kwh"] - expected) / expected) * 100, 1)
            # Only flag upward waste spikes (ignore unusually low drops such as holidays/shutdowns).
            is_outlier = int(pred) == -1 and r["kwh"] > expected and deviation >= 12.0
            if is_outlier:
                severity = _severity_from_deviation_and_score(deviation, norm_score)
                excess = analytics.round_to(max(0.0, r["kwh"] - expected), 1)
            else:
                severity = "Normal"
                excess = 0.0

            output.append(
                {
                    **r,
                    "expected": expected,
                    "deviation": deviation,
                    "excess": excess,
                    "severity": severity,
                    "basis": base["basis"],
                    "method": "isolation_forest",
                    "anomalyScore": round(norm_score, 3),
                }
            )

    return sorted(output, key=lambda item: (item["t"], item["building"]))


def _forecast_features(t_ms: int, history: list[float]) -> list[float]:
    dt = analytics.dt_from_ms(t_ms)
    angle = (2.0 * math.pi * dt.hour) / 24.0
    weekend = 1.0 if dt.weekday() >= 5 else 0.0
    lag_24 = history[-24] if len(history) >= 24 else history[-1]
    lag_168 = history[-168] if len(history) >= 168 else lag_24
    rolling_24 = sum(history[-24:]) / min(len(history), 24)
    return [
        math.sin(angle),
        math.cos(angle),
        float(dt.weekday()),
        weekend,
        float(lag_24),
        float(lag_168),
        float(rolling_24),
    ]


def forecast_demand_ml(
    rows: list[dict[str, Any]],
    horizon_hours: int = 168,
) -> dict[str, Any]:
    """Iterative hourly forecast with HistGradientBoostingRegressor & uncertainty band."""
    horizon = min(max(int(horizon_hours), 1), 24 * 31)
    if not rows:
        return {"model": "ml", "forecast": [], "dailyForecast": [], "weekTotal": 0.0, "averageSamples": 0.0, "metrics": None}

    totals: dict[int, float] = defaultdict(float)
    for item in rows:
        totals[item["t"]] += float(item["kwh"])
    ordered = sorted(totals.items(), key=lambda pair: pair[0])

    # Fall back gracefully to the transparent profile forecaster on very short series.
    if len(ordered) < 48:
        points = analytics.forecast_demand(rows, horizon)
        daily = analytics.daily_forecast(points)
        return {
            "model": "profile_fallback",
            "forecast": points,
            "dailyForecast": daily,
            "weekTotal": analytics.round_to(sum(p["kwh"] for p in daily), 1),
            "averageSamples": analytics.round_to(sum(p["samples"] for p in points) / len(points), 1) if points else 0.0,
            "metrics": None,
        }

    times = [pair[0] for pair in ordered]
    values = [pair[1] for pair in ordered]
    start_idx = 24

    X_train: list[list[float]] = []
    y_train: list[float] = []
    for idx in range(start_idx, len(ordered)):
        X_train.append(_forecast_features(times[idx], values[:idx]))
        y_train.append(values[idx])

    X_arr = np.asarray(X_train, dtype=float)
    y_arr = np.asarray(y_train, dtype=float)

    # Simple chronological validation split for honest MAE & residual sigma.
    split = max(12, int(len(X_arr) * 0.8))
    if split < len(X_arr) - 4:
        val_model = HistGradientBoostingRegressor(
            max_depth=5, learning_rate=0.08, max_iter=120, random_state=42
        )
        val_model.fit(X_arr[:split], y_arr[:split])
        val_preds = val_model.predict(X_arr[split:])
        residuals = y_arr[split:] - val_preds
    else:
        val_model = HistGradientBoostingRegressor(
            max_depth=5, learning_rate=0.08, max_iter=120, random_state=42
        )
        val_model.fit(X_arr, y_arr)
        residuals = y_arr - val_model.predict(X_arr)

    mae = float(np.mean(np.abs(residuals)))
    sigma = float(np.std(residuals)) if len(residuals) > 1 else mae
    band = 1.28 * sigma  # ~80% predictive interval

    model = HistGradientBoostingRegressor(
        max_depth=5, learning_rate=0.08, max_iter=120, random_state=42
    )
    model.fit(X_arr, y_arr)

    history = list(values)
    latest_ms = times[-1]
    points: list[dict[str, Any]] = []
    daily_sum: dict[int, float] = defaultdict(float)
    daily_low: dict[int, float] = defaultdict(float)
    daily_high: dict[int, float] = defaultdict(float)

    for step in range(1, horizon + 1):
        t_ms = latest_ms + step * analytics.HOUR_MS
        feat = np.asarray([_forecast_features(t_ms, history)], dtype=float)
        pred = max(0.0, float(model.predict(feat)[0]))
        low = max(0.0, pred - band)
        high = pred + band
        history.append(pred)
        points.append(
            {
                "t": t_ms,
                "timestamp": analytics.fmt_timestamp(t_ms),
                "kwh": analytics.round_to(pred, 1),
                "lower": analytics.round_to(low, 1),
                "upper": analytics.round_to(high, 1),
                "samples": len(ordered),
            }
        )
        ds = analytics.day_start(t_ms)
        daily_sum[ds] += pred
        daily_low[ds] += low
        daily_high[ds] += high

    daily = [
        {
            "t": ds,
            "date": analytics.dt_from_ms(ds).strftime("%Y-%m-%d"),
            "label": analytics.fmt_day(ds),
            "kwh": analytics.round_to(daily_sum[ds], 1),
            "lower": analytics.round_to(daily_low[ds], 1),
            "upper": analytics.round_to(daily_high[ds], 1),
        }
        for ds in sorted(daily_sum)
    ]

    return {
        "model": "hist_gradient_boosting",
        "forecast": points,
        "dailyForecast": daily,
        "weekTotal": analytics.round_to(sum(p["kwh"] for p in daily), 1),
        "averageSamples": float(len(ordered)),
        "metrics": {
            "mae": analytics.round_to(mae, 2),
            "residualStd": analytics.round_to(sigma, 2),
            "trainingSamples": len(X_train),
        },
    }


def evaluate_isolation_forest(readings: list[dict[str, Any]], labels: set[int]) -> dict[str, int | float | None]:
    """Score IsolationForest on the same labelled synthetic series as run_evaluation()."""
    analyzed = detect_anomalies_ml(readings, contamination=0.06)
    box = {"tp": 0, "fp": 0, "tn": 0, "fn": 0}
    for row in analyzed:
        if row["severity"] == "Insufficient":
            continue
        flagged = analytics.is_anomaly(row["severity"])
        truth = row["t"] in labels
        if flagged and truth:
            box["tp"] += 1
        elif flagged:
            box["fp"] += 1
        elif truth:
            box["fn"] += 1
        else:
            box["tn"] += 1
    return analytics.metrics_from(box)
