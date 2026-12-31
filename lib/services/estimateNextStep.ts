import { calculateRemainingBalance } from "./financialCalculations";
import { isTotalPendingApproval } from "./totalApproval";
import { invoiceGap, liveInvoicesForEstimate } from "./ensureEstimateInvoice";
import { UNANSWERED_ESTIMATE_STATUSES, type Estimate } from "./estimateService";
import type { Invoice } from "./invoiceService";

export type NextStep = "confirm-complete" | "email" | "create-invoice" | "send-invoice" | "record-payment" | "mark-complete";

/** Live invoices that still have money owed on them, oldest first. */
export function owedInvoices(invoices: Invoice[], paidByInvoice: Record<string, number>, estimateId: string): { invoice: Invoice; owed: number }[] {
  return liveInvoicesForEstimate(invoices, estimateId)
    .map((invoice) => ({ invoice, owed: calculateRemainingBalance(invoice.total, paidByInvoice[invoice.id] ?? 0) }))
    .filter(({ owed }) => owed >= 0.005);
}

/** The one green button on the estimate page: what this job needs now, or
 * null when it needs nothing (or this person can't do it). */
export function estimateNextStep({
  estimate,
  invoices,
  paidByInvoice,
  canMarkComplete,
  fieldSaysDone,
  can,
}: {
  estimate: Pick<Estimate, "id" | "status" | "total" | "signature" | "closedOutAt">;
  invoices: Invoice[];
  paidByInvoice: Record<string, number>;
  /** Approved or invoiced, and not marked complete yet. */
  canMarkComplete: boolean;
  fieldSaysDone: boolean;
  can: { createInvoice: boolean; sendInvoice: boolean; recordPayment: boolean };
}): NextStep | null {
  if (estimate.closedOutAt) return null;
  if (canMarkComplete && fieldSaysDone) return "confirm-complete";
  // A changed total on a signed estimate waits for the customer, invoice or not.
  if (isTotalPendingApproval(estimate)) return "email";

  const gap = invoiceGap(estimate, invoices);
  if (gap === "ready") {
    if (!estimate.signature && UNANSWERED_ESTIMATE_STATUSES.includes(estimate.status)) return "email";
    return can.createInvoice ? "create-invoice" : null;
  }
  if (gap) return null;

  if (liveInvoicesForEstimate(invoices, estimate.id).some((i) => i.lifecycleStatus === "draft")) return can.sendInvoice ? "send-invoice" : null;
  if (owedInvoices(invoices, paidByInvoice, estimate.id).length > 0) return can.recordPayment ? "record-payment" : null;
  return canMarkComplete ? "mark-complete" : null;
}
