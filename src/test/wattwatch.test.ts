import { describe, expect, it } from "vitest";
import { validateCsv } from "@/lib/wattwatch/csv";
import { buildDemoCsv } from "@/lib/wattwatch/demo-data";
import { analyzeReadings, buildAlerts, classify, deviationPct, excessKwh } from "@/lib/wattwatch/detection";
import { impact, metricsFrom, runEvaluation } from "@/lib/wattwatch/evaluation";
import { benchmarkBuildings, carbonImpact, dailyForecast, forecastDemand, monthlyEnergyProjection, projectBill } from "@/lib/wattwatch/planning";
import { buildRecommendations } from "@/lib/wattwatch/recommendations";
import type { Reading } from "@/lib/wattwatch/types";

const HOUR = 3_600_000;
const series = (values: number[]): Reading[] =>
  values.map((kwh, i) => ({ t: Date.UTC(2026, 11, 1) + i * HOUR, kwh, building: "B", occupancy: null, temperature: null }));

describe("anomaly thresholds", () => {
  it("classifies deviation by the demonstration thresholds", () => {
    expect(classify(14.9)).toBe("Normal");
    expect(classify(15)).toBe("Low");
    expect(classify(25)).toBe("Medium");
    expect(classify(40)).toBe("High");
    expect(classify(60)).toBe("Critical");
  });
  it("computes deviation and excess for the brief's example", () => {
    expect(deviationPct(150, 100)).toBe(50);
    expect(classify(50)).toBe("High");
    expect(excessKwh(150, 100)).toBe(50);
    expect(excessKwh(80, 100)).toBe(0);
  });
});

describe("baseline", () => {
  it("uses the median of the previous seven readings, excluding the current one", () => {
    const out = analyzeReadings(series([100, 100, 100, 100, 100, 100, 100, 150]));
    const last = out[out.length - 1];
    expect(last?.expected).toBe(100);
    expect(last?.deviation).toBe(50);
    expect(last?.severity).toBe("High");
    expect(last?.excess).toBe(50);
  });
  it("labels readings without enough history instead of flagging them", () => {
    const out = analyzeReadings(series([10, 500, 20]));
    expect(out.every((r) => r.severity === "Insufficient")).toBe(true);
  });
  it("does not flag when the expected value is zero", () => {
    const out = analyzeReadings(series([0, 0, 0, 0, 0, 40]));
    expect(out[out.length - 1]?.severity).toBe("Insufficient");
  });
});

describe("csv validation", () => {
  it("rejects files missing required columns", () => {
    expect(validateCsv("time,value\n2026-12-01 00:00,4", "x.csv").fileError).toMatch(/timestamp, kwh/);
  });
  it("separates invalid, duplicate and valid rows", () => {
    const csv = ["timestamp,kwh", "2026-12-01 00:00,45", "2026-12-01 00:00,45", "not-a-date,40", "2026-12-01 02:00,", "2026-12-01 03:00,-5", "2026-12-01 04:00,41"].join("\n");
    const r = validateCsv(csv, "x.csv");
    expect(r.summary).toMatchObject({ total: 6, valid: 2, invalid: 3, duplicates: 1, missingValues: 1 });
  });
});

describe("demo dataset", () => {
  const v = validateCsv(buildDemoCsv(), "demo.csv");
  const alerts = buildAlerts(analyzeReadings(v.valid), []);
  it("covers 30 days for two buildings and is reproducible", () => {
    expect(v.buildings).toEqual(["Academic Block", "Administrative Block"]);
    expect(buildDemoCsv()).toBe(buildDemoCsv());
    expect(v.summary.duplicates).toBeGreaterThan(0);
    expect(v.summary.gaps).toBeGreaterThan(0);
  });
  it("generates alerts whose numbers follow the formulas", () => {
    expect(alerts.length).toBeGreaterThan(0);
    for (const a of alerts) {
      expect(a.deviation).toBeGreaterThanOrEqual(15);
      expect(a.excess).toBeCloseTo(a.actual - a.expected, 1);
      expect(classify(a.deviation)).toBe(a.severity);
    }
  });
  it("recommends an audit for buildings with repeated anomalies", () => {
    const recs = buildRecommendations(alerts);
    expect(recs.some((r) => r.rule === "repeated")).toBe(true);
    expect(new Set(recs.map((r) => r.action)).size).toBeGreaterThan(2);
  });
});

describe("evaluation and impact", () => {
  it("derives metrics from confusion counts", () => {
    const m = metricsFrom({ tp: 8, fp: 2, tn: 85, fn: 5 });
    expect(m.precision).toBeCloseTo(0.8);
    expect(m.recall).toBeCloseTo(8 / 13);
    expect(m.fpr).toBeCloseTo(2 / 87);
  });
  it("scores every record exactly once for both detectors", () => {
    const r = runEvaluation();
    for (const m of [r.statistical, r.wattwatch]) {
      expect(m.tp + m.fp + m.tn + m.fn).toBe(r.records);
      expect(m.tp + m.fn).toBe(r.labelled);
    }
  });
  it("calculates estimated excess cost", () => {
    expect(impact(150, 100, 8)).toEqual({ excess: 50, cost: 400 });
    expect(impact(90, 100, 8)).toEqual({ excess: 0, cost: 0 });
  });
});

describe("planning tools", () => {
  const analyzed = analyzeReadings(series([10, 20, 30, 40, 50, 60, 70, 80]));
  it("forecasts forward from matching hourly patterns and rolls results up by day", () => {
    const forecast = forecastDemand(analyzed, 2);
    expect(forecast).toHaveLength(2);
    expect(forecast[0]?.t).toBe(analyzed[analyzed.length - 1]!.t + HOUR);
    expect(forecast[0]?.kwh).toBeGreaterThan(0);
    expect(dailyForecast(forecast).reduce((sum, point) => sum + point.kwh, 0)).toBeGreaterThan(0);
    const campusForecast = forecastDemand([...analyzed, ...analyzed.map((row) => ({ ...row, building: "Second meter" }))], 1);
    expect(campusForecast[0]?.kwh).toBe(forecast[0]!.kwh * 2);
  });
  it("projects bill and carbon figures from transparent inputs", () => {
    expect(projectBill(100, 8, 25)).toMatchObject({ projectedKwh: 100, energyCharge: 800, total: 825 });
    expect(carbonImpact(100, 0.71)).toEqual({ kg: 71, tonnes: 0.071 });
    expect(monthlyEnergyProjection([{ t: Date.UTC(2026, 0, 1), kwh: 50, samples: 2 }], 30)).toBe(1500);
  });
  it("benchmarks supplied building areas without inventing missing areas", () => {
    const rows = [
      { ...analyzed[0]!, building: "A", kwh: 100 },
      { ...analyzed[1]!, building: "B", kwh: 300 },
    ];
    const results = benchmarkBuildings(rows, { A: 100, B: 100 });
    expect(results.map((item) => item.intensity)).toEqual([3, 1]);
    expect(results[0]?.variance).toBe(50);
    expect(benchmarkBuildings(rows, { A: 100 })[0]?.intensity).toBeNull();
  });
});
