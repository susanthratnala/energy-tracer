import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, ClipboardList, Download, Loader, Pencil, Plus, Trash2, CircleDot } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InspectionDialog } from "@/components/wattwatch/inspection-dialog";
import { ConfirmDialog } from "@/components/wattwatch/reset-demo";
import { EmptyState, KpiCard, PageHeader, Panel, SeverityBadge } from "@/components/wattwatch/ui-bits";
import { api } from "@/lib/wattwatch/api";
import { useWW } from "@/lib/wattwatch/store";
import { fmtCsv } from "@/lib/wattwatch/time";
import { INSPECTION_STATUSES, type Inspection, type InspectionStatus } from "@/lib/wattwatch/types";

export const Route = createFileRoute("/inspections")({
  head: () => ({
    meta: [
      { title: "Inspections — WattWatch" },
      { name: "description", content: "Create, assign and close out inspections raised from energy anomaly alerts." },
      { property: "og:title", content: "Inspections — WattWatch" },
      { property: "og:description", content: "Create, assign and close out inspections raised from energy anomaly alerts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Inspections,
});

function Inspections() {
  const { state, backendMode, storageBackend, updateInspection, deleteInspection } = useWW();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Inspection | null>(null);
  const [deleting, setDeleting] = useState<Inspection | null>(null);
  const list = state.inspections;
  const count = (s: InspectionStatus) => list.filter((i) => i.status === s).length;

  const exportCsv = () => {
    if (backendMode === "api") {
      window.open(api.inspectionsExportUrl(), "_blank", "noopener");
      return;
    }
    const header = "id,alert_id,building,title,assigned_to,priority,due_date,status,notes,findings,created_at,updated_at";
    const lines = list.map((i) =>
      [i.id, i.alertId ?? "", i.building, i.title, i.assignedTo, i.priority, i.dueDate, i.status, i.notes, i.findings, fmtCsv(i.createdAt), fmtCsv(i.updatedAt)]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(","),
    );
    const url = URL.createObjectURL(new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "wattwatch-inspections.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success("Inspections CSV exported");
  };

  return (
    <>
      <PageHeader
        title="Inspections"
        subtitle="Track the on-site checks raised from anomaly alerts."
        actions={
          <>
            <Button variant="outline" onClick={exportCsv}>
              <Download /> Export CSV
            </Button>
            <Button
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus /> New Inspection
            </Button>
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Inspections" value={String(list.length)} icon={ClipboardList} />
        <KpiCard label="Open" value={String(count("Open"))} icon={CircleDot} tone="warning" />
        <KpiCard label="In Progress" value={String(count("In Progress"))} icon={Loader} />
        <KpiCard label="Resolved" value={String(count("Resolved"))} hint={`${count("Not an Issue")} closed as not an issue`} icon={CheckCircle2} tone="primary" />
      </div>

      <Panel title="All inspections" description={backendMode === "api" ? `Saved in ${storageBackend === "postgres" ? "Supabase Postgres" : "SQLite"} via Flask API` : "Saved in this browser"} bodyClassName="p-0">
        {list.length === 0 ? (
          <div className="p-5">
            <EmptyState title="No inspections yet" text="Create one from an alert or a recommendation, or start a new inspection here." />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Inspection ID</TableHead>
                <TableHead>Title</TableHead>
                <TableHead>Related Alert</TableHead>
                <TableHead>Building</TableHead>
                <TableHead>Assigned To</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Due Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="pl-5 font-mono text-xs font-semibold whitespace-nowrap">{i.id}</TableCell>
                  <TableCell className="min-w-56">
                    <span className="block font-medium">{i.title}</span>
                    {i.findings ? <span className="mt-0.5 block text-xs text-muted-foreground">Findings: {i.findings}</span> : null}
                  </TableCell>
                  <TableCell>
                    {i.alertId ? (
                      <Link to="/alerts" search={{ alert: i.alertId }} className="font-mono text-xs font-semibold whitespace-nowrap text-primary hover:underline">{i.alertId}</Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{i.building}</TableCell>
                  <TableCell className="whitespace-nowrap">{i.assignedTo}</TableCell>
                  <TableCell><SeverityBadge severity={i.priority} /></TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{i.dueDate}</TableCell>
                  <TableCell>
                    <Select value={i.status} onValueChange={(v) => updateInspection(i.id, { status: v as InspectionStatus })}>
                      <SelectTrigger aria-label={`Status of ${i.id}`} className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {INSPECTION_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>{s}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="pr-5 text-right whitespace-nowrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditing(i);
                        setDialogOpen(true);
                      }}
                    >
                      <Pencil /> {i.findings ? "Edit" : "Edit / add findings"}
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete ${i.id}`} onClick={() => setDeleting(i)}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <InspectionDialog open={dialogOpen} onOpenChange={setDialogOpen} inspection={editing} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => {
          if (!o) setDeleting(null);
        }}
        title={`Delete inspection ${deleting?.id ?? ""}?`}
        description="The inspection and its findings will be removed. This cannot be undone."
        confirmLabel="Delete inspection"
        onConfirm={() => {
          if (deleting) {
            deleteInspection(deleting.id);
            toast.success(`Inspection ${deleting.id} deleted`);
          }
          setDeleting(null);
        }}
      />
    </>
  );
}
