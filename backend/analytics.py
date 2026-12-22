"""Pure validation, detection, recommendations, selector and planning logic.

Mirrors the TypeScript modules under ``src/lib/wattwatch/`` so the Flask API
and the standalone browser prototype compute identical figures.
"""

from __future__ import annotations

import csv
import io
import math
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any

HOUR_MS = 3_600_000
DAY_MS = 24 * HOUR_MS
WINDOW = 7
MIN_COMPARABLE = 3
MIN_SEQUENTIAL = 4
REPEAT_THRESHOLD = 3
DEFAULT_BUILDING = "Main Building"

SEVERITIES = ("Critical", "High", "Medium", "Low")
ALERT_STATUSES = ("Open", "Investigating", "Resolved")
INSPECTION_STATUSES = ("Open", "In Progress", "Resolved", "Not an Issue")
REC_STATUSES = ("Open", "In Review", "Completed", "Dismissed")
THRESHOLDS = (("Critical", 60), ("High", 40), ("Medium", 25), ("Low", 15))
RANGE_MS: dict[str, float] = {
    "24h": DAY_MS,
    "7d": 7 * DAY_MS,
    "30d": 30 * DAY_MS,
    "all": math.inf,
}
RANGE_LABEL = {
    "24h": "Last 24 hours",
    "7d": "Last 7 days",
    "30d": "Last 30 days",
    "all": "All data",
}
DEGREE = {
    "Critical": "far",
    "High": "significantly",
    "Medium": "noticeably",
    "Low": "moderately",
}
REC_RULES = {
    "after-hours": {
        "area": "After-hours equipment operation",
        "action": "Investigate equipment operating outside normal building hours.",
        "rationale": (
            "Consumption was unusually high during night hours. Equipment left "
            "running is one possible cause; it has not been confirmed."
        ),
    },
    "low-occupancy": {
        "area": "HVAC and lighting schedules",
        "action": "Review HVAC and lighting schedules.",
        "rationale": (
            "Consumption was high while recorded occupancy was low. Schedules "
            "that do not follow occupancy are a possible cause, not a confirmed one."
        ),
    },
    "sudden": {
        "area": "Metering and equipment load",
        "action": "Verify meter readings and inspect equipment with unusual operating loads.",
        "rationale": (
            "Consumption rose abruptly from a normal reading. A metering fault "
            "or an unusual equipment load are both possibilities to rule out."
        ),
    },
    "general": {
        "area": "Operating schedule and plug loads",
        "action": "Compare this period with scheduled activities and review plug loads in the building.",
        "rationale": (
            "Consumption was above the baseline during occupied hours. An event "
            "or additional load may explain it; this is a possibility to check."
        ),
    },
}

_TS_RE = re.compile(
    r"^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$"
)


def round_to(value: float, digits: int = 1) -> float:
    return round(value, digits)


def parse_timestamp_ms(raw: str) -> int | None:
    match = _TS_RE.match(raw.strip())
    if not match:
        return None
    year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    hour = int(match.group(4) or 0)
    minute = int(match.group(5) or 0)
    second = int(match.group(6) or 0)
    try:
        dt = datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc)
    except ValueError:
        return None
    return int(dt.timestamp() * 1000)


def dt_from_ms(t_ms: int) -> datetime:
    return datetime.fromtimestamp(t_ms / 1000, tz=timezone.utc)


def fmt_timestamp(t_ms: int) -> str:
    return dt_from_ms(t_ms).strftime("%Y-%m-%d %H:%M")


def fmt_day(t_ms: int) -> str:
    return dt_from_ms(t_ms).strftime("%d %b")


def fmt_month(t_ms: int) -> str:
    return dt_from_ms(t_ms).strftime("%b %Y")


def fmt_hour(hour: int) -> str:
    return f"{hour:02d}:00"


def hour_of(t_ms: int) -> int:
    return dt_from_ms(t_ms).hour


def is_weekend(t_ms: int) -> bool:
    return dt_from_ms(t_ms).weekday() >= 5


def day_start(t_ms: int) -> int:
    return (t_ms // DAY_MS) * DAY_MS


def week_start(t_ms: int) -> int:
    ds = day_start(t_ms)
    return ds - dt_from_ms(ds).weekday() * DAY_MS


def month_start(t_ms: int) -> int:
    dt = dt_from_ms(t_ms)
    return int(datetime(dt.year, dt.month, 1, tzinfo=timezone.utc).timestamp() * 1000)


def as_number(value: str | None) -> float | None:
    if value is None or value.strip() == "":
        return None
    try:
        num = float(value)
    except ValueError:
        return None
    return num if math.isfinite(num) else None


def empty_summary(file_name: str) -> dict[str, int | str]:
    return {
        "fileName": file_name,
        "total": 0,
        "valid": 0,
        "invalid": 0,
        "duplicates": 0,
        "missingValues": 0,
        "gaps": 0,
    }


def count_gaps(readings: list[dict[str, Any]]) -> int:
    grouped: dict[str, list[int]] = defaultdict(list)
    for item in readings:
        grouped[item["building"]].append(item["t"])
    gaps = 0
    for times in grouped.values():
        times.sort()
        diffs = [later - earlier for earlier, later in zip(times, times[1:])]
        if len(diffs) < 2:
            continue
        interval = median(diffs)
        if interval > 0:
            gaps += sum(max(0, round(delta / interval) - 1) for delta in diffs)
    return gaps


def validate_csv(text: str, file_name: str = "meter-readings.csv") -> dict[str, Any]:
    if not isinstance(text, str) or not text.strip():
        return {
            "fileError": "The file is empty.",
            "headers": [],
            "rows": [],
            "valid": [],
            "buildings": [],
            "summary": empty_summary(file_name),
        }
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    headers = [(header or "").strip().lower() for header in (reader.fieldnames or [])]
    missing = [field for field in ("timestamp", "kwh") if field not in headers]
    if missing:
        plural = "s" if len(missing) > 1 else ""
        return {
            "fileError": f"Missing required column{plural}: {', '.join(missing)}.",
            "headers": headers,
            "rows": [],
            "valid": [],
            "buildings": [],
            "summary": empty_summary(file_name),
        }

    rows: list[dict[str, Any]] = []
    valid: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()
    invalid = duplicates = missing_values = 0
    for line, raw in enumerate(reader, start=2):
        normalized = {
            (key or "").strip().lower(): (value or "").strip()
            for key, value in raw.items()
            if key is not None
        }
        if not any(normalized.values()):
            continue
        raw_time = normalized.get("timestamp", "")
        raw_kwh = normalized.get("kwh", "")
        building = normalized.get("building") or DEFAULT_BUILDING
        issues: list[str] = []
        t_ms = parse_timestamp_ms(raw_time) if raw_time else None
        if not raw_time:
            issues.append("Timestamp is empty")
            missing_values += 1
        elif t_ms is None:
            issues.append("Invalid timestamp")
        kwh = as_number(raw_kwh)
        if not raw_kwh:
            issues.append("Consumption value is empty")
            missing_values += 1
        elif kwh is None:
            issues.append("Consumption is not a number")
        elif kwh < 0:
            issues.append("Negative consumption")
        base = {"line": line, "timestamp": raw_time, "kwh": raw_kwh, "building": building}
        if issues or t_ms is None or kwh is None or kwh < 0:
            invalid += 1
            rows.append({**base, "kind": "invalid", "issues": issues})
            continue
        key = (building, t_ms)
        if key in seen:
            duplicates += 1
            rows.append(
                {**base, "kind": "duplicate", "issues": ["Duplicate timestamp for this building"]}
            )
            continue
        seen.add(key)
        reading = {
            "t": t_ms,
            "kwh": round_to(kwh, 3),
            "building": building,
            "occupancy": as_number(normalized.get("occupancy")),
            "temperature": as_number(normalized.get("temperature")),
        }
        valid.append(reading)
        rows.append({**base, "kind": "valid", "issues": []})

    if not rows:
        return {
            "fileError": "The file has a header row but no readings.",
            "headers": headers,
            "rows": [],
            "valid": [],
            "buildings": [],
            "summary": empty_summary(file_name),
        }

    valid.sort(key=lambda item: (item["t"], item["building"]))
    summary = {
        "fileName": file_name,
        "total": len(rows),
        "valid": len(valid),
        "invalid": invalid,
        "duplicates": duplicates,
        "missingValues": missing_values,
        "gaps": count_gaps(valid),
    }
    return {
        "fileError": "No valid readings were found in this file." if not valid else None,
        "headers": headers,
        "rows": rows,
        "valid": valid,
        "buildings": sorted({item["building"] for item in valid}),
        "summary": summary,
    }


def classify(deviation: float) -> str:
    for label, threshold in THRESHOLDS:
        if deviation >= threshold:
            return label
    return "Normal"


def is_anomaly(label: str) -> bool:
    return label not in ("Normal", "Insufficient")


def basis_label(method: str, t_ms: int, count: int) -> str:
    if method == "isolation_forest":
        return f"Isolation Forest multivariate score against a {count}-reading rolling baseline"
    if method == "comparable":
        day_kind = "weekend days" if is_weekend(t_ms) else "weekdays"
        return f"median of the previous {count} readings at the same hour on {day_kind}"
    return f"median of the {count} readings immediately before"


def analyze_readings(readings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for reading in readings:
        groups[reading["building"]].append(reading)
    output: list[dict[str, Any]] = []
    for group in groups.values():
        group.sort(key=lambda item: item["t"])
        if not group:
            continue
        comparable = len(group) >= 96 and (group[-1]["t"] - group[0]["t"]) >= 7 * DAY_MS
        history: dict[tuple[int, bool], list[float]] = defaultdict(list)
        sequence: list[float] = []
        for reading in group:
            t_ms = reading["t"]
            if comparable:
                key = (hour_of(t_ms), is_weekend(t_ms))
                basis = history[key][-WINDOW:].copy()
                history[key].append(reading["kwh"])
                method, minimum = "comparable", MIN_COMPARABLE
            else:
                basis = sequence[-WINDOW:].copy()
                sequence.append(reading["kwh"])
                method, minimum = "sequential", MIN_SEQUENTIAL
            expected = round_to(float(median(basis)), 1) if len(basis) >= minimum else 0.0
            if expected <= 0:
                output.append(
                    {
                        **reading,
                        "expected": None,
                        "deviation": None,
                        "excess": 0.0,
                        "severity": "Insufficient",
                        "basis": basis,
                        "method": method,
                    }
                )
                continue
            deviation = round_to(((reading["kwh"] - expected) / expected) * 100, 1)
            label = classify(deviation)
            output.append(
                {
                    **reading,
                    "expected": expected,
                    "deviation": deviation,
                    "excess": round_to(max(0.0, reading["kwh"] - expected), 1)
                    if label != "Normal"
                    else 0.0,
                    "severity": label,
                    "basis": basis,
                    "method": method,
                }
            )
    return sorted(output, key=lambda item: (item["t"], item["building"]))


def build_alerts(
    analyzed: list[dict[str, Any]],
    previous_statuses: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    prev = previous_statuses or {}
    peak_occupancy: dict[str, float] = defaultdict(float)
    for item in analyzed:
        if item["occupancy"] is not None:
            peak_occupancy[item["building"]] = max(
                peak_occupancy[item["building"]], float(item["occupancy"])
            )
    last_class: dict[str, str] = {}
    alerts: list[dict[str, Any]] = []
    for item in analyzed:
        before = last_class.get(item["building"])
        last_class[item["building"]] = item["severity"]
        if not is_anomaly(item["severity"]) or item["expected"] is None or item["deviation"] is None:
            continue
        t_ms = item["t"]
        hour = hour_of(t_ms)
        night = hour >= 22 or hour < 6
        weekend = is_weekend(t_ms)
        peak = peak_occupancy[item["building"]]
        low_occupancy = (
            item["occupancy"] is not None and peak > 0 and float(item["occupancy"]) < peak * 0.25
        )
        sudden = item["deviation"] >= 40 and (before is None or not is_anomaly(before))
        key = f"{item['building']}|{t_ms}"

        context: list[str] = []
        if night:
            context.append("The reading falls outside normal building hours.")
        elif weekend:
            context.append("The reading falls on a weekend.")
        if low_occupancy:
            context.append(f"Recorded occupancy was low ({int(item['occupancy'])} people).")
        if sudden:
            context.append(
                "The increase was abrupt: the previous reading was within the normal range."
            )

        investigation = [
            "Check equipment operating after hours." if night else "Review HVAC operating schedules.",
            "Review HVAC and lighting schedules against actual occupancy."
            if low_occupancy
            else "Review occupancy changes or scheduled events.",
            "Inspect equipment with unusual operating loads."
            if sudden
            else "Compare with recent readings for a developing trend.",
            "Verify meter readings.",
        ]

        explanation = " ".join(
            [
                f"Electricity consumption is {DEGREE[item['severity']]} above the calculated historical baseline.",
                f"The meter recorded {item['kwh']} kWh against an expected {item['expected']} kWh "
                f"({basis_label(item['method'], t_ms, len(item['basis']))}).",
                *context,
            ]
        )

        alerts.append(
            {
                "id": f"WW-{len(alerts) + 1:03d}",
                "key": key,
                "t": t_ms,
                "timestamp": fmt_timestamp(t_ms),
                "building": item["building"],
                "actual": item["kwh"],
                "expected": item["expected"],
                "deviation": item["deviation"],
                "excess": item["excess"],
                "severity": item["severity"],
                "status": prev.get(key, "Open"),
                "explanation": explanation,
                "investigation": investigation,
                "occupancy": item["occupancy"],
                "basisCount": len(item["basis"]),
                "method": item["method"],
                "night": night,
                "weekend": weekend,
                "lowOccupancy": low_occupancy,
                "sudden": sudden,
            }
        )
    return alerts


def summarize_analysis(
    analyzed: list[dict[str, Any]], alerts: list[dict[str, Any]], ms: float
) -> dict[str, Any]:
    by_severity = {label: 0 for label in SEVERITIES}
    for alert in alerts:
        by_severity[alert["severity"]] += 1
    insufficient = sum(1 for row in analyzed if row["severity"] == "Insufficient")
    return {
        "processed": len(analyzed),
        "withBaseline": len(analyzed) - insufficient,
        "insufficient": insufficient,
        "alerts": len(alerts),
        "bySeverity": by_severity,
        "excess": round_to(sum(alert["excess"] for alert in alerts), 1),
        "buildings": len({row["building"] for row in analyzed}),
        "ms": round_to(ms, 2),
    }


def rule_for_alert(alert: dict[str, Any]) -> str:
    if alert["night"]:
        return "after-hours"
    if alert["lowOccupancy"]:
        return "low-occupancy"
    if alert["sudden"]:
        return "sudden"
    return "general"


def build_recommendations(
    alerts: list[dict[str, Any]], statuses: dict[str, str] | None = None
) -> list[dict[str, Any]]:
    status_map = statuses or {}
    recs: list[dict[str, Any]] = []
    by_building: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for alert in alerts:
        by_building[alert["building"]].append(alert)

    for building, items in by_building.items():
        if len(items) < REPEAT_THRESHOLD:
            continue
        worst = max(items, key=lambda item: item["deviation"])
        slug = re.sub(r"[^A-Za-z0-9]+", "-", building).upper()
        rec_id = f"REC-AUDIT-{slug}"
        recs.append(
            {
                "id": rec_id,
                "alertId": worst["id"],
                "building": building,
                "priority": "High",
                "rule": "repeated",
                "area": "Building-wide energy use",
                "action": "Schedule a detailed energy audit for this building.",
                "rationale": (
                    f"{len(items)} anomalies were detected in this building. Repeated "
                    "anomalies may point to a systemic issue; an audit would confirm or rule that out."
                ),
                "status": status_map.get(rec_id, "Open"),
            }
        )

    for alert in alerts:
        rule = rule_for_alert(alert)
        rec_id = f"REC-{alert['id'][3:]}"
        recs.append(
            {
                "id": rec_id,
                "alertId": alert["id"],
                "building": alert["building"],
                "priority": alert["severity"],
                "rule": rule,
                **REC_RULES[rule],
                "status": status_map.get(rec_id, "Open"),
            }
        )

    order = {label: idx for idx, label in enumerate(SEVERITIES)}
    recs.sort(key=lambda item: (order.get(item["priority"], 99), item["id"]))
    return recs


def range_start_ms(range_key: str, latest_ms: int) -> float:
    span = RANGE_MS.get(range_key, RANGE_MS["all"])
    if math.isinf(span):
        return -math.inf
    return latest_ms - span + HOUR_MS


def filter_rows(
    rows: list[dict[str, Any]],
    building: str = "all",
    from_ms: float = -math.inf,
    to_ms: float = math.inf,
) -> list[dict[str, Any]]:
    return [
        row
        for row in rows
        if row["t"] >= from_ms
        and row["t"] <= to_ms
        and (building == "all" or row["building"] == building)
    ]


def compute_kpis(rows: list[dict[str, Any]], alerts: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "total": round_to(sum(row["kwh"] for row in rows), 1),
        "expected": round_to(
            sum(row["kwh"] if row["expected"] is None else row["expected"] for row in rows), 1
        ),
        "anomalies": len(alerts),
        "excess": round_to(sum(alert["excess"] for alert in alerts), 1),
    }


def series_by_time(rows: list[dict[str, Any]], max_points: int = 900) -> list[dict[str, Any]]:
    buckets: dict[int, dict[str, Any]] = {}
    for row in rows:
        t_ms = row["t"]
        bucket = buckets.setdefault(
            t_ms, {"actual": 0.0, "expected": 0.0, "missing": False, "anomaly": False}
        )
        bucket["actual"] += row["kwh"]
        if row["expected"] is None:
            bucket["missing"] = True
        else:
            bucket["expected"] += row["expected"]
        if is_anomaly(row["severity"]):
            bucket["anomaly"] = True
    ordered = sorted(buckets.items(), key=lambda item: item[0])
    size = max(1, math.ceil(len(ordered) / max(1, max_points)))
    out: list[dict[str, Any]] = []
    for idx in range(0, len(ordered), size):
        chunk = ordered[idx : idx + size]
        actual = sum(item[1]["actual"] for item in chunk)
        missing = any(item[1]["missing"] for item in chunk)
        has_anomaly = any(item[1]["anomaly"] for item in chunk)
        out.append(
            {
                "t": chunk[0][0],
                "actual": round_to(actual, 1),
                "expected": None if missing else round_to(sum(item[1]["expected"] for item in chunk), 1),
                "anomaly": round_to(actual, 1) if has_anomaly else None,
            }
        )
    return out


def severity_counts(alerts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {"severity": label, "count": sum(1 for alert in alerts if alert["severity"] == label)}
        for label in SEVERITIES
    ]


def totals_by(rows: list[dict[str, Any]], grain: str = "daily") -> list[dict[str, Any]]:
    if grain == "weekly":
        start_fn = week_start
    elif grain == "monthly":
        start_fn = month_start
    else:
        start_fn = day_start
    buckets: dict[int, dict[str, Any]] = {}
    for row in rows:
        t_ms = start_fn(row["t"])
        if t_ms not in buckets:
            if grain == "monthly":
                label = fmt_month(t_ms)
            elif grain == "weekly":
                label = f"Wk of {fmt_day(t_ms)}"
            else:
                label = fmt_day(t_ms)
            buckets[t_ms] = {"t": t_ms, "label": label, "actual": 0.0, "expected": 0.0}
        buckets[t_ms]["actual"] += row["kwh"]
        buckets[t_ms]["expected"] += row["kwh"] if row["expected"] is None else row["expected"]
    return [
        {**item, "actual": round(item["actual"]), "expected": round(item["expected"])}
        for _, item in sorted(buckets.items(), key=lambda pair: pair[0])
    ]


def by_building(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    buckets: dict[str, dict[str, Any]] = {}
    for row in rows:
        name = row["building"]
        bucket = buckets.setdefault(name, {"building": name, "actual": 0.0, "expected": 0.0})
        bucket["actual"] += row["kwh"]
        bucket["expected"] += row["kwh"] if row["expected"] is None else row["expected"]
    return [
        {**item, "actual": round(item["actual"]), "expected": round(item["expected"])}
        for item in buckets.values()
    ]


def hourly_profile(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    sums = [0.0] * 24
    slots: list[set[int]] = [set() for _ in range(24)]
    for row in rows:
        hour = hour_of(row["t"])
        sums[hour] += row["kwh"]
        slots[hour].add(day_start(row["t"]))
    avgs = [0.0 if not slots[h] else sums[h] / len(slots[h]) for h in range(24)]
    top = {
        hour
        for hour, avg in sorted(enumerate(avgs), key=lambda pair: pair[1], reverse=True)[:3]
        if avg > 0
    }
    return [
        {"hour": h, "label": fmt_hour(h), "avg": round_to(avgs[h], 1), "peak": h in top}
        for h in range(24)
    ]


def trend_series(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    days = totals_by(rows, "daily")
    out: list[dict[str, Any]] = []
    for idx, day in enumerate(days):
        window = days[max(0, idx - 6) : idx + 1]
        average = round(sum(item["actual"] for item in window) / len(window)) if len(window) >= 3 else None
        out.append({"t": day["t"], "label": day["label"], "actual": day["actual"], "average": average})
    return out


def build_insights(
    rows: list[dict[str, Any]],
    previous_rows: list[dict[str, Any]],
    alerts: list[dict[str, Any]],
    period_label: str,
    has_previous_period: bool,
) -> list[str]:
    if not rows:
        return ["There are no readings in the selected period."]
    out: list[str] = []
    total = sum(row["kwh"] for row in rows)
    compared = [row for row in rows if row["expected"] is not None]
    if compared:
        actual = sum(row["kwh"] for row in compared)
        expected = sum(row["expected"] for row in compared)
        diff = ((actual - expected) / expected) * 100 if expected else 0.0
        if abs(diff) < 1:
            out.append(
                f"Consumption in the {period_label.lower()} was in line with the historical baseline "
                f"({round(actual):,} kWh against {round(expected):,} kWh expected)."
            )
        else:
            verb = "increased" if diff > 0 else "decreased"
            side = "above" if diff > 0 else "below"
            out.append(
                f"Consumption {verb} during the selected period compared with the historical baseline: "
                f"{abs(diff):.1f}% {side} the {round(expected):,} kWh expected."
            )
    else:
        out.append("There is not enough history in this period to calculate a baseline yet.")

    if has_previous_period and previous_rows:
        prev = sum(row["kwh"] for row in previous_rows)
        if prev > 0:
            diff = ((total - prev) / prev) * 100
            side = "higher" if diff >= 0 else "lower"
            out.append(
                f"Compared with the preceding period of the same length, consumption was "
                f"{abs(diff):.1f}% {side} ({round(prev):,} kWh previously)."
            )

    profile = hourly_profile(rows)
    peak = max(profile, key=lambda item: item["avg"], default=None)
    if peak and peak["avg"] > 0:
        out.append(
            f"Demand peaks around {peak['label']}–{fmt_hour((peak['hour'] + 1) % 24)}, "
            f"averaging {peak['avg']:.1f} kWh in that hour."
        )

    days = totals_by(rows, "daily")
    wd = [day for day in days if not is_weekend(day["t"])]
    we = [day for day in days if is_weekend(day["t"])]
    if wd and we:
        wd_avg = sum(day["actual"] for day in wd) / len(wd)
        we_avg = sum(day["actual"] for day in we) / len(we)
        if wd_avg > 0:
            diff = ((we_avg - wd_avg) / wd_avg) * 100
            side = "lower" if we_avg <= wd_avg else "higher"
            out.append(
                f"Weekdays average {round(wd_avg):,} kWh per day; weekend days average "
                f"{round(we_avg):,} kWh ({abs(diff):.1f}% {side})."
            )

    split = sorted(by_building(rows), key=lambda item: item["actual"], reverse=True)
    if len(split) > 1 and total > 0:
        lead = split[0]
        share = (lead["actual"] / total) * 100
        out.append(f"{lead['building']} accounts for {share:.0f}% of consumption in this period.")

    if alerts:
        excess = sum(alert["excess"] for alert in alerts)
        noun = "was" if len(alerts) == 1 else "were"
        out.append(
            f"{len(alerts)} reading{'s' if len(alerts) != 1 else ''} {noun} flagged as anomalous, "
            f"with {round(excess):,} kWh above the baseline in total."
        )
    else:
        out.append("No anomalous readings were flagged in this period.")
    return out


def forecast_demand(rows: list[dict[str, Any]], horizon_hours: int = 168) -> list[dict[str, Any]]:
    if not rows or horizon_hours < 1:
        return []
    totals: dict[int, float] = defaultdict(float)
    for item in rows:
        totals[item["t"]] += item["kwh"]
    ordered = sorted(({"t": t_ms, "kwh": kwh} for t_ms, kwh in totals.items()), key=lambda x: x["t"])
    latest_ms = ordered[-1]["t"]
    points: list[dict[str, Any]] = []
    for step in range(1, min(horizon_hours, 24 * 31) + 1):
        t_ms = latest_ms + step * HOUR_MS
        hour = hour_of(t_ms)
        weekend = is_weekend(t_ms)
        same_hour = [item for item in ordered if hour_of(item["t"]) == hour]
        comparable = [item for item in same_hour if is_weekend(item["t"]) == weekend]
        basis = comparable if len(comparable) >= 2 else (same_hour or ordered)
        points.append(
            {
                "t": t_ms,
                "timestamp": fmt_timestamp(t_ms),
                "kwh": round_to(sum(item["kwh"] for item in basis) / len(basis), 1),
                "samples": len(basis),
            }
        )
    return points


def daily_forecast(points: list[dict[str, Any]]) -> list[dict[str, Any]]:
    daily: dict[int, float] = defaultdict(float)
    for point in points:
        daily[day_start(point["t"])] += point["kwh"]
    return [
        {
            "t": t_ms,
            "date": dt_from_ms(t_ms).strftime("%Y-%m-%d"),
            "label": fmt_day(t_ms),
            "kwh": round_to(value, 1),
        }
        for t_ms, value in sorted(daily.items())
    ]


def project_bill(projected_kwh: float, tariff: float, fixed_charge: float = 0.0) -> dict[str, float]:
    clean_kwh = max(0.0, projected_kwh)
    clean_tariff = max(0.0, tariff)
    clean_fixed = max(0.0, fixed_charge)
    energy_charge = clean_kwh * clean_tariff
    return {
        "projectedKwh": round_to(clean_kwh, 1),
        "energyCharge": round_to(energy_charge, 2),
        "fixedCharge": round_to(clean_fixed, 2),
        "total": round_to(energy_charge + clean_fixed, 2),
    }


def carbon_impact(kwh: float, kg_per_kwh: float) -> dict[str, float]:
    kg = max(0.0, kwh) * max(0.0, kg_per_kwh)
    return {"kg": round_to(kg, 1), "tonnes": round_to(kg / 1000, 3)}


def benchmark_buildings(
    rows: list[dict[str, Any]], areas: dict[str, Any]
) -> list[dict[str, Any]]:
    totals: dict[str, float] = defaultdict(float)
    for item in rows:
        totals[item["building"]] += item["kwh"]
    raw = []
    for name, kwh in totals.items():
        raw_area = areas.get(name)
        area = as_number(str(raw_area)) if raw_area is not None else None
        valid_area = area if area is not None and area > 0 else None
        raw.append(
            {
                "building": name,
                "kwh": round_to(kwh, 1),
                "area": valid_area,
                "intensity": (kwh / valid_area) if valid_area else None,
            }
        )
    intensities = [item["intensity"] for item in raw if item["intensity"] is not None]
    peer = float(median(intensities)) if intensities else None
    result = []
    for item in raw:
        intensity = item["intensity"]
        variance = (
            round_to(((intensity - peer) / peer) * 100, 1)
            if intensity is not None and peer is not None and peer != 0
            else None
        )
        result.append(
            {
                "building": item["building"],
                "kwh": item["kwh"],
                "area": item["area"],
                "intensity": round_to(intensity, 2) if intensity is not None else None,
                "peerMedian": round_to(peer, 2) if peer is not None else None,
                "variance": variance,
            }
        )
    return sorted(result, key=lambda item: item["kwh"], reverse=True)


def planning_summary(rows: list[dict[str, Any]], payload: dict[str, Any]) -> dict[str, Any]:
    building = payload.get("building", "all")
    selected = [item for item in rows if building == "all" or item["building"] == building]
    horizon = min(max(int(payload.get("horizonHours", 168)), 1), 24 * 31)
    points = forecast_demand(selected, horizon)
    daily_points = daily_forecast(points)
    month_kwh = (
        round_to((sum(item["kwh"] for item in daily_points) / len(daily_points)) * 30, 1)
        if daily_points
        else 0.0
    )
    tariff = max(0.0, float(payload.get("tariff", 8)))
    fixed_charge = max(0.0, float(payload.get("fixedCharge", 0)))
    carbon_factor = max(0.0, float(payload.get("carbonFactor", 0.71)))
    total_kwh = sum(item["kwh"] for item in selected)
    areas = payload.get("areas", {}) if isinstance(payload.get("areas", {}), dict) else {}
    return {
        "forecast": points,
        "dailyForecast": daily_points,
        "bill": project_bill(month_kwh, tariff, fixed_charge),
        "carbon": carbon_impact(total_kwh, carbon_factor),
        "benchmark": benchmark_buildings(selected, areas),
    }


def serialise_readings(readings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{**item, "timestamp": fmt_timestamp(item["t"])} for item in readings]


def calculate_impact(actual: float, expected: float, tariff: float) -> dict[str, float]:
    excess = max(0.0, actual - expected)
    return {"excess": round_to(excess, 1), "cost": round_to(excess * max(0.0, tariff), 2)}


def sample_csv_path_fallback() -> str:
    base = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
    lines = ["timestamp,kwh,building,occupancy,temperature"]
    for i in range(48):
        ts = (base + timedelta(hours=i)).strftime("%Y-%m-%d %H:%M")
        kwh = 30.0 if (i % 24) < 6 else 78.0
        if i == 27:
            kwh = 92.0
        lines.append(f"{ts},{kwh},Academic Block,{12 if (i % 24) < 6 else 680},25.0")
    return "\n".join(lines)


def _ratio(num: int, den: int) -> float | None:
    return None if den == 0 else num / den


def metrics_from(confusion: dict[str, int]) -> dict[str, int | float | None]:
    tp, fp, tn, fn = confusion["tp"], confusion["fp"], confusion["tn"], confusion["fn"]
    precision = _ratio(tp, tp + fp)
    recall = _ratio(tp, tp + fn)
    f1 = (
        None
        if precision is None or recall is None or (precision + recall) == 0
        else (2 * precision * recall) / (precision + recall)
    )
    return {
        **confusion,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "fpr": _ratio(fp, fp + tn),
    }


def run_evaluation() -> dict[str, Any]:
    """Compare a global mean + 2*SD threshold with WattWatch on synthetic labelled data."""
    from demo_data import ACADEMIC, EVAL_INJECTIONS, EVAL_START_MS, generate_series

    readings, labels = generate_series(
        profile=ACADEMIC,
        start_ms=EVAL_START_MS,
        days=28,
        seed=77031,
        injections=EVAL_INJECTIONS,
        variation_chance=0.03,
    )
    analyzed = analyze_readings(readings)
    mean = sum(item["kwh"] for item in readings) / len(readings)
    variance = sum((item["kwh"] - mean) ** 2 for item in readings) / len(readings)
    limit = mean + 2 * math.sqrt(variance)

    stat_c = {"tp": 0, "fp": 0, "tn": 0, "fn": 0}
    ww_c = {"tp": 0, "fp": 0, "tn": 0, "fn": 0}
    records = 0
    labelled = 0

    def tally(box: dict[str, int], flagged: bool, truth: bool) -> None:
        if flagged and truth:
            box["tp"] += 1
        elif flagged:
            box["fp"] += 1
        elif truth:
            box["fn"] += 1
        else:
            box["tn"] += 1

    for row in analyzed:
        if row["severity"] == "Insufficient":
            continue
        records += 1
        truth = row["t"] in labels
        if truth:
            labelled += 1
        tally(stat_c, row["kwh"] > limit, truth)
        tally(ww_c, is_anomaly(row["severity"]), truth)

    isolation_forest: dict[str, int | float | None] | None = None
    try:
        from ml_engine import evaluate_isolation_forest

        isolation_forest = evaluate_isolation_forest(readings, labels)
    except ImportError:
        isolation_forest = None

    return {
        "records": records,
        "excluded": len(analyzed) - records,
        "labelled": labelled,
        "thresholdValue": round_to(limit, 2),
        "statistical": metrics_from(stat_c),
        "wattwatch": metrics_from(ww_c),
        "isolationForest": isolation_forest,
        "mlAvailable": isolation_forest is not None,
    }


def alerts_to_csv(alerts: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "timestamp",
            "building",
            "actual_kwh",
            "expected_kwh",
            "deviation_pct",
            "excess_kwh",
            "severity",
            "status",
            "method",
            "occupancy",
            "night",
            "weekend",
            "low_occupancy",
            "sudden",
            "explanation",
        ]
    )
    for a in alerts:
        writer.writerow(
            [
                a["id"],
                a.get("timestamp") or fmt_timestamp(a["t"]),
                a["building"],
                a["actual"],
                a["expected"],
                a["deviation"],
                a["excess"],
                a["severity"],
                a["status"],
                a["method"],
                "" if a["occupancy"] is None else a["occupancy"],
                a["night"],
                a["weekend"],
                a["lowOccupancy"],
                a["sudden"],
                a["explanation"],
            ]
        )
    return buf.getvalue()


def inspections_to_csv(inspections: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "alert_id",
            "building",
            "title",
            "assigned_to",
            "priority",
            "due_date",
            "status",
            "notes",
            "findings",
            "created_at",
            "updated_at",
        ]
    )
    for item in inspections:
        writer.writerow(
            [
                item["id"],
                item["alertId"] or "",
                item["building"],
                item["title"],
                item["assignedTo"],
                item["priority"],
                item["dueDate"],
                item["status"],
                item["notes"],
                item["findings"],
                fmt_timestamp(item["createdAt"]),
                fmt_timestamp(item["updatedAt"]),
            ]
        )
    return buf.getvalue()
