/**
 * Which roof-area line items show on the customer PDF and the customer
 * portal. A row is blank when it has no name and a zero amount (the
 * quick-add buttons create such rows and the office may leave them empty).
 * Blank rows stay saved and keep their (zero) effect on totals; they are
 * only hidden from customer-facing output.
 */
export interface AreaLineItemDisplayFields {
  name?: string | null;
  total?: number | string | null;
}

export function isFilledAreaLineItem(item: AreaLineItemDisplayFields): boolean {
  const hasName = (item.name ?? "").trim() !== "";
  const hasAmount = Number(item.total ?? 0) !== 0;
  return hasName || hasAmount;
}
