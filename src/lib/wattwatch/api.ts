import { fmtCsv } from "./time";
import type { BuildingBenchmark, BillProjection, CarbonImpact, DailyForecast, ForecastPoint } from "./planning";
import type { Bucket, Grain, SeriesPoint } from "./selectors";
import type { EvaluationResult } from "./evaluation";
import type { RowResult } from "./csv";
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

const DEFAULT_API_BASE = "https://energy-tracer.onrender.com";
const AUTH_TOKEN_KEY = "wattwatch:auth:token";

export function getApiBaseUrl(): string {
  const configured = import.meta.env?.["VITE_API_BASE_URL"] as string | undefined;
  return (configured?.trim() || DEFAULT_API_BASE).replace(/\/+$/, "");
}

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(AUTH_TOKEN_KEY, token);
    else window.localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const token = getStoredToken();
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      headers: {
        ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const msg =
        data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
          ? (data as { error: string }).error
          : `Request failed (${response.status})`;
      throw new ApiError(msg, response.status);
    }
    return data as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export interface ApiUser {
  id: number;
  email: string;
  name: string;
  role: string;
  createdAt: number;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  storage: string;
  hasDataset: boolean;
  mlAvailable?: boolean;
  aiConfigured?: boolean;
}

export interface AiAlertExplanation {
  summary: string;
  likelyCauses: string[];
  checks: string[];
  priorityNote: string;
  provider: "cloudflare-workers-ai" | "rule-based-fallback" | string;
  model: string;
  cached: boolean;
  latencyMs: number;
  fallbackReason?: string;
}

export interface AiSummaryResponse {
  headline: string;
  summary: string;
  topDrivers: string[];
  nextActions: string[];
  provider: "cloudflare-workers-ai" | "rule-based-fallback" | string;
  model: string;
  cached: boolean;
  latencyMs: number;
  fallbackReason?: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResponse {
  reply: string;
  provider: "cloudflare-workers-ai" | "rule-based-fallback" | string;
  model: string;
  latencyMs: number;
  scope: string;
  suggestedFollowUps?: string[];
  fallbackReason?: string;
}

export interface MlStatusResponse {
  available: boolean;
  sklearnVersion: string | null;
  numpyVersion: string | null;
  models: { id: string; name: string; task: string; features: string[] }[];
}

export interface CurrentDatasetResponse {
  dataset?: null;
  id?: number;
  source?: "demo" | "upload";
  importedAt?: number;
  headers?: string[];
  summary?: ValidationSummary;
  buildings: string[];
  latest: number | null;
  alertCount: number;
}

export interface ImportDatasetResponse {
  dataset: { id: number; source: "demo" | "upload"; importedAt: number; summary: ValidationSummary };
  validation: ValidationSummary;
  buildings: string[];
  latest: number;
  analysis: AnalysisSummary;
}

export interface DemoResetResponse {
  dataset: { id: number; source: "demo"; importedAt: number; summary: ValidationSummary };
  analysis: AnalysisSummary;
  alertCount: number;
  inspections: Inspection[];
}

export interface ValidateApiResponse {
  fileError: string | null;
  headers: string[];
  buildings: string[];
  summary: ValidationSummary;
  rows: RowResult[];
  totalRowsReturned: number;
  hasMore: boolean;
}

export interface DatasetHistoryItem {
  id: number;
  source: "demo" | "upload";
  alertCount: number;
  importedAt: number;
  summary: ValidationSummary;
}

export interface OverviewResponse {
  dataset: { id: number; source: "demo" | "upload"; importedAt: number; summary: ValidationSummary } | null;
  latest: number;
  kpis: { total: number; expected: number; anomalies: number; excess: number };
  openAlerts: number;
  series: SeriesPoint[];
  severityCounts: { severity: Severity; count: number }[];
  recentAlerts: Alert[];
  activity: ActivityItem[];
}

export interface AnalyticsResponse {
  kpis: { total: number; expected: number; anomalies: number; excess: number };
  totals: Bucket[];
  series: SeriesPoint[];
  byBuilding: { building: string; actual: number; expected: number }[];
  hourlyProfile: { hour: number; label: string; avg: number; peak: boolean }[];
  trend: { t: number; label: string; actual: number; average: number | null }[];
  insights: string[];
}

export interface ForecastResponse {
  model?: "profile" | "hist_gradient_boosting" | "profile_fallback" | string;
  forecast: (ForecastPoint & { lower?: number; upper?: number })[];
  dailyForecast: (DailyForecast & { lower?: number; upper?: number })[];
  weekTotal: number;
  averageSamples: number;
  metrics?: { mae: number; residualStd: number; trainingSamples: number } | null;
  bill: BillProjection;
  settings: PlanningSettings;
}

export interface SustainabilityResponse {
  totalKwh: number;
  carbon: CarbonImpact & { factor: number };
  benchmark: BuildingBenchmark[];
  settings: PlanningSettings;
}

export interface AlertDetailResponse {
  alert: Alert;
  windowSeries: SeriesPoint[];
  linkedInspections: Inspection[];
}

export interface NotificationsResponse {
  count: number;
  items: Alert[];
}

export interface SnapshotPayload {
  current: CurrentDatasetResponse;
  readings: AnalyzedReading[];
  alerts: Alert[];
  inspections: Inspection[];
  recStatus: Record<string, RecStatus>;
  activity: ActivityItem[];
  planning: PlanningSettings;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") search.set(k, String(v));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
};

export const api = {
  baseUrl: getApiBaseUrl,

  sampleCsvUrl: () => `${getApiBaseUrl()}/api/datasets/sample.csv`,
  alertsExportUrl: (params: { building?: string; range?: RangeKey; severity?: string; status?: string } = {}) =>
    `${getApiBaseUrl()}/api/alerts/export.csv${qs(params)}`,
  inspectionsExportUrl: () => `${getApiBaseUrl()}/api/inspections/export.csv`,

  async health(timeoutMs = 25_000): Promise<HealthResponse> {
    return request<HealthResponse>("/api/health", { method: "GET" }, timeoutMs);
  },

  async login(email: string, password: string): Promise<{ token: string; user: ApiUser }> {
    const res = await request<{ token: string; user: ApiUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    setStoredToken(res.token);
    return res;
  },

  async register(email: string, password: string, name: string, role?: string): Promise<{ token: string; user: ApiUser }> {
    const res = await request<{ token: string; user: ApiUser }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, name, ...(role ? { role } : {}) }),
    });
    setStoredToken(res.token);
    return res;
  },

  async logout(): Promise<{ loggedOut: boolean }> {
    try {
      return await request<{ loggedOut: boolean }>("/api/auth/logout", { method: "POST" });
    } finally {
      setStoredToken(null);
    }
  },

  async me(): Promise<{ user: ApiUser }> {
    return request<{ user: ApiUser }>("/api/auth/me");
  },

  async currentDataset(): Promise<CurrentDatasetResponse> {
    return request<CurrentDatasetResponse>("/api/datasets/current");
  },

  async datasetHistory(limit = 10): Promise<{ items: DatasetHistoryItem[] }> {
    return request<{ items: DatasetHistoryItem[] }>(`/api/datasets/history${qs({ limit })}`);
  },

  async validateCsv(csv: string, fileName: string, limit = 500): Promise<ValidateApiResponse> {
    return request<ValidateApiResponse>(`/api/validate${qs({ limit })}`, {
      method: "POST",
      body: JSON.stringify({ csv, fileName }),
    });
  },

  async importDataset(params: {
    csv: string;
    fileName: string;
    source: "demo" | "upload";
    resetInspections?: boolean;
  }): Promise<ImportDatasetResponse> {
    return request<ImportDatasetResponse>(
      "/api/datasets/import",
      {
        method: "POST",
        body: JSON.stringify(params),
      },
      60_000,
    );
  },

  async resetDemo(): Promise<DemoResetResponse> {
    return request<DemoResetResponse>("/api/demo/reset", { method: "POST" }, 60_000);
  },

  async runAnalysis(method: "rule" | "isolation_forest" = "rule", contamination = 0.05): Promise<{ summary: AnalysisSummary; alertCount: number }> {
    return request<{ summary: AnalysisSummary; alertCount: number }>(
      `/api/analysis/run${qs({ method, ...(method === "isolation_forest" ? { contamination } : {}) })}`,
      { method: "POST" },
      60_000,
    );
  },

  async mlStatus(): Promise<MlStatusResponse> {
    return request<MlStatusResponse>("/api/ml/status");
  },

  async overview(building: string, range: RangeKey): Promise<OverviewResponse> {
    return request<OverviewResponse>(`/api/overview${qs({ building, range })}`);
  },

  async analytics(building: string, range: RangeKey, grain: Grain): Promise<AnalyticsResponse> {
    return request<AnalyticsResponse>(`/api/analytics${qs({ building, range, grain })}`);
  },

  async forecast(building: string, range: RangeKey, horizonHours = 168, model: "profile" | "ml" = "profile"): Promise<ForecastResponse> {
    return request<ForecastResponse>(`/api/forecast${qs({ building, range, horizonHours, model })}`);
  },

  async sustainability(building: string, range: RangeKey): Promise<SustainabilityResponse> {
    return request<SustainabilityResponse>(`/api/sustainability${qs({ building, range })}`);
  },

  async readings(): Promise<{ items: AnalyzedReading[] }> {
    return request<{ items: AnalyzedReading[] }>("/api/readings");
  },

  async alerts(): Promise<{ items: Alert[] }> {
    return request<{ items: Alert[] }>("/api/alerts?range=all");
  },

  async alertDetail(id: string): Promise<AlertDetailResponse> {
    return request<AlertDetailResponse>(`/api/alerts/${encodeURIComponent(id)}`);
  },

  async updateAlertStatus(id: string, status: AlertStatus): Promise<Alert> {
    return request<Alert>(`/api/alerts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async notifications(): Promise<NotificationsResponse> {
    return request<NotificationsResponse>("/api/notifications");
  },

  async inspections(): Promise<{ items: Inspection[] }> {
    return request<{ items: Inspection[] }>("/api/inspections");
  },

  async createInspection(input: InspectionInput & { status?: Inspection["status"]; findings?: string }): Promise<Inspection> {
    return request<Inspection>("/api/inspections", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  async updateInspection(id: string, patch: Partial<Omit<Inspection, "id" | "createdAt">>): Promise<Inspection> {
    return request<Inspection>(`/api/inspections/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async deleteInspection(id: string): Promise<{ deleted: string }> {
    return request<{ deleted: string }>(`/api/inspections/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  async recommendations(): Promise<{ items: { id: string; status: RecStatus }[] }> {
    return request<{ items: { id: string; status: RecStatus }[] }>("/api/recommendations?range=all");
  },

  async updateRecStatus(id: string, status: RecStatus): Promise<{ id: string; status: RecStatus; updatedAt: number }> {
    return request<{ id: string; status: RecStatus; updatedAt: number }>(
      `/api/recommendations/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ status }) },
    );
  },

  async getPlanning(): Promise<PlanningSettings> {
    return request<PlanningSettings>("/api/settings/planning");
  },

  async updatePlanning(patch: Partial<PlanningSettings>): Promise<PlanningSettings> {
    return request<PlanningSettings>("/api/settings/planning", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async updateBuildingArea(name: string, area: number | null): Promise<{ name: string; area: number | null }> {
    return request<{ name: string; area: number | null }>(`/api/buildings/${encodeURIComponent(name)}`, {
      method: "PATCH",
      body: JSON.stringify({ area }),
    });
  },

  async activity(limit = 40): Promise<{ items: ActivityItem[] }> {
    return request<{ items: ActivityItem[] }>(`/api/activity${qs({ limit })}`);
  },

  async evaluation(): Promise<EvaluationResult> {
    return request<EvaluationResult>("/api/evaluation");
  },

  async impact(actual: number, expected: number, tariff: number): Promise<{ excess: number; cost: number }> {
    return request<{ excess: number; cost: number }>("/api/impact", {
      method: "POST",
      body: JSON.stringify({ actual, expected, tariff }),
    });
  },

  async explainAlert(id: string, refresh = false): Promise<AiAlertExplanation> {
    return request<AiAlertExplanation>(
      `/api/ai/explain-alert/${encodeURIComponent(id)}${qs({ refresh: refresh ? "true" : undefined })}`,
      { method: "POST" },
      35_000,
    );
  },

  async aiSummary(building: string, range: RangeKey, refresh = false): Promise<AiSummaryResponse> {
    return request<AiSummaryResponse>(
      `/api/ai/summary${qs({ building, range, refresh: refresh ? "true" : undefined })}`,
      { method: "GET" },
      35_000,
    );
  },

  async chat(params: {
    message: string;
    history: ChatMessage[];
    building: string;
    range: RangeKey;
  }): Promise<ChatResponse> {
    return request<ChatResponse>(
      "/api/ai/chat",
      { method: "POST", body: JSON.stringify(params) },
      35_000,
    );
  },

  async loadSnapshot(): Promise<SnapshotPayload> {
    const [current, readingsRes, alertsRes, inspectionsRes, recsRes, activityRes, planning] =
      await Promise.all([
        api.currentDataset(),
        api.readings(),
        api.alerts(),
        api.inspections(),
        api.recommendations(),
        api.activity(40),
        api.getPlanning(),
      ]);
    const recStatus: Record<string, RecStatus> = {};
    for (const item of recsRes.items) {
      if (item.status && item.status !== "Open") recStatus[item.id] = item.status;
    }
    return {
      current,
      readings: readingsRes.items,
      alerts: alertsRes.items,
      inspections: inspectionsRes.items,
      recStatus,
      activity: activityRes.items,
      planning,
    };
  },
};

export function readingsToCsv(readings: Reading[]): string {
  const lines = ["timestamp,kwh,building,occupancy,temperature"];
  for (const r of readings) {
    lines.push(`${fmtCsv(r.t)},${r.kwh},${r.building},${r.occupancy ?? ""},${r.temperature ?? ""}`);
  }
  return lines.join("\n");
}
