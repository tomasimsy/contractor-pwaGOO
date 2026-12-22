"use client";
import { PRIMARY_BTN } from "@/components/estimates/cardTheme";

/**
 * Commission assignments for agents on one project, and what each is owed.
 * Commission AND reimbursements (expenses the agent paid for) are paid on
 * Payroll only — each row links there — so every check gets a date, method
 * and number and shows as one payment.
 *
 * Balance breakdown per agent:
 *   Commission Earned   = balances[assignment.agentId].contracted (AgentCommissionService.getBalance)
 *   Reimbursements Owed  = reimbursementsOwedByAgent[agentId] (sum of ExpenseService.listPendingReimbursements —
 *                          the SAME rows an agent-paid Expense already produces; nothing new is written here)
 *   Payments Made        = balance.paid (commission payments, AgentCommissionService.getCompensationSummary)
 *   Total Outstanding     = calculateAgentOutstandingBalance(commissionEarned, reimbursementsOwed, paymentsMade)
 *                          (financialCalculations.ts — the one formula, not re-derived here)
 *
 * Recording an expense with "Paid By: Agent" already makes it reimbursable
 * with reimbursementStatus "pending" (ExpenseService.create's own default —
 * see its doc comment) — this component never creates or duplicates that
 * reimbursement record, it only reads it via useAgentAssignments.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import Link from "next/link";
import { useAgentAssignments } from "@/lib/hooks/useAgentAssignments";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { useToast } from "@/components/ui/useToast";
import { calculateAgentOutstandingBalance } from "@/lib/services/financialCalculations";
import {
  AssignmentTab,
  FIELD_CLASS,
  type AssignmentRowData,
  type AssignmentSummary,
  type ClearableRef,
} from "@/components/estimates/AssignmentTab";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export interface AgentAssignmentPanelRef extends ClearableRef {
  refresh: () => Promise<void>;
}

export const AgentAssignmentPanel = forwardRef<AgentAssignmentPanelRef, {
  companyId: string;
  projectId: string;
  estimateId?: string | null;
  onChanged?: () => void;
  onSummaryChange?: (s: AssignmentSummary) => void;
}>(function AgentAssignmentPanel({ companyId, projectId, estimateId, onChanged, onSummaryChange }, ref) {
  const {
    roster, assignments, balances, paidByAssignment, pendingReimbursements, reimbursementsOwedByAgent,
    loading, error, assign, removeAssignment, createAgent, refresh,
  } = useAgentAssignments(companyId, projectId, estimateId);
  const [agentId, setAgentId] = useState("");
  const [assignedAmount, setAssignedAmount] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);

  const { ask, dialog } = useConfirmDialog();
  const { notify, toast } = useToast();

  const isLocked = (assignmentId: string) => (paidByAssignment?.[assignmentId] ?? 0) > 0;
  const assignedIds = useMemo(() => new Set(assignments.map((a) => a.agentId)), [assignments]);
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
      await assign(agentId, parseFloat(assignedAmount) || 0);
      onChanged?.();
      setAgentId("");
      setAssignedAmount("");
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : "Could not assign.");
    } finally {
      setAssigning(false);
    }
  }

  async function handleRemove(a: (typeof assignments)[number]) {
    const confirmed = await ask({
      title: `Remove ${a.agentName} from this estimate?`,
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
      notify("Nothing to clear. Agents with payments stay assigned.");
      return;
    }
    const confirmed = await ask({
      title: `Remove ${removable.length} agent${removable.length === 1 ? "" : "s"} from this estimate?`,
      message: "Agents with recorded payments stay. Their payments are not affected.",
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

  useImperativeHandle(ref, () => ({ refresh, clearAll }));

  const rows: AssignmentRowData[] = assignments.map((a) => {
    const agent = roster.find((r) => r.id === a.agentId);
    const balance = balances[a.agentId];
    const owedExpenses = pendingReimbursements?.[a.agentId] ?? [];
    const reimbursementsOwed = reimbursementsOwedByAgent?.[a.agentId] ?? 0;
    const commissionEarned = balance?.contracted ?? 0;
    const paymentsMade = balance?.paid ?? 0;
    const totalOutstanding = calculateAgentOutstandingBalance(commissionEarned, reimbursementsOwed, paymentsMade);

    return {
      id: a.id,
      title: a.agentName,
      meta: agent?.commissionRate ? `${agent.commissionRate}% commission` : "No commission rate",
      value: `${money(totalOutstanding)} owed`,
      locked: isLocked(a.id),
      onRemove: busyId === a.id ? undefined : () => handleRemove(a),
      details: (
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-4">
            <div>
              <div className="text-xs text-[var(--doc-muted)]">Commission earned</div>
              <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(commissionEarned)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--doc-muted)]">Reimbursements owed</div>
              <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(reimbursementsOwed)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--doc-muted)]">Paid</div>
              <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(paymentsMade)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--doc-muted)]">Outstanding</div>
              <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(totalOutstanding)}</div>
            </div>
          </div>
          {owedExpenses.length > 0 && (
            <div>
              <div className="text-xs text-[var(--doc-muted)]">Expenses they paid for</div>
              <ul className="mt-1 space-y-0.5">
                {owedExpenses.map((exp) => (
                  <li key={exp.id} className="text-[var(--doc-ink)]">
                    {exp.description || exp.vendor || exp.category} · {money(exp.amount)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Link
            href={`/payroll?person=${encodeURIComponent(`agent:${a.agentId}`)}`}
            className="inline-block font-medium text-[var(--doc-accent-strong)] underline-offset-2 hover:text-[var(--doc-accent-strong)] hover:underline"
          >
            {owedExpenses.length > 0 ? "Pay commission and reimbursements in Payroll →" : "Pay commission in Payroll →"}
          </Link>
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
        pickerLabel="Agent"
        picker={
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)} className={FIELD_CLASS} aria-label="Sales agent">
            <option value="">Select agent…</option>
            {roster.map((a) => (
              <option key={a.id} value={a.id} disabled={assignedIds.has(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        }
        amount={{ label: "Assigned amount", value: assignedAmount, onChange: setAssignedAmount, placeholder: "$" }}
        canAssign={!!agentId && (parseFloat(assignedAmount) || 0) > 0}
        assigning={assigning}
        onAssign={handleAssign}
        emptyText="No agents assigned to this estimate."
        addNewLabel="New"
        addNewForm={(close) => (
          <NewAgentForm
            onCreate={async (name, rate) => {
              const created = await createAgent(name, rate);
              setAgentId(created.id);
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

function NewAgentForm({
  onCreate,
  onCancel,
}: {
  onCreate: (name: string, rate?: number) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [rate, setRate] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <div className="grid gap-2 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-tint)] p-3 sm:grid-cols-[1fr_1fr_auto_auto]">
      <input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} className={FIELD_CLASS} aria-label="New agent name" />
      <input
        type="number" min="0" step="any" placeholder="Commission %"
        value={rate} onChange={(e) => setRate(e.target.value)} className={FIELD_CLASS} aria-label="Commission percent"
      />
      <button
        type="button"
        disabled={!name.trim() || saving}
        onClick={async () => {
          setSaving(true);
          try {
            await onCreate(name.trim(), rate ? parseFloat(rate) : undefined);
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
        className="h-9 rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-sm font-medium text-[var(--doc-ink)] hover:bg-[var(--doc-tint)]"
      >
        Cancel
      </button>
    </div>
  );
}
