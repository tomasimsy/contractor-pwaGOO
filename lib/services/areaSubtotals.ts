/**
 * Per-area subtotal for a roofing estimate's customer output (portal,
 * emailed PDF, portal-downloaded PDF).
 *
 * An area's subtotal is the same two additive sources the estimate's
 * own subtotal sums (roofingScopeLines in supabase/estimateService.ts):
 * the area's estimated repair cost plus every one of its line items.
 * Summing every area's subtotal gives the roofing subtotal, so nothing
 * here changes how the estimate is totalled.
 */
export function roofAreaSubtotal(
  estimatedRepairCost: number | string | null | undefined,
  lineItems: Array<{ total?: number | string | null }>
): number {
  const repair = Number(estimatedRepairCost) || 0;
  return lineItems.reduce((sum, li) => sum + (Number(li.total) || 0), repair);
}

/** True when an area carries a non-zero amount. */
export function isPricedArea(subtotal: number): boolean {
  return Math.abs(subtotal) > 0.005;
}

/**
 * Area subtotals only help when the price is split across areas: with
 * one priced area its subtotal is just the estimate subtotal again.
 */
export function showsAreaSubtotals(subtotals: number[]): boolean {
  return subtotals.filter(isPricedArea).length > 1;
}
