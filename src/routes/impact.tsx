import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Notice, PageHeader, Panel } from "@/components/wattwatch/ui-bits";
import { api } from "@/lib/wattwatch/api";
import { impact } from "@/lib/wattwatch/evaluation";
import { useWW } from "@/lib/wattwatch/store";
import { fmtNum } from "@/lib/wattwatch/time";

export const Route = createFileRoute("/impact")({
  head: () => ({
    meta: [
      { title: "Impact Calculator — WattWatch" },
      { name: "description", content: "Estimate the excess energy and its cost for a reading above its expected consumption." },
      { property: "og:title", content: "Impact Calculator — WattWatch" },
      { property: "og:description", content: "Estimate the excess energy and its cost for a reading above its expected consumption." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Impact,
});

const num = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const MANUAL = "manual";
const ALL = "all-alerts";

function Impact() {
  const { state, backendMode } = useWW();
  const [actual, setActual] = useState("150");
  const [expected, setExpected] = useState("100");
  const [tariff, setTariff] = useState("8");
  const [source, setSource] = useState(MANUAL);
  const [remoteResult, setRemoteResult] = useState<{ excess: number; cost: number } | null>(null);
  const localResult = impact(num(actual), num(expected), num(tariff));
  useEffect(() => {
    if (backendMode !== "api") {
      setRemoteResult(null);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      api
        .impact(num(actual), num(expected), num(tariff))
        .then((res) => {
          if (active) setRemoteResult(res);
        })
        .catch(() => {
          if (active) setRemoteResult(null);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [backendMode, actual, expected, tariff]);
  const result = remoteResult ?? localResult;

  const pick = (value: string) => {
    setSource(value);
    if (value === ALL) {
      setActual(state.alerts.reduce((s, a) => s + a.actual, 0).toFixed(1));
      setExpected(state.alerts.reduce((s, a) => s + a.expected, 0).toFixed(1));
      return;
    }
    const alert = state.alerts.find((a) => a.id === value);
    if (alert) {
      setActual(String(alert.actual));
      setExpected(String(alert.expected));
    }
  };
  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    setSource(MANUAL);
  };

  return (
    <>
      <PageHeader title="Impact Calculator" subtitle="Estimate how much energy was used above the expected level, and what it cost." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Inputs">
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="impact-source">Fill from an alert</Label>
              <Select value={source} onValueChange={pick}>
                <SelectTrigger id="impact-source"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value={MANUAL}>Enter values manually</SelectItem>
                  {state.alerts.length > 0 ? <SelectItem value={ALL}>All {state.alerts.length} alerts combined</SelectItem> : null}
                  {state.alerts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>{a.id} · {a.building} · +{a.deviation}%</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="impact-actual">Actual consumption (kWh)</Label>
              <Input id="impact-actual" type="number" min="0" step="0.1" inputMode="decimal" value={actual} onChange={(e) => edit(setActual)(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="impact-expected">Expected consumption (kWh)</Label>
              <Input id="impact-expected" type="number" min="0" step="0.1" inputMode="decimal" value={expected} onChange={(e) => edit(setExpected)(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="impact-tariff">Electricity tariff (₹ per kWh)</Label>
              <Input id="impact-tariff" type="number" min="0" step="0.1" inputMode="decimal" value={tariff} onChange={(e) => setTariff(e.target.value)} />
            </div>
          </div>
        </Panel>
        <Panel title="Estimate">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border bg-muted/40 px-4 py-3">
              <dt className="text-xs text-muted-foreground">Excess energy</dt>
              <dd className="mt-0.5 text-2xl font-semibold" data-testid="impact-excess">{fmtNum(result.excess, 1)} kWh</dd>
            </div>
            <div className="rounded-lg border border-sev-medium/30 bg-sev-medium/10 px-4 py-3">
              <dt className="text-xs text-muted-foreground">Estimated excess cost</dt>
              <dd className="mt-0.5 text-2xl font-semibold" data-testid="impact-cost">₹{fmtNum(result.cost, 2)}</dd>
            </div>
          </dl>
          <div className="mt-4 space-y-1.5 font-mono text-xs text-muted-foreground">
            <p>Excess energy = max(0, {fmtNum(num(actual), 1)} − {fmtNum(num(expected), 1)}) = {fmtNum(result.excess, 1)} kWh</p>
            <p>Estimated excess cost = {fmtNum(result.excess, 1)} × ₹{fmtNum(num(tariff), 2)} = ₹{fmtNum(result.cost, 2)}</p>
          </div>
          <div className="mt-4 space-y-2">
            <Notice tone="warning">
              This is an estimated excess cost, not a confirmed saving. It shows what the energy above the expected level cost at this tariff.
            </Notice>
            <Notice>
              A saving can only be claimed after corrective action, by measuring actual consumption afterwards against a suitable baseline.
            </Notice>
          </div>
        </Panel>
      </div>
    </>
  );
}
