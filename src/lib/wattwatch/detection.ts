import type {
  Alert,
  AnalyzedReading,
  BaselineMethod,
  Reading,
  ReadingClass,
  Severity,
} from "./types";
import { DAY, hourOf, isWeekend } from "./time";

/** Demonstration settings, not industry-standard thresholds. */
export const THRESHOLDS: { severity: Severity; min: number }[] = [
  { severity: "Critical", min: 60 },
  { severity: "High", min: 40 },
  { severity: "Medium", min: 25 },
  { severity: "Low", min: 15 },
];
export const WINDOW = 7;
export const MIN_COMPARABLE = 3;
export const MIN_SEQUENTIAL = 4;

const round1 = (n: number) => Math.round(n * 10) / 10;

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  if (s.length === 0) return 0;
  return s.length % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

export const deviationPct = (actual: number, expected: number) =>
  ((actual - expected) / expected) * 100;

export const excessKwh = (actual: number, expected: number) => Math.max(0, actual - expected);

export function classify(deviation: number): Severity | "Normal" {
  for (const t of THRESHOLDS) if (deviation >= t.min) return t.severity;
  return "Normal";
}

/**
 * Rule-based detection. For every building the readings are sorted by time and each one is
 * compared with the median of up to seven earlier readings, never including itself.
 * With a week or more of data the earlier readings are comparable periods (same hour of day,
 * same weekday/weekend type); shorter series use the seven readings immediately before.
 */
export function analyzeReadings(readings: Reading[]): AnalyzedReading[] {
  const groups = new Map<string, Reading[]>();
  for (const r of readings) {
    const list = groups.get(r.building) ?? [];
    list.push(r);
    groups.set(r.building, list);
  }
  const out: AnalyzedReading[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => a.t - b.t);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (!first || !last) continue;
    const method: BaselineMethod =
      last.t - first.t >= 7 * DAY && sorted.length >= 96 ? "comparable" : "sequential";
    const minBasis = method === "comparable" ? MIN_COMPARABLE : MIN_SEQUENTIAL;
    const history = new Map<number, number[]>();
    const sequence: number[] = [];
    for (const r of sorted) {
      let basis: number[];
      if (method === "comparable") {
        const key = hourOf(r.t) * 2 + (isWeekend(r.t) ? 1 : 0);
        const h = history.get(key) ?? [];
        basis = h.slice(-WINDOW);
        h.push(r.kwh);
        history.set(key, h);
      } else {
        basis = sequence.slice(-WINDOW);
        sequence.push(r.kwh);
      }
      const expected = basis.length >= minBasis ? round1(median(basis)) : 0;
      if (expected <= 0) {
        out.push({ ...r, expected: null, deviation: null, excess: 0, severity: "Insufficient", basis, method });
        continue;
      }
      const deviation = round1(deviationPct(r.kwh, expected));
      const severity: ReadingClass = classify(deviation);
      out.push({
        ...r,
        expected,
        deviation,
        excess: severity === "Normal" ? 0 : round1(excessKwh(r.kwh, expected)),
        severity,
        basis,
        method,
      });
    }
  }
  out.sort((a, b) => a.t - b.t || a.building.localeCompare(b.building));
  return out;
}

export const isAnomaly = (s: ReadingClass): s is Severity => s !== "Normal" && s !== "Insufficient";

const DEGREE: Record<Severity, string> = {
  Critical: "far",
  High: "significantly",
  Medium: "noticeably",
  Low: "moderately",
};

export const basisLabel = (method: BaselineMethod, t: number, count: number) =>
  method === "isolation_forest"
    ? `Isolation Forest ML score against a ${count}-reading rolling baseline`
    : method === "comparable"
      ? `median of the previous ${count} readings at the same hour on ${isWeekend(t) ? "weekend days" : "weekdays"}`
      : `median of the ${count} readings immediately before`;

/** Turns anomalous readings into alerts, keeping the status of alerts that already existed. */
export function buildAlerts(analyzed: AnalyzedReading[], previous: Alert[]): Alert[] {
  const prevStatus = new Map(previous.map((a) => [a.key, a.status]));
  const maxOcc = new Map<string, number>();
  for (const r of analyzed) {
    if (r.occupancy !== null) maxOcc.set(r.building, Math.max(maxOcc.get(r.building) ?? 0, r.occupancy));
  }
  const lastClass = new Map<string, ReadingClass>();
  const alerts: Alert[] = [];
  for (const r of analyzed) {
    const before = lastClass.get(r.building);
    lastClass.set(r.building, r.severity);
    if (!isAnomaly(r.severity) || r.expected === null || r.deviation === null) continue;
    const hour = hourOf(r.t);
    const night = hour >= 22 || hour < 6;
    const weekend = isWeekend(r.t);
    const peakOcc = maxOcc.get(r.building) ?? 0;
    const lowOccupancy = r.occupancy !== null && peakOcc > 0 && r.occupancy < peakOcc * 0.25;
    const sudden = r.deviation >= 40 && (before === undefined || !isAnomaly(before));
    const key = `${r.building}|${r.t}`;

    const context: string[] = [];
    if (night) context.push("The reading falls outside normal building hours.");
    else if (weekend) context.push("The reading falls on a weekend.");
    if (lowOccupancy) context.push(`Recorded occupancy was low (${r.occupancy} people).`);
    if (sudden) context.push("The increase was abrupt: the previous reading was within the normal range.");

    const investigation = [
      night ? "Check equipment operating after hours." : "Review HVAC operating schedules.",
      lowOccupancy
        ? "Review HVAC and lighting schedules against actual occupancy."
        : "Review occupancy changes or scheduled events.",
      sudden ? "Inspect equipment with unusual operating loads." : "Compare with recent readings for a developing trend.",
      "Verify meter readings.",
    ];

    alerts.push({
      id: `WW-${String(alerts.length + 1).padStart(3, "0")}`,
      key,
      t: r.t,
      building: r.building,
      actual: r.kwh,
      expected: r.expected,
      deviation: r.deviation,
      excess: r.excess,
      severity: r.severity,
      status: prevStatus.get(key) ?? "Open",
      explanation: [
        `Electricity consumption is ${DEGREE[r.severity]} above the calculated historical baseline.`,
        `The meter recorded ${r.kwh} kWh against an expected ${r.expected} kWh (${basisLabel(r.method, r.t, r.basis.length)}).`,
        ...context,
      ].join(" "),
      investigation,
      occupancy: r.occupancy,
      basisCount: r.basis.length,
      method: r.method,
      night,
      weekend,
      lowOccupancy,
      sudden,
    });
  }
  return alerts;
}
