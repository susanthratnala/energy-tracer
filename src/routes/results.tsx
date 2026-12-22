import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InfoTip, Notice, PageHeader, Panel, SIMULATION_LABEL } from "@/components/wattwatch/ui-bits";
import { api } from "@/lib/wattwatch/api";
import { runEvaluation, type Metrics } from "@/lib/wattwatch/evaluation";
import { fmtNum } from "@/lib/wattwatch/time";
import { useApiData } from "@/lib/wattwatch/use-api-data";

export const Route = createFileRoute("/results")({
  head: () => ({
    meta: [
      { title: "Results & Evaluation — WattWatch" },
      { name: "description", content: "Compare a simple statistical threshold with the WattWatch rule-based detector on labelled synthetic test data." },
      { property: "og:title", content: "Results & Evaluation — WattWatch" },
      { property: "og:description", content: "Compare a simple statistical threshold with the WattWatch rule-based detector on labelled synthetic test data." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Results,
});

const pct = (v: number | null) => (v === null ? "n/a" : `${(v * 100).toFixed(1)}%`);

const ROWS: { label: string; tip: string; get: (m: Metrics) => string }[] = [
  { label: "True Positives", tip: "Labelled anomalies the detector flagged.", get: (m) => String(m.tp) },
  { label: "False Positives", tip: "Normal readings the detector flagged by mistake.", get: (m) => String(m.fp) },
  { label: "True Negatives", tip: "Normal readings the detector correctly left alone.", get: (m) => String(m.tn) },
  { label: "False Negatives", tip: "Labelled anomalies the detector missed.", get: (m) => String(m.fn) },
  { label: "Precision", tip: "Precision = TP ÷ (TP + FP). Of the readings flagged, the share that were labelled anomalies.", get: (m) => pct(m.precision) },
  { label: "Recall", tip: "Recall = TP ÷ (TP + FN). Of the labelled anomalies, the share that were flagged.", get: (m) => pct(m.recall) },
  { label: "F1-score", tip: "F1 = 2 × Precision × Recall ÷ (Precision + Recall). One figure balancing precision and recall.", get: (m) => pct(m.f1) },
  { label: "False-positive rate", tip: "FPR = FP ÷ (FP + TN). Of the normal readings, the share flagged by mistake.", get: (m) => pct(m.fpr) },
];

function Matrix({ title, m }: { title: string; m: Metrics }) {
  const cell = "rounded-lg border px-3 py-3 text-center";
  return (
    <Panel title={title} description="Confusion matrix">
      <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-2 text-sm">
        <span />
        <span className="text-center text-xs text-muted-foreground">Flagged</span>
        <span className="text-center text-xs text-muted-foreground">Not flagged</span>
        <span className="text-xs text-muted-foreground">Labelled anomaly</span>
        <div className={`${cell} border-success/30 bg-success/10`}><p className="text-xl font-semibold">{m.tp}</p><p className="text-xs text-muted-foreground">True positive</p></div>
        <div className={`${cell} border-sev-high/30 bg-sev-high/10`}><p className="text-xl font-semibold">{m.fn}</p><p className="text-xs text-muted-foreground">False negative</p></div>
        <span className="text-xs text-muted-foreground">Labelled normal</span>
        <div className={`${cell} border-sev-medium/30 bg-sev-medium/10`}><p className="text-xl font-semibold">{m.fp}</p><p className="text-xs text-muted-foreground">False positive</p></div>
        <div className={`${cell} bg-muted/40`}><p className="text-xl font-semibold">{m.tn}</p><p className="text-xs text-muted-foreground">True negative</p></div>
      </div>
    </Panel>
  );
}

function Results() {
  const remoteEval = useApiData(() => api.evaluation(), []);
  const localEval = useMemo(() => runEvaluation(), []);
  const r = remoteEval ?? localEval;
  const ml = r.isolationForest ?? null;
  return (
    <>
      <PageHeader title="Results & Evaluation" subtitle="How the demonstration detector (and optional scikit-learn Isolation Forest ML) compare with a simple threshold on labelled synthetic records." />
      <Notice tone="warning">Evaluation results are based on synthetic demonstration data and do not represent real-world model performance.</Notice>

      <Panel title="Test set" description="Generated in the browser with a fixed seed each time this page opens">
        <dl className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border bg-muted/40 px-3 py-2.5">
            <dt className="text-xs text-muted-foreground">Records scored</dt>
            <dd className="text-lg font-semibold">{fmtNum(r.records)}</dd>
            <dd className="text-xs text-muted-foreground">{fmtNum(r.excluded)} earlier readings excluded: not enough history for a baseline</dd>
          </div>
          <div className="rounded-lg border bg-muted/40 px-3 py-2.5">
            <dt className="text-xs text-muted-foreground">Labelled anomalies</dt>
            <dd className="text-lg font-semibold">{fmtNum(r.labelled)}</dd>
            <dd className="text-xs text-muted-foreground">Readings the generator deliberately inflated by 12% to 120%</dd>
          </div>
          <div className="rounded-lg border bg-muted/40 px-3 py-2.5">
            <dt className="text-xs text-muted-foreground">Labelled normal</dt>
            <dd className="text-lg font-semibold">{fmtNum(r.records - r.labelled)}</dd>
            <dd className="text-xs text-muted-foreground">Includes unlabelled 10–20% operational variation</dd>
          </div>
        </dl>
      </Panel>

      <Panel title="Detector comparison" description="All detectors are scored on the same labelled records" bodyClassName="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Metric</TableHead>
              <TableHead className="text-right">A. Simple Statistical Threshold</TableHead>
              <TableHead className={ml ? "text-right" : "pr-5 text-right"}>B. Rule-based Detector</TableHead>
              {ml ? <TableHead className="pr-5 text-right">C. Isolation Forest (ML)</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {ROWS.map((row) => (
              <TableRow key={row.label}>
                <TableCell className="pl-5">
                  <span className="flex items-center gap-1.5 font-medium">
                    {row.label}
                    <InfoTip label={`About ${row.label}`}>{row.tip}</InfoTip>
                  </span>
                </TableCell>
                <TableCell className="text-right font-mono">{row.get(r.statistical)}</TableCell>
                <TableCell className={ml ? "text-right font-mono" : "pr-5 text-right font-mono"}>{row.get(r.wattwatch)}</TableCell>
                {ml ? <TableCell className="pr-5 text-right font-mono font-semibold text-primary">{row.get(ml)}</TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>

      <div className={ml ? "grid gap-4 lg:grid-cols-3" : "grid gap-4 lg:grid-cols-2"}>
        <Matrix title="A. Simple Statistical Threshold" m={r.statistical} />
        <Matrix title="B. Rule-based Detector" m={r.wattwatch} />
        {ml ? <Matrix title="C. Isolation Forest (scikit-learn ML)" m={ml} /> : null}
      </div>

      <Panel title="How each detector works">
        <dl className="grid gap-5 text-sm md:grid-cols-2">
          <div>
            <dt className="font-semibold">A. Simple Statistical Threshold Baseline</dt>
            <dd className="mt-1 text-muted-foreground">
              Flags any reading above one fixed limit for the whole series: the mean plus two standard deviations, which is {fmtNum(r.thresholdValue, 1)} kWh for this test set. It ignores the time of day, so a night-time reading can double and still sit under the limit.
            </dd>
          </div>
          <div>
            <dt className="font-semibold">B. WattWatch Demonstration Detector</dt>
            <dd className="mt-1 text-muted-foreground">
              The rule-based detector used throughout this app: each reading is compared with the median of up to seven earlier readings from the same hour and day type, and flagged from 15% above it. It is not a trained machine-learning model.
            </dd>
          </div>
        </dl>
        <div className="mt-4"><Notice>{SIMULATION_LABEL}</Notice></div>
      </Panel>
    </>
  );
}
