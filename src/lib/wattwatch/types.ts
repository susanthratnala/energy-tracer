export type Severity = "Critical" | "High" | "Medium" | "Low";
export type ReadingClass = Severity | "Normal" | "Insufficient";
export type AlertStatus = "Open" | "Investigating" | "Resolved";
export type InspectionStatus = "Open" | "In Progress" | "Resolved" | "Not an Issue";
export type RecStatus = "Open" | "In Review" | "Completed" | "Dismissed";
export type RangeKey = "24h" | "7d" | "30d" | "all";
export type BaselineMethod = "comparable" | "sequential" | "isolation_forest";

export interface Reading {
  /** Wall-clock timestamp stored as UTC milliseconds (no time-zone conversion). */
  t: number;
  kwh: number;
  building: string;
  occupancy: number | null;
  temperature: number | null;
}

export interface AnalyzedReading extends Reading {
  expected: number | null;
  deviation: number | null;
  excess: number;
  severity: ReadingClass;
  /** The historical readings the baseline median was calculated from. */
  basis: number[];
  method: BaselineMethod;
}

export interface Alert {
  id: string;
  key: string;
  t: number;
  building: string;
  actual: number;
  expected: number;
  deviation: number;
  excess: number;
  severity: Severity;
  status: AlertStatus;
  explanation: string;
  investigation: string[];
  occupancy: number | null;
  basisCount: number;
  method: BaselineMethod;
  night: boolean;
  weekend: boolean;
  lowOccupancy: boolean;
  sudden: boolean;
}

export interface Inspection {
  id: string;
  alertId: string | null;
  building: string;
  title: string;
  assignedTo: string;
  priority: Severity;
  dueDate: string;
  notes: string;
  findings: string;
  status: InspectionStatus;
  createdAt: number;
  updatedAt: number;
}

export interface InspectionInput {
  alertId: string | null;
  building: string;
  title: string;
  assignedTo: string;
  priority: Severity;
  dueDate: string;
  notes: string;
}

export interface ValidationSummary {
  fileName: string;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  missingValues: number;
  gaps: number;
}

export interface ActivityItem {
  id: string;
  at: number;
  text: string;
  kind: "data" | "analysis" | "alert" | "inspection";
}

export interface AnalysisSummary {
  processed: number;
  withBaseline: number;
  insufficient: number;
  alerts: number;
  bySeverity: Record<Severity, number>;
  excess: number;
  buildings: number;
  ms: number;
}

export interface PlanningSettings {
  tariff: number;
  fixedCharge: number;
  carbonFactor: number;
  areas: Record<string, number>;
}

export const SEVERITIES: Severity[] = ["Critical", "High", "Medium", "Low"];
export const ALERT_STATUSES: AlertStatus[] = ["Open", "Investigating", "Resolved"];
export const INSPECTION_STATUSES: InspectionStatus[] = [
  "Open",
  "In Progress",
  "Resolved",
  "Not an Issue",
];
export const REC_STATUSES: RecStatus[] = ["Open", "In Review", "Completed", "Dismissed"];
