import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useWW } from "@/lib/wattwatch/store";
import { INSPECTION_STATUSES, SEVERITIES, type Alert, type Inspection, type InspectionStatus, type Severity } from "@/lib/wattwatch/types";

export const defaultDueDate = (days = 3) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
export const defaultTitle = (alert: Alert) =>
  alert.night ? `Check after-hours equipment — ${alert.building}` : `Investigate unusual consumption — ${alert.building}`;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this inspection, or create a new one when omitted. */
  inspection?: Inspection | null;
  /** Prefill a new inspection from this alert. */
  alert?: Alert | null;
  /** Suggested title for a new inspection, for example from a recommendation. */
  title?: string;
}

const NONE = "none";

export function InspectionDialog({ open, onOpenChange, inspection, alert, title: suggestedTitle }: Props) {
  const { state, buildings, createInspection, updateInspection } = useWW();
  const editing = inspection ?? null;
  const [alertId, setAlertId] = useState(NONE);
  const [building, setBuilding] = useState("");
  const [title, setTitle] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [priority, setPriority] = useState<Severity>("Medium");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [findings, setFindings] = useState("");
  const [status, setStatus] = useState<InspectionStatus>("Open");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setAlertId(editing.alertId ?? NONE);
      setBuilding(editing.building);
      setTitle(editing.title);
      setAssignedTo(editing.assignedTo);
      setPriority(editing.priority);
      setDueDate(editing.dueDate);
      setNotes(editing.notes);
      setFindings(editing.findings);
      setStatus(editing.status);
    } else {
      setAlertId(alert?.id ?? NONE);
      setBuilding(alert?.building ?? buildings[0] ?? "");
      setTitle(suggestedTitle ?? (alert ? defaultTitle(alert) : ""));
      setAssignedTo("");
      setPriority(alert?.severity ?? "Medium");
      setDueDate(defaultDueDate());
      setNotes("");
      setFindings("");
      setStatus("Open");
    }
    // Only re-run when the dialog opens for a different record.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id, alert?.id, suggestedTitle]);

  const onAlertChange = (id: string) => {
    setAlertId(id);
    const linked = state.alerts.find((a) => a.id === id);
    if (linked) {
      setBuilding(linked.building);
      if (!editing) setPriority(linked.severity);
    }
  };

  const save = () => {
    if (!title.trim() || !assignedTo.trim() || !dueDate || !building) {
      setError("Enter a title, who it is assigned to, a building and a due date.");
      return;
    }
    const base = {
      alertId: alertId === NONE ? null : alertId,
      building,
      title: title.trim(),
      assignedTo: assignedTo.trim(),
      priority,
      dueDate,
      notes: notes.trim(),
    };
    if (editing) {
      updateInspection(editing.id, { ...base, findings: findings.trim(), status });
      toast.success(`Inspection ${editing.id} updated`);
    } else {
      const created = createInspection(base);
      toast.success(`Inspection ${created.id} created`);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit inspection ${editing.id}` : "Create inspection"}</DialogTitle>
          <DialogDescription>
            {editing ? "Update the details, status and findings." : "Assign someone to investigate. The inspection is saved in this browser."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="ins-id">Inspection ID</Label>
            <Input id="ins-id" readOnly value={editing?.id ?? `INS-${String(state.nextInspection).padStart(3, "0")}`} className="font-mono" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ins-alert">Related Alert ID</Label>
            <Select value={alertId} onValueChange={onAlertChange}>
              <SelectTrigger id="ins-alert"><SelectValue /></SelectTrigger>
              <SelectContent className="max-h-64">
                <SelectItem value={NONE}>No related alert</SelectItem>
                {state.alerts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.id} · {a.building}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ins-building">Building</Label>
            <Select value={building} onValueChange={setBuilding} disabled={alertId !== NONE}>
              <SelectTrigger id="ins-building"><SelectValue placeholder="Select a building" /></SelectTrigger>
              <SelectContent>
                {buildings.map((b) => (
                  <SelectItem key={b} value={b}>{b}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ins-priority">Priority</Label>
            <Select value={priority} onValueChange={(v) => setPriority(v as Severity)}>
              <SelectTrigger id="ins-priority"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SEVERITIES.map((s) => (
                  <SelectItem key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ins-title">Inspection Title</Label>
            <Input id="ins-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ins-assigned">Assigned To</Label>
            <Input id="ins-assigned" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="Person or team" maxLength={80} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ins-due">Due Date</Label>
            <Input id="ins-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="ins-notes">Notes</Label>
            <Textarea id="ins-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </div>
          {editing ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="ins-status">Status</Label>
                <Select value={status} onValueChange={(v) => setStatus(v as InspectionStatus)}>
                  <SelectTrigger id="ins-status"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INSPECTION_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>{s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label htmlFor="ins-findings">Findings</Label>
                <Textarea id="ins-findings" rows={3} value={findings} onChange={(e) => setFindings(e.target.value)} placeholder="What the inspection found" maxLength={1000} />
              </div>
            </>
          ) : null}
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save}>{editing ? "Save changes" : "Create Inspection"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
