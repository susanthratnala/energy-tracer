import { ACADEMIC, generateSeries, type Injection } from "./demo-data";
import { analyzeReadings, isAnomaly } from "./detection";

export interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}
export interface Metrics extends Confusion {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  fpr: number | null;
}

const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

export function metricsFrom(c: Confusion): Metrics {
  const precision = ratio(c.tp, c.tp + c.fp);
  const recall = ratio(c.tp, c.tp + c.fn);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);
  return { ...c, precision, recall, f1, fpr: ratio(c.fp, c.fp + c.tn) };
}

const EVAL_INJECTIONS: Injection[] = [
  [8, 2, 2, 2.2],
  [9, 13, 2, 1.32],
  [10, 23, 1, 1.6],
  [11, 10, 1, 1.12],
  [13, 12, 3, 1.75],
  [15, 3, 1, 1.45],
  [16, 15, 2, 1.18],
  [17, 20, 2, 1.55],
  [18, 9, 1, 1.25],
  [20, 14, 2, 1.9],
  [21, 1, 2, 1.28],
  [22, 11, 1, 1.14],
  [23, 16, 2, 1.4],
  [24, 5, 1, 2.0],
  [25, 13, 1, 1.22],
  [26, 21, 2, 1.7],
  [27, 10, 2, 1.35],
];

export interface EvaluationResult {
  records: number;
  excluded: number;
  labelled: number;
  thresholdValue: number;
  statistical: Metrics;
  wattwatch: Metrics;
  isolationForest?: Metrics | null;
  mlAvailable?: boolean;
}

/**
 * Scores two detectors on a labelled synthetic series. Labels come from the generator
 * (readings it deliberately inflated); nothing here is a stored or hand-written figure.
 */
export function runEvaluation(): EvaluationResult {
  const { readings, labels } = generateSeries({
    profile: ACADEMIC,
    start: Date.UTC(2026, 8, 6),
    days: 28,
    seed: 77031,
    injections: EVAL_INJECTIONS,
    variationChance: 0.03,
  });
  const analyzed = analyzeReadings(readings);

  // A. Simple statistical threshold: one global limit of mean + 2 standard deviations.
  const mean = readings.reduce((s, r) => s + r.kwh, 0) / readings.length;
  const sd = Math.sqrt(readings.reduce((s, r) => s + (r.kwh - mean) ** 2, 0) / readings.length);
  const limit = mean + 2 * sd;

  const a: Confusion = { tp: 0, fp: 0, tn: 0, fn: 0 };
  const b: Confusion = { tp: 0, fp: 0, tn: 0, fn: 0 };
  let records = 0;
  let labelled = 0;
  const tally = (c: Confusion, flagged: boolean, truth: boolean) => {
    if (flagged && truth) c.tp++;
    else if (flagged) c.fp++;
    else if (truth) c.fn++;
    else c.tn++;
  };
  for (const r of analyzed) {
    // Both detectors are scored on the same records: those with enough history for a baseline.
    if (r.severity === "Insufficient") continue;
    records++;
    const truth = labels.has(r.t);
    if (truth) labelled++;
    tally(a, r.kwh > limit, truth);
    tally(b, isAnomaly(r.severity), truth);
  }
  return {
    records,
    excluded: analyzed.length - records,
    labelled,
    thresholdValue: limit,
    statistical: metricsFrom(a),
    wattwatch: metricsFrom(b),
  };
}

export function impact(actual: number, expected: number, tariff: number) {
  const excess = Math.max(0, actual - expected);
  return { excess, cost: excess * Math.max(0, tariff) };
}
