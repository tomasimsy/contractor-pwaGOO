/**
 * THE one "make sure this estimate has its invoice" rule (master spec
 * R6/R7), used by signing, by the customer approving a price on a
 * signed estimate, and by the manual "convert to invoice" button.
 *
 *   - An invoice that is void, cancelled or deleted does not count: a
 *     job whose only invoice was voided gets a new one.
 *   - Never a second live invoice for the same estimate.
 *   - Never a $0 invoice.
 *   - A new invoice is a DRAFT (issued today, due in 30 days): the
 *     office reviews it and sends it with one click.
 *   - The estimate moves approved → converted_to_invoice. One that is not
 *     approved yet keeps its status, so the customer can still sign it
 *     (owner decision Dec 23 2026: staff can invoice before approval).
 *
 * Owner decision Dec 17 2026 (question 5): when the customer approves a
 * price on an estimate they signed with no price, the invoice is
 * created automatically and the office is notified.
 */
import { businessDateString } from "@/lib/businessDate";
import type { UUID } from "./types";
import type { EstimateService } from "./estimateService";
import type { Estimate } from "./estimateService";
import type { Invoice, InvoiceService } from "./invoiceService";
import { isTotalPendingApproval } from "./totalApproval";

export const AUTO_INVOICE_DUE_DAYS = 30;

export interface EnsureInvoiceDeps {
  estimateService: Pick<EstimateService, "getById" | "changeStatus">;
  invoiceService: Pick<InvoiceService, "listForProject" | "createFromEstimate">;
}

export type EnsureInvoiceResult =
  | { status: "exists"; invoice: Invoice }
  | { status: "created"; invoice: Invoice }
  | { status: "zero-total" }
  | { status: "not-found" };

/** Live invoices for an estimate: not deleted, not void, not cancelled. Oldest first. */
export function liveInvoicesForEstimate(invoices: Invoice[], estimateId: UUID): Invoice[] {
  return invoices
    .filter((inv) => inv.estimateId === estimateId && !inv.deletedAt && inv.lifecycleStatus !== "void" && inv.lifecycleStatus !== "cancelled")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type InvoiceGap = "rejected" | "zero-total" | "pending-total" | "ready";

/**
 * Why an estimate has no live invoice, or null when it has one. "ready" means
 * one can be created now, signed or not. A changed total on a signed estimate
 * waits for the customer; their approval creates the invoice
 * (totalApprovalWorkflow.ts).
 */
export function invoiceGap(estimate: Pick<Estimate, "id" | "status" | "total" | "signature">, invoices: Invoice[]): InvoiceGap | null {
  if (liveInvoicesForEstimate(invoices, estimate.id).length > 0) return null;
  if (estimate.status === "rejected") return "rejected";
  if (!(estimate.total > 0)) return "zero-total";
  return isTotalPendingApproval(estimate) ? "pending-total" : "ready";
}

export async function ensureInvoiceForEstimate(deps: EnsureInvoiceDeps, estimateId: UUID): Promise<EnsureInvoiceResult> {
  const estimate = await deps.estimateService.getById(estimateId);
  if (!estimate) return { status: "not-found" };

  const live = liveInvoicesForEstimate(await deps.invoiceService.listForProject(estimate.projectId), estimateId);
  if (live.length > 0) return { status: "exists", invoice: live[0] };
  if (!(estimate.total > 0)) return { status: "zero-total" };

  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + AUTO_INVOICE_DUE_DAYS);
  const invoice = await deps.invoiceService.createFromEstimate(estimateId, {
    issueDate: businessDateString(today),
    dueDate: businessDateString(due),
  });

  if (estimate.status === "approved") {
    try {
      await deps.estimateService.changeStatus(estimateId, "converted_to_invoice");
    } catch {
      // The invoice exists; only the status label failed. Not fatal.
    }
  }
  return { status: "created", invoice };
}
