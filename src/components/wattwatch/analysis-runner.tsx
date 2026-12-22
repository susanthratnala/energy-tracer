import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useWW } from "@/lib/wattwatch/store";
import type { AnalysisSummary } from "@/lib/wattwatch/types";
import { SEVERITIES } from "@/lib/wattwatch/types";
import { fmtNum } from "@/lib/wattwatch/time";
import { SeverityBadge } from "./ui-bits";

export const ANALYSIS_STEPS = [
  "Sorting readings by timestamp",
  "Calculating historical baselines (rolling median)",
  "Computing deviation percentages",
  "Applying severity thresholds",
  "Generating alerts and recommendations",
  "Updating dashboard metrics",
];
const STEP_MS = 420;

export function useAnalysisRun() {
  const { runAnalysis } = useWW();
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [step, setStep] = useState(0);
  const [summary, setSummary] = useState<AnalysisSummary | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = async () => {
    if (phase === "running") return;
    setPhase("running");
    setSummary(null);
    let result: AnalysisSummary | null = null;
    for (let i = 0; i < ANALYSIS_STEPS.length; i++) {
      if (!alive.current) return;
      setStep(i);
      // The whole calculation runs on the loaded dataset when the alert step is reached.
      if (i === ANALYSIS_STEPS.length - 2) result = runAnalysis();
      await new Promise((r) => setTimeout(r, STEP_MS));
    }
    if (!alive.current) return;
    setSummary(result);
    setPhase("done");
  };
  return { phase, step, summary, run };
}

export function RunAnalysisButton({ run, phase }: Pick<ReturnType<typeof useAnalysisRun>, "run" | "phase">) {
  const { backendMode, mlAvailable, analysisMethod, setAnalysisMethod } = useWW();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {backendMode === "api" && mlAvailable ? (
        <Select
          value={analysisMethod}
          onValueChange={(v) => setAnalysisMethod(v as "rule" | "isolation_forest")}
          disabled={phase === "running"}
        >
          <SelectTrigger aria-label="Detection method" className="h-9 w-48 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="rule">Rule-based (Median)</SelectItem>
            <SelectItem value="isolation_forest">Isolation Forest (ML)</SelectItem>
          </SelectContent>
        </Select>
      ) : null}
      <Button onClick={() => void run()} disabled={phase === "running"}>
        {phase === "running" ? <Loader2 className="animate-spin" /> : <Play />}
        {phase === "running" ? "Analysing…" : "Run Anomaly Analysis"}
      </Button>
    </div>
  );
}

export function AnalysisProgress({ phase, step, summary }: Omit<ReturnType<typeof useAnalysisRun>, "run">) {
  if (phase === "idle") return null;
  const done = phase === "done";
  const percent = done ? 100 : Math.round(((step + 0.5) / ANALYSIS_STEPS.length) * 100);
  return (
    <div className="rounded-xl border bg-card p-5 shadow-(--shadow-card)" aria-live="polite">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-foreground">{done ? "Analysis complete" : "Analysing the loaded dataset…"}</p>
        <span className="text-xs text-muted-foreground">{percent}%</span>
      </div>
      <Progress value={percent} className="mt-3 h-1.5" />
      <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {ANALYSIS_STEPS.map((label, i) => {
          const finished = done || i < step;
          const active = !done && i === step;
          return (
            <li key={label} className={cn("flex items-center gap-2 text-xs", finished || active ? "text-foreground" : "text-muted-foreground")}>
              <span
                className={cn(
                  "flex size-5 shrink-0 items-center justify-center rounded-full border",
                  finished && "border-primary bg-primary text-primary-foreground",
                  active && "border-primary text-primary",
                )}
              >
                {finished ? <Check className="size-3" /> : active ? <Loader2 className="size-3 animate-spin" /> : <span className="text-[10px]">{i + 1}</span>}
              </span>
              {label}
            </li>
          );
        })}
      </ol>
      {done && summary ? (
        <div className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Readings processed" value={fmtNum(summary.processed)} note={`${summary.buildings} building${summary.buildings === 1 ? "" : "s"} · ${summary.ms.toFixed(1)} ms`} />
          <Stat label="Baselines calculated" value={fmtNum(summary.withBaseline)} note={`${fmtNum(summary.insufficient)} with insufficient history`} />
          <Stat label="Alerts generated" value={fmtNum(summary.alerts)} note={`${fmtNum(summary.excess, 1)} kWh above baseline`} />
          <div>
            <p className="text-xs text-muted-foreground">By severity</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {SEVERITIES.map((s) => (
                <span key={s} className="flex items-center gap-1 text-xs text-foreground">
                  <SeverityBadge severity={s} />
                  {summary.bySeverity[s]}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-xl font-semibold text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
