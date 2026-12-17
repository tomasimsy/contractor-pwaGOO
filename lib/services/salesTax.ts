/**
 * Sales tax billed per invoice (master spec R4; owner decision Dec 17
 * 2026: NC sales tax is a liability, never income).
 *
 * An invoice's `tax` covers the estimate's own tax only. An approved
 * change order is folded into the invoice as a line whose price
 * already includes the change order's tax, so that tax is found by
 * matching the line's change-order marker. Shared by FinancialEngine
 * (Dashboard, Accounting, tax estimate) and the year-end CPA package so
 * both split payments the same way.
 */
import type { UUID } from "./types";
import type { Invoice, InvoiceLineItem } from "./invoiceService";
import type { ChangeOrder } from "./changeOrderService";
import { billedChangeOrderIds } from "./changeOrderInvoiceSync";

export async function salesTaxByInvoice(
  invoices: Invoice[],
  listChangeOrders: (projectIds: UUID[]) => Promise<ChangeOrder[]>,
  listLines: (invoiceIds: UUID[]) => Promise<InvoiceLineItem[][]>
): Promise<Map<UUID, number>> {
  const out = new Map<UUID, number>(invoices.map((inv) => [inv.id, Number(inv.tax) || 0] as const));
  const projectIds = Array.from(new Set(invoices.map((inv) => inv.projectId).filter(Boolean))) as UUID[];
  if (projectIds.length === 0) return out;
  const cos = await listChangeOrders(projectIds);
  const coTax = new Map(cos.filter((c) => c.status === "approved" && (Number(c.tax) || 0) > 0).map((c) => [c.id, Number(c.tax)] as const));
  if (coTax.size === 0) return out;
  const estimates = new Set(cos.filter((c) => coTax.has(c.id)).map((c) => c.estimateId));
  const candidates = invoices.filter((inv) => inv.estimateId && estimates.has(inv.estimateId));
  if (candidates.length === 0) return out;
  const lines = await listLines(candidates.map((inv) => inv.id));
  candidates.forEach((inv, i) => {
    for (const id of billedChangeOrderIds([lines[i] ?? []])) {
      const t = coTax.get(id);
      if (t) out.set(inv.id, Math.round(((out.get(inv.id) ?? 0) + t) * 100) / 100);
    }
  });
  return out;
}
