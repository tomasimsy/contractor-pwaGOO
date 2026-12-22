"use client";
import { PRIMARY_BTN } from "@/components/estimates/cardTheme";

/**
 * Assignment + cost tracking for subcontractors on one project.
 *
 * Paying happens on Payroll only, so every check gets a number and shows
 * as one payment; each row here links there. Payroll writes the same
 * `estimate_expenses` row (typed `subcontractor`, tagged with this payee)
 * that this panel's balances read.
 *
 * Every contracted/paid/outstanding figure is
 * `balances[assignment.subcontractorId]`, from
 * FinancialEngine.getPayeeBalances, which reads those same expense rows.
 * Keyed by PAYEE (not assignment) because one payee has one balance.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import Link from "next/link";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { useToast } from "@/components/ui/useToast";
import { useSubcontractorAssignments } from "@/lib/hooks/useSubcontractorAssignments";
import { useServices } from "@/components/providers/ServicesProvider";
import {
  complianceWarning,
  subcontractorCompliance,
  type SubcontractorDocument,
} from "@/lib/services/subcontractorDocumentService";
import {
  AssignmentTab,
  FIELD_CLASS,
  type AssignmentRowData,
  type AssignmentSummary,
  type ClearableRef,
} from "@/components/estimates/AssignmentTab";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const SubcontractorAssignmentPanel = forwardRef<ClearableRef, {
  companyId: string;
  projectId: string;
  estimateId?: string | null;
  onChanged?: () => void;
  onSummaryChange?: (s: AssignmentSummary) => void;
}>(function SubcontractorAssignmentPanel({ companyId, projectId, estimateId, onChanged, onSummaryChange }, ref) {
  const { roster, assignments, balances, paidByAssignment, loading, error, assign, markFinal, removeAssignment, createSubcontractor } =
    useSubcontractorAssignments(companyId, projectId, estimateId);
  const [subcontractorId, setSubcontractorId] = useState("");
  const [contractedAmount, setContractedAmount] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  const { ask, dialog } = useConfirmDialog();
  const { notify, toast } = useToast();

  // Missing or expired paperwork, shown as a warning beside each sub. Never blocks assigning.
  const { subcontractorDocumentService } = useServices();
  const [docs, setDocs] = useState<SubcontractorDocument[] | null>(null);
  useEffect(() => {
    let live = true;
    subcontractorDocumentService
      .listForCompany(companyId)
      .then((d) => live && setDocs(d))
      .catch(() => live && setDocs(null));
    return () => {
      live = false;
    };
  }, [subcontractorDocumentService, companyId]);
  const papers = useMemo(() => {
    const out = new Map<string, string>();
    if (!docs) return out;
    for (const s of roster) {
      const w = complianceWarning(subcontractorCompliance(s, docs.filter((d) => d.subcontractorId === s.id)));
      if (w) out.set(s.id, w);
    }
    return out;
  }, [roster, docs]);

  const isLocked = (assignmentId: string) => (paidByAssignment[assignmentId] ?? 0) > 0;
  const assignedIds = useMemo(() => new Set(assignments.map((a) => a.subcontractorId)), [assignments]);
  const clearableCount = assignments.filter((a) => !isLocked(a.id)).length;

  useEffect(() => {
    onSummaryChange?.({ count: assignments.length, clearable: clearableCount });
  }, [assignments.length, clearableCount, onSummaryChange]);

  async function removeRow(assignmentId: string) {
    await removeAssignment(assignmentId, "User removed assignment via UI");
    onChanged?.();
  }

  async function handleAssign() {
    setAssigning(true);
    setAssignError(null);
    try {
      await assign(subcontractorId, parseFloat(contractedAmount) || 0);
      onChanged?.();
      setSubcontractorId("");
      setContractedAmount("");
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : "Could not assign.");
    } finally {
      setAssigning(false);
    }
  }

  async function handleRemove(a: (typeof assignments)[number]) {
    const confirmed = await ask({
      title: `Remove ${a.subcontractorName} from this estimate?`,
      message: "Their recorded payments are not affected.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (confirmed === null) return;
    setBusyId(a.id);
    try {
      await removeRow(a.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not remove this assignment.");
    } finally {
      setBusyId(null);
    }
  }

  async function clearAll() {
    const removable = assignments.filter((a) => !isLocked(a.id));
    if (removable.length === 0) {
      notify("Nothing to clear. Subcontractors with payments stay assigned.");
      return;
    }
    const confirmed = await ask({
      title: `Remove ${removable.length} subcontractor${removable.length === 1 ? "" : "s"} from this estimate?`,
      message: "Subcontractors with recorded payments stay. Their payments are not affected.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (confirmed === null) return;
    try {
      for (const a of removable) await removeRow(a.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not clear this tab.");
    }
  }

  useImperativeHandle(ref, () => ({ clearAll }));

  // The balance is per payee, not per assignment, so a duplicate row shows no balance
  // (it would count the same amount twice).
  const seen = new Set<string>();
  const rows: AssignmentRowData[] = assignments.map((a) => {
    const isDuplicate = seen.has(a.subcontractorId);
    seen.add(a.subcontractorId);
    const balance = balances[a.subcontractorId];
    const warning = papers.get(a.subcontractorId);
    return {
      id: a.id,
      title: a.subcontractorName,
      meta: warning && !isDuplicate ? warning : a.trade ?? null,
      value: balance && !isDuplicate ? `${money(balance.outstanding)} owed` : null,
      badge: isDuplicate ? "Duplicate" : a.isFinal ? "Final" : null,
      locked: isLocked(a.id),
      onRemove: busyId === a.id ? undefined : () => handleRemove(a),
      details: (
        <div className="space-y-2">
          {balance && (
            <div className="grid grid-cols-3 gap-4">
              <div>
                <div className="text-xs text-[var(--doc-muted)]">Contracted</div>
                <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(balance.contracted)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--doc-muted)]">Paid</div>
                <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(balance.paid)}</div>
              </div>
              <div>
                <div className="text-xs text-[var(--doc-muted)]">Outstanding</div>
                <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(balance.outstanding)}</div>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={`/payroll?person=${encodeURIComponent(`sub:${a.subcontractorId}`)}`}
              className="font-medium text-[var(--doc-accent-strong)] underline-offset-2 hover:text-[var(--doc-accent-strong)] hover:underline"
            >
              Pay in Payroll →
            </Link>
            {!a.isFinal && (
              <button
                type="button"
                onClick={() => {
                  markFinal(a.id);
                  onChanged?.();
                }}
                className="font-medium text-[var(--doc-ink)] underline-offset-2 hover:underline"
              >
                Mark as final
              </button>
            )}
          </div>
        </div>
      ),
    };
  });

  return (
    <div>
      {dialog}
      {toast}
      <AssignmentTab
        loading={loading}
        error={assignError ?? error ?? null}
        pickerLabel="Subcontractor"
        picker={
          <select value={subcontractorId} onChange={(e) => setSubcontractorId(e.target.value)} className={FIELD_CLASS} aria-label="Subcontractor">
            <option value="">Select subcontractor…</option>
            {roster.map((s) => (
              <option key={s.id} value={s.id} disabled={assignedIds.has(s.id)}>
                {s.name}
              </option>
            ))}
          </select>
        }
        amount={{ label: "Contract amount", value: contractedAmount, onChange: setContractedAmount, placeholder: "$" }}
        canAssign={!!subcontractorId && (parseFloat(contractedAmount) || 0) > 0}
        assigning={assigning}
        onAssign={handleAssign}
        emptyText="No subcontractors assigned to this estimate."
        addNewLabel="New"
        addNewForm={(close) => (
          <NewSubcontractorForm
            onCreate={async (name, trade) => {
              const created = await createSubcontractor(name, trade);
              setSubcontractorId(created.id);
              close();
            }}
            onCancel={close}
          />
        )}
        rows={rows}
      />
    </div>
  );
});

function NewSubcontractorForm({
  onCreate,
  onCancel,
}: {
  onCreate: (name: string, trade?: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [trade, setTrade] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <div className="grid gap-2 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-tint)] p-3 sm:grid-cols-[1fr_1fr_auto_auto]">
      <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} aria-label="New subcontractor name" />
      <input placeholder="Trade (optional)" value={trade} onChange={(e) => setTrade(e.target.value)} className={FIELD_CLASS} aria-label="Trade" />
      <button
        type="button"
        disabled={!name.trim() || saving}
        onClick={async () => {
          setSaving(true);
          try {
            await onCreate(name.trim(), trade.trim() || undefined);
          } finally {
            setSaving(false);
          }
        }}
        className={PRIMARY_BTN}
      >
        Save
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="h-11 lg:h-[38px] rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-sm font-medium text-[var(--doc-ink)] hover:bg-[var(--doc-tint)]"
      >
        Cancel
      </button>
    </div>
  );
}
