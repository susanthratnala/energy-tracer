import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Eye } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertDetailSheet } from "@/components/wattwatch/alert-detail";
import { AnalysisProgress, RunAnalysisButton, useAnalysisRun } from "@/components/wattwatch/analysis-runner";
import { EmptyState, Notice, PageHeader, Panel, SIMULATION_LABEL, SeverityBadge, StatusBadge } from "@/components/wattwatch/ui-bits";
import { cn } from "@/lib/utils";
import { api } from "@/lib/wattwatch/api";
import { useWW } from "@/lib/wattwatch/store";
import { fmtCsv, fmtNum, fmtShort } from "@/lib/wattwatch/time";
import { ALERT_STATUSES, SEVERITIES, type AlertStatus, type Severity } from "@/lib/wattwatch/types";
import { useView } from "@/lib/wattwatch/use-view";

export const Route = createFileRoute("/alerts")({
  validateSearch: (search: Record<string, unknown>): { filter?: string; alert?: string } => {
    const out: { filter?: string; alert?: string } = {};
    const filter = search["filter"];
    const alert = search["alert"];
    if (typeof filter === "string" && filter) out.filter = filter;
    if (typeof alert === "string" && alert) out.alert = alert;
    return out;
  },
  head: () => ({
    meta: [
      { title: "Anomaly Alerts — WattWatch" },
      { name: "description", content: "Review, filter and act on unusual electricity readings detected against each building's baseline." },
      { property: "og:title", content: "Anomaly Alerts — WattWatch" },
      { property: "og:description", content: "Review, filter and act on unusual electricity readings detected against each building's baseline." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Alerts,
});

const FILTERS = ["All alerts", ...SEVERITIES, ...ALERT_STATUSES] as const;
const keyOf = (label: string) => (label === "All alerts" ? "all" : label.toLowerCase());

function Alerts() {
  const { state, backendMode } = useWW();
  const view = useView();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const analysis = useAnalysisRun();
  const active = FILTERS.find((f) => keyOf(f) === search.filter) ?? "All alerts";

  const rows = useMemo(() => {
    const list = [...view.alerts].sort((a, b) => b.t - a.t);
    if (active === "All alerts") return list;
    if ((SEVERITIES as string[]).includes(active)) return list.filter((a) => a.severity === (active as Severity));
    return list.filter((a) => a.status === (active as AlertStatus));
  }, [view.alerts, active]);

  const setFilter = (label: string) =>
    void navigate({ to: ".", search: (prev) => (label === "All alerts" ? (prev.alert ? { alert: prev.alert } : {}) : { ...prev, filter: keyOf(label) }) });
  const openAlert = (id: string) => void navigate({ to: ".", search: (prev) => ({ ...prev, alert: id }) });
  const closeAlert = () => void navigate({ to: ".", search: (prev) => (prev.filter ? { filter: prev.filter } : {}) });

  const exportCsv = () => {
    if (backendMode === "api") {
      const sevParam = (SEVERITIES as string[]).includes(active) ? active : undefined;
      const statusParam = (ALERT_STATUSES as string[]).includes(active) ? active : undefined;
      window.open(
        api.alertsExportUrl({
          building: state.building,
          range: state.range,
          ...(sevParam ? { severity: sevParam } : {}),
          ...(statusParam ? { status: statusParam } : {}),
        }),
        "_blank",
        "noopener",
      );
      return;
    }
    const header = "id,timestamp,building,actual_kwh,expected_kwh,deviation_pct,excess_kwh,severity,status";
    const lines = rows.map((a) =>
      [a.id, fmtCsv(a.t), a.building, a.actual, a.expected, a.deviation, a.excess, a.severity, a.status]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(","),
    );
    const url = URL.createObjectURL(new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "wattwatch-alerts.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success("Alerts CSV exported");
  };

  return (
    <>
      <PageHeader
        title="Anomaly Alerts"
        subtitle={`Readings well above their historical baseline · ${view.buildingLabel} · ${view.rangeLabel}`}
        actions={
          <>
            <Button variant="outline" onClick={exportCsv}>
              <Download /> Export CSV
            </Button>
            <RunAnalysisButton run={analysis.run} phase={analysis.phase} />
          </>
        }
      />
      <Notice>{SIMULATION_LABEL} Thresholds are demonstration settings: Low from 15%, Medium from 25%, High from 40%, Critical from 60% above the baseline.</Notice>
      <AnalysisProgress phase={analysis.phase} step={analysis.step} summary={analysis.summary} />

      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap gap-1.5 border-b p-3" role="group" aria-label="Filter alerts">
          {FILTERS.map((f, i) => (
            <button
              key={f}
              type="button"
              aria-pressed={f === active}
              onClick={() => setFilter(f)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                i === 5 && "sm:ml-3",
                f === active ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {f}
            </button>
          ))}
          <span className="ml-auto self-center text-xs text-muted-foreground">
            {rows.length} of {view.alerts.length} alerts
          </span>
        </div>
        {rows.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title={view.alerts.length === 0 ? "No alerts in this period" : "No alerts match this filter"}
              text={view.alerts.length === 0 ? "Widen the date range or choose another building in the top bar." : "Choose another filter to see the rest of the alerts."}
            />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Alert ID</TableHead>
                <TableHead>Timestamp</TableHead>
                <TableHead>Building</TableHead>
                <TableHead className="text-right">Actual kWh</TableHead>
                <TableHead className="text-right">Expected kWh</TableHead>
                <TableHead className="text-right">Deviation</TableHead>
                <TableHead className="text-right">Excess kWh</TableHead>
                <TableHead>Severity</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5 text-right">Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((a) => (
                <TableRow key={a.id} className="cursor-pointer" onClick={() => openAlert(a.id)}>
                  <TableCell className="pl-5 font-mono text-xs font-semibold whitespace-nowrap">{a.id}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{fmtShort(a.t)}</TableCell>
                  <TableCell className="whitespace-nowrap">{a.building}</TableCell>
                  <TableCell className="text-right">{fmtNum(a.actual, 1)}</TableCell>
                  <TableCell className="text-right">{fmtNum(a.expected, 1)}</TableCell>
                  <TableCell className="text-right font-medium">+{fmtNum(a.deviation, 1)}%</TableCell>
                  <TableCell className="text-right">{fmtNum(a.excess, 1)}</TableCell>
                  <TableCell><SeverityBadge severity={a.severity} /></TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`View details for ${a.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openAlert(a.id);
                      }}
                    >
                      <Eye /> View
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <AlertDetailSheet alertId={search.alert ?? null} onClose={closeAlert} />
    </>
  );
}
