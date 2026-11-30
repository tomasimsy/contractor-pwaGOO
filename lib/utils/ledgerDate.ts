/**
 * Parses a date from the ledger into a Date for range comparisons.
 *
 * Date-only columns (`payment_date`, `expense_date` are SQL `date`) come
 * back as "YYYY-MM-DD". `new Date("2026-11-01")` treats that as UTC
 * midnight, which is Oct 31 in US time zones, so a November payment
 * fell into October. Date-only strings are read as local midnight here.
 * Timestamps (created_at) are parsed as-is.
 */
export function parseLedgerDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Formats a ledger date for display without the UTC day shift. */
export function formatLedgerDate(value: string | null | undefined, options?: Intl.DateTimeFormatOptions): string {
  const d = parseLedgerDate(value);
  return d ? d.toLocaleDateString(undefined, options) : "";
}
