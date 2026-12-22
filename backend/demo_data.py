"""Deterministic synthetic campus dataset generator (mirrors ``demo-data.ts``).

Uses the exact same ``mulberry32`` PRNG, building profiles, and anomaly
injections as the frontend so ``POST /api/demo/reset`` and
``GET /api/evaluation`` produce matching results.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from analytics import HOUR_MS, fmt_timestamp

DEMO_FILE_NAME = "wattwatch-campus-demo.csv"
DEMO_START_MS = int(datetime(2026, 11, 22, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
DEMO_DAYS = 30
EVAL_START_MS = int(datetime(2026, 9, 6, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

ACADEMIC_SHAPE = [
    0, 0, 0, 0, 0, 0.05, 0.2, 0.45, 0.75, 0.9, 0.95, 1,
    0.95, 1, 1, 0.95, 0.85, 0.7, 0.5, 0.35, 0.25, 0.15, 0.08, 0.03,
]
ADMIN_SHAPE = [
    0, 0, 0, 0, 0, 0, 0.05, 0.2, 0.6, 0.95, 1, 1,
    0.9, 0.95, 1, 0.95, 0.85, 0.5, 0.25, 0.1, 0.05, 0, 0, 0,
]

ACADEMIC: dict[str, Any] = {
    "name": "Academic Block",
    "night": 30,
    "peak": 88,
    "weekendFactor": 0.35,
    "maxOccupancy": 900,
    "shape": ACADEMIC_SHAPE,
}
ADMIN: dict[str, Any] = {
    "name": "Administrative Block",
    "night": 14,
    "peak": 46,
    "weekendFactor": 0.2,
    "maxOccupancy": 140,
    "shape": ADMIN_SHAPE,
}

ACADEMIC_INJECTIONS = [
    (9, 2, 2, 2.3),
    (11, 14, 2, 1.3),
    (16, 22, 2, 1.5),
    (20, 11, 3, 1.7),
    (24, 9, 1, 1.2),
    (26, 1, 2, 1.9),
    (28, 15, 2, 1.45),
    (29, 19, 2, 1.65),
]
ADMIN_INJECTIONS = [
    (10, 3, 1, 2.5),
    (14, 10, 3, 1.8),
    (18, 13, 1, 1.28),
    (23, 20, 3, 1.5),
    (25, 11, 1, 1.35),
    (27, 14, 1, 1.2),
    (29, 4, 2, 2.0),
]
EVAL_INJECTIONS = [
    (8, 2, 2, 2.2),
    (9, 13, 2, 1.32),
    (10, 23, 1, 1.6),
    (11, 10, 1, 1.12),
    (13, 12, 3, 1.75),
    (15, 3, 1, 1.45),
    (16, 15, 2, 1.18),
    (17, 20, 2, 1.55),
    (18, 9, 1, 1.25),
    (20, 14, 2, 1.9),
    (21, 1, 2, 1.28),
    (22, 11, 1, 1.14),
    (23, 16, 2, 1.4),
    (24, 5, 1, 2.0),
    (25, 13, 1, 1.22),
    (26, 21, 2, 1.7),
    (27, 10, 2, 1.35),
]


def _imul(a: int, b: int) -> int:
    return ((a & 0xFFFFFFFF) * (b & 0xFFFFFFFF)) & 0xFFFFFFFF


def mulberry32(seed: int):
    state = seed & 0xFFFFFFFF

    def next_rand() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = state
        t = _imul(t ^ (t >> 15), t | 1)
        t = (t ^ (t + _imul(t ^ (t >> 7), t | 61))) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return next_rand


def generate_series(
    profile: dict[str, Any],
    start_ms: int,
    days: int,
    seed: int,
    injections: list[tuple[int, int, int, float]],
    variation_chance: float = 0.0,
) -> tuple[list[dict[str, Any]], set[int]]:
    rand = mulberry32(seed)
    multipliers: dict[int, float] = {}
    for day, hour, length, mult in injections:
        for offset in range(length):
            multipliers[day * 24 + hour + offset] = mult

    readings: list[dict[str, Any]] = []
    labels: set[int] = set()
    import math

    for i in range(days * 24):
        t_ms = start_ms + i * HOUR_MS
        hour = i % 24
        dow = datetime.fromtimestamp(t_ms / 1000, tz=timezone.utc).weekday()
        weekend = dow >= 5
        factor = profile["shape"][hour] * (profile["weekendFactor"] if weekend else 1.0)
        r1, r2, r3, r4 = rand(), rand(), rand(), rand()
        kwh = (profile["night"] + (profile["peak"] - profile["night"]) * factor) * (
            1 + (r1 - 0.5) * 0.1
        )
        if variation_chance and r4 < variation_chance:
            kwh *= 1.1 + r2 * 0.1
        if i in multipliers:
            kwh *= multipliers[i]
            labels.add(t_ms)
        occupancy = round(
            profile["maxOccupancy"]
            * profile["shape"][hour]
            * (0.12 if weekend else 1.0)
            * (0.9 + r2 * 0.2)
            + 2
            + r3 * 6
        )
        temperature = round(
            24 + 4 * math.sin(((hour - 9) / 24) * 2 * math.pi) + (r3 - 0.5), 1
        )
        readings.append(
            {
                "t": t_ms,
                "kwh": round(kwh, 1),
                "building": profile["name"],
                "occupancy": occupancy,
                "temperature": temperature,
            }
        )
    return readings, labels


def build_demo_csv() -> str:
    academic_rows, _ = generate_series(
        ACADEMIC, DEMO_START_MS, DEMO_DAYS, 20261122, ACADEMIC_INJECTIONS
    )
    admin_rows, _ = generate_series(
        ADMIN, DEMO_START_MS, DEMO_DAYS, 918273, ADMIN_INJECTIONS
    )
    series = [academic_rows, admin_rows]
    dropped = {"0-3-4", "0-12-16", "0-19-7", "1-5-13", "1-17-22", "1-22-2"}
    blank = {"0-7-10", "1-8-15", "1-21-9"}
    negative = {"0-15-5"}
    duplicated = {"0-6-12", "0-18-20", "1-13-8", "1-26-17"}

    def row_line(item: dict[str, Any], kwh_override: str | None = None) -> str:
        val = str(item["kwh"]) if kwh_override is None else kwh_override
        return f"{fmt_timestamp(item['t'])},{val},{item['building']},{item['occupancy']},{item['temperature']}"

    lines = ["timestamp,kwh,building,occupancy,temperature"]
    for i in range(DEMO_DAYS * 24):
        for b_idx, rows in enumerate(series):
            item = rows[i]
            key = f"{b_idx}-{i // 24}-{i % 24}"
            if key in dropped:
                continue
            if key in blank:
                lines.append(row_line(item, ""))
            elif key in negative:
                lines.append(row_line(item, "-12.4"))
            else:
                lines.append(row_line(item))
            if key in duplicated:
                lines.append(row_line(item))
    return "\n".join(lines)
