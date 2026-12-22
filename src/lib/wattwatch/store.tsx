import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { api, getStoredToken, readingsToCsv, setStoredToken, type ApiUser, type SnapshotPayload } from "./api";
import { validateCsv } from "./csv";
import { DEMO_FILE_NAME, buildDemoCsv } from "./demo-data";
import { analyzeReadings, buildAlerts } from "./detection";
import { buildRecommendations, type Recommendation } from "./recommendations";
import type {
  ActivityItem,
  Alert,
  AlertStatus,
  AnalysisSummary,
  AnalyzedReading,
  Inspection,
  InspectionInput,
  PlanningSettings,
  RangeKey,
  Reading,
  RecStatus,
  Severity,
  ValidationSummary,
} from "./types";

const STORAGE_KEY = "wattwatch:state:v1";

export type BackendMode = "api" | "fallback";

export interface WWState {
  version: 1;
  readings: Reading[];
  validation: ValidationSummary;
  source: "demo" | "upload";
  building: string;
  range: RangeKey;
  alerts: Alert[];
  inspections: Inspection[];
  recStatus: Record<string, RecStatus>;
  activity: ActivityItem[];
  nextInspection: number;
  lastAnalysisAt: number | null;
  planning: PlanningSettings;
}

const DEFAULT_PLANNING: PlanningSettings = { tariff: 8, fixedCharge: 0, carbonFactor: 0.71, areas: {} };

let activitySeq = 0;
const activity = (text: string, kind: ActivityItem["kind"], at = Date.now()): ActivityItem => ({
  id: `${at}-${activitySeq++}`,
  at,
  text,
  kind,
});
const withActivity = (list: ActivityItem[], ...items: ActivityItem[]) => [...items.reverse(), ...list].slice(0, 40);
const inspectionId = (n: number) => `INS-${String(n).padStart(3, "0")}`;

function nextInspectionNumber(inspections: Inspection[]): number {
  let max = 0;
  for (const ins of inspections) {
    if (ins.id.startsWith("INS-")) {
      const n = Number(ins.id.slice(4));
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return max + 1;
}

function demoSeedInputs(alerts: Alert[], now = Date.now()): {
  items: (InspectionInput & { status: Inspection["status"]; findings: string })[];
  criticalId?: string;
  highId?: string;
} {
  const critical = alerts.find((a) => a.severity === "Critical");
  const high = alerts.find((a) => a.severity === "High");
  const due = (days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10);
  const items: (InspectionInput & { status: Inspection["status"]; findings: string })[] = [];
  if (critical) {
    items.push({
      alertId: critical.id,
      building: critical.building,
      title: "Night-time load check on air handling units",
      assignedTo: "Electrical Maintenance Team",
      priority: "Critical",
      dueDate: due(2),
      notes: "Walk the plant rooms after hours and note any equipment still running.",
      findings: "",
      status: "In Progress",
    });
  }
  if (high) {
    items.push({
      alertId: high.id,
      building: high.building,
      title: "Review late-evening lighting schedule",
      assignedTo: "Facilities Operations",
      priority: "High",
      dueDate: due(-1),
      notes: "Compare the lighting timer programme with the building's closing time.",
      findings: "Corridor lighting timer was set an hour later than the closing time. Timer corrected; follow-up readings to be compared with the baseline.",
      status: "Resolved",
    });
  }
  return {
    items,
    ...(critical ? { criticalId: critical.id } : {}),
    ...(high ? { highId: high.id } : {}),
  };
}

function datasetState(
  readings: Reading[],
  validation: ValidationSummary,
  source: WWState["source"],
  seedInspections: boolean,
): WWState {
  const now = Date.now();
  let alerts = buildAlerts(analyzeReadings(readings), []);
  const inspections: Inspection[] = [];
  let log: ActivityItem[] = [
    activity(`Anomaly analysis completed: ${alerts.length} alerts generated`, "analysis", now),
    activity(`${source === "demo" ? "Demo dataset" : validation.fileName} loaded: ${validation.valid.toLocaleString("en-US")} valid readings`, "data", now),
  ];
  if (seedInspections) {
    const seeded = demoSeedInputs(alerts, now);
    seeded.items.forEach((item, idx) => {
      inspections.push({
        id: inspectionId(idx + 1),
        alertId: item.alertId,
        building: item.building,
        title: item.title,
        assignedTo: item.assignedTo,
        priority: item.priority,
        dueDate: item.dueDate,
        notes: item.notes,
        findings: item.findings,
        status: item.status,
        createdAt: now,
        updatedAt: now,
      });
    });
    alerts = alerts.map((a) =>
      a.id === seeded.criticalId ? { ...a, status: "Investigating" } : a.id === seeded.highId ? { ...a, status: "Resolved" } : a,
    );
    log = withActivity(log, ...inspections.map((i) => activity(`Inspection ${i.id} created for alert ${i.alertId}`, "inspection", now)));
  }
  return {
    version: 1,
    readings,
    validation,
    source,
    building: "all",
    range: "7d",
    alerts,
    inspections,
    recStatus: {},
    activity: log,
    nextInspection: inspections.length + 1,
    lastAnalysisAt: now,
    planning: DEFAULT_PLANNING,
  };
}

function demoState(seedInspections: boolean): WWState {
  const result = validateCsv(buildDemoCsv(), DEMO_FILE_NAME);
  return datasetState(result.valid, result.summary, "demo", seedInspections);
}

function stateFromSnapshot(snapshot: SnapshotPayload, prev?: WWState | null): WWState {
  const { current, readings, alerts, inspections, recStatus, activity: log, planning } = snapshot;
  const fallbackValidation: ValidationSummary = {
    fileName: DEMO_FILE_NAME,
    total: readings.length,
    valid: readings.length,
    invalid: 0,
    duplicates: 0,
    missingValues: 0,
    gaps: 0,
  };
  return {
    version: 1,
    readings,
    validation: current.summary ?? fallbackValidation,
    source: current.source ?? "demo",
    building: prev?.building ?? "all",
    range: prev?.range ?? "7d",
    alerts,
    inspections,
    recStatus,
    activity: log,
    nextInspection: nextInspectionNumber(inspections),
    lastAnalysisAt: current.importedAt ?? Date.now(),
    planning,
  };
}

function loadStored(): WWState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WWState>;
    if (parsed.version !== 1 || !Array.isArray(parsed.readings) || !Array.isArray(parsed.alerts)) return null;
    return { ...parsed, planning: parsed.planning ?? DEFAULT_PLANNING } as WWState;
  } catch {
    return null;
  }
}

export interface WWContext {
  state: WWState;
  analyzed: AnalyzedReading[];
  buildings: string[];
  latest: number;
  recommendations: Recommendation[];
  backendMode: BackendMode;
  storageBackend: "postgres" | "sqlite" | null;
  mlAvailable: boolean;
  analysisMethod: "rule" | "isolation_forest";
  setAnalysisMethod: (method: "rule" | "isolation_forest") => void;
  apiUrl: string;
  authUser: ApiUser | null;
  login: (email: string, password: string) => Promise<ApiUser>;
  register: (email: string, password: string, name: string) => Promise<ApiUser>;
  logout: () => Promise<void>;
  demoOpen: boolean;
  setDemoOpen: (open: boolean) => void;
  setBuilding: (b: string) => void;
  setRange: (r: RangeKey) => void;
  runAnalysis: () => AnalysisSummary;
  importDataset: (readings: Reading[], validation: ValidationSummary, rawCsv?: string) => void;
  loadDemo: () => void;
  resetDemo: () => void;
  setAlertStatus: (id: string, status: AlertStatus) => void;
  createInspection: (input: InspectionInput) => Inspection;
  updateInspection: (id: string, patch: Partial<Omit<Inspection, "id" | "createdAt">>) => void;
  deleteInspection: (id: string) => void;
  setRecStatus: (id: string, status: RecStatus) => void;
  setPlanning: (patch: Partial<PlanningSettings>) => void;
}

const Ctx = createContext<WWContext | null>(null);

export function WWProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WWState | null>(null);
  const [backendMode, setBackendMode] = useState<BackendMode>("fallback");
  const [storageBackend, setStorageBackend] = useState<"postgres" | "sqlite" | null>(null);
  const [mlAvailable, setMlAvailable] = useState(false);
  const [analysisMethod, setAnalysisMethod] = useState<"rule" | "isolation_forest">("rule");
  const [authUser, setAuthUser] = useState<ApiUser | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  const ref = useRef<WWState | null>(null);
  const modeRef = useRef<BackendMode>("fallback");
  const warned = useRef(false);
  const planningTimer = useRef<number | null>(null);

  const commit = useCallback((next: WWState, persistLocal = modeRef.current === "fallback") => {
    ref.current = next;
    setState(next);
    if (!persistLocal) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      if (!warned.current) {
        warned.current = true;
        toast.warning("This dataset is too large to save in the browser. It will be lost when the page is refreshed.");
      }
    }
  }, []);

  const refreshFromApi = useCallback(async () => {
    const snapshot = await api.loadSnapshot();
    const next = stateFromSnapshot(snapshot, ref.current);
    commit(next, false);
    return next;
  }, [commit]);

  const seedDemoInApi = useCallback(async (withInspections: boolean) => {
    if (withInspections) {
      await api.resetDemo();
    } else {
      await api.importDataset({
        csv: buildDemoCsv(),
        fileName: DEMO_FILE_NAME,
        source: "demo",
        resetInspections: true,
      });
    }
    return refreshFromApi();
  }, [refreshFromApi]);

  const notifyApiError = useCallback((action: string, error: unknown) => {
    const message = error instanceof Error ? error.message : "Could not reach the Flask API.";
    toast.error(`API ${action} failed: ${message}`);
  }, []);

  // Connect to the Flask API after mount; fall back to local mock data if offline.
  useEffect(() => {
    let active = true;
    async function bootstrap() {
      let health;
      try {
        health = await api.health();
      } catch {
        if (!active) return;
        modeRef.current = "fallback";
        setBackendMode("fallback");
        commit(loadStored() ?? demoState(true), true);
        return;
      }
      if (!active) return;
      modeRef.current = "api";
      setBackendMode("api");
      setStorageBackend(health.storage === "postgres" ? "postgres" : "sqlite");
      setMlAvailable(Boolean(health.mlAvailable));
      try {
        if (!health.hasDataset) {
          await seedDemoInApi(true);
        } else {
          await refreshFromApi();
        }
      } catch (err) {
        if (!active) return;
        notifyApiError("initial sync", err);
        commit(loadStored() ?? demoState(true), false);
      }
      if (!active) return;
      if (getStoredToken()) {
        api
          .me()
          .then((res) => {
            if (active) setAuthUser(res.user);
          })
          .catch(() => {
            setStoredToken(null);
            if (active) setAuthUser(null);
          });
      }
    }
    void bootstrap();
    return () => {
      active = false;
      if (planningTimer.current !== null) window.clearTimeout(planningTimer.current);
    };
  }, [commit, refreshFromApi, seedDemoInApi, notifyApiError]);

  const current = useCallback((): WWState => {
    if (!ref.current) throw new Error("WattWatch state is not ready");
    return ref.current;
  }, []);

  const analyzed = useMemo(() => (state ? analyzeReadings(state.readings) : []), [state?.readings]); // eslint-disable-line react-hooks/exhaustive-deps
  const buildings = useMemo(() => [...new Set(analyzed.map((r) => r.building))].sort(), [analyzed]);
  const latest = useMemo(() => analyzed.reduce((m, r) => Math.max(m, r.t), 0), [analyzed]);
  const recommendations = useMemo(() => (state ? buildRecommendations(state.alerts) : []), [state?.alerts]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<WWContext | null>(() => {
    if (!state) return null;
    return {
      state,
      analyzed,
      buildings,
      latest,
      recommendations,
      backendMode,
      storageBackend,
      mlAvailable,
      analysisMethod,
      setAnalysisMethod,
      apiUrl: api.baseUrl(),
      authUser,
      login: async (email, password) => {
        const res = await api.login(email, password);
        setAuthUser(res.user);
        return res.user;
      },
      register: async (email, password, name) => {
        const res = await api.register(email, password, name);
        setAuthUser(res.user);
        return res.user;
      },
      logout: async () => {
        await api.logout();
        setAuthUser(null);
      },
      demoOpen,
      setDemoOpen,
      setBuilding: (building) => commit({ ...current(), building }),
      setRange: (range) => commit({ ...current(), range }),
      runAnalysis: () => {
        const s = current();
        const started = performance.now();
        const rows = analyzeReadings(s.readings);
        const alerts = buildAlerts(rows, s.alerts);
        const ms = performance.now() - started;
        const bySeverity: Record<Severity, number> = { Critical: 0, High: 0, Medium: 0, Low: 0 };
        for (const a of alerts) bySeverity[a.severity]++;
        const insufficient = rows.filter((r) => r.severity === "Insufficient").length;
        commit({
          ...s,
          alerts,
          lastAnalysisAt: Date.now(),
          activity: withActivity(s.activity, activity(`Anomaly analysis completed: ${alerts.length} alerts from ${rows.length.toLocaleString("en-US")} readings`, "analysis")),
        });
        if (modeRef.current === "api") {
          void api
            .runAnalysis(analysisMethod)
            .then(() => refreshFromApi())
            .catch((err) => notifyApiError("analysis", err));
        }
        return {
          processed: rows.length,
          withBaseline: rows.length - insufficient,
          insufficient,
          alerts: alerts.length,
          bySeverity,
          excess: alerts.reduce((sum, a) => sum + a.excess, 0),
          buildings: new Set(rows.map((r) => r.building)).size,
          ms,
        };
      },
      importDataset: (readings, validation, rawCsv) => {
        const s = current();
        commit({ ...datasetState(readings, validation, "upload", false), range: s.range, planning: s.planning });
        if (modeRef.current === "api") {
          const csv = rawCsv ?? readingsToCsv(readings);
          void api
            .importDataset({ csv, fileName: validation.fileName, source: "upload", resetInspections: true })
            .then(() => refreshFromApi())
            .catch((err) => notifyApiError("dataset import", err));
        }
      },
      loadDemo: () => {
        const s = current();
        commit({ ...demoState(false), range: s.range, planning: s.planning });
        if (modeRef.current === "api") {
          void seedDemoInApi(false).catch((err) => notifyApiError("demo load", err));
        }
      },
      resetDemo: () => {
        commit(demoState(true));
        if (modeRef.current === "api") {
          void seedDemoInApi(true).catch((err) => notifyApiError("demo reset", err));
        }
      },
      setAlertStatus: (id, status) => {
        const s = current();
        commit({
          ...s,
          alerts: s.alerts.map((a) => (a.id === id ? { ...a, status } : a)),
          activity: withActivity(s.activity, activity(`Alert ${id} marked as ${status}`, "alert")),
        });
        if (modeRef.current === "api") {
          void api
            .updateAlertStatus(id, status)
            .then(() => refreshFromApi())
            .catch((err) => {
              notifyApiError("alert update", err);
              void refreshFromApi();
            });
        }
      },
      createInspection: (input) => {
        const s = current();
        const now = Date.now();
        const inspection: Inspection = {
          ...input,
          id: inspectionId(s.nextInspection),
          findings: "",
          status: "Open",
          createdAt: now,
          updatedAt: now,
        };
        commit({
          ...s,
          inspections: [inspection, ...s.inspections],
          nextInspection: s.nextInspection + 1,
          alerts: s.alerts.map((a) => (a.id === input.alertId && a.status === "Open" ? { ...a, status: "Investigating" } : a)),
          activity: withActivity(
            s.activity,
            activity(`Inspection ${inspection.id} created${input.alertId ? ` for alert ${input.alertId}` : ""}`, "inspection"),
          ),
        });
        if (modeRef.current === "api") {
          void api
            .createInspection(input)
            .then(() => refreshFromApi())
            .catch((err) => {
              notifyApiError("inspection create", err);
              void refreshFromApi();
            });
        }
        return inspection;
      },
      updateInspection: (id, patch) => {
        const s = current();
        const before = s.inspections.find((i) => i.id === id);
        if (!before) return;
        const after: Inspection = { ...before, ...patch, updatedAt: Date.now() };
        let alerts = s.alerts;
        const items: ActivityItem[] = [];
        if (after.status !== before.status) {
          items.push(activity(`Inspection ${id} moved to ${after.status}`, "inspection"));
          if (after.alertId) {
            const target: AlertStatus = after.status === "Resolved" || after.status === "Not an Issue" ? "Resolved" : "Investigating";
            const alert = alerts.find((a) => a.id === after.alertId);
            if (alert && alert.status !== target) {
              alerts = alerts.map((a) => (a.id === after.alertId ? { ...a, status: target } : a));
              items.push(activity(`Alert ${after.alertId} marked as ${target}`, "alert"));
            }
          }
        } else {
          items.push(activity(`Inspection ${id} updated`, "inspection"));
        }
        commit({
          ...s,
          alerts,
          inspections: s.inspections.map((i) => (i.id === id ? after : i)),
          activity: withActivity(s.activity, ...items),
        });
        if (modeRef.current === "api") {
          void api
            .updateInspection(id, patch)
            .then(() => refreshFromApi())
            .catch((err) => {
              notifyApiError("inspection update", err);
              void refreshFromApi();
            });
        }
      },
      deleteInspection: (id) => {
        const s = current();
        const target = s.inspections.find((i) => i.id === id);
        if (!target) return;
        const inspections = s.inspections.filter((i) => i.id !== id);
        const stillLinked = inspections.some((i) => i.alertId === target.alertId);
        commit({
          ...s,
          inspections,
          alerts: s.alerts.map((a) =>
            a.id === target.alertId && !stillLinked && a.status === "Investigating" ? { ...a, status: "Open" } : a,
          ),
          activity: withActivity(s.activity, activity(`Inspection ${id} deleted`, "inspection")),
        });
        if (modeRef.current === "api") {
          void api
            .deleteInspection(id)
            .then(() => refreshFromApi())
            .catch((err) => {
              notifyApiError("inspection delete", err);
              void refreshFromApi();
            });
        }
      },
      setRecStatus: (id, status) => {
        const s = current();
        commit({ ...s, recStatus: { ...s.recStatus, [id]: status } });
        if (modeRef.current === "api") {
          void api.updateRecStatus(id, status).catch((err) => {
            notifyApiError("recommendation update", err);
            void refreshFromApi();
          });
        }
      },
      setPlanning: (patch) => {
        const s = current();
        const nextPlanning = { ...s.planning, ...patch };
        commit({ ...s, planning: nextPlanning });
        if (modeRef.current === "api") {
          if (planningTimer.current !== null) window.clearTimeout(planningTimer.current);
          planningTimer.current = window.setTimeout(() => {
            void api.updatePlanning(nextPlanning).catch((err) => notifyApiError("settings save", err));
          }, 350);
        }
      },
    };
  }, [state, analyzed, buildings, latest, recommendations, backendMode, storageBackend, mlAvailable, analysisMethod, authUser, demoOpen, commit, current, refreshFromApi, seedDemoInApi, notifyApiError]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Null until the initial API probe / fallback load has completed in the browser. */
export const useWWOptional = () => useContext(Ctx);

export function useWW(): WWContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWW must be used once WattWatch data has loaded");
  return ctx;
}
