import { useMemo, useRef, useState, type DragEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileUp,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, ResetDemoDialog } from "@/components/wattwatch/reset-demo";
import { EmptyState, Notice, PageHeader, Panel, SYNTHETIC_LABEL } from "@/components/wattwatch/ui-bits";
import { cn } from "@/lib/utils";
import { api } from "@/lib/wattwatch/api";
import { validateCsv, type ValidationResult } from "@/lib/wattwatch/csv";
import { SAMPLE_FILE_NAME, buildSampleCsv } from "@/lib/wattwatch/demo-data";
import { useWW } from "@/lib/wattwatch/store";
import { fmtDateTime, fmtNum } from "@/lib/wattwatch/time";
import { useApiData } from "@/lib/wattwatch/use-api-data";
import type { ValidationSummary } from "@/lib/wattwatch/types";

export const Route = createFileRoute("/data")({
  head: () => ({
    meta: [
      { title: "Data Management — WattWatch" },
      { name: "description", content: "Upload meter readings as a CSV file, check them for problems and import the valid rows." },
      { property: "og:title", content: "Data Management — WattWatch" },
      { property: "og:description", content: "Upload meter readings as a CSV file, check them for problems and import the valid rows." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DataManagement,
});

const MAX_BYTES = 5 * 1024 * 1024;
const PREVIEW_ROWS = 50;

const EXAMPLE_CSV = `timestamp,kwh,building,occupancy,temperature
2026-12-01 00:00,30.2,Academic Block,10,23.5
2026-12-01 01:00,29.8,Academic Block,8,23.2
2026-12-01 02:00,72.4,Academic Block,8,22.9`;

const SCHEMA_COLUMNS = [
  { name: "timestamp", required: true, format: "YYYY-MM-DD HH:mm", desc: "UTC wall-clock reading time (no Z/+offset)." },
  { name: "kwh", required: true, format: "number >= 0", desc: "Electricity consumed during the interval." },
  { name: "building", required: false, format: "text", desc: "Metered building name (defaults to Main Building)." },
  { name: "occupancy", required: false, format: "integer", desc: "People present — enables low-occupancy rules." },
  { name: "temperature", required: false, format: "°C number", desc: "Outdoor temperature for context." },
] as const;

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function Stepper({ active }: { active: 0 | 1 | 2 }) {
  const steps = [
    { label: "Select CSV", hint: "Upload or paste readings" },
    { label: "Validate & preview", hint: "Review quality checks" },
    { label: "Import & analyse", hint: "Update dashboard & alerts" },
  ];
  return (
    <ol className="grid gap-3 sm:grid-cols-3" aria-label="Upload progress">
      {steps.map((step, i) => {
        const done = i < active;
        const current = i === active;
        return (
          <li
            key={step.label}
            className={cn(
              "flex items-center gap-3 rounded-xl border bg-card px-4 py-3 transition-colors",
              current && "border-primary/50 bg-accent/40",
              done && "border-success/30 bg-success/5",
            )}
          >
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                done && "bg-success text-white",
                current && "bg-primary text-primary-foreground",
                !done && !current && "bg-muted text-muted-foreground",
              )}
            >
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{step.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{step.hint}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function SummaryGrid({ s, accent = false }: { s: ValidationSummary; accent?: boolean }) {
  const items: { label: string; value: number; tone?: string }[] = [
    { label: "Total rows", value: s.total },
    { label: "Valid", value: s.valid, ...(accent && s.valid > 0 ? { tone: "text-success" } : {}) },
    { label: "Invalid", value: s.invalid, ...(accent && s.invalid > 0 ? { tone: "text-destructive" } : {}) },
    { label: "Duplicates", value: s.duplicates, ...(accent && s.duplicates > 0 ? { tone: "text-sev-medium" } : {}) },
    { label: "Missing values", value: s.missingValues, ...(accent && s.missingValues > 0 ? { tone: "text-sev-medium" } : {}) },
    { label: "Time gaps", value: s.gaps, ...(accent && s.gaps > 0 ? { tone: "text-sev-low" } : {}) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="rounded-lg border bg-muted/35 px-3.5 py-2.5">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className={cn("mt-0.5 text-lg font-semibold tabular-nums text-foreground", item.tone)}>
            {fmtNum(item.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function DataQualityBar({ s }: { s: ValidationSummary }) {
  if (s.total === 0) return null;
  const validPct = (s.valid / s.total) * 100;
  const dupPct = (s.duplicates / s.total) * 100;
  const invalidPct = (s.invalid / s.total) * 100;
  return (
    <div className="space-y-2 rounded-lg border bg-muted/25 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">
          Data quality: <span className="text-success tabular-nums">{validPct.toFixed(1)}%</span> ready to import
        </span>
        <span className="flex flex-wrap items-center gap-3 text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-success" />Valid ({fmtNum(s.valid)})</span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-sev-medium" />Duplicates ({fmtNum(s.duplicates)})</span>
          <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-destructive" />Invalid ({fmtNum(s.invalid)})</span>
        </span>
      </div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
        {validPct > 0 ? <div className="bg-success transition-all" style={{ width: `${validPct}%` }} /> : null}
        {dupPct > 0 ? <div className="bg-sev-medium transition-all" style={{ width: `${dupPct}%` }} /> : null}
        {invalidPct > 0 ? <div className="bg-destructive transition-all" style={{ width: `${invalidPct}%` }} /> : null}
      </div>
    </div>
  );
}

function DataManagement() {
  const { state, buildings, latest, backendMode, storageBackend, importDataset, loadDemo } = useWW();
  const dbName = storageBackend === "postgres" ? "Supabase Postgres" : "SQLite";
  const history = useApiData(() => api.datasetHistory(10), [state.validation.fileName, state.lastAnalysisAt]);
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [inputMode, setInputMode] = useState<"file" | "paste">("file");
  const [pastedText, setPastedText] = useState("");
  const [validating, setValidating] = useState(false);
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [rawCsv, setRawCsv] = useState("");
  const [fileError, setFileError] = useState("");
  const [tab, setTab] = useState<"valid" | "problems">("valid");
  const [rowSearch, setRowSearch] = useState("");
  const [confirmImport, setConfirmImport] = useState(false);
  const [confirmDemo, setConfirmDemo] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const validateText = async (text: string, fileName: string, sizeBytes: number) => {
    setValidating(true);
    setResult(null);
    setFileError("");
    setRowSearch("");
    try {
      const localParsed = validateCsv(text, fileName);
      let parsed: ValidationResult = localParsed;
      if (backendMode === "api") {
        try {
          const remote = await api.validateCsv(text, fileName, 5000);
          parsed = {
            ...localParsed,
            fileError: remote.fileError,
            headers: remote.headers,
            rows: remote.rows,
            buildings: remote.buildings,
            summary: remote.summary,
          };
        } catch {
          // Keep local validation result if API call fails.
        }
      }
      setFileMeta({ name: fileName, size: sizeBytes });
      setRawCsv(text);
      setResult(parsed);
      setTab(parsed.valid.length > 0 ? "valid" : "problems");
    } finally {
      setValidating(false);
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setResult(null);
    setFileError("");
    if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") {
      setFileError(`"${file.name}" is not a CSV file. Choose a file ending in .csv.`);
      return;
    }
    if (file.size > MAX_BYTES) {
      setFileError(`This file is ${fmtBytes(file.size)}, which exceeds the 5 MB limit.`);
      return;
    }
    const text = await file.text();
    await validateText(text, file.name, file.size);
  };

  const validatePasted = async () => {
    const trimmed = pastedText.trim();
    if (!trimmed) {
      setFileError("Paste CSV text including the header row (timestamp,kwh) before validating.");
      return;
    }
    const bytes = new Blob([trimmed]).size;
    if (bytes > MAX_BYTES) {
      setFileError("Pasted CSV text exceeds the 5 MB limit.");
      return;
    }
    await validateText(trimmed, "pasted-readings.csv", bytes);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void readFile(e.dataTransfer.files[0]);
  };

  const downloadSample = () => {
    if (backendMode === "api") {
      window.open(api.sampleCsvUrl(), "_blank", "noopener");
      toast.success("Sample CSV requested from API");
      return;
    }
    const url = URL.createObjectURL(new Blob([buildSampleCsv()], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = SAMPLE_FILE_NAME;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`${SAMPLE_FILE_NAME} downloaded`);
  };

  const copyExample = async () => {
    try {
      await navigator.clipboard.writeText(EXAMPLE_CSV);
      toast.success("Sample CSV snippet copied");
    } catch {
      toast.error("Could not copy snippet");
    }
  };

  const clear = () => {
    setResult(null);
    setFileMeta(null);
    setRawCsv("");
    setFileError("");
    setRowSearch("");
    if (input.current) input.current.value = "";
  };

  const problems = result ? result.summary.invalid + result.summary.duplicates : 0;
  const shown = useMemo(() => {
    if (!result) return [];
    const base = result.rows.filter((r) => (tab === "valid" ? r.kind === "valid" : r.kind !== "valid"));
    const q = rowSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (r) =>
        r.building.toLowerCase().includes(q) ||
        r.timestamp.toLowerCase().includes(q) ||
        r.kwh.toLowerCase().includes(q) ||
        r.issues.some((issue) => issue.toLowerCase().includes(q)),
    );
  }, [result, tab, rowSearch]);

  const activeStep: 0 | 1 | 2 = result ? 1 : 0;
  const validPct = result && result.summary.total > 0 ? Math.round((result.summary.valid / result.summary.total) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Data Management"
        subtitle="Upload, validate, and import building meter readings with instant quality checks."
        actions={
          <>
            <Button variant="outline" onClick={downloadSample}>
              <Download /> Sample CSV
            </Button>
            <Button variant="outline" onClick={() => setConfirmDemo(true)}>
              <Database /> Load Demo
            </Button>
            <Button variant="outline" onClick={() => setResetOpen(true)}>
              <RotateCcw /> Reset Demo
            </Button>
          </>
        }
      />

      <Stepper active={activeStep} />

      <div className="grid gap-6 xl:grid-cols-5">
        <Panel
          className="xl:col-span-3"
          title="Import meter data"
          description={
            backendMode === "api"
              ? `Validated via Flask API and persisted to ${dbName} on import.`
              : "Validated locally in your browser (offline fallback mode)."
          }
          actions={
            <Badge variant={backendMode === "api" ? "default" : "secondary"} className="font-mono text-[10px]">
              {backendMode === "api" ? `API · ${dbName}` : "Offline fallback"}
            </Badge>
          }
        >
          <Tabs value={inputMode} onValueChange={(v) => setInputMode(v as "file" | "paste")}>
            <TabsList className="mb-4 grid w-full grid-cols-2 sm:w-fit" aria-label="CSV input method">
              <TabsTrigger value="file" className="gap-1.5">
                <FileUp className="size-3.5" /> Upload file
              </TabsTrigger>
              <TabsTrigger value="paste" className="gap-1.5">
                <ClipboardPaste className="size-3.5" /> Paste CSV
              </TabsTrigger>
            </TabsList>

            <TabsContent value="file" className="mt-0 space-y-4">
              {fileMeta && result ? (
                <div className="flex flex-col gap-4 rounded-xl border border-primary/30 bg-accent/25 p-5">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <FileSpreadsheet className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-foreground">{fileMeta.name}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {fmtBytes(fileMeta.size)} · {fmtNum(result.summary.total)} rows · {result.buildings.length} building
                        {result.buildings.length === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => input.current?.click()}>
                        Replace
                      </Button>
                      <Button variant="ghost" size="icon-sm" aria-label="Discard file" onClick={clear}>
                        <X />
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Validation score</span>
                      <span className="font-semibold tabular-nums text-foreground">{validPct}% valid</span>
                    </div>
                    <Progress value={validPct} className="h-1.5" />
                  </div>
                  {result.buildings.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-1 text-xs text-muted-foreground">Detected:</span>
                      {result.buildings.map((b) => (
                        <Badge key={b} variant="outline" className="gap-1 bg-background font-normal">
                          <Building2 className="size-3 text-muted-foreground" /> {b}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => input.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      input.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className={cn(
                    "group flex cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed px-6 py-12 text-center transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    dragging
                      ? "scale-[1.01] border-primary bg-accent/60 shadow-sm"
                      : "border-border bg-muted/20 hover:border-primary/50 hover:bg-accent/20",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-14 items-center justify-center rounded-2xl transition-colors",
                      dragging ? "bg-primary text-primary-foreground" : "bg-accent text-primary group-hover:bg-primary group-hover:text-primary-foreground",
                    )}
                  >
                    {validating ? <Loader2 className="size-6 animate-spin" /> : <FileUp className="size-6" />}
                  </span>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground">
                      {validating ? "Checking your CSV…" : dragging ? "Drop to validate CSV" : "Drop your CSV file here, or click to browse"}
                    </p>
                    <p className="text-xs text-muted-foreground">UTF-8 .csv · up to 5 MB · best with 30 days of hourly readings</p>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        input.current?.click();
                      }}
                    >
                      <Upload /> Choose CSV file
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        downloadSample();
                      }}
                    >
                      <Download /> Use sample file
                    </Button>
                  </div>
                </div>
              )}
              <input
                ref={input}
                type="file"
                accept=".csv,text/csv"
                aria-label="CSV file"
                className="sr-only"
                onChange={(e) => void readFile(e.target.files?.[0])}
              />
            </TabsContent>

            <TabsContent value="paste" className="mt-0 space-y-3">
              <Textarea
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder={EXAMPLE_CSV}
                rows={7}
                aria-label="Paste CSV content"
                className="font-mono text-xs leading-relaxed"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPastedText(EXAMPLE_CSV)}
                >
                  <Sparkles /> Fill example rows
                </Button>
                <div className="flex gap-2">
                  {pastedText ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => setPastedText("")}>
                      Clear
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" disabled={validating || !pastedText.trim()} onClick={() => void validatePasted()}>
                    {validating ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
                    Validate CSV
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>

          {fileError ? (
            <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{fileError}</span>
            </div>
          ) : null}
        </Panel>

        <Panel
          className="xl:col-span-2"
          title="Expected CSV format"
          description="Include optional columns to unlock every alert rule."
          actions={
            <Button variant="ghost" size="sm" onClick={() => void copyExample()}>
              <Copy /> Copy example
            </Button>
          }
        >
          <ul className="space-y-2.5">
            {SCHEMA_COLUMNS.map((col) => {
              const found = result?.headers.includes(col.name);
              return (
                <li key={col.name} className="flex items-start justify-between gap-3 rounded-lg border bg-muted/25 px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <code className="font-mono text-xs font-semibold text-foreground">{col.name}</code>
                      <Badge variant={col.required ? "default" : "outline"} className="px-1.5 py-0 text-[10px]">
                        {col.required ? "Required" : "Optional"}
                      </Badge>
                      {result ? (
                        found ? (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-success">
                            <Check className="size-3" /> Found
                          </span>
                        ) : col.required ? (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-destructive">
                            <AlertCircle className="size-3" /> Missing
                          </span>
                        ) : null
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{col.desc}</p>
                  </div>
                  <span className="shrink-0 rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground ring-1 ring-border">
                    {col.format}
                  </span>
                </li>
              );
            })}
          </ul>
          <pre className="mt-3 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
            {EXAMPLE_CSV}
          </pre>
        </Panel>
      </div>

      {result ? (
        <Panel
          title={`Validation preview — ${result.summary.fileName}`}
          description="Only valid rows are imported; invalid and duplicate rows are skipped."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={clear}>
                <X /> Discard
              </Button>
              <Button size="sm" disabled={result.valid.length === 0} onClick={() => setConfirmImport(true)}>
                Import {fmtNum(result.summary.valid)} rows <ArrowRight />
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            {result.fileError ? (
              <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{result.fileError}</span>
              </div>
            ) : null}
            {result.summary.total > 0 ? (
              <>
                <DataQualityBar s={result.summary} />
                <SummaryGrid s={result.summary} accent />
              </>
            ) : null}
            {result.rows.length > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <Tabs value={tab} onValueChange={(v) => setTab(v as "valid" | "problems")}>
                    <TabsList aria-label="Preview rows">
                      <TabsTrigger value="valid" className="gap-1.5">
                        <CheckCircle2 className="size-3.5 text-success" />
                        Valid ({fmtNum(result.summary.valid)})
                      </TabsTrigger>
                      <TabsTrigger value="problems" className="gap-1.5">
                        <AlertTriangle className={cn("size-3.5", problems > 0 ? "text-destructive" : "text-muted-foreground")} />
                        Problems ({fmtNum(problems)})
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={rowSearch}
                      onChange={(e) => setRowSearch(e.target.value)}
                      placeholder="Filter building, time or issue…"
                      aria-label="Filter preview rows"
                      className="h-9 pl-8 text-xs"
                    />
                  </div>
                </div>
                {shown.length === 0 ? (
                  <EmptyState
                    title="Nothing to show"
                    text={
                      rowSearch.trim()
                        ? "No rows match your search filter."
                        : tab === "valid"
                          ? "This file has no valid rows."
                          : "No invalid or duplicate rows were found."
                    }
                  />
                ) : (
                  <div className="overflow-hidden rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/35">
                          <TableHead className="pl-4">Line</TableHead>
                          <TableHead>Timestamp</TableHead>
                          <TableHead className="text-right">kWh</TableHead>
                          <TableHead>Building</TableHead>
                          <TableHead className="pr-4">{tab === "valid" ? "Status" : "Issue"}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {shown.slice(0, PREVIEW_ROWS).map((r) => (
                          <TableRow key={r.line}>
                            <TableCell className="pl-4 font-mono text-xs text-muted-foreground">{r.line}</TableCell>
                            <TableCell className="font-mono text-xs">{r.timestamp || "—"}</TableCell>
                            <TableCell className="text-right font-mono text-xs tabular-nums">{r.kwh || "—"}</TableCell>
                            <TableCell>{r.building}</TableCell>
                            <TableCell className="pr-4">
                              {r.kind === "valid" ? (
                                <Badge variant="outline" className="border-success/30 bg-success/10 text-success">
                                  Valid
                                </Badge>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    variant="outline"
                                    className={
                                      r.kind === "duplicate"
                                        ? "border-sev-medium/30 bg-sev-medium/10 text-sev-medium"
                                        : "border-destructive/30 bg-destructive/10 text-destructive"
                                    }
                                  >
                                    {r.kind === "duplicate" ? "Duplicate" : "Invalid"}
                                  </Badge>
                                  <span className="text-xs text-muted-foreground">{r.issues.join("; ")}</span>
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {shown.length > PREVIEW_ROWS ? (
                      <p className="border-t bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
                        Showing the first {PREVIEW_ROWS} of {fmtNum(shown.length)} rows.
                      </p>
                    ) : null}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </Panel>
      ) : null}

      <Panel
        title="Current active dataset"
        description={`${state.validation.fileName} · latest reading ${fmtDateTime(latest)} · ${fmtNum(state.alerts.length)} alerts`}
        actions={
          <Badge variant="outline" className="capitalize">
            {state.source === "demo" ? "Synthetic demo" : "Imported CSV"}
          </Badge>
        }
      >
        <div className="space-y-4">
          <SummaryGrid s={state.validation} />
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{buildings.length} building{buildings.length === 1 ? "" : "s"}:</span>
            {buildings.map((b) => (
              <Badge key={b} variant="secondary" className="gap-1 font-normal">
                <Building2 className="size-3" /> {b}
              </Badge>
            ))}
          </div>
          {state.source === "demo" ? <Notice>{SYNTHETIC_LABEL}</Notice> : null}
        </div>
      </Panel>

      {history && history.items.length > 0 ? (
        <Panel title="Import history" description={`Recorded in ${dbName} across dataset replacements`} bodyClassName="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">File</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="text-right">Valid rows</TableHead>
                <TableHead className="text-right">Problems</TableHead>
                <TableHead className="text-right">Alerts</TableHead>
                <TableHead className="pr-5">Imported</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.items.map((item) => {
                const problemCount = item.summary.invalid + item.summary.duplicates;
                return (
                  <TableRow key={item.id}>
                    <TableCell className="pl-5 font-mono text-xs">{item.summary.fileName}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="capitalize">
                        {item.source}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(item.summary.valid)}</TableCell>
                    <TableCell className={cn("text-right tabular-nums", problemCount > 0 && "font-medium text-sev-medium")}>
                      {fmtNum(problemCount)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(item.alertCount)}</TableCell>
                    <TableCell className="pr-5 text-muted-foreground">{fmtDateTime(item.importedAt)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Panel>
      ) : null}

      <ConfirmDialog
        open={confirmImport}
        onOpenChange={setConfirmImport}
        title="Import this dataset?"
        description={`${fmtNum(result?.summary.valid ?? 0)} valid rows from ${result?.summary.fileName ?? "the file"} will replace the current dataset. Analysis runs again and existing alerts and inspections are reset.`}
        confirmLabel="Import dataset"
        onConfirm={() => {
          if (!result) return;
          if (rawCsv) importDataset(result.valid, result.summary, rawCsv);
          else importDataset(result.valid, result.summary);
          toast.success(`${fmtNum(result.summary.valid)} readings imported and analysed`);
          clear();
        }}
      />
      <ConfirmDialog
        open={confirmDemo}
        onOpenChange={setConfirmDemo}
        title="Load the demo dataset?"
        description="The built-in synthetic campus dataset will replace the current data. Current alerts and inspections are reset."
        confirmLabel="Load Demo Dataset"
        onConfirm={() => {
          loadDemo();
          toast.success("Demo dataset loaded and analysed");
        }}
      />
      <ResetDemoDialog open={resetOpen} onOpenChange={setResetOpen} />
    </>
  );
}
