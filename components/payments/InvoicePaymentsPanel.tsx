"use client";
import { PRIMARY_BTN_SM } from "@/components/estimates/cardTheme";

/**
 * Payment history + record/edit/delete for one invoice.
 *
 * Owns no arithmetic. Every total comes back from
 * PaymentService.getSummaryForInvoice (which itself uses the shared
 * calculateRemainingBalance/derivePaymentStatus), and the parent page
 * re-reads after any mutation so the invoice's derived status updates
 * everywhere at once. There is deliberately no local "add this amount
 * to the running total" — that incremental pattern is what this
 * codebase has been removing throughout.
 */
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Plus, Pencil, Trash2, Wallet } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { PaymentDialog } from "./PaymentDialog";
import { recordInvoicePayment } from "./recordInvoicePayment";
import { formatPaymentMethod } from "./paymentMethods";
import { useServices } from "@/components/providers/ServicesProvider";
import type { CustomerPayment } from "@/lib/services/paymentService";
import { displayDate } from "@/lib/formatDate";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const FIELD =
  "w-full rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-sm text-[var(--doc-ink)] placeholder:text-[var(--doc-hint)] outline-none transition-colors focus:border-[var(--doc-accent)] focus:ring-[3px] focus:ring-[var(--doc-accent)]/15";

/** Lets a caller (e.g. a "Record Payment" button in a page header, above
 * where this panel actually renders) open the same record-payment
 * dialog this panel already owns, instead of duplicating it — mirrors
 * ProjectExpensesPanelRef's openNewExpense() pattern. */
export interface InvoicePaymentsPanelRef {
  openNewPayment: () => void;
}

export const InvoicePaymentsPanel = forwardRef<InvoicePaymentsPanelRef, {
  invoiceId: string;
  companyId: string;
  invoiceTotal: number;
  totalPaid: number;
  payments: CustomerPayment[];
  canEdit: boolean;
  /** Parent reloads everything — invoice status, balances, activity —
   * so no figure on the page can be left stale by a payment change. */
  onChanged: () => Promise<void> | void;
  /** Drops the outer border/heading — used when a parent (e.g.
   * EstimateDetail's Billing & costs card) already provides both,
   * so they aren't doubled. Same convention as SubcontractorAssignmentPanel's `compact` prop. */
  compact?: boolean;
}>(function InvoicePaymentsPanel({
  invoiceId,
  companyId,
  invoiceTotal,
  totalPaid,
  payments,
  canEdit,
  onChanged,
  compact = false,
}, ref) {
  const { paymentService } = useServices();
  const [dialogFor, setDialogFor] = useState<CustomerPayment | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Delete confirmation — replaces window.prompt, which some browsers
   * (embedded/PWA webviews in particular) refuse to render at all
   * ("prompt() is not supported"), silently breaking the button. */
  const [deleteTarget, setDeleteTarget] = useState<CustomerPayment | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);

  useImperativeHandle(ref, () => ({
    openNewPayment() {
      setDialogFor("new");
    },
  }));

  const inFlight = useRef(false);
  async function handleSubmit(input: Parameters<typeof handleSubmitOnce>[0]): Promise<{ ok: boolean; message?: string }> {
    // A second click while the first save is still running is ignored, so one payment can't be recorded twice.
    if (inFlight.current) return { ok: false, message: "This payment is already being saved." };
    inFlight.current = true;
    try {
      return await handleSubmitOnce(input);
    } finally {
      inFlight.current = false;
    }
  }

  async function handleSubmitOnce(input: {
    amount: number; method: string; paymentDate: string;
    referenceNumber?: string; notes?: string; allowOverpayment: boolean;
  }): Promise<{ ok: boolean; message?: string }> {
    try {
      if (dialogFor && dialogFor !== "new") {
        await paymentService.update(dialogFor.id, {
          amount: input.amount,
          method: input.method,
          paymentDate: input.paymentDate,
          referenceNumber: input.referenceNumber ?? null,
          notes: input.notes ?? null,
        });
      } else {
        const result = await recordInvoicePayment(paymentService, {
          companyId,
          invoiceId,
          amount: input.amount,
          method: input.method,
          paymentDate: input.paymentDate,
          referenceNumber: input.referenceNumber,
          notes: input.notes,
          allowOverpayment: input.allowOverpayment,
        });
        if (!result.ok) return result;
      }
      setDialogFor(null);
      await onChanged();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Could not save this payment." };
    }
  }

  function requestDelete(payment: CustomerPayment) {
    setError(null);
    setDeleteReason("");
    setDeleteTarget(payment);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    // Money leaving the record needs a reason — the same discipline
    // every other financial delete in this codebase enforces, and
    // PaymentService.softDelete rejects an empty one regardless.
    if (!deleteReason.trim()) {
      setError("A reason is required.");
      return;
    }
    setDeleteBusy(true);
    setError(null);
    try {
      await paymentService.softDelete(deleteTarget.id, deleteReason.trim());
      await onChanged();
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this payment.");
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className={compact ? "" : "rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-4"}>
      <div className="mb-2 flex items-center justify-between gap-2">
        {!compact ? (
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.06em] text-[var(--doc-muted)]">
            <Wallet className="size-3.5 text-[var(--doc-muted)]" /> Payments
          </h3>
        ) : (
          <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--doc-muted)] tabular-nums">
            {payments.length} {payments.length === 1 ? "payment" : "payments"}
          </span>
        )}
        {canEdit && (
          <button
            type="button"
            onClick={() => setDialogFor("new")}
            className={PRIMARY_BTN_SM}
          >
            <Plus className="size-3" /> Record payment
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="mb-2 rounded-md border border-[var(--doc-danger)]/30 bg-[var(--doc-danger-tint)] px-3 py-2 text-xs text-[var(--doc-danger)]">
          {error}
        </div>
      )}

      {payments.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--doc-line)] bg-[var(--doc-tint)] px-3 py-4 text-center">
          <div className="text-sm font-medium text-[var(--doc-ink)]">No payments recorded yet</div>
          <div className="mt-0.5 text-xs text-[var(--doc-muted)]">Payments received against this invoice will appear here.</div>
        </div>
      ) : (
        <ul className="max-h-48 divide-y divide-[var(--doc-line)] overflow-y-auto">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm tabular-nums text-[var(--doc-ink)]">{displayDate(p.paymentDate)}</div>
                <div className="truncate text-xs text-[var(--doc-muted)]">
                  {formatPaymentMethod(p.method)}
                  {p.referenceNumber ? ` · ${p.referenceNumber}` : ""}
                </div>
                {p.notes && <div className="truncate text-xs text-[var(--doc-muted)]">{p.notes}</div>}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <span className="min-w-[72px] text-right text-sm font-semibold tabular-nums text-[var(--doc-ink)]">{money(p.amount)}</span>
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => setDialogFor(p)}
                      aria-label="Edit payment"
                      className="inline-flex h-11 w-9 items-center justify-center rounded-md lg:size-7 text-[var(--doc-muted)] transition-colors hover:bg-[var(--doc-tint)] hover:text-[var(--doc-ink)]"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDelete(p)}
                      aria-label="Delete payment"
                      className="inline-flex h-11 w-9 items-center justify-center rounded-md lg:size-7 text-[var(--doc-muted)] transition-colors hover:bg-[var(--doc-danger-tint)] hover:text-[var(--doc-danger)]"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialogFor && (
        <PaymentDialog
          invoiceTotal={invoiceTotal}
          totalPaid={totalPaid}
          payment={dialogFor === "new" ? null : dialogFor}
          onClose={() => setDialogFor(null)}
          onSubmit={handleSubmit}
        />
      )}

      <Modal open={!!deleteTarget} onClose={() => { if (!deleteBusy) setDeleteTarget(null); }} title="Delete this payment?">
        {deleteTarget && (
          <div className="space-y-3 text-sm">
            <p className="text-[var(--doc-ink)]">
              Delete this <span className="tabular-nums">{money(deleteTarget.amount)}</span> payment? This can be restored later.
            </p>
            <label className="block text-xs font-medium text-[var(--doc-muted)]">
              Reason (required)
              <textarea
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                rows={2}
                autoFocus
                className={`${FIELD} mt-1 py-2`}
                placeholder="e.g. recorded in error…"
              />
            </label>
            {error && <div role="alert" className="rounded-md border border-[var(--doc-danger)]/30 bg-[var(--doc-danger-tint)] px-3 py-2 text-xs text-[var(--doc-danger)]">{error}</div>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleteBusy}
                className="h-11 lg:h-[38px] rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-sm font-medium text-[var(--doc-ink)] hover:bg-[var(--doc-tint)] disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleteBusy || !deleteReason.trim()}
                className="h-11 lg:h-[38px] rounded-md border border-[var(--doc-danger)] bg-danger px-4 text-sm font-medium text-danger-foreground hover:bg-danger/90 disabled:opacity-40"
              >
                {deleteBusy ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
});
