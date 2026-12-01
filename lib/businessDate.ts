/**
 * Calendar-date helpers for business dates (issue, due, paid, approved).
 *
 * `toISOString().slice(0, 10)` returns the UTC date. For a New York user
 * at 9 PM on Nov 30, that produces "2026-12-01", so invoices, payments and
 * approvals were stamped with tomorrow's date. These helpers format the
 * date in the business timezone instead.
 *
 * Set NEXT_PUBLIC_BUSINESS_TIMEZONE to change the zone (IANA name).
 */
const BUSINESS_TIMEZONE =
  process.env.NEXT_PUBLIC_BUSINESS_TIMEZONE || "America/New_York";

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** YYYY-MM-DD for the given instant, as seen in the business timezone. */
export function businessDateString(date: Date = new Date()): string {
  return dayFormatter.format(date);
}

/** Business-timezone YYYY-MM-DD, `days` days from now (negative = past). */
export function businessDateOffset(days: number, from: Date = new Date()): string {
  return businessDateString(new Date(from.getTime() + days * 86400000));
}
