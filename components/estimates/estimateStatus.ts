import type { EstimateStatus } from "@/lib/services";
import { UNANSWERED_ESTIMATE_STATUSES, isQuietEstimate, type Estimate, type EstimateFacts } from "@/lib/services/estimateService";
import { displayDate } from "@/lib/formatDate";

type Shown = Pick<Estimate, "status"> & EstimateFacts;

/** Invoiced before Dec 23 2026 without a signature: creating the invoice did not
 * approve the estimate yet, so its status is still open. */
export function isUnsignedInvoiced(e: Shown): boolean {
  return e.invoiced && UNANSWERED_ESTIMATE_STATUSES.includes(e.status);
}

/** The status to show, which is also the filter it is under. Emailing did not
 * mark an estimate sent until Dec 23 2026, so an older one can still be a
 * "draft" the customer already has. */
export function shownStatus(e: Shown): EstimateStatus {
  if (isUnsignedInvoiced(e)) return "converted_to_invoice";
  return e.status === "draft" && e.emailed ? "sent" : e.status;
}

/** The same words as the Estimates list's filters. */
export const STATUS_LABEL: Record<EstimateStatus, string> = {
  draft: "To send",
  sent: "Waiting",
  viewed: "Waiting",
  approved: "Approved",
  rejected: "Declined",
  converted_to_invoice: "Invoiced",
};

/** The status word's colour: it carries the meaning, no pill (same as the invoice list). */
export const STATUS_TEXT: Record<EstimateStatus, string> = {
  draft: "text-muted-foreground",
  sent: "text-warning",
  viewed: "text-warning",
  approved: "text-success",
  rejected: "text-danger",
  converted_to_invoice: "text-success",
};

/** What the estimate needs next. */
const NEXT_STEP: Partial<Record<EstimateStatus, string>> = {
  sent: "For signature",
  viewed: "For signature",
  approved: "Convert to invoice",
};

const CLOSE_OUT_REASON_LABEL: Record<string, string> = {
  no_response: "no reply",
  manual: "by hand",
  paid: "paid",
};

/** "Closed Dec 3, 2026 · no reply" */
function closedOutText(closedOutAt: string, reason: string | null | undefined): string {
  const why = reason ? CLOSE_OUT_REASON_LABEL[reason] : undefined;
  return `Closed ${displayDate(closedOutAt)}${why ? ` · ${why}` : ""}`;
}

/** Why an estimate is under Inactive, or null when it is not. */
export function inactiveText(e: Pick<Estimate, "status" | "updatedAt" | "closedOutAt" | "closedOutReason"> & Pick<EstimateFacts, "invoiced">): string | null {
  if (e.closedOutAt) return closedOutText(e.closedOutAt, e.closedOutReason);
  return isQuietEstimate(e) ? `Quiet since ${displayDate(e.updatedAt)}` : null;
}

/** The line under the status: why it is inactive, or what it waits on. */
export function statusNote(e: Shown & Parameters<typeof inactiveText>[0]): string | undefined {
  return inactiveText(e) ?? (isUnsignedInvoiced(e) ? "Not signed" : NEXT_STEP[shownStatus(e)]);
}

/** "Roofing · 3 areas: Front slope, Ridge, Garage" */
export function typeAndAreas(estimateType: string | null | undefined, areas: string[] | undefined): string {
  if (estimateType !== "roofing") return "Standard";
  if (!areas?.length) return "Roofing";
  return `Roofing · ${areas.length} ${areas.length === 1 ? "area" : "areas"}: ${areas.join(", ")}`;
}
