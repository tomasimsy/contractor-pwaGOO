/**
 * Nightly close-out: hides finished paperwork from the working lists.
 * Never deletes anything — see supabase/migrations/20261210090000_close_out.sql.
 *
 *   - Invoices paid in full are closed out ("paid").
 *   - Estimates sent and never answered are closed out ("no_response")
 *     CLOSE_OUT_GRACE_DAYS after the close-out notice was due (day 30 + 7
 *     by default). Only estimates sent after AUTOMATION_BACKFILL_CUTOFF
 *     qualify, the same floor every automated email uses, so older ones
 *     are left for staff to close by hand.
 *
 * Called from the daily-automations cron. Each item is best-effort: one
 * failure is counted and the rest still run.
 */
import type { EstimateService } from "./estimateService";
import type { InvoiceService } from "./invoiceService";
import { AUTOMATION_BACKFILL_CUTOFF, CLOSE_OUT_GRACE_DAYS, computeDueDate, type AutomationCandidate, type DelayUnit } from "./emailAutomationRegistry";

/** Pure — when an estimate sent at `sentAt` is closed out for no reply:
 * the notice's own due date plus the grace period. */
export function noResponseCloseOutDate(sentAt: string, noticeDelay: { value: number; unit: DelayUnit }): Date {
  const noticeDue = computeDueDate(sentAt, noticeDelay.value, noticeDelay.unit, "after");
  return new Date(noticeDue.getTime() + CLOSE_OUT_GRACE_DAYS * 24 * 60 * 60 * 1000);
}

export interface CloseOutDeps {
  estimateService: Pick<EstimateService, "getById" | "closeOut">;
  invoiceService: Pick<InvoiceService, "listForCompany" | "closeOut">;
}

export interface CloseOutResult {
  invoices: number;
  estimates: number;
  errors: number;
}

export async function runCloseOuts(
  deps: CloseOutDeps,
  companyId: string,
  sentEstimates: AutomationCandidate[],
  noticeDelay: { value: number; unit: DelayUnit },
  now: Date = new Date()
): Promise<CloseOutResult> {
  const result: CloseOutResult = { invoices: 0, estimates: 0, errors: 0 };

  const invoices = await deps.invoiceService.listForCompany({ companyId });
  for (const invoice of invoices) {
    if (invoice.status !== "paid" || invoice.closedOutAt) continue;
    try {
      await deps.invoiceService.closeOut(invoice.id, "paid");
      result.invoices++;
    } catch (err) {
      result.errors++;
      console.error(`Close-out: invoice ${invoice.id} failed:`, err);
    }
  }

  for (const candidate of sentEstimates) {
    if (candidate.anchorAt < AUTOMATION_BACKFILL_CUTOFF) continue;
    if (now < noResponseCloseOutDate(candidate.anchorAt, noticeDelay)) continue;
    try {
      const estimate = await deps.estimateService.getById(candidate.entityId);
      if (!estimate || estimate.closedOutAt || estimate.signature) continue;
      if (estimate.status !== "sent" && estimate.status !== "viewed") continue;
      await deps.estimateService.closeOut(estimate.id, "no_response");
      result.estimates++;
    } catch (err) {
      result.errors++;
      console.error(`Close-out: estimate ${candidate.entityId} failed:`, err);
    }
  }

  return result;
}
