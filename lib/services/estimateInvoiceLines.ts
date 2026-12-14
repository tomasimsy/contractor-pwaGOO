/**
 * THE one rule for turning an estimate's scope into invoice lines.
 *
 * Used by InvoiceService.createFromEstimate (the invoice made at signing)
 * and by estimateInvoiceSync (keeping that invoice in step when a signed
 * estimate is edited later), so the two can never bill the same estimate
 * differently.
 *
 *   - every scope line (getScopeLines: standard items or roof areas)
 *   - one "Markup"/"Discount" line when markup and discount net to a
 *     non-zero amount (an invoice has no such fields)
 *   - the estimate's tax as the invoice's flat tax
 *
 * Approved change orders are NOT built here: they are billed as their own
 * marked lines (see changeOrderInvoiceSync).
 */
import type { Estimate, ScopeLine } from "./estimateService";
import type { InvoiceLineItem } from "./invoiceService";
import { calculateDocumentTotal } from "./financialCalculations";

export type EstimateInvoiceLine = Omit<InvoiceLineItem, "id" | "total"> & {
  /** Only the Markup/Discount adjustment line: a net discount is
   * legitimately negative, which the line-item validator otherwise refuses. */
  allowNegativeUnitPrice?: boolean;
};

/** Description that marks the Markup/Discount line carried from an estimate. */
export const ESTIMATE_ADJUSTMENT_DESCRIPTION = "Carried from the approved estimate";

/** True for the Markup/Discount line that buildEstimateInvoiceLines made.
 * Any later rewrite of the invoice (change-order sync, a draft edit) passes
 * it back without the allowNegativeUnitPrice flag, so a net discount has to
 * be recognised from the line itself, or the rewrite is refused. */
export function isEstimateAdjustmentLine(li: { name: string; description: string | null }): boolean {
  return (li.name === "Markup" || li.name === "Discount") && li.description === ESTIMATE_ADJUSTMENT_DESCRIPTION;
}

export function buildEstimateInvoiceLines(
  estimate: Pick<Estimate, "subtotal" | "markup" | "discount" | "taxRate">,
  scopeLines: ScopeLine[]
): { scope: EstimateInvoiceLine[]; adjustment: EstimateInvoiceLine | null; tax: number } {
  // calculateDocumentTotal, so a quoted $X always invoices as $X.
  const { taxedBase, tax } = calculateDocumentTotal(estimate.subtotal, estimate.markup, estimate.discount, estimate.taxRate);

  const scope: EstimateInvoiceLine[] = scopeLines.map((line) => ({
    category: line.category,
    name: line.name,
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
  }));

  const marginAdjustment = taxedBase - estimate.subtotal;
  const adjustment: EstimateInvoiceLine | null =
    Math.round(marginAdjustment * 100) !== 0
      ? {
          name: marginAdjustment > 0 ? "Markup" : "Discount",
          description: ESTIMATE_ADJUSTMENT_DESCRIPTION,
          quantity: 1,
          unitPrice: marginAdjustment,
          allowNegativeUnitPrice: true,
        }
      : null;

  return { scope, adjustment, tax };
}
