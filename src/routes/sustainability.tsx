import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Building2, Leaf, Scale, Sprout } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { KpiCard, Notice, PageHeader, Panel } from "@/components/wattwatch/ui-bits";
import { api } from "@/lib/wattwatch/api";
import { benchmarkBuildings, carbonImpact } from "@/lib/wattwatch/planning";
import { useWW } from "@/lib/wattwatch/store";
import { fmtNum } from "@/lib/wattwatch/time";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import { useView } from "@/lib/wattwatch/use-view";

export const Route = createFileRoute("/sustainability")({
  head: () => ({
    meta: [
      { title: "Carbon & Benchmarking — WattWatch" },
      { name: "description", content: "Estimate electricity emissions and benchmark buildings using manager-provided floor area." },
    ],
  }),
  component: Sustainability,
});

const number = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};
const tooltipStyle = { borderRadius: 8, border: "1px solid var(--border)", background: "var(--popover)", fontSize: 12 };

function Sustainability() {
  const { buildings, state, setPlanning } = useWW();
  const view = useView();
  const remoteSust = useApiData(
    () => api.sustainability(state.building, state.range),
    [state.building, state.range, state.lastAnalysisAt, state.planning.carbonFactor, JSON.stringify(state.planning.areas)],
  );
  const totalKwh = remoteSust?.totalKwh ?? view.kpis.total;
  const emissions = useMemo(() => carbonImpact(totalKwh, state.planning.carbonFactor), [totalKwh, state.planning.carbonFactor]);
  const benchmark = useMemo(() => benchmarkBuildings(view.rows, state.planning.areas), [view.rows, state.planning.areas]);
  const measured = benchmark.filter((item) => item.intensity !== null);
  const top = [...measured].sort((a, b) => (b.intensity ?? 0) - (a.intensity ?? 0))[0];

  return (
    <>
      <PageHeader title="Carbon & Building Benchmarking" subtitle="Turn selected-period consumption into an emissions estimate and a fair building comparison." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Carbon factor" description="Set the grid emissions factor used by your reporting framework." className="lg:col-span-1">
          <div className="grid gap-1.5"><Label htmlFor="carbon-factor">kg CO₂e per kWh</Label><Input id="carbon-factor" type="number" min="0" step="0.001" value={state.planning.carbonFactor} onChange={(event) => setPlanning({ carbonFactor: number(event.target.value) })} /></div>
          <Notice>Emissions are an estimate only. Use the current factor required by your institution or energy supplier for formal reporting.</Notice>
        </Panel>
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-2">
          <KpiCard label="Selected energy" value={fmtNum(totalKwh)} unit="kWh" hint={`${view.buildingLabel} · ${view.rangeLabel}`} icon={Building2} />
          <KpiCard label="Estimated emissions" value={fmtNum(emissions.kg, 1)} unit="kg CO₂e" hint={`${fmtNum(emissions.tonnes, 3)} tCO₂e`} icon={Leaf} tone="primary" />
        </div>
      </div>

      <Panel title="Floor area inputs" description="Enter usable floor area for each building to compare consumption intensity. These entries are saved in this browser.">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {buildings.map((building) => (
            <div key={building} className="grid gap-1.5"><Label htmlFor={`area-${building}`}>{building} (m²)</Label><Input id={`area-${building}`} type="number" min="0" step="1" placeholder="e.g. 2500" value={state.planning.areas[building] ?? ""} onChange={(event) => setPlanning({ areas: { ...state.planning.areas, [building]: number(event.target.value) } })} /></div>
          ))}
        </div>
      </Panel>

      {measured.length === 0 ? (
        <Notice tone="warning">Add a positive floor area for at least one building to calculate energy intensity. Consumption totals still come directly from the loaded readings.</Notice>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <KpiCard label="Buildings compared" value={String(measured.length)} hint="With valid floor area" icon={Scale} />
            <KpiCard label="Peer median" value={fmtNum(measured[0]?.peerMedian ?? 0, 2)} unit="kWh/m²" hint={view.rangeLabel} icon={Sprout} tone="primary" />
            <KpiCard label="Highest intensity" value={fmtNum(top?.intensity ?? 0, 2)} unit="kWh/m²" hint={top?.building ?? "—"} icon={Building2} tone="warning" />
          </div>
          <Panel title="Energy intensity comparison" description="Selected-period kWh divided by entered floor area. The peer median is calculated only from measured buildings.">
            <div className="h-[300px]" role="img" aria-label="Bar chart comparing building energy intensity">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={measured} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="building" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
                  <YAxis tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={56} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(value: number) => [`${fmtNum(value, 2)} kWh/m²`, "Intensity"]} />
                  <Bar dataKey="intensity" radius={[6, 6, 0, 0]} isAnimationActive={false}>{measured.map((item) => <Cell key={item.building} fill={item.variance !== null && item.variance > 0 ? "var(--sev-medium)" : "var(--chart-expected)"} />)}</Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-4 overflow-x-auto rounded-lg border"><table className="w-full min-w-[620px] text-sm"><thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-3 font-medium">Building</th><th className="px-4 py-3 text-right font-medium">Energy</th><th className="px-4 py-3 text-right font-medium">Area</th><th className="px-4 py-3 text-right font-medium">Intensity</th><th className="px-4 py-3 text-right font-medium">vs peer median</th></tr></thead><tbody>{measured.map((item) => <tr key={item.building} className="border-b last:border-0"><td className="px-4 py-3 font-medium">{item.building}</td><td className="px-4 py-3 text-right">{fmtNum(item.kwh)} kWh</td><td className="px-4 py-3 text-right">{fmtNum(item.area ?? 0)} m²</td><td className="px-4 py-3 text-right">{fmtNum(item.intensity ?? 0, 2)} kWh/m²</td><td className="px-4 py-3 text-right font-medium">{item.variance === null ? "—" : `${item.variance > 0 ? "+" : ""}${fmtNum(item.variance, 1)}%`}</td></tr>)}</tbody></table></div>
          </Panel>
        </>
      )}
    </>
  );
}
