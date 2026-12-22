import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, Gauge, TrendingUp, Zap } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AXIS_TICK, CONSUMPTION_LEGEND, ChartLegend, ConsumptionChart } from "@/components/wattwatch/consumption-chart";
import { EmptyState, KpiCard, PageHeader, Panel } from "@/components/wattwatch/ui-bits";
import { api } from "@/lib/wattwatch/api";
import { RANGE_MS, buildInsights, byBuilding, filterRows, hourlyProfile, seriesByTime, totalsBy, trendSeries, type Grain } from "@/lib/wattwatch/selectors";
import { useWW } from "@/lib/wattwatch/store";
import { HOUR, fmtDateTime, fmtNum } from "@/lib/wattwatch/time";
import type { RangeKey } from "@/lib/wattwatch/types";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import { useView } from "@/lib/wattwatch/use-view";

export const Route = createFileRoute("/analytics")({
  head: () => ({
    meta: [
      { title: "Energy Analytics — WattWatch" },
      { name: "description", content: "Daily, weekly and monthly consumption, peak periods, building comparison and calculated insights." },
      { property: "og:title", content: "Energy Analytics — WattWatch" },
      { property: "og:description", content: "Daily, weekly and monthly consumption, peak periods, building comparison and calculated insights." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Analytics,
});

const tooltipStyle = { borderRadius: 8, border: "1px solid var(--border)", background: "var(--popover)", fontSize: 12 };
const kwh = (v: number) => `${fmtNum(v)} kWh`;

function Analytics() {
  const { state, analyzed, setRange } = useWW();
  const view = useView();
  const [grain, setGrain] = useState<Grain>("daily");

  const remoteAnalytics = useApiData(
    () => api.analytics(state.building, state.range, grain),
    [state.building, state.range, grain, state.lastAnalysisAt, state.alerts],
  );
  const localSeries = useMemo(() => seriesByTime(view.rows), [view.rows]);
  const localTotals = useMemo(() => totalsBy(view.rows, grain), [view.rows, grain]);
  const localBuildings = useMemo(() => byBuilding(filterRows(analyzed, "all", view.from)), [analyzed, view.from]);
  const localProfile = useMemo(() => hourlyProfile(view.rows), [view.rows]);
  const localTrend = useMemo(() => trendSeries(view.rows), [view.rows]);
  const localInsights = useMemo(() => {
    const span = RANGE_MS[state.range];
    const hasPrevious = Number.isFinite(span);
    const previousRows = hasPrevious ? filterRows(analyzed, state.building, view.from - span, view.from - HOUR) : [];
    // Only compare when the earlier period is fully covered by the data.
    const covered = previousRows.length >= view.rows.length * 0.9;
    return buildInsights({ rows: view.rows, previousRows, alerts: view.alerts, periodLabel: view.rangeLabel, hasPreviousPeriod: hasPrevious && covered });
  }, [analyzed, state.range, state.building, view]);

  const series = remoteAnalytics?.series ?? localSeries;
  const totals = remoteAnalytics?.totals ?? localTotals;
  const buildings = remoteAnalytics?.byBuilding ?? localBuildings;
  const profile = remoteAnalytics?.hourlyProfile ?? localProfile;
  const trend = remoteAnalytics?.trend ?? localTrend;
  const insights = remoteAnalytics?.insights ?? localInsights;

  const days = useMemo(() => totalsBy(view.rows, "daily"), [view.rows]);
  const peakReading = useMemo(() => [...series].sort((a, b) => b.actual - a.actual)[0], [series]);
  const k = remoteAnalytics?.kpis ?? view.kpis;
  const diff = k.expected > 0 ? ((k.total - k.expected) / k.expected) * 100 : 0;

  return (
    <>
      <PageHeader
        title="Energy Analytics"
        subtitle={`Consumption patterns for ${view.buildingLabel.toLowerCase()} over the ${view.rangeLabel.toLowerCase()}.`}
        actions={
          <Tabs value={state.range} onValueChange={(v) => setRange(v as RangeKey)}>
            <TabsList aria-label="Time filter">
              <TabsTrigger value="24h">Last 24 hours</TabsTrigger>
              <TabsTrigger value="7d">Last 7 days</TabsTrigger>
              <TabsTrigger value="30d">Last 30 days</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />

      {view.rows.length === 0 ? (
        <EmptyState title="No readings" text="There are no readings for this building and date range." />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Total consumption" value={fmtNum(k.total)} unit="kWh" hint={view.rangeLabel} icon={Zap} />
            <KpiCard label="Average per day" value={fmtNum(days.length > 0 ? k.total / days.length : 0)} unit="kWh" hint={`${days.length} day${days.length === 1 ? "" : "s"} with readings`} icon={BarChart3} />
            <KpiCard label="Peak reading" value={fmtNum(peakReading?.actual ?? 0, 1)} unit="kWh" hint={peakReading ? fmtDateTime(peakReading.t) : ""} icon={TrendingUp} tone="warning" />
            <KpiCard label="Against baseline" value={`${diff >= 0 ? "+" : ""}${diff.toFixed(1)}%`} hint={`${fmtNum(k.expected)} kWh expected`} icon={Gauge} tone="primary" />
          </div>

          <Panel
            title="Consumption by period"
            description="Actual against expected totals"
            actions={
              <Tabs value={grain} onValueChange={(v) => setGrain(v as Grain)}>
                <TabsList aria-label="Grouping">
                  <TabsTrigger value="daily">Daily</TabsTrigger>
                  <TabsTrigger value="weekly">Weekly</TabsTrigger>
                  <TabsTrigger value="monthly">Monthly</TabsTrigger>
                </TabsList>
              </Tabs>
            }
          >
            <div className="mb-2">
              <ChartLegend items={[{ label: "Actual", color: "var(--chart-actual)", dot: true }, { label: "Expected", color: "var(--chart-expected)", dot: true }]} />
            </div>
            <div className="h-[280px]" role="img" aria-label={`Bar chart of ${grain} actual and expected consumption`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={totals} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={16} />
                  <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={56} />
                  <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} formatter={(v: number, n: string) => [kwh(v), n]} />
                  <Bar dataKey="actual" name="Actual" fill="var(--chart-actual)" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
                  <Bar dataKey="expected" name="Expected" fill="var(--chart-expected)" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel title="Actual vs Expected" description="kWh per reading" actions={<ChartLegend items={CONSUMPTION_LEGEND} />}>
            <ConsumptionChart data={series} height={280} />
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Consumption by building" description={`All buildings · ${view.rangeLabel}`}>
              <div className="h-[240px]" role="img" aria-label="Bar chart of consumption by building">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={buildings} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" tick={AXIS_TICK} tickLine={false} axisLine={false} />
                    <YAxis type="category" dataKey="building" tick={AXIS_TICK} tickLine={false} axisLine={false} width={130} />
                    <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} formatter={(v: number, n: string) => [kwh(v), n]} />
                    <Bar dataKey="actual" name="Actual" fill="var(--chart-actual)" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false} />
                    <Bar dataKey="expected" name="Expected" fill="var(--chart-expected)" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
            <Panel title="Peak consumption periods" description="Average kWh by hour of day; the three highest hours are highlighted">
              <div className="h-[240px]" role="img" aria-label="Bar chart of average consumption by hour of day">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={profile} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval={2} />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} formatter={(v: number) => [`${fmtNum(v, 1)} kWh`, "Average"]} />
                    <Bar dataKey="avg" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                      {profile.map((p) => (
                        <Cell key={p.hour} fill={p.peak ? "var(--sev-medium)" : "var(--chart-actual)"} fillOpacity={p.peak ? 1 : 0.75} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <Panel className="xl:col-span-2" title="Consumption trend" description="Daily total with a 7-day moving average">
              <div className="mb-2">
                <ChartLegend items={[{ label: "Daily total", color: "var(--chart-actual)", dot: true }, { label: "7-day average", color: "var(--chart-expected)" }]} />
              </div>
              <div className="h-[240px]" role="img" aria-label="Chart of daily consumption with a moving average">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border)" }} minTickGap={16} />
                    <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={56} />
                    <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} formatter={(v: number, n: string) => [kwh(v), n]} />
                    <Bar dataKey="actual" name="Daily total" fill="var(--chart-actual)" fillOpacity={0.8} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                    <Line dataKey="average" name="7-day average" type="monotone" stroke="var(--chart-expected)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Panel>
            <Panel title="Consumption insights" description="Calculated from the loaded data">
              <ul className="space-y-3 text-sm text-muted-foreground">
                {insights.map((line) => (
                  <li key={line} className="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5">
                    <span className="mt-1.5 size-1.5 rounded-full bg-primary" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
