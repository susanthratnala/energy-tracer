import type { AnalyzedReading } from "./types";
import { DAY, HOUR, dayStart, hourOf, isWeekend } from "./time";

export interface ForecastPoint {
  t: number;
  kwh: number;
  samples: number;
}

export interface DailyForecast {
  t: number;
  label: string;
  kwh: number;
}

const rounded = (value: number, digits = 1) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Forecast hourly demand from the observed hour-of-day and weekday/weekend profile.
 * It is intentionally transparent: every forecast is the mean of comparable past
 * readings, with an all-days hour profile used only when comparable readings are sparse.
 */
export function forecastDemand(rows: AnalyzedReading[], horizonHours = 7 * 24): ForecastPoint[] {
  if (rows.length === 0 || horizonHours < 1) return [];
  // A portfolio selection can contain one reading per building at the same timestamp.
  // Combine them first so the forecast remains a campus-demand forecast, not an
  // average of individual building meters.
  const totals = new Map<number, number>();
  for (const row of rows) totals.set(row.t, (totals.get(row.t) ?? 0) + row.kwh);
  const ordered = [...totals.entries()].map(([t, kwh]) => ({ t, kwh })).sort((a, b) => a.t - b.t);
  const latest = ordered[ordered.length - 1];
  if (!latest) return [];

  const output: ForecastPoint[] = [];
  for (let step = 1; step <= horizonHours; step++) {
    const t = latest.t + step * HOUR;
    const hour = hourOf(t);
    const kind = isWeekend(t);
    const comparable = ordered.filter((row) => hourOf(row.t) === hour && isWeekend(row.t) === kind);
    const sameHour = ordered.filter((row) => hourOf(row.t) === hour);
    // Very short uploads may not contain a prior instance of the target hour.
    // In that case use the overall observed mean rather than return a blank plan.
    const basis = comparable.length >= 2 ? comparable : sameHour.length > 0 ? sameHour : ordered;
    output.push({
      t,
      kwh: rounded(basis.reduce((sum, row) => sum + row.kwh, 0) / basis.length),
      samples: basis.length,
    });
  }
  return output;
}

export function dailyForecast(points: ForecastPoint[]): DailyForecast[] {
  const totals = new Map<number, number>();
  for (const point of points) totals.set(dayStart(point.t), (totals.get(dayStart(point.t)) ?? 0) + point.kwh);
  return [...totals.entries()].sort((a, b) => a[0] - b[0]).map(([t, kwh]) => ({
    t,
    label: new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
    kwh: rounded(kwh),
  }));
}

export interface BillProjection {
  projectedKwh: number;
  energyCharge: number;
  fixedCharge: number;
  total: number;
}

export function projectBill(projectedKwh: number, tariff: number, fixedCharge = 0): BillProjection {
  const cleanKwh = Math.max(0, projectedKwh);
  const cleanTariff = Math.max(0, tariff);
  const cleanFixed = Math.max(0, fixedCharge);
  const energyCharge = cleanKwh * cleanTariff;
  return { projectedKwh: rounded(cleanKwh), energyCharge: rounded(energyCharge, 2), fixedCharge: rounded(cleanFixed, 2), total: rounded(energyCharge + cleanFixed, 2) };
}

export interface CarbonImpact {
  kg: number;
  tonnes: number;
}

/** Calculates estimated emissions with a user-supplied grid emissions factor. */
export function carbonImpact(kwh: number, kgPerKwh: number): CarbonImpact {
  const kg = Math.max(0, kwh) * Math.max(0, kgPerKwh);
  return { kg: rounded(kg, 1), tonnes: rounded(kg / 1000, 3) };
}

export interface BuildingBenchmark {
  building: string;
  kwh: number;
  area: number | null;
  intensity: number | null;
  peerMedian: number | null;
  variance: number | null;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!;
};

/** Compare selected-period energy intensity after the manager supplies floor areas. */
export function benchmarkBuildings(rows: AnalyzedReading[], areas: Record<string, number>): BuildingBenchmark[] {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.building, (totals.get(row.building) ?? 0) + row.kwh);
  const intensityByBuilding = [...totals.entries()].map(([building, kwh]) => {
    const area = areas[building];
    return { building, kwh: rounded(kwh), area: Number.isFinite(area) && area > 0 ? area : null, intensity: Number.isFinite(area) && area > 0 ? kwh / area : null };
  });
  const peerMedian = median(intensityByBuilding.flatMap((item) => (item.intensity === null ? [] : [item.intensity])));
  return intensityByBuilding
    .map((item) => ({
      ...item,
      intensity: item.intensity === null ? null : rounded(item.intensity, 2),
      peerMedian: peerMedian === null ? null : rounded(peerMedian, 2),
      variance: item.intensity === null || peerMedian === null || peerMedian === 0 ? null : rounded(((item.intensity - peerMedian) / peerMedian) * 100, 1),
    }))
    .sort((a, b) => b.kwh - a.kwh);
}

/** Scales a short-horizon forecast to a 30-day planning estimate. */
export function monthlyEnergyProjection(points: ForecastPoint[], days = 30): number {
  const daily = dailyForecast(points);
  if (daily.length === 0 || days <= 0) return 0;
  return rounded((daily.reduce((sum, point) => sum + point.kwh, 0) / daily.length) * days);
}

export const HORIZON_DAYS = 7;
export const PLANNING_DAYS = 30;
export { DAY };
