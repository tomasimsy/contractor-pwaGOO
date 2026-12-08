/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are loosely shaped and rendered straight into HTML templates; typing every column here is a separate job. */
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Reads/writes `estimate_emails` (supabase/migrations/
 * 20260811160000_estimate_email_tracking.sql). Deliberately NOT a
 * full Layer 2 service — this has exactly three call sites (the send
 * path, the webhook, and one UI read), so the extra ceremony of a
 * ServicesProvider-wired service isn't earning its keep yet. Revisit
 * if a fourth caller shows up.
 */

export type EstimateEmailStatus = "sent" | "delivered" | "opened" | "clicked" | "bounced" | "complained" | "failed";

export interface EstimateEmailRecord {
  id: string;
  estimateId: string;
  resendEmailId: string;
  toAddress: string;
  subject: string;
  status: EstimateEmailStatus;
  sentAt: string;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  bouncedAt: string | null;
  complainedAt: string | null;
}

function rowToRecord(row: any): EstimateEmailRecord {
  return {
    id: row.id,
    estimateId: row.estimate_id,
    resendEmailId: row.resend_email_id,
    toAddress: row.to_address,
    subject: row.subject,
    status: row.status,
    sentAt: row.sent_at,
    deliveredAt: row.delivered_at,
    openedAt: row.opened_at,
    clickedAt: row.clicked_at,
    bouncedAt: row.bounced_at,
    complainedAt: row.complained_at,
  };
}

/** Called immediately after Resend accepts a send — under the STAFF
 * session's own cookie client, so RLS's insert policy (company_id
 * must match the caller's own company) applies normally. */
export async function recordEmailSent(
  supabase: SupabaseClient,
  input: { companyId: string; estimateId: string; resendEmailId: string; toAddress: string; subject: string; createdBy: string | null }
): Promise<void> {
  const { error } = await supabase.from("estimate_emails").insert({
    company_id: input.companyId,
    estimate_id: input.estimateId,
    resend_email_id: input.resendEmailId,
    to_address: input.toAddress,
    subject: input.subject,
    status: "sent",
    created_by: input.createdBy,
  });
  // Never block the user-facing "email sent" success on this — the
  // email genuinely was sent by this point; a tracking-row failure
  // should surface in logs, not turn a successful send into a
  // reported failure.
  if (error) console.error("Failed to record estimate_emails row (email itself was sent successfully):", error);
}

/** Read path for the UI — RLS-scoped to the caller's own company via
 * the normal select policy, no service-role involved. */
export async function listEmailsForEstimate(supabase: SupabaseClient, estimateId: string): Promise<EstimateEmailRecord[]> {
  const { data, error } = await supabase
    .from("estimate_emails")
    .select("*")
    .eq("estimate_id", estimateId)
    .order("sent_at", { ascending: false });
  if (error) {
    console.error("Failed to load estimate_emails:", error);
    return [];
  }
  return (data || []).map(rowToRecord);
}

/** Bulk read for a list page — one query for every estimate's emails
 * in the company, grouped down to each estimate's single best status
 * (see getBestEmailStatus). Selects only the two columns the list
 * indicator needs, not full rows, since this can cover every estimate
 * on the page at once. */
export async function getEmailStatusesForCompany(
  supabase: SupabaseClient,
  companyId: string
): Promise<Record<string, EstimateEmailStatus>> {
  return bestStatusByEstimate(
    supabase.from("estimate_emails").select("estimate_id, status").eq("company_id", companyId)
  );
}

/** Same as getEmailStatusesForCompany, but scoped to a specific set of
 * estimate ids — used by the estimates list page, which now only ever
 * has ONE PAGE of rows in memory at a time (server-side pagination),
 * so there is no reason to pull the company's entire email history
 * just to paint a handful of dots. Empty input short-circuits without
 * a request, since `.in("estimate_id", [])` would otherwise still be
 * a round trip for a query PostgREST answers with zero rows anyway. */
export async function getEmailStatusesForEstimates(
  supabase: SupabaseClient,
  estimateIds: string[]
): Promise<Record<string, EstimateEmailStatus>> {
  if (estimateIds.length === 0) return {};
  return bestStatusByEstimate(
    supabase.from("estimate_emails").select("estimate_id, status").in("estimate_id", estimateIds)
  );
}

async function bestStatusByEstimate(
  query: PromiseLike<{ data: { estimate_id: string; status: string }[] | null; error: unknown }>
): Promise<Record<string, EstimateEmailStatus>> {
  const { data, error } = await query;
  if (error) {
    console.error("Failed to load estimate_emails statuses:", error);
    return {};
  }
  const byEstimate: Record<string, EstimateEmailStatus[]> = {};
  for (const row of data || []) {
    (byEstimate[row.estimate_id] ??= []).push(row.status as EstimateEmailStatus);
  }
  const result: Record<string, EstimateEmailStatus> = {};
  for (const [estimateId, statuses] of Object.entries(byEstimate)) {
    result[estimateId] = statuses.reduce((best, s) => (STATUS_RANK[s] > STATUS_RANK[best] ? s : best), statuses[0]);
  }
  return result;
}

/** Status precedence — a webhook event only moves status FORWARD.
 * Guards against a late-arriving 'delivered' event overwriting an
 * already-recorded 'opened' (Resend does not guarantee event
 * ordering). 'clicked' ranks above 'opened' — clicking the proposal
 * link is a strictly more engaged signal than just opening the email.
 * 'bounced'/'complained'/'failed' are terminal and always win once
 * reached. */
export const STATUS_RANK: Record<EstimateEmailStatus, number> = {
  sent: 0,
  delivered: 1,
  opened: 2,
  clicked: 3,
  bounced: 4,
  complained: 4,
  failed: 4,
};

/** Shared color/label for the small dot indicators (estimate detail
 * header, estimates list cards) — one place so both surfaces agree on
 * what each status means. Tailwind background classes, not tokens,
 * since these are tiny presence dots rather than themed UI chrome. */
export const EMAIL_STATUS_DOT_COLOR: Record<EstimateEmailStatus, string> = {
  sent: "bg-slate-400",
  delivered: "bg-blue-500",
  opened: "bg-amber-500",
  clicked: "bg-emerald-500",
  bounced: "bg-red-500",
  complained: "bg-red-500",
  failed: "bg-red-500",
};

export const EMAIL_STATUS_DOT_LABEL: Record<EstimateEmailStatus, string> = {
  sent: "Sent",
  delivered: "Delivered",
  opened: "Opened",
  clicked: "Clicked",
  bounced: "Bounced",
  complained: "Marked as spam",
  failed: "Failed",
};

/** The single most-telling status across every email sent for an
 * estimate — "furthest along" per STATUS_RANK, not just the most
 * recently sent one, so one early bounce doesn't hide a later
 * successful open. Null when nothing has been sent yet. Used by the
 * small color-coded indicators on the estimate detail header and the
 * estimates list, which have room for one signal, not a full history. */
export function getBestEmailStatus(emails: EstimateEmailRecord[]): EstimateEmailStatus | null {
  if (emails.length === 0) return null;
  return emails.reduce<EstimateEmailStatus>(
    (best, e) => (STATUS_RANK[e.status] > STATUS_RANK[best] ? e.status : best),
    emails[0].status
  );
}

/** Called from the webhook route with a SERVICE-ROLE client (no user
 * session exists for an inbound webhook) — this bypasses RLS by
 * design; the webhook route's own Svix signature check is what stands
 * in for authorization here. Matches by resend_email_id, the one
 * identifier every Resend webhook event payload carries. */
export async function applyResendEvent(
  supabaseServiceRole: SupabaseClient,
  input: { resendEmailId: string; status: EstimateEmailStatus; occurredAt: string }
): Promise<void> {
  const { data: existing, error: fetchError } = await supabaseServiceRole
    .from("estimate_emails")
    .select("id, status")
    .eq("resend_email_id", input.resendEmailId)
    .maybeSingle();

  if (fetchError) {
    console.error("Failed to look up estimate_emails row for webhook event:", fetchError);
    return;
  }
  if (!existing) {
    // A webhook event for a send this table never recorded (e.g. sent
    // before this migration existed, or the insert failed silently
    // above) — nothing to update. Not an error condition.
    return;
  }
  if (STATUS_RANK[input.status as EstimateEmailStatus] < STATUS_RANK[existing.status as EstimateEmailStatus]) {
    return; // out-of-order event; existing status is already further along
  }

  const timestampColumn: Partial<Record<EstimateEmailStatus, string>> = {
    delivered: "delivered_at",
    opened: "opened_at",
    clicked: "clicked_at",
    bounced: "bounced_at",
    complained: "complained_at",
  };
  const patch: Record<string, unknown> = { status: input.status, last_event_at: input.occurredAt };
  const column = timestampColumn[input.status];
  if (column) patch[column] = input.occurredAt;

  const { error: updateError } = await supabaseServiceRole.from("estimate_emails").update(patch).eq("id", existing.id);
  if (updateError) console.error("Failed to update estimate_emails row from webhook event:", updateError);
}
