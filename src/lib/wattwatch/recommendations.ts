import type { Alert, Severity } from "./types";
import { SEVERITIES } from "./types";

export type RecRule = "after-hours" | "low-occupancy" | "sudden" | "repeated" | "general";

export interface Recommendation {
  id: string;
  alertId: string;
  building: string;
  priority: Severity;
  rule: RecRule;
  area: string;
  action: string;
  rationale: string;
}

export const REPEAT_THRESHOLD = 3;

const RULES: Record<Exclude<RecRule, "repeated">, { area: string; action: string; rationale: string }> = {
  "after-hours": {
    area: "After-hours equipment operation",
    action: "Investigate equipment operating outside normal building hours.",
    rationale:
      "Consumption was unusually high during night hours. Equipment left running is one possible cause; it has not been confirmed.",
  },
  "low-occupancy": {
    area: "HVAC and lighting schedules",
    action: "Review HVAC and lighting schedules.",
    rationale:
      "Consumption was high while recorded occupancy was low. Schedules that do not follow occupancy are a possible cause, not a confirmed one.",
  },
  sudden: {
    area: "Metering and equipment load",
    action: "Verify meter readings and inspect equipment with unusual operating loads.",
    rationale:
      "Consumption rose abruptly from a normal reading. A metering fault or an unusual equipment load are both possibilities to rule out.",
  },
  general: {
    area: "Operating schedule and plug loads",
    action: "Compare this period with scheduled activities and review plug loads in the building.",
    rationale:
      "Consumption was above the baseline during occupied hours. An event or additional load may explain it; this is a possibility to check.",
  },
};

export function ruleFor(alert: Alert): Exclude<RecRule, "repeated"> {
  if (alert.night) return "after-hours";
  if (alert.lowOccupancy) return "low-occupancy";
  if (alert.sudden) return "sudden";
  return "general";
}

export function buildRecommendations(alerts: Alert[]): Recommendation[] {
  const recs: Recommendation[] = [];
  const byBuilding = new Map<string, Alert[]>();
  for (const a of alerts) {
    const list = byBuilding.get(a.building) ?? [];
    list.push(a);
    byBuilding.set(a.building, list);
  }
  for (const [building, list] of byBuilding) {
    if (list.length < REPEAT_THRESHOLD) continue;
    const worst = [...list].sort((a, b) => b.deviation - a.deviation)[0];
    if (!worst) continue;
    recs.push({
      id: `REC-AUDIT-${building.replace(/[^A-Za-z0-9]+/g, "-").toUpperCase()}`,
      alertId: worst.id,
      building,
      priority: "High",
      rule: "repeated",
      area: "Building-wide energy use",
      action: "Schedule a detailed energy audit for this building.",
      rationale: `${list.length} anomalies were detected in this building. Repeated anomalies may point to a systemic issue; an audit would confirm or rule that out.`,
    });
  }
  for (const a of alerts) {
    const rule = ruleFor(a);
    recs.push({ id: `REC-${a.id.slice(3)}`, alertId: a.id, building: a.building, priority: a.severity, rule, ...RULES[rule] });
  }
  return recs.sort(
    (x, y) => SEVERITIES.indexOf(x.priority) - SEVERITIES.indexOf(y.priority) || x.id.localeCompare(y.id),
  );
}
