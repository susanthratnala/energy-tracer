import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ClipboardPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InspectionDialog } from "@/components/wattwatch/inspection-dialog";
import { EmptyState, Notice, PageHeader, SeverityBadge, StatusBadge } from "@/components/wattwatch/ui-bits";
import type { Recommendation } from "@/lib/wattwatch/recommendations";
import { useWW } from "@/lib/wattwatch/store";
import { fmtShort } from "@/lib/wattwatch/time";
import { REC_STATUSES, type RecStatus } from "@/lib/wattwatch/types";
import { useView } from "@/lib/wattwatch/use-view";

export const Route = createFileRoute("/recommendations")({
  head: () => ({
    meta: [
      { title: "Recommendations — WattWatch" },
      { name: "description", content: "Suggested investigations for each anomaly, based on when it happened, occupancy and how often it repeats." },
      { property: "og:title", content: "Recommendations — WattWatch" },
      { property: "og:description", content: "Suggested investigations for each anomaly, based on when it happened, occupancy and how often it repeats." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Recommendations,
});

function Recommendations() {
  const { state, recommendations, setRecStatus } = useWW();
  const view = useView();
  const [target, setTarget] = useState<Recommendation | null>(null);
  const visible = useMemo(() => {
    const ids = new Set(view.alerts.map((a) => a.id));
    return recommendations.filter((r) => ids.has(r.alertId));
  }, [recommendations, view.alerts]);
  const alertFor = (id: string) => state.alerts.find((a) => a.id === id) ?? null;
  const targetAlert = target ? alertFor(target.alertId) : null;

  return (
    <>
      <PageHeader title="Recommendations" subtitle={`Suggested next steps for the alerts in view · ${view.buildingLabel} · ${view.rangeLabel}`} />
      <Notice>
        Recommendations come from simple rules applied to each alert: time of day, recorded occupancy, how abrupt the increase was and how often anomalies repeat. Causes are described as possibilities, not confirmed diagnoses.
      </Notice>
      {visible.length === 0 ? (
        <EmptyState title="No recommendations in this period" text="Recommendations appear when there are alerts for the selected building and date range." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((rec) => {
            const alert = alertFor(rec.alertId);
            const status: RecStatus = state.recStatus[rec.id] ?? "Open";
            return (
              <article key={rec.id} className="flex flex-col rounded-xl border bg-card p-5 shadow-(--shadow-card)">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">Priority</span>
                  <SeverityBadge severity={rec.priority} />
                  <span className="ml-auto"><StatusBadge status={status} /></span>
                </div>
                <h2 className="mt-3 text-sm font-semibold text-foreground">{rec.action}</h2>
                <dl className="mt-3 space-y-2 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Related alert</dt>
                    <dd>
                      <Link to="/alerts" search={{ alert: rec.alertId }} className="font-mono text-xs font-semibold whitespace-nowrap text-primary hover:underline">{rec.alertId}</Link>
                      <span className="text-muted-foreground"> · {rec.building}{alert ? ` · ${fmtShort(alert.t)} · +${alert.deviation}%` : ""}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Potential investigation area</dt>
                    <dd>{rec.area}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Why this is suggested</dt>
                    <dd className="text-muted-foreground">{rec.rationale}</dd>
                  </div>
                </dl>
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                  <Select value={status} onValueChange={(v) => setRecStatus(rec.id, v as RecStatus)}>
                    <SelectTrigger aria-label={`Status of ${rec.id}`} className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {REC_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" className="ml-auto" onClick={() => setTarget(rec)}>
                    <ClipboardPlus /> Create inspection
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <InspectionDialog
        open={target !== null}
        onOpenChange={(o) => {
          if (!o) setTarget(null);
        }}
        alert={targetAlert}
        {...(target ? { title: target.action.replace(/\.$/, "") } : {})}
      />
    </>
  );
}
