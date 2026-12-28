"use client";
import { notifyAssigned } from "@/lib/fieldJobs/notifyAssigned";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from "react";
import { useServices } from "@/components/providers/ServicesProvider";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import type { Employee } from "@/lib/services/employeeService";
import type { JobPayMode } from "@/lib/services/jobPay";
import {
  AssignmentTab,
  FIELD_CLASS,
  type AssignmentRowData,
  type AssignmentSummary,
  type ClearableRef,
} from "@/components/estimates/AssignmentTab";
import { PRIMARY_BTN_SM } from "@/components/estimates/cardTheme";

/** Assign employees to one estimate. Assigned employees can pick this job
 * when they clock in. Assignment does not change any money: labor cost comes
 * from approved hours, not from being assigned. Job pay is set per row,
 * because it replaces hourly pay on Payroll. */
export const EstimateEmployeesPanel = forwardRef<ClearableRef, {
  companyId: string;
  estimateId: string;
  onChanged?: () => void;
  onSummaryChange?: (s: AssignmentSummary) => void;
}>(function EstimateEmployeesPanel({ companyId, estimateId, onChanged, onSummaryChange }, ref) {
  const { employeeService, timeEntryService } = useServices();
  const [assigned, setAssigned] = useState<Employee[]>([]);
  // Employees who already have hours on this estimate. They cannot be removed.
  const [withHours, setWithHours] = useState<Set<string>>(new Set());
  // Job pay per employee on this estimate: a fixed amount instead of hourly.
  const [jobPay, setJobPayState] = useState<Map<string, { amount: number; mode: JobPayMode }>>(new Map());
  const [payMode, setPayMode] = useState<Record<string, JobPayMode>>({});
  const [payDraft, setPayDraft] = useState<Record<string, string>>({});
  const [available, setAvailable] = useState<Employee[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { ask, dialog } = useConfirmDialog();

  const load = useCallback(async () => {
    try {
      const [mine, all, entries, pays] = await Promise.all([
        employeeService.listForEstimate(estimateId),
        employeeService.list({ companyId }),
        timeEntryService.listToCostEstimates(companyId, [estimateId]),
        employeeService.listJobPays(companyId, [estimateId]),
      ]);
      setJobPayState(new Map(pays.filter((p) => p.estimateId === estimateId).map((p) => [p.employeeId, { amount: p.amount, mode: p.mode }])));
      setAssigned(mine);
      setWithHours(new Set(entries.filter((e) => e.estimateId === estimateId).map((e) => e.employeeId)));
      setAvailable(all.filter((e) => e.isActive && !mine.some((m) => m.id === e.id)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load employees.");
    } finally {
      setLoading(false);
    }
  }, [employeeService, timeEntryService, companyId, estimateId]);

  useEffect(() => {
    load();
  }, [load]);

  const clearableCount = assigned.filter((e) => !withHours.has(e.id)).length;
  useEffect(() => {
    onSummaryChange?.({ count: assigned.length, clearable: clearableCount });
  }, [assigned.length, clearableCount, onSummaryChange]);

  async function savePay(employeeId: string, amount: number | null, mode: JobPayMode = payMode[employeeId] ?? "replace") {
    setBusy(true);
    setError(null);
    try {
      await employeeService.setJobPay({ companyId, estimateId, employeeId, amount, mode });
      setPayDraft((d) => ({ ...d, [employeeId]: "" }));
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save job pay.");
    } finally {
      setBusy(false);
    }
  }

  async function assign() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      // Assigning only links the employee to this estimate. It never changes pay.
      await employeeService.assignToEstimate({ companyId, estimateId, employeeId: pick });
      notifyAssigned(estimateId, { employeeIds: [pick] });
      setPick("");
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not assign employee.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(employeeId: string) {
    setBusy(true);
    setError(null);
    try {
      await employeeService.unassignFromEstimate({ estimateId, employeeId });
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove employee.");
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    const removable = assigned.filter((e) => !withHours.has(e.id));
    if (removable.length === 0) {
      setError("Nothing to clear. Employees with hours on this estimate stay assigned.");
      return;
    }
    const confirmed = await ask({
      title: `Remove ${removable.length} employee${removable.length === 1 ? "" : "s"} from this estimate?`,
      message: "Employees with hours on this estimate stay. Their recorded hours are not affected.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (confirmed === null) return;
    setBusy(true);
    setError(null);
    try {
      for (const e of removable) {
        await employeeService.unassignFromEstimate({ estimateId, employeeId: e.id });
      }
      await load();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove these employees.");
    } finally {
      setBusy(false);
    }
  }

  useImperativeHandle(ref, () => ({ clearAll }));

  const rows: AssignmentRowData[] = assigned.map((e) => {
    const pay = jobPay.get(e.id);
    const hasHours = withHours.has(e.id);
    return {
      id: e.id,
      title: e.name,
      meta: pay
        ? `Job pay ${pay.mode === "add" ? "plus hourly" : "replaces hourly"} · paid when the project is completed`
        : "Paid hourly from approved hours",
      value: pay ? `$${pay.amount.toFixed(2)} job pay` : "Hourly",
      badge: hasHours ? "Has hours" : null,
      onRemove: hasHours ? undefined : () => remove(e.id),
      details: (
        <div className="flex flex-wrap items-center gap-2">
          {pay ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => savePay(e.id, null)}
              className="font-medium text-[var(--doc-accent-strong)] underline-offset-2 hover:text-[var(--doc-accent-strong)] hover:underline disabled:opacity-40"
            >
              Switch to hourly
            </button>
          ) : (
            <>
              <select
                value={payMode[e.id] ?? "replace"}
                onChange={(ev) => setPayMode((m) => ({ ...m, [e.id]: ev.target.value as JobPayMode }))}
                aria-label="Job pay mode"
                className={`${FIELD_CLASS} w-44`}
              >
                <option value="replace">Replaces hourly</option>
                <option value="add">Plus hourly</option>
              </select>
              <input
                inputMode="decimal"
                aria-label="Job pay amount"
                placeholder="Job pay $"
                value={payDraft[e.id] ?? ""}
                onChange={(ev) => setPayDraft((d) => ({ ...d, [e.id]: ev.target.value }))}
                className={`${FIELD_CLASS} w-32`}
              />
              <button
                type="button"
                disabled={busy || (payDraft[e.id] ?? "") === "" || !(Number(payDraft[e.id]) >= 0)}
                onClick={() => savePay(e.id, Number(payDraft[e.id]))}
                className={PRIMARY_BTN_SM}
              >
                Set job pay
              </button>
            </>
          )}
        </div>
      ),
    };
  });

  return (
    <div>
      {dialog}
      <AssignmentTab
        loading={loading}
        error={error}
        pickerLabel="Employee"
        picker={
          <select value={pick} onChange={(e) => setPick(e.target.value)} className={FIELD_CLASS} aria-label="Employee">
            <option value="">Choose an employee…</option>
            {available.map((e) => (
              <option key={e.id} value={e.id}>{e.name}</option>
            ))}
          </select>
        }
        canAssign={!!pick}
        assigning={busy}
        onAssign={assign}
        emptyText="No employees assigned to this estimate."
        rows={rows}
      />
    </div>
  );
});
