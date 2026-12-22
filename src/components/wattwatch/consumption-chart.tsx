import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SeriesPoint } from "@/lib/wattwatch/selectors";
import { DAY, fmtDateTime, fmtDay, fmtNum, fmtShort } from "@/lib/wattwatch/time";

export const AXIS_TICK = { fontSize: 11, fill: "var(--muted-foreground)" };

export function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean; dot?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.dot ? (
            <span className="size-2.5 rounded-full" style={{ background: i.color }} />
          ) : (
            <span
              className="h-0 w-5 border-t-2"
              style={{ borderColor: i.color, borderStyle: i.dashed ? "dashed" : "solid" }}
            />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export const CONSUMPTION_LEGEND = [
  { label: "Actual consumption", color: "var(--chart-actual)" },
  { label: "Expected consumption", color: "var(--chart-expected)", dashed: true },
  { label: "Anomalous reading", color: "var(--sev-critical)", dot: true },
];

function TooltipBody({ active, payload }: { active?: boolean; payload?: { payload: SeriesPoint }[] }) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const deviation = p.expected ? ((p.actual - p.expected) / p.expected) * 100 : null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-foreground">{fmtDateTime(p.t)}</p>
      <dl className="mt-1.5 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-muted-foreground">
        <dt>Actual</dt>
        <dd className="text-right font-medium text-foreground">{fmtNum(p.actual, 1)} kWh</dd>
        <dt>Expected</dt>
        <dd className="text-right font-medium text-foreground">
          {p.expected === null ? "Insufficient history" : `${fmtNum(p.expected, 1)} kWh`}
        </dd>
        {deviation !== null ? (
          <>
            <dt>Deviation</dt>
            <dd className="text-right font-medium text-foreground">
              {deviation > 0 ? "+" : ""}
              {deviation.toFixed(1)}%
            </dd>
          </>
        ) : null}
      </dl>
      {p.anomaly !== null ? <p className="mt-1.5 font-medium text-sev-critical">Anomalous reading</p> : null}
    </div>
  );
}

export function ConsumptionChart({ data, height = 300 }: { data: SeriesPoint[]; height?: number }) {
  const first = data[0]?.t ?? 0;
  const last = data[data.length - 1]?.t ?? 0;
  const short = last - first <= 2 * DAY;
  return (
    <div style={{ height }} role="img" aria-label="Line chart of actual and expected energy consumption over time">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={(t: number) => (short ? fmtShort(t).slice(7) : fmtDay(t))}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={40}
          />
          <YAxis
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            width={56}
            label={{ value: "kWh", angle: -90, position: "insideLeft", offset: 14, style: { ...AXIS_TICK, textAnchor: "middle" } }}
          />
          <Tooltip content={<TooltipBody />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} />
          <Line
            type="monotone"
            dataKey="expected"
            name="Expected"
            stroke="var(--chart-expected)"
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
          <Line
            type="monotone"
            dataKey="actual"
            name="Actual"
            stroke="var(--chart-actual)"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Line
            dataKey="anomaly"
            name="Anomaly"
            stroke="transparent"
            strokeWidth={0}
            dot={{ r: 4.5, fill: "var(--sev-critical)", stroke: "var(--card)", strokeWidth: 1.5 }}
            activeDot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
