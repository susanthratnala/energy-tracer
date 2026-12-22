import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Database, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { buildSampleCsv } from "@/lib/wattwatch/demo-data";
import { THRESHOLDS, basisLabel, median } from "@/lib/wattwatch/detection";
import { computeKpis, filterRows, rangeStart, seriesByTime } from "@/lib/wattwatch/selectors";
import { useWW } from "@/lib/wattwatch/store";
import { fmtDateTime, fmtHour, fmtNum, hourOf, isWeekend } from "@/lib/wattwatch/time";
import { INSPECTION_STATUSES, type InspectionStatus } from "@/lib/wattwatch/types";
import { AlertFacts, AlertWindowChart } from "./alert-detail";
import { AnalysisProgress, RunAnalysisButton, useAnalysisRun } from "./analysis-runner";
import { CONSUMPTION_LEGEND, ChartLegend, ConsumptionChart } from "./consumption-chart";
import { defaultDueDate, defaultTitle } from "./inspection-dialog";
import { LogoMark } from "./logo";
import { Notice, SIMULATION_LABEL, SYNTHETIC_LABEL, SeverityBadge, StatusBadge } from "./ui-bits";

const STEPS = ["Problem", "Data Upload", "Data Validation", "Analysis", "Anomaly Detection", "Explanation", "Action", "Outcome"];

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 shadow-(--shadow-card)">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-xl font-semibold text-foreground">{value}</p>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    </div>
  );
}

function Box({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-xl border bg-card p-5 shadow-(--shadow-card)", className)}>
      {title ? <h3 className="mb-3 text-sm font-semibold text-foreground">{title}</h3> : null}
      {children}
    </div>
  );
}

export function LiveDemo() {
  const ww = useWW();
  const { state, analyzed, latest, setDemoOpen } = ww;
  const [step, setStep] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [inspectionId, setInspectionId] = useState<string | null>(null);
  const analysis = useAnalysisRun();

  const focus = useMemo(() => {
    const chosen = state.alerts.find((a) => a.id === focusId);
    if (chosen) return chosen;
    const open = state.alerts.filter((a) => a.status === "Open");
    return [...(open.length > 0 ? open : state.alerts)].sort((a, b) => b.deviation - a.deviation)[0] ?? null;
  }, [state.alerts, focusId]);
  const focusReading = focus ? analyzed.find((r) => r.building === focus.building && r.t === focus.t) : undefined;
  const inspection = state.inspections.find((i) => i.id === inspectionId) ?? null;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const restart = () => {
    setStep(0);
    setFocusId(null);
    setInspectionId(null);
  };
  const title = STEPS[step] ?? "";

  return (
    <div role="dialog" aria-modal="true" aria-label="WattWatch live demo" className="fixed inset-0 z-40 flex flex-col bg-background">
      <header className="border-b bg-card px-4 py-3 sm:px-8">
        <div className="mx-auto flex w-full max-w-5xl items-center gap-3">
          <LogoMark className="size-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">WattWatch Live Demo</p>
            <p className="text-xs text-muted-foreground">
              Step {step + 1} of {STEPS.length} · {title}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setDemoOpen(false)}>
            <X /> Exit Demo
          </Button>
        </div>
        <ol className="mx-auto mt-3 flex w-full max-w-5xl gap-1.5" aria-label="Demo progress">
          {STEPS.map((s, i) => (
            <li key={s} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setStep(i)}
                aria-label={`Go to step ${i + 1}: ${s}`}
                aria-current={i === step ? "step" : undefined}
                className="block w-full text-left"
              >
                <span className={cn("block h-1.5 rounded-full", i <= step ? "bg-primary" : "bg-border")} />
                <span className={cn("mt-1 hidden truncate text-[11px] md:block", i === step ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {i + 1}. {s}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mx-auto w-full max-w-5xl space-y-5">
          {step === 0 ? <StepProblem /> : null}
          {step === 1 ? <StepUpload /> : null}
          {step === 2 ? <StepValidation /> : null}
          {step === 3 ? <StepAnalysis focus={focus} basis={focusReading?.basis ?? []} /> : null}
          {step === 4 ? <StepDetection analysis={analysis} /> : null}
          {step === 5 ? (
            <StepShell heading="Each alert explains what changed" text="The alert shows the numbers behind the flag and where a facility team could start looking.">
              {focus ? (
                <div className="grid gap-5 lg:grid-cols-2">
                  <Box>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{focus.id}</span>
                      <SeverityBadge severity={focus.severity} />
                      <span className="text-xs text-muted-foreground">{focus.building} · {fmtDateTime(focus.t)}</span>
                    </div>
                    <AlertFacts alert={focus} />
                    <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{focus.explanation}</p>
                  </Box>
                  <div className="space-y-5">
                    <Box title="Possible investigation areas">
                      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                        {focus.investigation.map((l) => (
                          <li key={l}>{l}</li>
                        ))}
                      </ul>
                      <p className="mt-2 text-xs text-muted-foreground">Possibilities to check, not confirmed causes.</p>
                    </Box>
                    <Box title="Actual vs expected around the alert">
                      <AlertWindowChart alert={focus} height={180} />
                    </Box>
                  </div>
                </div>
              ) : (
                <NoAlerts />
              )}
            </StepShell>
          ) : null}
          {step === 6 ? (
            <StepAction
              focus={focus}
              inspection={inspection}
              onCreated={(id, alertId) => {
                setInspectionId(id);
                setFocusId(alertId);
              }}
            />
          ) : null}
          {step === 7 ? <StepOutcome inspection={inspection} onBack={() => setStep(6)} /> : null}
          <p className="text-xs text-muted-foreground">
            Showing {fmtNum(state.readings.length)} readings up to {fmtDateTime(latest)}. Everything in this walkthrough uses the same data and actions as the rest of the app.
          </p>
        </div>
      </div>

      <footer className="border-t bg-card px-4 py-3 sm:px-8">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2">
          <Button variant="outline" disabled={step === 0} onClick={() => setStep(step - 1)}>
            <ChevronLeft /> Previous
          </Button>
          <Button variant="ghost" onClick={restart}>
            <RotateCcw /> Restart
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={() => setStep(step + 1)}>
              Next <ChevronRight />
            </Button>
          ) : (
            <Button onClick={() => setDemoOpen(false)}>Finish</Button>
          )}
        </div>
      </footer>
    </div>
  );
}

function StepShell({ heading, text, children }: { heading: string; text: string; children: ReactNode }) {
  return (
    <>
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-foreground">{heading}</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{text}</p>
      </div>
      {children}
    </>
  );
}

function NoAlerts() {
  return <Notice tone="warning">No alerts exist for the loaded dataset. Go to step 5 and run the analysis, or load the demo dataset in step 2.</Notice>;
}

function StepProblem() {
  const { state, analyzed, buildings, latest } = useWW();
  const rows = useMemo(() => filterRows(analyzed, "all", rangeStart("7d", latest)), [analyzed, latest]);
  const alerts = useMemo(() => filterRows(state.alerts, "all", rangeStart("7d", latest)), [state.alerts, latest]);
  const k = computeKpis(rows, alerts);
  const series = useMemo(() => seriesByTime(rows), [rows]);
  return (
    <StepShell
      heading="Facility managers need visibility into unusual electricity consumption."
      text={`An institutional campus with ${buildings.length} metered building${buildings.length === 1 ? "" : "s"}. Bills arrive monthly, long after a fault or a schedule error has been wasting energy. These are the last 7 days of readings.`}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Total Energy Consumption" value={`${fmtNum(k.total)} kWh`} />
        <Tile label="Expected Consumption" value={`${fmtNum(k.expected)} kWh`} />
        <Tile label="Detected Anomalies" value={fmtNum(k.anomalies)} />
        <Tile label="Estimated Excess Energy" value={`${fmtNum(k.excess)} kWh`} />
      </div>
      <Box title="Actual vs Expected Energy Consumption">
        <div className="mb-2">
          <ChartLegend items={CONSUMPTION_LEGEND} />
        </div>
        <ConsumptionChart data={series} height={260} />
      </Box>
      {state.source === "demo" ? <Notice>{SYNTHETIC_LABEL}</Notice> : null}
    </StepShell>
  );
}

const COLUMNS = [
  ["timestamp", "Required", "When the reading was taken, as YYYY-MM-DD HH:mm."],
  ["kwh", "Required", "Electricity used in that interval."],
  ["building", "Optional", "Which building the meter belongs to."],
  ["occupancy", "Optional", "People in the building, used to spot high use at low occupancy."],
  ["temperature", "Optional", "Outdoor temperature for context."],
] as const;

function StepUpload() {
  const { state, loadDemo } = useWW();
  const sample = useMemo(() => buildSampleCsv().split("\n").slice(0, 6).join("\n"), []);
  const [loaded, setLoaded] = useState(false);
  return (
    <StepShell heading="Meter readings arrive as a CSV file" text="WattWatch reads the file directly in the browser. Two columns are required; three more add context.">
      <div className="grid gap-5 lg:grid-cols-2">
        <Box title="Sample CSV">
          <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed text-foreground">{sample}</pre>
        </Box>
        <Box title="Columns">
          <ul className="space-y-2 text-sm">
            {COLUMNS.map(([name, kind, text]) => (
              <li key={name} className="grid grid-cols-[7rem_1fr] gap-2">
                <span>
                  <span className="font-mono text-xs font-semibold">{name}</span>
                  <span className="block text-[11px] text-muted-foreground">{kind}</span>
                </span>
                <span className="text-muted-foreground">{text}</span>
              </li>
            ))}
          </ul>
        </Box>
      </div>
      <Box>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Load the campus demo dataset</p>
            <p className="text-xs text-muted-foreground">
              Currently loaded: {state.validation.fileName} · {fmtNum(state.validation.valid)} valid readings
              {loaded ? " · loaded just now" : ""}
            </p>
          </div>
          <Button
            onClick={() => {
              loadDemo();
              setLoaded(true);
            }}
          >
            <Database /> Load Demo Dataset
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Loading a dataset replaces the current alerts and inspections.</p>
      </Box>
    </StepShell>
  );
}

function StepValidation() {
  const { state } = useWW();
  const v = state.validation;
  return (
    <StepShell heading="Every row is checked before it is used" text="Rows with a bad timestamp, an empty or negative value, or a repeated timestamp are left out. Only valid rows are analysed.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Tile label="Total records" value={fmtNum(v.total)} note={v.fileName} />
        <Tile label="Valid records" value={fmtNum(v.valid)} note="Imported and analysed" />
        <Tile label="Invalid records" value={fmtNum(v.invalid)} note="Left out" />
        <Tile label="Duplicate records" value={fmtNum(v.duplicates)} note="Repeated timestamp, left out" />
        <Tile label="Missing values" value={fmtNum(v.missingValues)} note="Empty timestamp or consumption" />
        <Tile label="Missing readings" value={fmtNum(v.gaps)} note="Gaps in the hourly sequence" />
      </div>
      <Notice>
        {fmtNum(v.valid)} + {fmtNum(v.invalid)} + {fmtNum(v.duplicates)} = {fmtNum(v.valid + v.invalid + v.duplicates)} of {fmtNum(v.total)} records accounted for.
      </Notice>
    </StepShell>
  );
}

function StepAnalysis({ focus, basis }: { focus: ReturnType<typeof useWW>["state"]["alerts"][number] | null; basis: number[] }) {
  if (!focus) {
    return (
      <StepShell heading="How the expected value is calculated" text="Each reading is compared with a baseline built from earlier readings.">
        <NoAlerts />
      </StepShell>
    );
  }
  const sorted = [...basis].sort((a, b) => a - b);
  const mid = median(basis);
  return (
    <StepShell heading="How the expected value is calculated" text={`Worked through for one real reading from the loaded data: ${focus.building}, ${fmtDateTime(focus.t)}.`}>
      <div className="grid gap-5 lg:grid-cols-2">
        <Box title="1. Historical baseline">
          <p className="text-sm text-muted-foreground">
            The baseline is the {basisLabel(focus.method, focus.t, basis.length)}. The reading itself is never part of its own baseline.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {basis.map((v, i) => (
              <span key={i} className="rounded-md border bg-muted px-2 py-1 font-mono text-xs">{v}</span>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">kWh, oldest first</p>
        </Box>
        <Box title="2. Rolling median">
          <p className="text-sm text-muted-foreground">Sorted, the middle value is the expected consumption. A median is not pulled upward by one earlier spike.</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {sorted.map((v, i) => (
              <span key={i} className={cn("rounded-md border px-2 py-1 font-mono text-xs", v === mid ? "border-primary bg-accent font-semibold text-accent-foreground" : "bg-muted")}>{v}</span>
            ))}
          </div>
          <p className="mt-3 text-sm">Expected = <span className="font-semibold">{fmtNum(focus.expected, 1)} kWh</span></p>
        </Box>
        <Box title="3. Features used">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Hour of day</dt>
            <dd>{fmtHour(hourOf(focus.t))}</dd>
            <dt className="text-muted-foreground">Day type</dt>
            <dd>{isWeekend(focus.t) ? "Weekend" : "Weekday"}</dd>
            <dt className="text-muted-foreground">Occupancy</dt>
            <dd>{focus.occupancy === null ? "Not provided" : `${focus.occupancy} people`}</dd>
            <dt className="text-muted-foreground">Outside building hours</dt>
            <dd>{focus.night ? "Yes" : "No"}</dd>
          </dl>
        </Box>
        <Box title="4. Deviation percentage">
          <p className="font-mono text-xs text-muted-foreground">Deviation % = ((Actual − Expected) ÷ Expected) × 100</p>
          <p className="mt-2 font-mono text-sm">
            (({focus.actual} − {focus.expected}) ÷ {focus.expected}) × 100 = <span className="font-semibold">+{focus.deviation}%</span>
          </p>
          <p className="mt-3 font-mono text-xs text-muted-foreground">Excess kWh = max(0, Actual − Expected)</p>
          <p className="mt-2 font-mono text-sm">
            max(0, {focus.actual} − {focus.expected}) = <span className="font-semibold">{focus.excess} kWh</span>
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
            {THRESHOLDS.map((t) => (
              <span key={t.severity} className="flex items-center gap-1">
                <SeverityBadge severity={t.severity} /> ≥ {t.min}%
              </span>
            ))}
          </div>
        </Box>
      </div>
      <Notice>The thresholds are demonstration settings, not industry-standard thresholds.</Notice>
    </StepShell>
  );
}

function StepDetection({ analysis }: { analysis: ReturnType<typeof useAnalysisRun> }) {
  const { state } = useWW();
  const top = useMemo(() => [...state.alerts].sort((a, b) => b.deviation - a.deviation).slice(0, 6), [state.alerts]);
  return (
    <StepShell heading="Run the detection on the loaded data" text="The button processes every reading in the browser and rebuilds the alert list from the result.">
      <Notice>{SIMULATION_LABEL}</Notice>
      <RunAnalysisButton run={analysis.run} phase={analysis.phase} />
      <AnalysisProgress phase={analysis.phase} step={analysis.step} summary={analysis.summary} />
      {analysis.phase === "done" ? (
        <Box title={`Largest deviations among the ${state.alerts.length} alerts`}>
          <ul className="divide-y text-sm">
            {top.map((a) => (
              <li key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2">
                <span className="min-w-0">
                  <span className="font-mono text-xs font-semibold">{a.id}</span>
                  <span className="ml-2 text-muted-foreground">{a.building} · {fmtDateTime(a.t)}</span>
                  <span className="block text-xs text-muted-foreground">{a.actual} kWh against {a.expected} kWh expected (+{a.deviation}%)</span>
                </span>
                <SeverityBadge severity={a.severity} />
              </li>
            ))}
          </ul>
        </Box>
      ) : null}
    </StepShell>
  );
}

function StepAction({
  focus,
  inspection,
  onCreated,
}: {
  focus: ReturnType<typeof useWW>["state"]["alerts"][number] | null;
  inspection: ReturnType<typeof useWW>["state"]["inspections"][number] | null;
  onCreated: (inspectionId: string, alertId: string) => void;
}) {
  const { createInspection } = useWW();
  const [title, setTitle] = useState(focus ? defaultTitle(focus) : "");
  const [assignedTo, setAssignedTo] = useState("Electrical Maintenance Team");
  const [dueDate, setDueDate] = useState(() => defaultDueDate());
  if (!focus) {
    return (
      <StepShell heading="Turn the alert into an inspection" text="An alert only helps when someone is asked to look.">
        <NoAlerts />
      </StepShell>
    );
  }
  return (
    <StepShell heading="Turn the alert into an inspection" text="An alert only helps when someone is asked to look. Creating an inspection assigns the work and moves the alert to Investigating.">
      <div className="grid gap-5 lg:grid-cols-2">
        <Box title={`Alert ${focus.id}`}>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <SeverityBadge severity={focus.severity} />
            <StatusBadge status={focus.status} />
            {focus.building} · {fmtDateTime(focus.t)}
          </div>
          <AlertFacts alert={focus} />
        </Box>
        {inspection ? (
          <Box title={`Inspection ${inspection.id} created`}>
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-muted-foreground">Title</dt>
              <dd>{inspection.title}</dd>
              <dt className="text-muted-foreground">Assigned to</dt>
              <dd>{inspection.assignedTo}</dd>
              <dt className="text-muted-foreground">Due</dt>
              <dd>{inspection.dueDate}</dd>
              <dt className="text-muted-foreground">Inspection status</dt>
              <dd><StatusBadge status={inspection.status} /></dd>
              <dt className="text-muted-foreground">Alert status</dt>
              <dd><StatusBadge status={focus.status} /></dd>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">It is now listed on the Inspections page.</p>
          </Box>
        ) : (
          <Box title="New inspection">
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="demo-title">Inspection Title</Label>
                <Input id="demo-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="demo-assigned">Assigned To</Label>
                  <Input id="demo-assigned" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} maxLength={80} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="demo-due">Due Date</Label>
                  <Input id="demo-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                </div>
              </div>
              <Button
                disabled={!title.trim() || !assignedTo.trim() || !dueDate}
                onClick={() => {
                  const created = createInspection({
                    alertId: focus.id,
                    building: focus.building,
                    title: title.trim(),
                    assignedTo: assignedTo.trim(),
                    priority: focus.severity,
                    dueDate,
                    notes: focus.investigation.join(" "),
                  });
                  onCreated(created.id, focus.id);
                }}
              >
                Create Inspection
              </Button>
            </div>
          </Box>
        )}
      </div>
    </StepShell>
  );
}

function StepOutcome({ inspection, onBack }: { inspection: ReturnType<typeof useWW>["state"]["inspections"][number] | null; onBack: () => void }) {
  const { state, updateInspection } = useWW();
  const [status, setStatus] = useState<InspectionStatus>(inspection?.status === "Open" ? "Resolved" : (inspection?.status ?? "Resolved"));
  const [findings, setFindings] = useState(inspection?.findings ?? "");
  if (!inspection) {
    return (
      <StepShell heading="Record what the inspection found" text="Closing the loop keeps a history of what was checked.">
        <Notice tone="warning">No inspection has been created in this walkthrough yet.</Notice>
        <Button variant="outline" onClick={onBack}>Go back to step 7</Button>
      </StepShell>
    );
  }
  const alert = state.alerts.find((a) => a.id === inspection.alertId);
  return (
    <StepShell heading="Record what the inspection found" text="Updating the inspection also updates the alert it came from. Nothing here claims savings: that needs consumption measured after the fix.">
      <div className="grid gap-5 lg:grid-cols-2">
        <Box title={`Update inspection ${inspection.id}`}>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="demo-status">Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as InspectionStatus)}>
                <SelectTrigger id="demo-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {INSPECTION_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="demo-findings">Findings</Label>
              <Textarea id="demo-findings" rows={4} value={findings} onChange={(e) => setFindings(e.target.value)} placeholder="What the team found on site" maxLength={1000} />
            </div>
            <Button onClick={() => updateInspection(inspection.id, { status, findings: findings.trim() })}>Save Outcome</Button>
          </div>
        </Box>
        <Box title="Saved record">
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-muted-foreground">Inspection</dt>
            <dd>{inspection.id} · {inspection.title}</dd>
            <dt className="text-muted-foreground">Inspection status</dt>
            <dd><StatusBadge status={inspection.status} /></dd>
            <dt className="text-muted-foreground">Alert {inspection.alertId}</dt>
            <dd>{alert ? <StatusBadge status={alert.status} /> : "—"}</dd>
            <dt className="text-muted-foreground">Findings</dt>
            <dd className="text-muted-foreground">{inspection.findings || "None recorded yet"}</dd>
          </dl>
        </Box>
      </div>
    </StepShell>
  );
}
