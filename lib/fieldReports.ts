/** Field report state (submit / send back / sent). No prices. */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ReportStatus = "scheduled" | "in_progress" | "submitted" | "needs_changes" | "sent";

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
  submitted: "Submitted",
  needs_changes: "Needs changes",
  sent: "Sent",
};

export interface ReportDates {
  submittedAt: string | null;
  returnedAt: string | null;
  returnNote: string | null;
  sentAt: string | null;
}

export interface FieldReportRow extends ReportDates {
  estimateId: string;
  estimateType: string | null;
  estimateNumber: string | null;
  title: string;
  clientName: string | null;
  address: string | null;
  ticketType: string | null;
  agents: string[];
  visitDate: string | null;
  defectCount: number;
  lastTap: string | null;
  completed: boolean;
  status: ReportStatus;
}

const t = (s: string | null) => (s ? new Date(s).getTime() : 0);

/** One status from the status taps plus the three report dates; latest action wins. */
export function reportStatus(d: ReportDates, lastTap: string | null): ReportStatus {
  const sub = t(d.submittedAt), ret = t(d.returnedAt), sent = t(d.sentAt);
  if (sent && sent >= sub && sent >= ret) return "sent";
  if (ret && ret >= sub) return "needs_changes";
  if (sub) return "submitted";
  if (lastTap) return "in_progress";
  return "scheduled";
}

export type ReportNeed = "not_submitted" | "needs_changes";

/** What the agent still owes the office on a job marked done. Null = nothing, or unknown. */
export function reportNeeded(d: ReportDates | null): ReportNeed | null {
  if (!d) return null;
  const s = reportStatus(d, null);
  return s === "needs_changes" ? s : s === "scheduled" ? "not_submitted" : null;
}

function dates(r: Record<string, unknown>): ReportDates {
  return {
    submittedAt: (r.submitted_at as string) ?? null,
    returnedAt: (r.returned_at as string) ?? null,
    returnNote: (r.return_note as string) ?? null,
    sentAt: (r.sent_at as string) ?? null,
  };
}

export function fieldReportsApi(supabase: SupabaseClient) {
  return {
    /** Office list. Null when the field_reports migration hasn't run. */
    async list(): Promise<FieldReportRow[] | null> {
      const { data, error } = await supabase.rpc("field_reports_list");
      if (error) return null;
      return ((data ?? []) as Array<Record<string, unknown>>).map((r) => {
        const d = dates(r);
        const lastTap = (r.last_tap as string) ?? null;
        return {
          ...d,
          estimateId: r.estimate_id as string,
          estimateType: (r.estimate_type as string) ?? null,
          estimateNumber: (r.estimate_number as string) ?? null,
          title: (r.title as string) ?? "Untitled",
          clientName: (r.client_name as string) ?? null,
          address: (r.address as string) ?? null,
          ticketType: (r.ticket_type as string) ?? null,
          agents: (r.agents as string[]) ?? [],
          visitDate: (r.visit_date as string) ?? null,
          defectCount: Number(r.defect_count ?? 0),
          lastTap,
          completed: !!r.completed,
          status: reportStatus(d, lastTap),
        };
      });
    },
    async sendBack(estimateId: string, note: string) {
      const { error } = await supabase.rpc("field_report_send_back", { p_estimate_id: estimateId, p_note: note });
      if (error) throw new Error(error.message);
    },
    async markSent(estimateId: string) {
      const { error } = await supabase.rpc("field_report_mark_sent", { p_estimate_id: estimateId });
      if (error) throw new Error(error.message);
    },
    /** Field agent side. Null before the migration runs. */
    async mine(estimateId: string): Promise<ReportDates | null> {
      const { data, error } = await supabase.rpc("field_job_report", { p_estimate_id: estimateId });
      if (error) return null;
      const r = ((data ?? []) as Array<Record<string, unknown>>)[0];
      return r ? dates(r) : { submittedAt: null, returnedAt: null, returnNote: null, sentAt: null };
    },
    /** Takes a removed defect off the estimate too. "left" = the office has to, "failed" = did not reach the server. */
    async defectRemoved(estimateId: string, defectId: string): Promise<"done" | "left" | "failed"> {
      const res = await fetch("/api/field-reports/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimateId, event: "defect_removed", defectId }),
        signal: AbortSignal.timeout(45_000),
      }).then((r) => (r.ok ? (r.json() as Promise<{ left?: boolean }>) : null)).catch(() => null);
      return !res ? "failed" : res.left ? "left" : "done";
    },
    /** One request submits, fills the estimate and alerts the office. Throws unless all of it reached the server. */
    async submit(estimateId: string, summary: string | null) {
      const res = await fetch("/api/field-reports/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimateId, event: "submitted", summary }),
        signal: AbortSignal.timeout(45_000),
      }).catch(() => null);
      if (!res?.ok) throw new Error("The report didn't go through. Check your signal, then tap Submit again.");
    },
  };
}
