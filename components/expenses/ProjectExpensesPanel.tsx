"use client";
import { PRIMARY_BTN_SM } from "@/components/estimates/cardTheme";

/**
 * Unified cost history for one project (or estimate) — every cost in
 * ONE chronological list, with record/edit/delete on all of them.
 *
 * ONE PAYMENT = ONE EXPENSE RECORD. Materials, labor, a subcontractor
 * payment and an agent commission are all rows in `estimate_expenses`,
 * distinguished by `expenseType` and labeled here by `source`. That is
 * why EVERY row in this list is editable and deletable: they are the
 * same kind of record, so treating a subcontractor payment as
 * read-only would leave real money with no way to correct it.
 *
 * (This panel previously showed subcontractor/agent rows read-only,
 * back when they were separate payment tables owned by their own
 * assignment workflows. They no longer are, but the guard survived the
 * model change — so those rows silently lost their action buttons.)
 *
 * Owns no arithmetic. The totals tiles come from
 * ExpenseService.getTotalsForProject via useExpenses (the SAME call
 * FinancialEngine makes for `totalExpenses`), and the LIST itself comes
 * from FinancialEngine.getEstimateCostEntries/getProjectCostEntries —
 * so what's listed and what's counted are one computation rendered
 * twice, never two that happen to agree. Deleting goes through
 * useExpenses.remove -> ExpenseService.softDelete: a soft delete with a
 * required reason, the same path every other financial record uses.
 *
 * `onChanged` lets the parent page re-read its own financials after any
 * mutation, so profit updates in the same interaction as the expense.
 */
 
import Link from "next/link";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from "react";
// import { Plus, Pencil, Trash2, Receipt, RotateCcw, HardHat, Briefcase, FileText } from "lucide-react";
import { Plus, Pencil, Trash2, Receipt, HardHat, Briefcase, FileText, Image as ImageIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { ExpenseDialog } from "./ExpenseDialog";
import { AttachBillDialog } from "./AttachBillDialog";
import { useExpenses } from "@/lib/hooks/useExpenses";
import { useServices } from "@/components/providers/ServicesProvider";
import { formatPaymentMethod } from "@/components/payments/paymentMethods";
import { PAID_BY_LABEL, type Expense, type CostEntry, type CostEntrySource } from "@/lib/services";
import type { ExpenseReceipt } from "@/lib/services/expenseReceiptService";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Source badge — makes "which domain model is this row?" unmissable,
 * since the three are deliberately NOT the same kind of record. */
const SOURCE_META: Record<CostEntrySource, { label: string; icon: typeof Receipt; className: string }> = {
  expense: { label: "Expense", icon: Receipt, className: "border border-[#c5e3d3] bg-zinc-100 text-zinc-700" },
  subcontractor: { label: "Subcontractor", icon: HardHat, className: "border border-[#c5e3d3] bg-zinc-100 text-zinc-700" },
  agent: { label: "Agent", icon: Briefcase, className: "border border-[#c5e3d3] bg-zinc-100 text-zinc-700" },
};

export interface ProjectExpensesPanelRef {
  openNewExpense: () => void;
  /** Re-reads both the expense rows and the unified projection — used
   * by parents that mutate subcontractor/agent payments elsewhere on
   * the page and need this list to pick them up. */
  refresh: () => Promise<void>;
}

export const ProjectExpensesPanel = forwardRef<ProjectExpensesPanelRef, {
  companyId: string;
  projectId: string;
  estimateId?: string | null;
  canEdit: boolean;
  onChanged?: () => Promise<void> | void;
  /** Drops the outer border/heading — used when a parent (e.g.
   * EstimateDetail's Expenses card) already provides both, so they
   * aren't doubled. Same convention as SubcontractorAssignmentPanel's `compact` prop. */
  compact?: boolean;
}>(function ProjectExpensesPanel({
  companyId,
  projectId,
  estimateId,
  canEdit,
  onChanged,
  compact = false,
}, ref) {{
  const { expenses, totals, loading, error, create, update, remove, refresh } = useExpenses(companyId, projectId, estimateId);
  const { financialEngine, expenseReceiptService } = useServices();
  const [dialogFor, setDialogFor] = useState<Expense | "new" | null>(null);
  const [entries, setEntries] = useState<CostEntry[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(true);
  /** expenseId -> its receipts, for the small "view receipt" link on
   * each row — see components/expenses/ExpenseFormV2.tsx for where
   * these get created. */
  const [receiptsByExpense, setReceiptsByExpense] = useState<Record<string, ExpenseReceipt[]>>({});

  /** The unified list — expenses + subcontractor payments + agent
   * payments, assembled by FinancialEngine so this panel and the profit
   * figures describe the same records. */
  const loadEntries = useCallback(async () => {
    setEntriesLoading(true);
    try {
      setEntries(
        estimateId
          ? await financialEngine.getEstimateCostEntries(estimateId)
          : await financialEngine.getProjectCostEntries(projectId)
      );
    } catch {
      // A failed projection must not blank the panel — the expense
      // rows below still render from useExpenses.
      setEntries([]);
    } finally {
      setEntriesLoading(false);
    }
  }, [financialEngine, estimateId, projectId]);

  useEffect(() => {
     
    loadEntries();
  }, [loadEntries]);

  const loadReceipts = useCallback(async () => {
    try {
      setReceiptsByExpense(await expenseReceiptService.listForExpenses(expenses.map((e) => e.id)));
    } catch {
      // Best-effort, same discipline as loadEntries — a failed lookup
      // just means no receipt links show, never blocks the list.
      setReceiptsByExpense({});
    }
  }, [expenseReceiptService, expenses]);

  useEffect(() => {
     
    loadReceipts();
  }, [loadReceipts]);

  useImperativeHandle(ref, () => ({
    openNewExpense() {
      setDialogFor("new");
    },
    async refresh() {
      await refresh();
      await loadEntries();
      await loadReceipts();
    },
  }));

  const [actionError, setActionError] = useState<string | null>(null);
  /** Expense whose vendor invoice is being attached/edited. */
  const [billFor, setBillFor] = useState<Expense | null>(null);
  /** Which row is mid-mutation — disables its buttons so a double
   * click can't fire two deletes, and shows the row as busy. Same
   * pattern as the payments panel. */
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Delete confirmation — replaces window.confirm, which some browsers
   * (embedded/PWA webviews in particular) refuse to render at all
   * ("prompt() is not supported"), silently breaking the button. */
  const [deleteTarget, setDeleteTarget] = useState<{ expense: Expense; sourceLabel: string } | null>(null);

  /** Expense rows keep their edit/delete/reimburse actions, so the
   * projection is joined back to the real Expense objects by id. */
  const expenseById = new Map(expenses.map((e) => [e.id, e] as const));

  async function afterChange(ok: boolean) {
    if (ok) {
      setDialogFor(null);
      await loadEntries();
      await onChanged?.();
    }
    return ok;
  }

  function requestDelete(expense: Expense, sourceLabel: string) {
    // Names what is actually being removed — "Delete this $2,000
    // Subcontractor cost?" rather than a generic "expense", since a
    // subcontractor payment and a bag of nails now look alike here.
    setActionError(null);
    setDeleteTarget({ expense, sourceLabel });
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const { expense } = deleteTarget;
    setActionError(null);
    setBusyId(expense.id);
    try {
      // Soft delete with a reason, via the shared service — the same
      // path used everywhere else. `remove` re-reads both the rows and
      // the TOTALS, so the tiles above update from the service rather
      // than from any arithmetic done here.
      await remove(expense.id, "User deleted via UI");
      // The grouped/unified list…
      await loadEntries();
      // …and the parent's own financials (project + dashboard
      // summaries), so profit moves in the same interaction.
      await onChanged?.();
      setDeleteTarget(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete this cost.");
    } finally {
      setBusyId(null);
    }
  }

  /** Who to open in Payroll to pay this reimbursement back. */
  function payrollLinkFor(expense: Expense): string {
    const id = expense.paidById ?? expense.paidByAgentId;
    if (!id) return "/payroll";
    const key = expense.paidByType === "agent" ? `agent:${id}` : expense.paidByType === "subcontractor" ? `sub:${id}` : `team:${id}`;
    return `/payroll?person=${encodeURIComponent(key)}`;
  }

  return (
    <div className={compact ? "" : "rounded-xl border border-[#c5e3d3] bg-white p-4"}>
      <div className="mb-2 flex items-center justify-between gap-2">
        {!compact ? (
          <h3 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-500">
            <Receipt className="size-3.5 text-zinc-500" /> Costs
          </h3>
        ) : (
          <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-500 tabular-nums">
            {entries.length} {entries.length === 1 ? "cost" : "costs"}
          </span>
        )}
        {canEdit && (
          <button
            type="button"
            onClick={() => setDialogFor("new")}
            className={PRIMARY_BTN_SM}
          >
            <Plus className="size-3" /> Record
          </button>
        )}
      </div>

      {(error || actionError) && (
        <div role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error || actionError}</div>
      )}

      {/* Totals first — this is what the page is actually for. */}
      <dl className="mb-2 grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-[#c5e3d3] bg-[#f6fbf8] px-3 py-2.5 text-xs sm:grid-cols-4">
        <div className="min-w-0">
          <dt className="text-[11px] text-zinc-500">Total</dt>
          <dd className="font-semibold tabular-nums text-zinc-950">{money(totals.total)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-zinc-500">Company paid</dt>
          <dd className="tabular-nums text-zinc-950">{money(totals.companyPaid)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-zinc-500">Owed back</dt>
          <dd className={`tabular-nums ${totals.outstandingReimbursements > 0 ? "font-semibold text-zinc-950" : "text-zinc-950"}`}>
            {money(totals.outstandingReimbursements)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] text-zinc-500">Unpaid</dt>
          <dd className={`tabular-nums ${totals.unpaid > 0 ? "font-semibold text-zinc-950" : "text-zinc-950"}`}>
            {money(totals.unpaid)}
          </dd>
        </div>
      </dl>

      {loading || entriesLoading ? (
        <p className="py-4 text-center text-xs text-zinc-500">Loading costs…</p>
      ) : entries.length === 0 ? (
        <EmptyState title="No costs recorded" description="Expenses, subcontractor payments and agent payments for this job will appear here." />
      ) : (
        <ul className="max-h-56 divide-y divide-[#c5e3d3] overflow-y-auto">
          {entries.map((entry) => {
            const meta = SOURCE_META[entry.source];
            const SourceIcon = meta.icon;
            // Every entry is an expense row — including subcontractor
            // and agent ones — so every entry resolves to a real
            // Expense and gets the same actions. Guarding on
            // `source === "expense"` here is what used to hide
            // edit/delete from subcontractor and agent costs.
            const expense = expenseById.get(entry.id);

            return (
              <li
                key={`${entry.source}-${entry.id}`}
                className={`flex items-start justify-between gap-3 py-2 text-xs ${busyId === entry.id ? "opacity-50" : ""}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold tabular-nums text-zinc-950">{money(entry.amount)}</span>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-px text-[11px] font-medium ${meta.className}`}>
                      <SourceIcon className="size-2.5" /> {meta.label}
                    </span>
                    <span className="rounded-full border border-[#c5e3d3] bg-white px-2 py-px text-[11px] font-medium text-zinc-600">{entry.category}</span>
                    {expense?.reimbursable && expense.reimbursementStatus === "pending" && (
                      <span className="rounded-full border border-zinc-300 bg-zinc-100 px-2 py-px text-[11px] font-medium text-zinc-800">
                        Owed to {PAID_BY_LABEL[expense.paidByType].toLowerCase()}
                      </span>
                    )}
                    {expense?.reimbursementStatus === "reimbursed" && (
                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-px text-[11px] font-medium text-emerald-700">Reimbursed</span>
                    )}
                    {expense && !expense.isPaid && (
                      <span className="rounded-full border border-red-200 bg-red-50 px-2 py-px text-[11px] font-medium text-red-700">Unpaid</span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-zinc-500 tabular-nums">
                    {entry.date}
                    {entry.label ? ` · ${entry.label}` : ""}
                    {expense?.paymentMethod ? ` · ${formatPaymentMethod(expense.paymentMethod)}` : ""}
                    {expense && expense.paidByType !== "company" ? ` · paid by ${PAID_BY_LABEL[expense.paidByType].toLowerCase()}` : ""}
                  </div>
                  {entry.description && <div className="mt-0.5 text-[11px] text-zinc-500">{entry.description}</div>}
                  {expense && (receiptsByExpense[expense.id]?.length ?? 0) > 0 && (
                    <a
                      href={receiptsByExpense[expense.id][0].receiptFileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 rounded-md text-[11px] font-medium text-[#17794f] underline-offset-2 hover:text-[#105a3a] hover:underline"
                    >
                      <ImageIcon className="size-3" /> View receipt
                    </a>
                  )}
                </div>

                {canEdit && expense && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    {expense.reimbursable && expense.reimbursementStatus === "pending" && (
                      // People are paid back in Payroll only, so the payment gets a date and check #.
                      <Link
                        href={payrollLinkFor(expense)}
                        title="Pay back in Payroll"
                        className="rounded-md px-1.5 py-1 text-[11px] font-medium text-[#17794f] underline-offset-2 hover:bg-[#e3f2ea] hover:underline"
                      >
                        Pay in Payroll →
                      </Link>
                    )}
                    <button type="button" onClick={() => setDialogFor(expense)}
                      disabled={busyId === expense.id}
                      aria-label={`Edit ${meta.label} cost`} title={`Edit ${meta.label} cost`}
                      className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-50">
                      <Pencil className="size-3.5" />
                    </button>
                    {/* ADDITIVE — attaching a vendor invoice UPDATES this
                        expense's due_date/bill_number. It never creates a
                        second cost. See AttachBillDialog. */}
                    <button
  type="button"
  onClick={() => setBillFor(expense)}
  disabled={busyId === expense.id}
  aria-label={
    expense.dueDate
      ? `Edit bill on ${meta.label} cost`
      : `Attach invoice to ${meta.label} cost`
  }
  title={expense.dueDate ? "Bill attached — edit" : "Attach vendor invoice"}
  className={`rounded-md p-1.5 transition-colors disabled:opacity-50 ${
    expense.dueDate
      ? "text-zinc-950 hover:bg-zinc-100"
      : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-950"
  }`}
>
  <FileText className="size-3.5" />
</button>
                    <button type="button" onClick={() => requestDelete(expense, meta.label)}
                      disabled={busyId === expense.id}
                      aria-label={`Delete ${meta.label} cost`} title={`Delete ${meta.label} cost`}
                      className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-50">
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {billFor && (

        <AttachBillDialog

          expense={billFor}

          onClose={() => setBillFor(null)}

          onSaved={async () => { await loadEntries(); await onChanged?.(); }}

        />

      )}


      {dialogFor && (
        <ExpenseDialog
          companyId={companyId}
          projectId={projectId}
          estimateId={estimateId}
          expense={dialogFor === "new" ? null : dialogFor}
          onClose={() => setDialogFor(null)}
          onSubmit={async (input) =>
            afterChange(
              dialogFor === "new" ? await create(input) : await update(dialogFor.id, input)
            )
          }
        />
      )}

      <Modal open={!!deleteTarget} onClose={() => { if (busyId === null) setDeleteTarget(null); }} title="Delete this cost?">
        {deleteTarget && (
          <div className="space-y-3 text-sm">
            <p className="text-zinc-950">
              Delete this <span className="tabular-nums">{money(deleteTarget.expense.amount)}</span> {deleteTarget.sourceLabel.toLowerCase()} cost? This can be
              restored later.
            </p>
            {actionError && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{actionError}</div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={busyId !== null}
                className="h-[38px] rounded-md border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-950 hover:bg-[#f6fbf8] disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={busyId !== null}
                className="h-[38px] rounded-md border border-red-700 bg-red-700 px-4 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-40"
              >
                {busyId !== null ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
});