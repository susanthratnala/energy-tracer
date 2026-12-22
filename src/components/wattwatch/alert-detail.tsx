import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, ClipboardPlus, Loader2, RefreshCw, Search, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { api, type AiAlertExplanation } from "@/lib/wattwatch/api";
import { basisLabel } from "@/lib/wattwatch/detection";
import { seriesByTime, type SeriesPoint } from "@/lib/wattwatch/selectors";
import { useWW } from "@/lib/wattwatch/store";
import { DAY, fmtDateTime, fmtNum } from "@/lib/wattwatch/time";
import type { Alert } from "@/lib/wattwatch/types";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import { CONSUMPTION_LEGEND, ChartLegend, ConsumptionChart } from "./consumption-chart";
import { InspectionDialog } from "./inspection-dialog";
import { Notice, SIMULATION_LABEL, SeverityBadge, StatusBadge } from "./ui-bits";

export function AlertFacts({ alert }: { alert: Alert }) {
  const facts = [
    ["Actual Consumption", `${fmtNum(alert.actual, 1)} kWh`],
    ["Expected Consumption", `${fmtNum(alert.expected, 1)} kWh`],
    ["Deviation", `+${fmtNum(alert.deviation, 1)}%`],
    ["Excess Energy", `${fmtNum(alert.excess, 1)} kWh`],
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-3">
      {facts.map(([label, value]) => (
        <div key={label} className="rounded-lg border bg-muted/40 px-3 py-2.5">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 text-lg font-semibold text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AlertWindowChart({ alert, height = 220, data: externalData }: { alert: Alert; height?: number; data?: SeriesPoint[] }) {
  const { analyzed } = useWW();
  const localData = useMemo(
    () => seriesByTime(analyzed.filter((r) => r.building === alert.building && Math.abs(r.t - alert.t) <= DAY)),
    [analyzed, alert.building, alert.t],
  );
  const data = externalData ?? localData;
  return (
    <div className="space-y-2">
      <ChartLegend items={CONSUMPTION_LEGEND} />
      <ConsumptionChart data={data} height={height} />
    </div>
  );
}

export function AlertDetailSheet({ alertId, onClose }: { alertId: string | null; onClose: () => void }) {
  const { state, backendMode, setAlertStatus } = useWW();
  const [creating, setCreating] = useState(false);
  const [aiResult, setAiResult] = useState<AiAlertExplanation | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const detail = useApiData(
    () => (alertId ? api.alertDetail(alertId) : Promise.resolve(null)),
    [alertId, state.alerts, state.inspections],
  );
  const alert = detail?.alert ?? state.alerts.find((a) => a.id === alertId) ?? null;
  const linked = detail?.linkedInspections ?? (alert ? state.inspections.filter((i) => i.alertId === alert.id) : []);

  useEffect(() => {
    setAiResult(null);
    setAiError("");
  }, [alertId]);

  const runAiExplain = async (refresh = false) => {
    if (!alert) return;
    setAiLoading(true);
    setAiError("");
    try {
      const res = await api.explainAlert(alert.id, refresh);
      setAiResult(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Could not generate AI explanation.");
    } finally {
      setAiLoading(false);
    }
  };
  return (
    <Sheet open={alertId !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        {alert ? (
          <>
            <SheetHeader className="border-b px-6 py-5 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="font-mono text-lg">Alert {alert.id}</SheetTitle>
                <SeverityBadge severity={alert.severity} />
                <StatusBadge status={alert.status} />
              </div>
              <SheetDescription>
                {alert.building} · {fmtDateTime(alert.t)}
              </SheetDescription>
            </SheetHeader>
            <div className="space-y-6 px-6 py-5">
              <AlertFacts alert={alert} />
              <section className="space-y-3 rounded-xl border bg-accent/25 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                    <Sparkles className="size-4 text-primary" />
                    AI Root-Cause Assistant
                  </h3>
                  {backendMode === "api" ? (
                    <Button
                      size="sm"
                      variant={aiResult ? "outline" : "default"}
                      disabled={aiLoading}
                      onClick={() => void runAiExplain(Boolean(aiResult))}
                    >
                      {aiLoading ? <Loader2 className="animate-spin" /> : aiResult ? <RefreshCw /> : <Sparkles />}
                      {aiLoading ? "Thinking…" : aiResult ? "Regenerate" : "Explain with AI"}
                    </Button>
                  ) : (
                    <Badge variant="secondary" className="text-[10px]">API offline</Badge>
                  )}
                </div>
                {aiError ? <p role="alert" className="text-xs text-destructive">{aiError}</p> : null}
                {aiResult ? (
                  <div className="space-y-3 text-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={aiResult.provider === "cloudflare-workers-ai" ? "default" : "outline"} className="text-[10px]">
                        {aiResult.provider === "cloudflare-workers-ai" ? "Cloudflare Workers AI · Llama 3.1 8B" : "Rule-based fallback"}
                      </Badge>
                      {aiResult.cached ? <Badge variant="secondary" className="text-[10px]">Cached</Badge> : null}
                      {aiResult.latencyMs > 0 ? <span className="text-[11px] text-muted-foreground">{aiResult.latencyMs} ms</span> : null}
                    </div>
                    <p className="leading-relaxed text-foreground">{aiResult.summary}</p>
                    {aiResult.likelyCauses.length > 0 ? (
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground">Likely causes (verify on-site)</p>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                          {aiResult.likelyCauses.map((c) => <li key={c}>{c}</li>)}
                        </ul>
                      </div>
                    ) : null}
                    {aiResult.checks.length > 0 ? (
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground">Recommended checks</p>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                          {aiResult.checks.map((c) => <li key={c}>{c}</li>)}
                        </ul>
                      </div>
                    ) : null}
                    {aiResult.priorityNote ? <p className="text-xs font-medium text-primary">{aiResult.priorityNote}</p> : null}
                  </div>
                ) : !aiLoading ? (
                  <p className="text-xs text-muted-foreground">
                    {backendMode === "api"
                      ? "Generate a concise root-cause hypothesis and field checklist using Cloudflare Workers AI (cached in your database)."
                      : "Connect to the Flask API to generate live Cloudflare Workers AI explanations."}
                  </p>
                ) : null}
              </section>
              <section>
                <h3 className="text-sm font-semibold">Explanation</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{alert.explanation}</p>
                <p className="mt-1.5 text-xs text-muted-foreground">Baseline: {basisLabel(alert.method, alert.t, alert.basisCount)}.</p>
              </section>
              <section>
                <h3 className="text-sm font-semibold">Possible Investigation Areas</h3>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {alert.investigation.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">These are possibilities to check, not confirmed causes.</p>
              </section>
              <section>
                <h3 className="mb-2 text-sm font-semibold">Actual vs expected, 24 hours either side</h3>
                <AlertWindowChart alert={alert} {...(detail?.windowSeries ? { data: detail.windowSeries } : {})} />
              </section>
              {linked.length > 0 ? (
                <section>
                  <h3 className="text-sm font-semibold">Linked inspections</h3>
                  <ul className="mt-2 space-y-2">
                    {linked.map((i) => (
                      <li key={i.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm">
                        <span className="min-w-0">
                          <span className="font-mono text-xs text-muted-foreground">{i.id}</span>
                          <span className="block truncate">{i.title}</span>
                        </span>
                        <StatusBadge status={i.status} />
                      </li>
                    ))}
                  </ul>
                  <Button asChild variant="link" size="sm" className="mt-1 h-auto p-0">
                    <Link to="/inspections">Open inspections</Link>
                  </Button>
                </section>
              ) : null}
              <Notice>{SIMULATION_LABEL}</Notice>
            </div>
            <div className="sticky bottom-0 flex flex-wrap gap-2 border-t bg-card px-6 py-4">
              <Button onClick={() => setCreating(true)}>
                <ClipboardPlus /> Create Inspection
              </Button>
              <Button variant="outline" disabled={alert.status === "Investigating"} onClick={() => setAlertStatus(alert.id, "Investigating")}>
                <Search /> Mark as Investigating
              </Button>
              <Button variant="outline" disabled={alert.status === "Resolved"} onClick={() => setAlertStatus(alert.id, "Resolved")}>
                <CheckCircle2 /> Mark as Resolved
              </Button>
            </div>
            <InspectionDialog open={creating} onOpenChange={setCreating} alert={alert} />
          </>
        ) : (
          <SheetHeader className="px-6 py-5 text-left">
            <SheetTitle>Alert not found</SheetTitle>
            <SheetDescription>This alert is not in the current dataset. It may have been replaced by a new analysis.</SheetDescription>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}
