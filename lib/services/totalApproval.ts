/**
 * Customer approval of a changed total on a signed estimate.
 *
 * Owner decision (Dec 14 2026): a signed estimate stays editable and keeps
 * its signature, but when its TOTAL changes after signing the customer must
 * approve the new total with one tap on their estimate link before the
 * change counts (before the invoice follows it).
 *
 * NO SCHEMA CHANGE. The state lives inside the existing `estimates.signature`
 * jsonb, next to the signature it qualifies:
 *
 *   signature.pendingTotal   { total, requestedAt }   waiting for the customer
 *   signature.approvedTotals [{ total, at }, ...]     each total they approved
 *
 * `get_customer_portal` already returns the whole signature object, so the
 * portal sees the pending total without a new RPC. The type/value/date keys
 * that every renderer reads are never touched.
 *
 * The total the customer last agreed to is the latest approvedTotals entry,
 * else the signed snapshot's total (estimates.signed_snapshot, PR 20), else
 * unknown. Unknown (snapshot column not there) means no approval step: the
 * estimate behaves as it did before this feature.
 */
import type { Estimate } from "./estimateService";

export interface PendingTotal {
  total: number;
  requestedAt: string;
}

export interface ApprovedTotal {
  total: number;
  at: string;
}

export type EstimateSignature = NonNullable<Estimate["signature"]>;

export function cents(n: number | null | undefined): number {
  return Math.round((n ?? 0) * 100);
}

export function pendingTotalOf(signature: Estimate["signature"] | null | undefined): PendingTotal | null {
  const p = signature?.pendingTotal;
  return p && typeof p.total === "number" ? p : null;
}

export function approvedTotalsOf(signature: Estimate["signature"] | null | undefined): ApprovedTotal[] {
  const list = signature?.approvedTotals;
  return Array.isArray(list) ? list.filter((a) => a && typeof a.total === "number") : [];
}

/** The total the customer last agreed to, or null when it can't be known. */
export function agreedTotal(estimate: Pick<Estimate, "signature" | "signedSnapshot">): number | null {
  if (!estimate.signature) return null;
  const approvals = approvedTotalsOf(estimate.signature);
  if (approvals.length > 0) return approvals[approvals.length - 1].total;
  return estimate.signedSnapshot ? estimate.signedSnapshot.total : null;
}

/** True when the estimate's current total is waiting for the customer. */
export function isTotalPendingApproval(estimate: Pick<Estimate, "signature" | "total">): boolean {
  const p = pendingTotalOf(estimate.signature);
  return !!p && cents(p.total) === cents(estimate.total);
}
