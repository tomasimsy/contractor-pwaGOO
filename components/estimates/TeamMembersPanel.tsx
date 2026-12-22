"use client";
import { notifyAssigned } from "@/lib/fieldJobs/notifyAssigned";

/**
 * Team members on an estimate: assignment plus a per-member money summary.
 *
 * Only "Assigned Labor" (the amount assigned) is stored. Personally paid,
 * reimbursed and pending reimbursement are derived from the estimate's
 * expenses, so they can't drift from the expense register.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import { CreateOrSelect, type DirectoryOption } from "@/components/shared/CreateOrSelect";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { createCompanyUserDirectory } from "@/components/expenses/directories";
import { useServices } from "@/components/providers/ServicesProvider";
import { supabase } from "@/lib/supabase/client";
import { calculateExpenseTotals } from "@/lib/services/financialCalculations";
import type { Expense } from "@/lib/services/expenseService";
import type { TeamAssignmentWithName } from "@/lib/services/teamAssignmentService";
import {
  AssignmentTab,
  type AssignmentRowData,
  type AssignmentSummary,
  type ClearableRef,
} from "@/components/estimates/AssignmentTab";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export interface TeamMembersPanelRef extends ClearableRef {
  refresh: () => Promise<void>;
}

type MemberCard = TeamAssignmentWithName & {
  personallyPaid: number;
  reimbursed: number;
  pending: number;
  labourPaid: number;
};

export const TeamMembersPanel = forwardRef<
  TeamMembersPanelRef,
  {
    companyId: string;
    estimateId: string;
    projectId: string | null;
    onChanged?: () => Promise<void> | void;
    onSummaryChange?: (s: AssignmentSummary) => void;
  }
>(function TeamMembersPanel({ companyId, estimateId, projectId, onChanged, onSummaryChange }, ref) {
  const { teamAssignmentService, expenseService } = useServices();

  const [cards, setCards] = useState<MemberCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [memberId, setMemberId] = useState<string | null>(null);
  const [memberLabel, setMemberLabel] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const memberDir = useMemo(() => createCompanyUserDirectory(supabase), []);
  const { ask, dialog } = useConfirmDialog();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [assignments, expenses] = await Promise.all([
        teamAssignmentService.listForEstimate(estimateId),
        expenseService.listForEstimate(estimateId),
      ]);

      const byUser = new Map<string, Expense[]>();
      for (const e of expenses) {
        if (e.paidByType !== "employee" || !e.paidById) continue;
        const list = byUser.get(e.paidById) ?? [];
        list.push(e);
        byUser.set(e.paidById, list);
      }

      const labourByUser = new Map<string, number>();
      for (const e of expenses) {
        if (e.expenseType !== "labor" || e.payeeType !== "employee" || !e.payeeId || !e.isPaid) continue;
        labourByUser.set(e.payeeId, (labourByUser.get(e.payeeId) ?? 0) + e.amount);
      }

      setCards(
        assignments.map((a) => {
          const theirs = byUser.get(a.userId) ?? [];
          return {
            ...a,
            personallyPaid: theirs.reduce((sum, e) => sum + e.amount, 0),
            reimbursed: theirs
              .filter((e) => e.reimbursementStatus === "reimbursed")
              .reduce((sum, e) => sum + e.amount, 0),
            pending: calculateExpenseTotals(theirs).outstandingReimbursements,
            labourPaid: labourByUser.get(a.userId) ?? 0,
          };
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team members.");
    } finally {
      setLoading(false);
    }
  }, [teamAssignmentService, expenseService, estimateId]);

  useEffect(() => {
    load();
  }, [load]);

  const clearableCount = cards.filter((c) => c.labourPaid <= 0).length;
  useEffect(() => {
    onSummaryChange?.({ count: cards.length, clearable: clearableCount });
  }, [cards.length, clearableCount, onSummaryChange]);

  async function handleAssign() {
    if (!memberId) {
      setError("Pick a team member.");
      return;
    }
    if (cards.some((c) => c.userId === memberId)) {
      setError("This team member is already assigned to this estimate.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await teamAssignmentService.assign({
        companyId,
        estimateId,
        projectId,
        userId: memberId,
        amount: parseFloat(amount) || 0,
        notes: null,
      });
      notifyAssigned(estimateId, { userIds: [memberId] });
      setMemberId(null);
      setMemberLabel(null);
      setAmount("");
      await load();
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not assign this team member.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove(card: MemberCard) {
    if (card.labourPaid > 0) {
      setError(
        `${card.memberName} has already been paid ${money(card.labourPaid)} for this assignment. ` +
          `Reverse that payment first if it was recorded in error.`
      );
      return;
    }
    const confirmed = await ask({
      title: `Remove ${card.memberName} from this estimate?`,
      message: "Their recorded expenses are not affected.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (confirmed === null) return;
    setBusyId(card.id);
    setError(null);
    try {
      await teamAssignmentService.softDelete(card.id, "User removed assignment via UI");
      await load();
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove this assignment.");
    } finally {
      setBusyId(null);
    }
  }

  async function clearAll() {
    const removable = cards.filter((c) => c.labourPaid <= 0);
    if (removable.length === 0) {
      setError("Nothing to clear. Team members already paid for this estimate stay assigned.");
      return;
    }
    const confirmed = await ask({
      title: `Remove ${removable.length} team member${removable.length === 1 ? "" : "s"} from this estimate?`,
      message: "Team members already paid stay assigned. Their recorded expenses are not affected.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (confirmed === null) return;
    setError(null);
    try {
      for (const c of removable) {
        await teamAssignmentService.softDelete(c.id, "User removed assignment via UI");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove these assignments.");
    }
    await load();
    await onChanged?.();
  }

  useImperativeHandle(ref, () => ({ refresh: load, clearAll }));

  const rows: AssignmentRowData[] = cards.map((c) => ({
    id: c.id,
    title: c.memberName,
    meta: `${money(c.personallyPaid)} paid personally`,
    value: `${money(c.amount)} assigned`,
    badge: c.pending > 0 ? "Reimburse due" : null,
    locked: c.labourPaid > 0,
    onRemove: busyId === c.id ? undefined : () => handleRemove(c),
    details: (
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
        <div>
          <div className="text-xs text-[var(--doc-muted)]">Assigned labor</div>
          <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(c.amount)}</div>
        </div>
        <div>
          <div className="text-xs text-[var(--doc-muted)]">Personally paid</div>
          <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(c.personallyPaid)}</div>
        </div>
        <div>
          <div className="text-xs text-[var(--doc-muted)]">Reimbursed</div>
          <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(c.reimbursed)}</div>
        </div>
        <div>
          <div className="text-xs text-[var(--doc-muted)]">Pending reimbursement</div>
          <div className="font-semibold tabular-nums text-[var(--doc-ink)]">{money(c.pending)}</div>
        </div>
      </div>
    ),
  }));

  return (
    <div>
      {dialog}
      <AssignmentTab
        loading={loading}
        error={error}
        pickerLabel="Team member"
        picker={
          // CreateOrSelect takes no className, so its theme colours are mapped to the card's zinc palette here.
          <div className="[&_button]:h-9 [&_button]:min-h-9 [&_button]:border-[var(--doc-line)] [&_button]:bg-[var(--doc-surface)] [&_.bg-background]:bg-[var(--doc-surface)] [&_.bg-card]:bg-[var(--doc-surface)] [&_.text-foreground]:text-[var(--doc-ink)] [&_.text-muted-foreground]:text-[var(--doc-muted)]">
            <CreateOrSelect
              adapter={memberDir}
              value={memberId}
              valueLabel={memberLabel}
              onChange={(opt: DirectoryOption | null) => {
                setMemberId(opt?.id ?? null);
                setMemberLabel(opt?.label ?? null);
              }}
              placeholder="Select team member"
            />
          </div>
        }
        amount={{ label: "Assigned labor", value: amount, onChange: setAmount, placeholder: "$" }}
        canAssign={!!memberId}
        assigning={saving}
        onAssign={handleAssign}
        emptyText="No team members assigned to this estimate."
        rows={rows}
      />
    </div>
  );
});
