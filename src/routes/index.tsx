import { useEffect, useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Activity, ArrowRight, Gauge, Loader2, RefreshCw, Sparkles, TriangleAlert, Zap } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AnalysisProgress, RunAnalysisButton, useAnalysisRun } from "@/components/wattwatch/analysis-runner";
import { AXIS_TICK, CONSUMPTION_LEGEND, ChartLegend, ConsumptionChart } from "@/components/wattwatch/consumption-chart";
import { EmptyState, KpiCard, Notice, PageHeader, Panel, SEVERITY_VAR, SYNTHETIC_LABEL, SeverityBadge, StatusBadge } from "@/components/wattwatch/ui-bits";
import { api, type AiSummaryResponse } from "@/lib/wattwatch/api";
import { seriesByTime, severityCounts } from "@/lib/wattwatch/selectors";
import { useWW } from "@/lib/wattwatch/store";
import { fmtAgo, fmtNum, fmtShort } from "@/lib/wattwatch/time";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import { useView } from "@/lib/wattwatch/use-view";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Building Energy Overview — WattWatch" },
      { name: "description", content: "Monitor building consumption against its expected baseline and see the latest anomaly alerts." },
      { property: "og:title", content: "Building Energy Overview — WattWatch" },
      { property: "og:description", content: "Monitor building consumption against its expected baseline and see the latest anomaly alerts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Overview,
});

function Overview() {
  const { state, backendMode } = useWW();
  const view = useView();
  const analysis = useAnalysisRun();
  const [aiSummary, setAiSummary] = useState<AiSummaryResponse | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState("");
  useEffect(() => {
    setAiSummary(null);
    setAiErr("");
  }, [state.building, state.range, state.lastAnalysisAt]);
  const loadAiSummary = async (refresh = false) => {
    setAiBusy(true);
    setAiErr("");
    try {
      setAiSummary(await api.aiSummary(state.building, state.range, refresh));
    } catch (err) {
      setAiErr(err instanceof Error ? err.message : "Could not generate AI summary.");
    } finally {
      setAiBusy(false);
    }
  };
  const remoteOverview = useApiData(
    () => api.overview(state.building, state.range),
    [state.building, state.range, state.lastAnalysisAt, state.alerts, state.activity],
  );
  const localSeries = useMemo(() => seriesByTime(view.rows), [view.rows]);
  const localSeverities = useMemo(() => severityCounts(view.alerts), [view.alerts]);
  const localRecent = useMemo(() => [...view.alerts].sort((a, b) => b.t - a.t).slice(0, 6), [view.alerts]);
  const series = remoteOverview?.series ?? localSeries;
  const severities = remoteOverview?.severityCounts ?? localSeverities;
  const recent = remoteOverview?.recentAlerts ?? localRecent;
  const activityFeed = remoteOverview?.activity ?? state.activity.slice(0, 7);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => setNow(Date.now()), [state.activity, remoteOverview?.activity]);
  const k = remoteOverview?.kpis ?? view.kpis;
  const openCount = remoteOverview?.openAlerts ?? view.alerts.filter((a) => a.status === "Open").length;
  const diff = k.expected > 0 ? ((k.total - k.expected) / k.expected) * 100 : 0;

  return (
    <>
      <PageHeader
        title="Building Energy Overview"
        subtitle="Monitor consumption patterns and identify unusual energy usage."
        actions={<RunAnalysisButton run={analysis.run} phase={analysis.phase} />}
      />
      {state.source === "demo" ? <Notice>{SYNTHETIC_LABEL}</Notice> : null}
      <AnalysisProgress phase={analysis.phase} step={analysis.step} summary={analysis.summary} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Energy Consumption" value={fmtNum(k.total)} unit="kWh" hint={`${view.buildingLabel} · ${view.rangeLabel}`} icon={Zap} />
        <KpiCard label="Expected Consumption" value={fmtNum(k.expected)} unit="kWh" hint={`Actual is ${diff >= 0 ? "+" : ""}${diff.toFixed(1)}% against the baseline`} icon={Gauge} tone="primary" />
        <KpiCard label="Detected Anomalies" value={fmtNum(k.anomalies)} hint={`${openCount} still open`} icon={TriangleAlert} tone="critical" />
        <KpiCard label="Estimated Excess Energy" value={fmtNum(k.excess)} unit="kWh" hint="Above baseline in anomalous readings" icon={Activity} tone="warning" />
      </div>

      {backendMode === "api" ? (
        <Panel
          title="AI Executive Summary"
          description="Powered by Cloudflare Workers AI (cached in database; falls back to deterministic rules on quota limits)."
          actions={
            <Button size="sm" variant={aiSummary ? "outline" : "default"} disabled={aiBusy} onClick={() => void loadAiSummary(Boolean(aiSummary))}>
              {aiBusy ? <Loader2 className="animate-spin" /> : aiSummary ? <RefreshCw /> : <Sparkles />}
              {aiBusy ? "Generating…" : aiSummary ? "Refresh" : "Generate summary"}
            </Button>
          }
        >
          {aiErr ? <p role="alert" className="text-sm text-destructive">{aiErr}</p> : null}
          {aiSummary ? (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-foreground">{aiSummary.headline}</p>
                <Badge variant={aiSummary.provider === "cloudflare-workers-ai" ? "default" : "outline"} className="text-[10px]">
                  {aiSummary.provider === "cloudflare-workers-ai" ? "Cloudflare Workers AI · Llama 3.1 8B" : "Rule-based fallback"}
                </Badge>
                {aiSummary.cached ? <Badge variant="secondary" className="text-[10px]">Cached</Badge> : null}
                {aiSummary.latencyMs > 0 ? <span className="text-xs text-muted-foreground">{aiSummary.latencyMs} ms</span> : null}
              </div>
              <p className="text-muted-foreground">{aiSummary.summary}</p>
              <div className="grid gap-4 pt-1 md:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold text-foreground">Top waste drivers</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {aiSummary.topDrivers.map((d) => <li key={d}>{d}</li>)}
                  </ul>
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">Recommended next actions</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {aiSummary.nextActions.map((a) => <li key={a}>{a}</li>)}
                  </ul>
                </div>
              </div>
            </div>
          ) : !aiBusy ? (
            <p className="text-xs text-muted-foreground">
              Click <strong>Generate summary</strong> for a concise brief covering {view.buildingLabel.toLowerCase()} ({view.rangeLabel.toLowerCase()}).
            </p>
          ) : null}
        </Panel>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel
          className="xl:col-span-2"
          title="Actual vs Expected Energy Consumption"
          description={`${view.buildingLabel} · ${view.rangeLabel} · kWh per reading`}
          actions={<ChartLegend items={CONSUMPTION_LEGEND} />}
        >
          {series.length > 0 ? <ConsumptionChart data={series} /> : <EmptyState title="No readings" text="There are no readings for this building and date range." />}
        </Panel>
        <Panel title="Severity Distribution" description="Alerts in the selected period">
          <div className="h-[300px]" role="img" aria-label="Bar chart of alerts by severity">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={severities} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="severity" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
                <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} />
                <Tooltip
                  cursor={{ fill: "var(--muted)" }}
                  contentStyle={{ borderRadius: 8, border: "1px solid var(--border)", background: "var(--popover)", fontSize: 12 }}
                  formatter={(v: number) => [v, "Alerts"]}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={56} isAnimationActive={false}>
                  {severities.map((s) => (
                    <Cell key={s.severity} fill={SEVERITY_VAR[s.severity]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid gap-4 2xl:grid-cols-3">
        <Panel
          className="2xl:col-span-2"
          title="Recent Alerts"
          description="Latest anomalous readings in the selected period"
          bodyClassName="p-0"
          actions={
            <Button asChild variant="ghost" size="sm">
              <Link to="/alerts">View all <ArrowRight /></Link>
            </Button>
          }
        >
          {recent.length === 0 ? (
            <div className="p-5">
              <EmptyState title="No alerts in this period" text="Widen the date range or choose another building to see earlier alerts." />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Alert ID</TableHead>
                  <TableHead>Building</TableHead>
                  <TableHead>Timestamp</TableHead>
                  <TableHead className="text-right">Actual kWh</TableHead>
                  <TableHead className="text-right">Expected kWh</TableHead>
                  <TableHead className="text-right">Deviation</TableHead>
                  <TableHead>Severity</TableHead>
                  <TableHead className="pr-5">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recent.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="pl-5">
                      <Link to="/alerts" search={{ alert: a.id }} className="font-mono text-xs font-semibold whitespace-nowrap text-primary hover:underline">{a.id}</Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{a.building}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{fmtShort(a.t)}</TableCell>
                    <TableCell className="text-right">{fmtNum(a.actual, 1)}</TableCell>
                    <TableCell className="text-right">{fmtNum(a.expected, 1)}</TableCell>
                    <TableCell className="text-right font-medium">+{fmtNum(a.deviation, 1)}%</TableCell>
                    <TableCell><SeverityBadge severity={a.severity} /></TableCell>
                    <TableCell className="pr-5"><StatusBadge status={a.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
        <Panel title="Recent Activity" description="What happened in this workspace">
          <ol className="space-y-3">
            {activityFeed.map((item) => (
              <li key={item.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 text-sm">
                <span className="mt-1.5 size-2 rounded-full bg-primary" />
                <span>
                  <span className="block text-foreground">{item.text}</span>
                  <span className="block text-xs text-muted-foreground">{fmtAgo(item.at, now)}</span>
                </span>
              </li>
            ))}
          </ol>
        </Panel>
      </div>
    </>
  );
}
