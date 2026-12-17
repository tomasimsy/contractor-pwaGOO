/**
 * Price changes after the customer has paid (owner decision Dec 17 2026,
 * master spec R8): the paid invoice is never edited. The difference is
 * billed on a linked SUPPLEMENTAL invoice for the same estimate:
 *
 *   - estimate price raised after a payment: one "Price change" line for
 *     the increase (before tax) plus the extra tax as the invoice's tax;
 *   - change order approved after a payment: its change-order line (same
 *     marker and price as on any invoice, so revenue and sales tax read
 *     it exactly like a line on the first invoice).
 *
 * An unpaid supplemental price-change invoice is updated rather than a
 * second one made. A price DROP after payment is never billed: staff are
 * told to refund or credit the customer.
 */
import { businessDateString } from "@/lib/businessDate";
import type { UUID } from "./types";
import type { Invoice, InvoiceLineItem, InvoiceService } from "./invoiceService";
import { changeOrderIdFromLine } from "./changeOrderInvoiceSync";
import { liveInvoicesForEstimate, AUTO_INVOICE_DUE_DAYS } from "./ensureEstimateInvoice";

export const PRICE_CHANGE_MARKER = "estimate-change:";

export function isPriceChangeLine(line: { description: string | null }): boolean {
  return (line.description ?? "").startsWith(PRICE_CHANGE_MARKER);
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function dates() {
  const today = new Date();
  const due = new Date(today);
  due.setDate(due.getDate() + AUTO_INVOICE_DUE_DAYS);
  return { issueDate: businessDateString(today), dueDate: businessDateString(due) };
}

type InvoiceWithLines = Invoice & { lineItems: InvoiceLineItem[] };

export interface LiveInvoiceSet {
  /** Live invoices of the estimate, oldest first, WITH line items. */
  invoices: InvoiceWithLines[];
  /** Ids of those that have any payment. */
  paidIds: Set<UUID>;
}

export async function loadLiveInvoiceSet(
  invoiceService: Pick<InvoiceService, "listForProject" | "getById">,
  hasPayments: (invoiceIds: UUID[]) => Promise<Set<UUID>>,
  projectId: UUID,
  estimateId: UUID
): Promise<LiveInvoiceSet> {
  const live = liveInvoicesForEstimate(await invoiceService.listForProject(projectId), estimateId);
  const full = (await Promise.all(live.map((inv) => invoiceService.getById(inv.id)))).filter((x): x is InvoiceWithLines => !!x);
  return { invoices: full, paidIds: await hasPayments(full.map((i) => i.id)) };
}

/** Does this estimate bill through supplemental invoices now? True once
 * any live invoice has a payment or a price-change invoice exists. */
export function usesSupplementalBilling(set: LiveInvoiceSet): boolean {
  return set.paidIds.size > 0 || set.invoices.some((inv) => inv.lineItems.some(isPriceChangeLine));
}

export interface SupplementalResult {
  invoice?: Invoice;
  created?: boolean;
  message?: string;
}

/** Bill an estimate price change made after payment. `desiredBase` and
 * `desiredTax` are what the estimate's own scope (plus markup/discount)
 * and tax add up to now. */
export async function billEstimatePriceChange(
  invoiceService: Pick<InvoiceService, "createSupplementalForEstimate" | "replaceEstimateLines">,
  set: LiveInvoiceSet,
  estimate: { id: UUID; estimateNumber: string | null },
  desiredBase: number,
  desiredTax: number,
  money: (n: number) => string
): Promise<SupplementalResult> {
  let billedBase = 0;
  let billedTax = 0;
  for (const inv of set.invoices) {
    billedBase += inv.lineItems.filter((li) => changeOrderIdFromLine(li) === null).reduce((s, li) => s + li.total, 0);
    billedTax += Number(inv.tax) || 0;
  }
  const diffBase = r2(desiredBase - billedBase);
  const diffTax = r2(desiredTax - billedTax);
  const diffTotal = r2(diffBase + diffTax);
  if (Math.abs(diffTotal) < 0.005 && Math.abs(diffBase) < 0.005) return {};

  const openSupplement = set.invoices.find(
    (inv) => !set.paidIds.has(inv.id) && inv.lineItems.length > 0 && inv.lineItems.every(isPriceChangeLine)
  );
  if (openSupplement) {
    const base = r2(openSupplement.lineItems.reduce((s, li) => s + li.total, 0) + diffBase);
    const tax = r2((Number(openSupplement.tax) || 0) + diffTax);
    if (base > 0) {
      const res = await invoiceService.replaceEstimateLines(openSupplement.id, [priceChangeLine(estimate, base)], Math.max(0, tax));
      if (res.valid && res.invoice) {
        return { invoice: res.invoice, message: `Price change billed on invoice ${res.invoice.invoiceNumber}, now ${money(res.invoice.total)}.` };
      }
    }
  }
  if (diffTotal < 0) {
    return { message: `The price went down by ${money(-diffTotal)} after the customer paid. Refund or credit the difference; the paid invoice was not changed.` };
  }
  const invoice = await invoiceService.createSupplementalForEstimate(estimate.id, {
    lineItems: [priceChangeLine(estimate, diffBase)],
    tax: Math.max(0, diffTax),
    ...dates(),
  });
  return {
    invoice,
    created: true,
    message: `The first invoice already has payments, so the ${money(diffTotal)} increase was billed on new draft invoice ${invoice.invoiceNumber}. Open it to send.`,
  };
}

function priceChangeLine(estimate: { id: UUID; estimateNumber: string | null }, amount: number): Omit<InvoiceLineItem, "id" | "total"> {
  return {
    name: `Price change${estimate.estimateNumber ? ` — estimate ${estimate.estimateNumber}` : ""}`,
    description: `${PRICE_CHANGE_MARKER}${estimate.id}`,
    quantity: 1,
    unitPrice: r2(amount),
  };
}

/** Bill change orders that no live invoice carries yet, on a new draft
 * supplemental invoice. */
export async function billChangeOrdersSeparately(
  invoiceService: Pick<InvoiceService, "createSupplementalForEstimate">,
  estimateId: UUID,
  lines: Array<Omit<InvoiceLineItem, "id" | "total">>
): Promise<Invoice | null> {
  if (lines.length === 0) return null;
  return invoiceService.createSupplementalForEstimate(estimateId, { lineItems: lines, tax: 0, ...dates() });
}
