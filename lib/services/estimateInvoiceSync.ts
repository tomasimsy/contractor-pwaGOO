/**
 * Keeps the invoice made at signing in step with a signed estimate that
 * staff edited afterwards (owner decision, Dec 14 2026: signed estimates
 * stay editable and keep their signature).
 *
 * Rules, the same ones changeOrderInvoiceSync already follows:
 * - Never creates an invoice. No active invoice for the estimate: nothing
 *   to do.
 * - Targets the estimate's OLDEST active invoice (the one signing made),
 *   the same choice changeOrderInvoiceSync makes, so both always edit the
 *   same document.
 * - Draft or sent: updated. Once any payment is recorded the invoice is
 *   fixed and left alone, and the difference is billed on a linked
 *   supplemental invoice (owner decision Dec 17 2026, R8:
 *   supplementalInvoice.ts).
 * - Approved change-order lines already on the invoice are kept verbatim;
 *   only the estimate's own scope, Markup/Discount line and tax change.
 * - Never touches payments. The balance re-derives from the new total.
 * - A $0 estimate is not pushed onto the invoice (signing refuses to make
 *   a $0 invoice for the same reason).
 */
import type { UUID } from "./types";
import type { EstimateService } from "./estimateService";
import type { Invoice, InvoiceLineItem, InvoiceService } from "./invoiceService";
import { changeOrderIdFromLine } from "./changeOrderInvoiceSync";
import { buildEstimateInvoiceLines, type EstimateInvoiceLine } from "./estimateInvoiceLines";
import { formatMoney } from "@/lib/format";
import type { PaymentService } from "./paymentService";
import { billEstimatePriceChange, loadLiveInvoiceSet, usesSupplementalBilling, type LiveInvoiceSet } from "./supplementalInvoice";

export interface EstimateInvoiceSyncDeps {
  estimateService: EstimateService;
  invoiceService: InvoiceService;
  /** Optional: lets the sync see payments on every invoice of the
   * estimate. Without it only the first invoice's payments are seen
   * (through replaceEstimateLines' has-payments refusal). */
  paymentService?: Pick<PaymentService, "getSummariesForInvoices">;
}

async function paidInvoiceIds(deps: EstimateInvoiceSyncDeps, invoices: Invoice[]): Promise<Set<UUID>> {
  if (!deps.paymentService || invoices.length === 0) return new Set();
  const summaries = await deps.paymentService.getSummariesForInvoices(invoices.map((inv) => ({ id: inv.id, total: inv.total })));
  return new Set(Object.entries(summaries).filter(([, v]) => v.totalPaid > 0).map(([id]) => id));
}

export interface EstimateInvoiceSyncResult {
  /** False only when something failed; "nothing to do" is a success. */
  ok: boolean;
  invoice?: Invoice;
  /** True when the invoice's lines or total were rewritten. */
  updated?: boolean;
  skipped?: "no-invoice" | "unchanged" | "has-payments" | "zero-total";
  /** Plain words for staff, or undefined when there is nothing to say. */
  message?: string;
}

export async function syncInvoiceWithEstimate(
  deps: EstimateInvoiceSyncDeps,
  estimateId: UUID
): Promise<EstimateInvoiceSyncResult> {
  const { estimateService, invoiceService } = deps;

  const estimate = await estimateService.getById(estimateId);
  if (!estimate) return { ok: false, message: "Estimate not found." };

  const invoices = await invoiceService.listForProject(estimate.projectId);
  const active = invoices
    .filter((inv) => inv.estimateId === estimateId && !inv.deletedAt && inv.lifecycleStatus !== "void" && inv.lifecycleStatus !== "cancelled")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (active.length === 0) return { ok: true, skipped: "no-invoice" };

  const invoice = await invoiceService.getById(active[0].id);
  if (!invoice) return { ok: true, skipped: "no-invoice" };

  if (!(estimate.total > 0)) {
    return {
      ok: true,
      invoice,
      skipped: "zero-total",
      message: `This estimate now totals $0, so invoice ${invoice.invoiceNumber} was left as it was.`,
    };
  }

  const scopeLines = await estimateService.getScopeLines(estimateId);
  const { scope, adjustment, tax } = buildEstimateInvoiceLines(estimate, scopeLines);
  const desiredBase = [...scope, ...(adjustment ? [adjustment] : [])].reduce((t, li) => t + li.quantity * li.unitPrice, 0);

  // Once paid (or once a price-change invoice exists), the first invoice
  // is fixed and differences go on a supplemental invoice (R8).
  const set: LiveInvoiceSet = await loadLiveInvoiceSet(
    invoiceService,
    async () => paidInvoiceIds(deps, active),
    estimate.projectId,
    estimateId
  );
  if (usesSupplementalBilling(set)) return supplemental(deps, set, estimate, desiredBase, tax, invoice);
  const changeOrderLines: EstimateInvoiceLine[] = invoice.lineItems
    .filter((li) => changeOrderIdFromLine(li) !== null)
    .map((li) => ({ category: li.category ?? null, name: li.name, description: li.description, quantity: li.quantity, unitPrice: li.unitPrice }));
  const nextLines: EstimateInvoiceLine[] = [...scope, ...changeOrderLines, ...(adjustment ? [adjustment] : [])];

  if (!linesDiffer(invoice.lineItems, nextLines) && cents(invoice.tax) === cents(tax)) {
    return { ok: true, invoice, skipped: "unchanged" };
  }

  const result = await invoiceService.replaceEstimateLines(invoice.id, nextLines, tax);
  if (!result.valid && result.issues?.[0]?.code === "has-payments") {
    set.paidIds.add(invoice.id);
    return supplemental(deps, set, estimate, desiredBase, tax, invoice);
  }
  if (!result.valid || !result.invoice) {
    return { ok: false, invoice, message: result.issues?.[0]?.message ?? `Invoice ${invoice.invoiceNumber} could not be updated.` };
  }

  const wasSent = invoice.lifecycleStatus !== "draft";
  return {
    ok: true,
    invoice: result.invoice,
    updated: true,
    message: wasSent
      ? `Invoice ${invoice.invoiceNumber} updated to ${formatMoney(result.invoice.total)}. It was already sent, so send it again.`
      : `Invoice ${invoice.invoiceNumber} updated to ${formatMoney(result.invoice.total)}.`,
  };
}

async function supplemental(
  deps: EstimateInvoiceSyncDeps,
  set: LiveInvoiceSet,
  estimate: { id: UUID; estimateNumber: string | null },
  desiredBase: number,
  desiredTax: number,
  first: Invoice
): Promise<EstimateInvoiceSyncResult> {
  try {
    const r = await billEstimatePriceChange(deps.invoiceService, set, estimate, desiredBase, desiredTax, formatMoney);
    if (!r.message) return { ok: true, invoice: first, skipped: "has-payments" };
    return { ok: true, invoice: r.invoice ?? first, updated: !!r.invoice, skipped: r.invoice ? undefined : "has-payments", message: r.message };
  } catch (err) {
    return { ok: false, invoice: first, message: `The price change could not be billed: ${err instanceof Error ? err.message : "unknown error"}` };
  }
}

function cents(n: number | null | undefined): number {
  return Math.round((n ?? 0) * 100);
}

/** Order-insensitive: the change-order sync puts its lines after the
 * Markup/Discount line, signing puts them before. Same lines in another
 * order is not a change worth rewriting (or re-sending) an invoice for. */
function linesDiffer(current: InvoiceLineItem[], next: EstimateInvoiceLine[]): boolean {
  if (current.length !== next.length) return true;
  const key = (li: Omit<InvoiceLineItem, "id" | "total">) =>
    [li.name, li.description ?? "", li.category ?? "", li.quantity, cents(li.unitPrice)].join("\u0000");
  const a = current.map(key).sort();
  const b = next.map(key).sort();
  return a.some((k, i) => k !== b[i]);
}
