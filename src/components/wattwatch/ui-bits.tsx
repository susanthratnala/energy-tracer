import type { ReactNode } from "react";
import { Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AlertStatus, InspectionStatus, RecStatus, Severity } from "@/lib/wattwatch/types";

const SEVERITY_CLASS: Record<Severity, string> = {
  Critical: "border-sev-critical/25 bg-sev-critical/10 text-sev-critical",
  High: "border-sev-high/25 bg-sev-high/10 text-sev-high",
  Medium: "border-sev-medium/30 bg-sev-medium/10 text-sev-medium",
  Low: "border-sev-low/25 bg-sev-low/10 text-sev-low",
};
export const SEVERITY_VAR: Record<Severity, string> = {
  Critical: "var(--sev-critical)",
  High: "var(--sev-high)",
  Medium: "var(--sev-medium)",
  Low: "var(--sev-low)",
};

const pill = "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap";

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={cn(pill, SEVERITY_CLASS[severity])}>
      <span className="size-1.5 rounded-full bg-current" />
      {severity}
    </span>
  );
}

type AnyStatus = AlertStatus | InspectionStatus | RecStatus;
const STATUS_CLASS: Record<AnyStatus, string> = {
  Open: "border-sev-medium/30 bg-sev-medium/10 text-sev-medium",
  Investigating: "border-sev-low/25 bg-sev-low/10 text-sev-low",
  "In Progress": "border-sev-low/25 bg-sev-low/10 text-sev-low",
  "In Review": "border-sev-low/25 bg-sev-low/10 text-sev-low",
  Resolved: "border-success/25 bg-success/10 text-success",
  Completed: "border-success/25 bg-success/10 text-success",
  "Not an Issue": "border-border bg-muted text-muted-foreground",
  Dismissed: "border-border bg-muted text-muted-foreground",
};

export function StatusBadge({ status }: { status: AnyStatus }) {
  return <span className={cn(pill, STATUS_CLASS[status])}>{status}</span>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-xl border bg-card shadow-(--shadow-card)", className)}>
      {title ? (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
          </div>
          {actions}
        </header>
      ) : null}
      <div className={cn("p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

export function KpiCard({
  label,
  value,
  unit,
  hint,
  icon: Icon,
  tone = "default",
}: {
  label: string;
  value: string;
  unit?: string;
  hint?: string;
  icon: LucideIcon;
  tone?: "default" | "primary" | "warning" | "critical";
}) {
  const tones = {
    default: "bg-secondary text-secondary-foreground",
    primary: "bg-accent text-accent-foreground",
    warning: "bg-sev-medium/10 text-sev-medium",
    critical: "bg-sev-critical/10 text-sev-critical",
  } as const;
  return (
    <div className="rounded-xl border bg-card p-5 shadow-(--shadow-card)">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", tones[tone])}>
          <Icon className="size-4" />
        </span>
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
        {value}
        {unit ? <span className="ml-1.5 text-sm font-medium text-muted-foreground">{unit}</span> : null}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warning" }) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
        tone === "info" ? "border-border bg-muted text-muted-foreground" : "border-sev-medium/30 bg-sev-medium/10 text-sev-medium",
      )}
    >
      <Info className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} className="inline-flex rounded-full text-muted-foreground hover:text-foreground">
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs leading-relaxed">{children}</TooltipContent>
    </Tooltip>
  );
}

export function EmptyState({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="max-w-md text-xs text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}

export const SIMULATION_LABEL = "Rule-based frontend simulation — not a trained Isolation Forest model.";
export const SYNTHETIC_LABEL = "Synthetic demonstration dataset — not real campus meter readings.";
