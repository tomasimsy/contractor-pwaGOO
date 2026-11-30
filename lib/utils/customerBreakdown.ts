import { calculateRevisedTotal, calculateTax } from "@/lib/utils/calculations";

/**
 * The one breakdown every customer-facing output uses: the public estimate
 * page, the estimate PDF, the invoice PDF, the public invoice page, and the
 * text message. Keeping it in one place stops those outputs from disagreeing.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

export type BreakdownInput = {
  itemsSubtotal: number;
  markup?: number | null;
  discount?: number | null;
  /** Percent. Used when storedTax is not given. */
  taxRate?: number | null;
  /** Tax amount already stored on the record (invoices store the amount). */
  storedTax?: number | null;
  approvedChangeOrderTotal?: number | null;
  /** Deposit saved on the estimate. When absent or zero, the company percentage applies. */
  storedDeposit?: number | null;
  /** Company default deposit, in percent (for example 50). */
  depositPercentage: number;
};

export type Breakdown = {
  itemsSubtotal: number;
  markup: number;
  discount: number;
  tax: number;
  approvedChangeOrderTotal: number;
  total: number;
  deposit: number;
  balance: number;
};

/** The one deposit rule: a saved deposit wins, otherwise the company percentage of the total. */
export function depositFor(total: number, depositPercentage: number, storedDeposit?: number | null): number {
  return storedDeposit && storedDeposit > 0 ? round2(storedDeposit) : round2((total * depositPercentage) / 100);
}

export function computeBreakdown(input: BreakdownInput): Breakdown {
  const itemsSubtotal = round2(input.itemsSubtotal || 0);
  const markup = round2(input.markup || 0);
  const discount = round2(input.discount || 0);
  const approvedChangeOrderTotal = round2(input.approvedChangeOrderTotal || 0);
  const tax =
    input.storedTax != null ? round2(input.storedTax) : round2(calculateTax(itemsSubtotal, input.taxRate || 0));
  const total = round2(calculateRevisedTotal(itemsSubtotal, markup, discount, tax, approvedChangeOrderTotal));
  const deposit = depositFor(total, input.depositPercentage, input.storedDeposit);
  return {
    itemsSubtotal,
    markup,
    discount,
    tax,
    approvedChangeOrderTotal,
    total,
    deposit,
    balance: round2(total - deposit),
  };
}
