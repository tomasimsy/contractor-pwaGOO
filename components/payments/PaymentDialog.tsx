"use client";
import { PRIMARY_BTN } from "@/components/estimates/cardTheme";
import { businessDateString } from "@/lib/businessDate";

/**
 * Record / edit a customer payment.
 *
 * Display + input collection ONLY. Every figure it shows (remaining
 * balance, what's left after this payment) comes from the shared
 * financialCalculations functions; this component never sums payments
 * itself. The write goes through PaymentService.record/update, which
 * already runs ValidationService.validatePaymentAmount — this dialog
 * surfaces that result rather than re-implementing the rule.
 *
 * MODULARITY: an online payment (Stripe/ACH) lands through the same
 * PaymentService.record() with a gateway id in `referenceNumber`, so
 * adding one means adding a method to PAYMENT_METHODS and a callback —
 * not touching this form or any calculation.
 */
import { useState } from "react";
import { X } from "lucide-react";
import { PAYMENT_METHODS } from "./paymentMethods";
import { calculateRemainingBalance } from "@/lib/services/financialCalculations";
import type { CustomerPayment } from "@/lib/services/paymentService";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const FIELD =
  "h-[38px] w-full rounded-md border border-zinc-300 bg-white px-3 text-sm text-zinc-950 placeholder:text-zinc-400 outline-none transition-colors focus:border-zinc-900 focus:ring-[3px] focus:ring-zinc-900/15";
const LABEL = "block text-xs font-medium text-zinc-600";

export function PaymentDialog({
  invoiceTotal,
  totalPaid,
  payment,
  onClose,
  onSubmit,
}: {
  invoiceTotal: number;
  totalPaid: number;
  /** Present when editing an existing payment. */
  payment?: CustomerPayment | null;
  onClose: () => void;
  onSubmit: (input: {
    amount: number;
    method: string;
    paymentDate: string;
    referenceNumber?: string;
    notes?: string;
    allowOverpayment: boolean;
  }) => Promise<{ ok: boolean; message?: string }>;
}) {
  const isEdit = !!payment;

  // When editing, this payment's own amount must be excluded from
  // "already paid" — otherwise the remaining balance double-counts it
  // and a legitimate edit looks like an overpayment.
  const paidExcludingThis = isEdit ? totalPaid - payment.amount : totalPaid;
  const remainingBefore = calculateRemainingBalance(invoiceTotal, paidExcludingThis);

  const [amount, setAmount] = useState(payment ? String(payment.amount) : remainingBefore > 0 ? String(remainingBefore) : "");
  const [method, setMethod] = useState(payment?.method || "check");
  const [paymentDate, setPaymentDate] = useState(() => payment?.paymentDate ?? businessDateString());
  const [referenceNumber, setReferenceNumber] = useState(payment?.referenceNumber ?? "");
  const [notes, setNotes] = useState(payment?.notes ?? "");
  const [allowOverpayment, setAllowOverpayment] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedAmount = parseFloat(amount) || 0;
  const remainingAfter = calculateRemainingBalance(invoiceTotal, paidExcludingThis + parsedAmount);
  const isOverpayment = parsedAmount > remainingBefore;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const result = await onSubmit({
      amount: parsedAmount,
      method,
      paymentDate,
      referenceNumber: referenceNumber.trim() || undefined,
      notes: notes.trim() || undefined,
      allowOverpayment,
    });
    setSaving(false);
    if (!result.ok) setError(result.message ?? "Could not save this payment.");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/40 p-0 sm:items-center sm:p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-xl border border-zinc-200 bg-white p-5 shadow-[0_1px_2px_rgba(9,9,11,0.04),0_8px_24px_-12px_rgba(9,9,11,0.12)] sm:rounded-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-500">Payment</div>
            <h2 className="text-base font-semibold tracking-tight text-zinc-950">{isEdit ? "Edit payment" : "Record payment"}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

          <dl className="space-y-1 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm">
            <div className="flex items-center justify-between gap-3 text-zinc-600"><dt>Invoice total</dt><dd className="tabular-nums">{money(invoiceTotal)}</dd></div>
            <div className="flex items-center justify-between gap-3 text-zinc-600"><dt>Already paid</dt><dd className="tabular-nums">{money(paidExcludingThis)}</dd></div>
            <div className="flex items-center justify-between gap-3 border-t border-zinc-200 pt-1 font-semibold text-zinc-950"><dt>Balance due</dt><dd className="tabular-nums">{money(remainingBefore)}</dd></div>
          </dl>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className={LABEL}>Amount *</label>
              <input
                type="number" step="0.01" min="0" required autoFocus
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={`${FIELD} tabular-nums`}
              />
            </div>
            <div className="space-y-1">
              <label className={LABEL}>Date *</label>
              <input
                type="date" required value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className={`${FIELD} tabular-nums`}
              />
            </div>
          </div>
          {parsedAmount > 0 && (
            <p className="-mt-1 text-xs text-zinc-500">
              Balance after this payment: <span className="font-medium tabular-nums text-zinc-950">{money(remainingAfter)}</span>
            </p>
          )}

          {isOverpayment && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <p>
                This is <span className="tabular-nums">{money(parsedAmount - remainingBefore)}</span> more than the balance due. That may be intentional (a
                deposit ahead of extra work, or a rounded payment), so it isn&apos;t blocked — but it must be
                acknowledged.
              </p>
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={allowOverpayment} onChange={(e) => setAllowOverpayment(e.target.checked)} />
                <span>Record this overpayment anyway</span>
              </label>
            </div>
          )}

          <div className="space-y-1">
            <label className={LABEL}>Method</label>
            <select value={method} onChange={(e) => setMethod(e.target.value)} className={FIELD}>
              {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>

          <div className="space-y-1">
            <label className={LABEL}>Reference</label>
            <input
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="Check no., transaction id…"
              className={FIELD}
            />
          </div>

          <div className="space-y-1">
            <label className={LABEL}>Notes</label>
            <textarea
              value={notes} rows={2}
              onChange={(e) => setNotes(e.target.value)}
              className={`${FIELD} h-auto py-2`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-[38px] rounded-md border border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-950 transition-colors hover:bg-zinc-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || parsedAmount <= 0 || (isOverpayment && !allowOverpayment)}
              className={PRIMARY_BTN}
            >
              {saving ? "Saving…" : isEdit ? "Save changes" : "Record payment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
