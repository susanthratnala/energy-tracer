import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarClock, ReceiptText, TrendingUp, Zap } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KpiCard, Notice, PageHeader, Panel } from "@/components/wattwatch/ui-bits";
import { api } from "@/lib/wattwatch/api";
import { HORIZON_DAYS, PLANNING_DAYS, dailyForecast, forecastDemand, monthlyEnergyProjection, projectBill } from "@/lib/wattwatch/planning";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import { useView } from "@/lib/wattwatch/use-view";
import { useWW } from "@/lib/wattwatch/store";
import { fmtNum } from "@/lib/wattwatch/time";

export const Route = createFileRoute("/forecast")({
  head: () => ({
    meta: [
      { title: "Demand Forecast & Bill Plan — WattWatch" },
      { name: "description", content: "Forecast energy demand from observed meter patterns and plan the next electricity bill." },
    ],
  }),
  component: Forecast,
});

const number = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};
const tooltipStyle = { borderRadius: 8, border: "1px solid var(--border)", background: "var(--popover)", fontSize: 12 };

function Forecast() {
  const view = useView();
  const { state, backendMode, mlAvailable, setPlanning } = useWW();
  const [modelMode, setModelMode] = useState<"profile" | "ml">("profile");
  const activeModel = backendMode === "api" && mlAvailable ? modelMode : "profile";
  const remoteForecast = useApiData(
    () => api.forecast(state.building, state.range, HORIZON_DAYS * 24, activeModel),
    [state.building, state.range, activeModel, state.lastAnalysisAt, state.planning.tariff, state.planning.fixedCharge],
  );
  const localForecast = useMemo(() => forecastDemand(view.rows), [view.rows]);
  const localDaily = useMemo(() => dailyForecast(localForecast), [localForecast]);
  const localMonthKwh = useMemo(() => monthlyEnergyProjection(localForecast, PLANNING_DAYS), [localForecast]);
  const forecast = remoteForecast?.forecast ?? localForecast;
  const daily = remoteForecast?.dailyForecast ?? localDaily;
  const isMl = remoteForecast?.model === "hist_gradient_boosting";
  const mlMetrics = remoteForecast?.metrics ?? null;
  const monthKwh = remoteForecast?.bill.projectedKwh ?? localMonthKwh;
  // Recompute bill immediately as the user edits tariff/fixed charge before the debounced save lands.
  const bill = useMemo(() => projectBill(monthKwh, state.planning.tariff, state.planning.fixedCharge), [monthKwh, state.planning.tariff, state.planning.fixedCharge]);
  const weekTotal = remoteForecast?.weekTotal ?? daily.reduce((sum, point) => sum + point.kwh, 0);
  const averageSamples = remoteForecast?.averageSamples ?? (forecast.length === 0 ? 0 : forecast.reduce((sum, point) => sum + point.samples, 0) / forecast.length);

  return (
    <>
      <PageHeader
        title="Demand Forecast & Bill Plan"
        subtitle={
          isMl
            ? `scikit-learn HistGradientBoostingRegressor ${HORIZON_DAYS}-day forecast with 80% uncertainty band for ${view.buildingLabel.toLowerCase()}.`
            : `A transparent ${HORIZON_DAYS}-day forecast based on the observed hourly pattern for ${view.buildingLabel.toLowerCase()}.`
        }
        actions={
          backendMode === "api" && mlAvailable ? (
            <Tabs value={modelMode} onValueChange={(v) => setModelMode(v as "profile" | "ml")}>
              <TabsList aria-label="Forecast model">
                <TabsTrigger value="profile">Hourly profile</TabsTrigger>
                <TabsTrigger value="ml">ML (Gradient Boosting)</TabsTrigger>
              </TabsList>
            </Tabs>
          ) : undefined
        }
      />
      {forecast.length === 0 ? (
        <Notice tone="warning">There are not enough selected readings to produce a forecast. Choose a wider date range or load more data.</Notice>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Next 7 days" value={fmtNum(weekTotal)} unit="kWh" hint={isMl ? "ML forecast demand" : "Forecast demand"} icon={CalendarClock} tone="primary" />
            <KpiCard label="30-day plan" value={fmtNum(monthKwh)} unit="kWh" hint="Scaled from the forecast" icon={Zap} />
            <KpiCard label="Estimated bill" value={`₹${fmtNum(bill.total, 2)}`} hint={`${fmtNum(bill.projectedKwh)} kWh projected`} icon={ReceiptText} tone="warning" />
            <KpiCard
              label={mlMetrics ? "Model MAE" : "Forecast evidence"}
              value={mlMetrics ? fmtNum(mlMetrics.mae, 1) : fmtNum(averageSamples, 1)}
              {...(mlMetrics ? { unit: "kWh" } : {})}
              hint={mlMetrics ? `Trained on ${fmtNum(mlMetrics.trainingSamples)} hours` : "Average comparable readings per hour"}
              icon={TrendingUp}
            />
          </div>

          <Panel
            title="Projected demand"
            description={isMl ? "Daily totals with ~80% empirical prediction band from scikit-learn." : "Daily totals from the forecast; hover for the estimated consumption."}
          >
            <div className="h-[310px]" role="img" aria-label="Area chart of forecast daily energy demand">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={daily} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id="forecast-fill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="5%" stopColor="var(--chart-expected)" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="var(--chart-expected)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
                  <YAxis tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={56} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: number, name: string) => [`${fmtNum(value, 1)} kWh`, name]} />
                  {isMl ? (
                    <>
                      <Area type="monotone" dataKey="upper" name="Upper (80%)" stroke="var(--chart-expected)" strokeOpacity={0.35} strokeDasharray="4 4" fill="var(--chart-expected)" fillOpacity={0.12} isAnimationActive={false} />
                      <Area type="monotone" dataKey="lower" name="Lower (80%)" stroke="var(--chart-expected)" strokeOpacity={0.35} strokeDasharray="4 4" fill="var(--background)" fillOpacity={1} isAnimationActive={false} />
                    </>
                  ) : null}
                  <Area type="monotone" dataKey="kwh" name="Forecast" stroke="var(--chart-expected)" strokeWidth={2.5} fill="url(#forecast-fill)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Bill assumptions" description="Edit these figures to match the tariff on your electricity bill.">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5"><Label htmlFor="tariff">Energy charge (₹ per kWh)</Label><Input id="tariff" type="number" min="0" step="0.01" value={state.planning.tariff} onChange={(event) => setPlanning({ tariff: number(event.target.value) })} /></div>
                <div className="grid gap-1.5"><Label htmlFor="fixed-charge">Monthly fixed charge (₹)</Label><Input id="fixed-charge" type="number" min="0" step="0.01" value={state.planning.fixedCharge} onChange={(event) => setPlanning({ fixedCharge: number(event.target.value) })} /></div>
              </div>
              <Notice>The bill is a planning estimate: projected energy × your tariff, plus the fixed charge. Taxes, demand charges and slab pricing are not included.</Notice>
            </Panel>
            <Panel title="Projected monthly bill" description="Based on 30 forecast days">
              <dl className="space-y-3">
                <div className="flex items-center justify-between border-b pb-3 text-sm"><dt className="text-muted-foreground">Forecast consumption</dt><dd className="font-semibold">{fmtNum(bill.projectedKwh)} kWh</dd></div>
                <div className="flex items-center justify-between border-b pb-3 text-sm"><dt className="text-muted-foreground">Energy charge</dt><dd className="font-semibold">₹{fmtNum(bill.energyCharge, 2)}</dd></div>
                <div className="flex items-center justify-between border-b pb-3 text-sm"><dt className="text-muted-foreground">Fixed charge</dt><dd className="font-semibold">₹{fmtNum(bill.fixedCharge, 2)}</dd></div>
                <div className="flex items-center justify-between text-base"><dt className="font-semibold">Estimated total</dt><dd className="text-xl font-semibold text-primary">₹{fmtNum(bill.total, 2)}</dd></div>
              </dl>
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
