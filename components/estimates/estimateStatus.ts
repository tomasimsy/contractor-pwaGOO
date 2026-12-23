import type { EstimateStatus } from "@/lib/services";
import { displayDate } from "@/lib/formatDate";

/** A draft that's sat unsent this long is a lead going cold, not just
 * unfinished paperwork — flagged the same way an unpaid invoice is
 * (components/invoices/invoiceStatus.ts's isUnpaidInvoiceStatus), so
 * it's not silently forgotten. Estimates have no dedicated "sent at"
 * timestamp to anchor a draft's age on, so createdAt is the only
 * honest anchor: the moment it was created is also the moment it
 * started sitting in draft. Shared by the Estimates list (the badge)
 * and the Dashboard (the count) so they can never disagree. */
export const STALE_DRAFT_DAYS = 14;
export function isStaleDraft(status: EstimateStatus, createdAt: string): boolean {
  if (status !== "draft") return false;
  const ageMs = Date.now() - new Date(createdAt).getTime();
  return ageMs > STALE_DRAFT_DAYS * 24 * 60 * 60 * 1000;
}

export const STATUS_LABEL: Record<EstimateStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  approved: "Approved",
  rejected: "Rejected",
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

/** What the estimate needs from the office next, shown under its status. */
export const NEXT_STEP: Partial<Record<EstimateStatus, string>> = {
  draft: "Send to customer",
  sent: "Waiting on customer",
  viewed: "Waiting on customer",
  approved: "Convert to invoice",
};

const CLOSE_OUT_REASON_LABEL: Record<string, string> = {
  no_response: "no reply",
  manual: "closed by hand",
  paid: "paid",
};

/** "Closed Dec 3, 2026 · no reply" */
export function closedOutText(closedOutAt: string, reason: string | null | undefined): string {
  const why = reason ? CLOSE_OUT_REASON_LABEL[reason] : undefined;
  return `Closed ${displayDate(closedOutAt)}${why ? ` · ${why}` : ""}`;
}

/** "Roofing · 3 areas: Front slope, Ridge, Garage" */
export function typeAndAreas(estimateType: string | null | undefined, areas: string[] | undefined): string {
  if (estimateType !== "roofing") return "Standard";
  if (!areas?.length) return "Roofing";
  return `Roofing · ${areas.length} ${areas.length === 1 ? "area" : "areas"}: ${areas.join(", ")}`;
}
