/**
 * What happens after an estimate is saved, and when the customer
 * approves a changed total. See totalApproval.ts for where the state lives.
 *
 *   Saved, not signed yet:
 *     an invoice made before signing follows the edit. None is created.
 *   Saved, total unchanged from what the customer agreed:
 *     any old pending request is dropped, and the invoice follows the edit
 *     right away (estimateInvoiceSync).
 *   Saved, total changed:
 *     the new total is marked pending; the invoice is NOT touched until the
 *     customer approves it on their estimate link.
 *   Customer approves (portal, one tap):
 *     the pending total is recorded as approved, then the invoice follows.
 */
import type { UUID } from "./types";
import type { EstimateService } from "./estimateService";
import type { InvoiceService } from "./invoiceService";
import type { PaymentService } from "./paymentService";
import { syncInvoiceWithEstimate, type EstimateInvoiceSyncResult } from "./estimateInvoiceSync";
import { agreedTotal, approvedTotalsOf, cents, pendingTotalOf } from "./totalApproval";
import { formatMoney } from "@/lib/format";
import { ensureInvoiceForEstimate } from "./ensureEstimateInvoice";

export interface TotalApprovalDeps {
  estimateService: EstimateService;
  invoiceService: InvoiceService;
  /** Optional: lets the invoice sync see payments on every invoice. */
  paymentService?: Pick<PaymentService, "getSummariesForInvoices">;
}

export interface AfterSaveResult {
  ok: boolean;
  /** True when the new total now waits for the customer. */
  pendingApproval?: boolean;
  invoiceSync?: EstimateInvoiceSyncResult;
  /** Plain words for staff, or undefined when there is nothing to say. */
  message?: string;
}

export async function afterEstimateSave(deps: TotalApprovalDeps, estimateId: UUID): Promise<AfterSaveResult> {
  const { estimateService } = deps;
  const estimate = await estimateService.getById(estimateId);
  if (!estimate) return { ok: true };
  if (!estimate.signature) return afterSync(await syncInvoiceWithEstimate(deps, estimateId));

  const agreed = agreedTotal(estimate);
  const pending = pendingTotalOf(estimate.signature);

  if (agreed !== null && cents(agreed) !== cents(estimate.total)) {
    // Same pending amount already requested: keep its original date.
    if (!pending || cents(pending.total) !== cents(estimate.total)) {
      await estimateService.updateSignatureApproval(estimateId, {
        pendingTotal: { total: estimate.total, requestedAt: new Date().toISOString() },
      });
    }
    return {
      ok: true,
      pendingApproval: true,
      message:
        `New total ${formatMoney(estimate.total)} needs the customer's OK (they agreed to ${formatMoney(agreed)}). ` +
        `Send them the estimate link; they approve with one tap, and the invoice updates then.`,
    };
  }

  if (pending) await estimateService.updateSignatureApproval(estimateId, { pendingTotal: null });
  let invoiceSync = await syncInvoiceWithEstimate(deps, estimateId);
  // Signed, the agreed total stands, and still no invoice (signing could
  // not make one): make it now, the same way signing would.
  if (invoiceSync.ok && invoiceSync.skipped === "no-invoice") invoiceSync = await createMissingInvoice(deps, estimateId, invoiceSync);
  return afterSync(invoiceSync);
}

function afterSync(invoiceSync: EstimateInvoiceSyncResult): AfterSaveResult {
  return {
    ok: invoiceSync.ok,
    invoiceSync,
    message: invoiceSync.ok ? invoiceSync.message : `Estimate saved, but its invoice was not updated: ${invoiceSync.message ?? "unknown error"}`,
  };
}

export interface ApproveTotalResult {
  ok: boolean;
  message?: string;
  invoiceSync?: EstimateInvoiceSyncResult;
}

/**
 * The customer approves the pending total. `expectedTotal` is the amount
 * they were shown; if staff changed it again since, nothing is approved and
 * the page reloads with the current figure.
 */
export async function approvePendingTotal(
  deps: TotalApprovalDeps,
  estimateId: UUID,
  expectedTotal: number
): Promise<ApproveTotalResult> {
  const { estimateService } = deps;
  const estimate = await estimateService.getById(estimateId);
  if (!estimate || !estimate.signature) return { ok: false, message: "There is nothing to approve on this estimate." };

  const pending = pendingTotalOf(estimate.signature);
  if (!pending || cents(pending.total) !== cents(estimate.total)) {
    return { ok: false, message: "There is no new total waiting for approval." };
  }
  if (cents(expectedTotal) !== cents(estimate.total)) {
    return { ok: false, message: "The total changed since this page was opened. Please review the new total." };
  }

  await estimateService.updateSignatureApproval(estimateId, {
    pendingTotal: null,
    approvedTotals: [...approvedTotalsOf(estimate.signature), { total: estimate.total, at: new Date().toISOString() }],
  });
  let invoiceSync = await syncInvoiceWithEstimate(deps, estimateId);
  // Signed with no price, price approved now (owner decision Dec 17,
  // R6): there was no invoice to follow, so create it. A draft, so the
  // office confirms and sends it with one click; the caller notifies them.
  if (invoiceSync.ok && invoiceSync.skipped === "no-invoice") invoiceSync = await createMissingInvoice(deps, estimateId, invoiceSync);
  return { ok: true, invoiceSync };
}

async function createMissingInvoice(
  deps: TotalApprovalDeps,
  estimateId: UUID,
  fallback: EstimateInvoiceSyncResult
): Promise<EstimateInvoiceSyncResult> {
  try {
    const ensured = await ensureInvoiceForEstimate(deps, estimateId);
    if (ensured.status !== "created") return fallback;
    return {
      ok: true,
      invoice: ensured.invoice,
      updated: true,
      message: `Invoice ${ensured.invoice.invoiceNumber} for ${formatMoney(ensured.invoice.total)} was created as a draft. Open it to send.`,
    };
  } catch (err) {
    return { ok: false, message: `The invoice could not be created: ${err instanceof Error ? err.message : "unknown error"}` };
  }
}
