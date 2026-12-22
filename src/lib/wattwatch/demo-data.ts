import type { Reading } from "./types";
import { DAY, HOUR, fmtCsv } from "./time";

/** Seeded pseudo-random generator so the synthetic data is identical on every load. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BuildingProfile {
  name: string;
  night: number;
  peak: number;
  weekendFactor: number;
  maxOccupancy: number;
  shape: number[];
}

const ACADEMIC_SHAPE = [
  0, 0, 0, 0, 0, 0.05, 0.2, 0.45, 0.75, 0.9, 0.95, 1, 0.95, 1, 1, 0.95, 0.85, 0.7, 0.5, 0.35, 0.25,
  0.15, 0.08, 0.03,
];
const ADMIN_SHAPE = [
  0, 0, 0, 0, 0, 0, 0.05, 0.2, 0.6, 0.95, 1, 1, 0.9, 0.95, 1, 0.95, 0.85, 0.5, 0.25, 0.1, 0.05, 0,
  0, 0,
];

export const ACADEMIC: BuildingProfile = {
  name: "Academic Block",
  night: 30,
  peak: 88,
  weekendFactor: 0.35,
  maxOccupancy: 900,
  shape: ACADEMIC_SHAPE,
};
export const ADMIN: BuildingProfile = {
  name: "Administrative Block",
  night: 14,
  peak: 46,
  weekendFactor: 0.2,
  maxOccupancy: 140,
  shape: ADMIN_SHAPE,
};

/** [day index, first hour, number of hours, multiplier] */
export type Injection = [number, number, number, number];

export interface SeriesOptions {
  profile: BuildingProfile;
  start: number;
  days: number;
  seed: number;
  injections: Injection[];
  /** Chance per reading of unlabelled normal operational variation (10–20% higher). */
  variationChance?: number;
}

export interface GeneratedSeries {
  readings: Reading[];
  /** Timestamps of deliberately injected anomalous readings. */
  labels: Set<number>;
}

export function generateSeries(opts: SeriesOptions): GeneratedSeries {
  const rand = mulberry32(opts.seed);
  const { profile } = opts;
  const multipliers = new Map<number, number>();
  for (const [day, hour, length, mult] of opts.injections) {
    for (let i = 0; i < length; i++) multipliers.set(day * 24 + hour + i, mult);
  }
  const readings: Reading[] = [];
  const labels = new Set<number>();
  for (let i = 0; i < opts.days * 24; i++) {
    const t = opts.start + i * HOUR;
    const hour = i % 24;
    const dow = new Date(t).getUTCDay();
    const weekend = dow === 0 || dow === 6;
    const f = (profile.shape[hour] ?? 0) * (weekend ? profile.weekendFactor : 1);
    const r1 = rand();
    const r2 = rand();
    const r3 = rand();
    const r4 = rand();
    let kwh = (profile.night + (profile.peak - profile.night) * f) * (1 + (r1 - 0.5) * 0.1);
    if (opts.variationChance && r4 < opts.variationChance) kwh *= 1.1 + r2 * 0.1;
    const mult = multipliers.get(i);
    if (mult !== undefined) {
      kwh *= mult;
      labels.add(t);
    }
    const occupancy = Math.round(
      profile.maxOccupancy * (profile.shape[hour] ?? 0) * (weekend ? 0.12 : 1) * (0.9 + r2 * 0.2) +
        2 +
        r3 * 6,
    );
    const temperature =
      Math.round((24 + 4 * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + (r3 - 0.5)) * 10) / 10;
    readings.push({
      t,
      kwh: Math.round(kwh * 10) / 10,
      building: profile.name,
      occupancy,
      temperature,
    });
  }
  return { readings, labels };
}

export const DEMO_START = Date.UTC(2026, 10, 22);
export const DEMO_DAYS = 30;
export const DEMO_FILE_NAME = "wattwatch-campus-demo.csv";

const ACADEMIC_INJECTIONS: Injection[] = [
  [9, 2, 2, 2.3],
  [11, 14, 2, 1.3],
  [16, 22, 2, 1.5],
  [20, 11, 3, 1.7],
  [24, 9, 1, 1.2],
  [26, 1, 2, 1.9],
  [28, 15, 2, 1.45],
  [29, 19, 2, 1.65],
];
const ADMIN_INJECTIONS: Injection[] = [
  [10, 3, 1, 2.5],
  [14, 10, 3, 1.8],
  [18, 13, 1, 1.28],
  [23, 20, 3, 1.5],
  [25, 11, 1, 1.35],
  [27, 14, 1, 1.2],
  [29, 4, 2, 2.0],
];

const HEADER = "timestamp,kwh,building,occupancy,temperature";
const line = (r: Reading, kwh: string = String(r.kwh)) =>
  `${fmtCsv(r.t)},${kwh},${r.building},${r.occupancy ?? ""},${r.temperature ?? ""}`;

/**
 * The raw demo file, including deliberate data-quality defects (missing hours, blank and
 * negative values, duplicate timestamps) so the validation step has something to report.
 */
export function buildDemoCsv(): string {
  const series = [
    generateSeries({ profile: ACADEMIC, start: DEMO_START, days: DEMO_DAYS, seed: 20261122, injections: ACADEMIC_INJECTIONS }),
    generateSeries({ profile: ADMIN, start: DEMO_START, days: DEMO_DAYS, seed: 918273, injections: ADMIN_INJECTIONS }),
  ];
  // [building index, day, hour]
  const dropped = new Set(["0-3-4", "0-12-16", "0-19-7", "1-5-13", "1-17-22", "1-22-2"]);
  const blank = new Set(["0-7-10", "1-8-15", "1-21-9"]);
  const negative = new Set(["0-15-5"]);
  const duplicated = new Set(["0-6-12", "0-18-20", "1-13-8", "1-26-17"]);
  const lines: string[] = [HEADER];
  for (let i = 0; i < DEMO_DAYS * 24; i++) {
    series.forEach((s, b) => {
      const r = s.readings[i];
      if (!r) return;
      const key = `${b}-${Math.floor(i / 24)}-${i % 24}`;
      if (dropped.has(key)) return;
      if (blank.has(key)) lines.push(line(r, ""));
      else if (negative.has(key)) lines.push(line(r, "-12.4"));
      else lines.push(line(r));
      if (duplicated.has(key)) lines.push(line(r));
    });
  }
  return lines.join("\n");
}

export const SAMPLE_FILE_NAME = "wattwatch-sample.csv";

/** A smaller file users can download, edit and upload: 14 days for one building. */
export function buildSampleCsv(): string {
  const start = Date.UTC(2026, 11, 1);
  const s = generateSeries({
    profile: ACADEMIC,
    start,
    days: 14,
    seed: 4242,
    injections: [
      [9, 3, 1, 2.6],
      [10, 14, 2, 1.4],
      [12, 22, 1, 1.7],
    ],
  });
  const lines = [HEADER];
  s.readings.forEach((r, i) => {
    if (i === 100) return; // one missing hour
    lines.push(i === 150 ? line(r, "") : line(r));
    if (i === 200) lines.push(line(r)); // one duplicate
  });
  return lines.join("\n");
}

export { DAY };
