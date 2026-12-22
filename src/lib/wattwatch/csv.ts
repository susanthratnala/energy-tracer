import type { Reading, ValidationSummary } from "./types";
import { parseTimestamp } from "./time";

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export interface RowResult {
  line: number;
  timestamp: string;
  kwh: string;
  building: string;
  kind: "valid" | "invalid" | "duplicate";
  issues: string[];
}

export interface ValidationResult {
  fileError: string | null;
  headers: string[];
  rows: RowResult[];
  valid: Reading[];
  buildings: string[];
  summary: ValidationSummary;
}

export const DEFAULT_BUILDING = "Main Building";

const optionalNumber = (raw: string | undefined): number | null => {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

export function validateCsv(text: string, fileName: string): ValidationResult {
  const table = parseCsv(text);
  const empty = (fileError: string, headers: string[] = []): ValidationResult => ({
    fileError,
    headers,
    rows: [],
    valid: [],
    buildings: [],
    summary: { fileName, total: 0, valid: 0, invalid: 0, duplicates: 0, missingValues: 0, gaps: 0 },
  });
  const head = table[0];
  if (!head) return empty("The file is empty.");
  const headers = head.map((h) => h.trim().toLowerCase());
  const missing = ["timestamp", "kwh"].filter((c) => !headers.includes(c));
  if (missing.length > 0) {
    return empty(`Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.`, headers);
  }
  if (table.length < 2) return empty("The file has a header row but no readings.", headers);

  const col = (name: string) => headers.indexOf(name);
  const iT = col("timestamp");
  const iK = col("kwh");
  const iB = col("building");
  const iO = col("occupancy");
  const iTemp = col("temperature");

  const rows: RowResult[] = [];
  const valid: Reading[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  let duplicates = 0;
  let missingValues = 0;

  for (let i = 1; i < table.length; i++) {
    const cells = table[i] ?? [];
    const rawT = (cells[iT] ?? "").trim();
    const rawK = (cells[iK] ?? "").trim();
    const building = (iB >= 0 ? (cells[iB] ?? "").trim() : "") || DEFAULT_BUILDING;
    const issues: string[] = [];

    const t = rawT === "" ? null : parseTimestamp(rawT);
    if (rawT === "") {
      issues.push("Timestamp is empty");
      missingValues++;
    } else if (t === null) issues.push("Invalid timestamp");

    let kwh: number | null = null;
    if (rawK === "") {
      issues.push("Consumption value is empty");
      missingValues++;
    } else {
      const n = Number(rawK);
      if (!Number.isFinite(n)) issues.push("Consumption is not a number");
      else if (n < 0) issues.push("Negative consumption");
      else kwh = n;
    }

    const base = { line: i + 1, timestamp: rawT, kwh: rawK, building };
    if (issues.length > 0 || t === null || kwh === null) {
      invalid++;
      rows.push({ ...base, kind: "invalid", issues });
      continue;
    }
    const key = `${building}|${t}`;
    if (seen.has(key)) {
      duplicates++;
      rows.push({ ...base, kind: "duplicate", issues: ["Duplicate timestamp for this building"] });
      continue;
    }
    seen.add(key);
    valid.push({
      t,
      kwh,
      building,
      occupancy: iO >= 0 ? optionalNumber(cells[iO]) : null,
      temperature: iTemp >= 0 ? optionalNumber(cells[iTemp]) : null,
    });
    rows.push({ ...base, kind: "valid", issues: [] });
  }

  valid.sort((a, b) => a.t - b.t || a.building.localeCompare(b.building));
  const buildings = [...new Set(valid.map((r) => r.building))].sort();

  return {
    fileError: valid.length === 0 ? "No valid readings were found in this file." : null,
    headers,
    rows,
    valid,
    buildings,
    summary: {
      fileName,
      total: table.length - 1,
      valid: valid.length,
      invalid,
      duplicates,
      missingValues,
      gaps: countGaps(valid),
    },
  };
}

/** Readings missing from an otherwise regular series, per building. */
export function countGaps(readings: Reading[]): number {
  const byBuilding = new Map<string, number[]>();
  for (const r of readings) {
    const list = byBuilding.get(r.building) ?? [];
    list.push(r.t);
    byBuilding.set(r.building, list);
  }
  let gaps = 0;
  for (const times of byBuilding.values()) {
    times.sort((a, b) => a - b);
    const diffs: number[] = [];
    for (let i = 1; i < times.length; i++) diffs.push((times[i] ?? 0) - (times[i - 1] ?? 0));
    if (diffs.length < 2) continue;
    const interval = [...diffs].sort((a, b) => a - b)[Math.floor(diffs.length / 2)] ?? 0;
    if (interval <= 0) continue;
    for (const d of diffs) gaps += Math.max(0, Math.round(d / interval) - 1);
  }
  return gaps;
}
