import type { Alert, AnalyzedReading, RangeKey, Severity } from "./types";
import { SEVERITIES } from "./types";
import { DAY, HOUR, dayStart, fmtDay, fmtHour, fmtMonth, hourOf, isWeekend, monthStart, weekStart } from "./time";
import { isAnomaly } from "./detection";

export const RANGE_LABEL: Record<RangeKey, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  all: "All data",
};
export const RANGE_MS: Record<RangeKey, number> = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, all: Infinity };

/** Ranges are measured back from the latest reading in the dataset, not from today's date. */
export const rangeStart = (range: RangeKey, latest: number) =>
  range === "all" ? -Infinity : latest - RANGE_MS[range] + HOUR;

export function filterRows<T extends { t: number; building: string }>(
  rows: T[],
  building: string,
  from: number,
  to = Infinity,
): T[] {
  return rows.filter((r) => r.t >= from && r.t <= to && (building === "all" || r.building === building));
}

export interface Kpis {
  total: number;
  expected: number;
  anomalies: number;
  excess: number;
}
export function computeKpis(rows: AnalyzedReading[], alerts: Alert[]): Kpis {
  return {
    total: rows.reduce((s, r) => s + r.kwh, 0),
    expected: rows.reduce((s, r) => s + (r.expected ?? r.kwh), 0),
    anomalies: alerts.length,
    excess: alerts.reduce((s, a) => s + a.excess, 0),
  };
}

export interface SeriesPoint {
  t: number;
  actual: number;
  expected: number | null;
  anomaly: number | null;
}
export function seriesByTime(rows: AnalyzedReading[], maxPoints = 900): SeriesPoint[] {
  const map = new Map<number, { actual: number; expected: number; missing: boolean; anomaly: boolean }>();
  for (const r of rows) {
    const p = map.get(r.t) ?? { actual: 0, expected: 0, missing: false, anomaly: false };
    p.actual += r.kwh;
    if (r.expected === null) p.missing = true;
    else p.expected += r.expected;
    if (isAnomaly(r.severity)) p.anomaly = true;
    map.set(r.t, p);
  }
  const points = [...map.entries()].sort((a, b) => a[0] - b[0]);
  const size = Math.max(1, Math.ceil(points.length / maxPoints));
  const out: SeriesPoint[] = [];
  for (let i = 0; i < points.length; i += size) {
    const chunk = points.slice(i, i + size);
    const first = chunk[0];
    if (!first) continue;
    const actual = chunk.reduce((s, [, p]) => s + p.actual, 0);
    const missing = chunk.some(([, p]) => p.missing);
    out.push({
      t: first[0],
      actual: Math.round(actual * 10) / 10,
      expected: missing ? null : Math.round(chunk.reduce((s, [, p]) => s + p.expected, 0) * 10) / 10,
      anomaly: chunk.some(([, p]) => p.anomaly) ? Math.round(actual * 10) / 10 : null,
    });
  }
  return out;
}

export const severityCounts = (alerts: Alert[]): { severity: Severity; count: number }[] =>
  SEVERITIES.map((severity) => ({ severity, count: alerts.filter((a) => a.severity === severity).length }));

export interface Bucket {
  t: number;
  label: string;
  actual: number;
  expected: number;
}
export type Grain = "daily" | "weekly" | "monthly";
export function totalsBy(rows: AnalyzedReading[], grain: Grain): Bucket[] {
  const start = grain === "daily" ? dayStart : grain === "weekly" ? weekStart : monthStart;
  const map = new Map<number, Bucket>();
  for (const r of rows) {
    const t = start(r.t);
    const b =
      map.get(t) ??
      { t, label: grain === "monthly" ? fmtMonth(t) : grain === "weekly" ? `Wk of ${fmtDay(t)}` : fmtDay(t), actual: 0, expected: 0 };
    b.actual += r.kwh;
    b.expected += r.expected ?? r.kwh;
    map.set(t, b);
  }
  return [...map.values()]
    .sort((a, b) => a.t - b.t)
    .map((b) => ({ ...b, actual: Math.round(b.actual), expected: Math.round(b.expected) }));
}

export function byBuilding(rows: AnalyzedReading[]): { building: string; actual: number; expected: number }[] {
  const map = new Map<string, { building: string; actual: number; expected: number }>();
  for (const r of rows) {
    const b = map.get(r.building) ?? { building: r.building, actual: 0, expected: 0 };
    b.actual += r.kwh;
    b.expected += r.expected ?? r.kwh;
    map.set(r.building, b);
  }
  return [...map.values()].map((b) => ({ ...b, actual: Math.round(b.actual), expected: Math.round(b.expected) }));
}

/** Average consumption per hour of day, summed across the selected buildings. */
export function hourlyProfile(rows: AnalyzedReading[]): { hour: number; label: string; avg: number; peak: boolean }[] {
  const sums = new Array<number>(24).fill(0);
  const slots = Array.from({ length: 24 }, () => new Set<number>());
  for (const r of rows) {
    const h = hourOf(r.t);
    sums[h] = (sums[h] ?? 0) + r.kwh;
    slots[h]?.add(dayStart(r.t));
  }
  const avgs = sums.map((s, h) => {
    const n = slots[h]?.size ?? 0;
    return n === 0 ? 0 : s / n;
  });
  const top = new Set(
    avgs
      .map((avg, hour) => ({ avg, hour }))
      .sort((a, b) => b.avg - a.avg)
      .slice(0, 3)
      .filter((x) => x.avg > 0)
      .map((x) => x.hour),
  );
  return avgs.map((avg, hour) => ({ hour, label: fmtHour(hour), avg: Math.round(avg * 10) / 10, peak: top.has(hour) }));
}

export function trendSeries(rows: AnalyzedReading[]): { t: number; label: string; actual: number; average: number | null }[] {
  const days = totalsBy(rows, "daily");
  return days.map((d, i) => {
    const window = days.slice(Math.max(0, i - 6), i + 1);
    return {
      t: d.t,
      label: d.label,
      actual: d.actual,
      average: window.length >= 3 ? Math.round(window.reduce((s, x) => s + x.actual, 0) / window.length) : null,
    };
  });
}

const pct = (a: number, b: number) => ((a - b) / b) * 100;
const signed = (n: number) => `${Math.abs(n).toFixed(1)}%`;

/** Sentences calculated from the loaded data for the selected building and period. */
export function buildInsights(args: {
  rows: AnalyzedReading[];
  previousRows: AnalyzedReading[];
  alerts: Alert[];
  periodLabel: string;
  hasPreviousPeriod: boolean;
}): string[] {
  const { rows, previousRows, alerts } = args;
  if (rows.length === 0) return ["There are no readings in the selected period."];
  const out: string[] = [];
  const total = rows.reduce((s, r) => s + r.kwh, 0);
  const compared = rows.filter((r) => r.expected !== null);
  if (compared.length > 0) {
    const actual = compared.reduce((s, r) => s + r.kwh, 0);
    const expected = compared.reduce((s, r) => s + (r.expected ?? 0), 0);
    const d = pct(actual, expected);
    out.push(
      Math.abs(d) < 1
        ? `Consumption in the ${args.periodLabel.toLowerCase()} was in line with the historical baseline (${Math.round(actual).toLocaleString("en-US")} kWh against ${Math.round(expected).toLocaleString("en-US")} kWh expected).`
        : `Consumption ${d > 0 ? "increased" : "decreased"} during the selected period compared with the historical baseline: ${signed(d)} ${d > 0 ? "above" : "below"} the ${Math.round(expected).toLocaleString("en-US")} kWh expected.`,
    );
  } else {
    out.push("There is not enough history in this period to calculate a baseline yet.");
  }
  if (args.hasPreviousPeriod && previousRows.length > 0) {
    const prev = previousRows.reduce((s, r) => s + r.kwh, 0);
    const d = pct(total, prev);
    out.push(
      `Compared with the preceding period of the same length, consumption was ${signed(d)} ${d >= 0 ? "higher" : "lower"} (${Math.round(prev).toLocaleString("en-US")} kWh previously).`,
    );
  }
  const profile = hourlyProfile(rows);
  const peak = [...profile].sort((a, b) => b.avg - a.avg)[0];
  if (peak && peak.avg > 0) {
    out.push(`Demand peaks around ${peak.label}–${fmtHour((peak.hour + 1) % 24)}, averaging ${peak.avg.toFixed(1)} kWh in that hour.`);
  }
  const days = totalsBy(rows, "daily");
  const wd = days.filter((d) => !isWeekend(d.t));
  const we = days.filter((d) => isWeekend(d.t));
  if (wd.length > 0 && we.length > 0) {
    const a = wd.reduce((s, d) => s + d.actual, 0) / wd.length;
    const b = we.reduce((s, d) => s + d.actual, 0) / we.length;
    out.push(`Weekdays average ${Math.round(a).toLocaleString("en-US")} kWh per day; weekend days average ${Math.round(b).toLocaleString("en-US")} kWh (${signed(pct(b, a))} ${b <= a ? "lower" : "higher"}).`);
  }
  const split = byBuilding(rows).sort((a, b) => b.actual - a.actual);
  const lead = split[0];
  if (split.length > 1 && lead) {
    out.push(`${lead.building} accounts for ${((lead.actual / total) * 100).toFixed(0)}% of consumption in this period.`);
  }
  if (alerts.length > 0) {
    const excess = alerts.reduce((s, a) => s + a.excess, 0);
    out.push(`${alerts.length} reading${alerts.length === 1 ? " was" : "s were"} flagged as anomalous, with ${Math.round(excess).toLocaleString("en-US")} kWh above the baseline in total.`);
  } else {
    out.push("No anomalous readings were flagged in this period.");
  }
  return out;
}
