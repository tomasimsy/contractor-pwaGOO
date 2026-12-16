/**
 * Office-side reads of field status taps (field_job_status). Office roles
 * read the table directly; before the stage 2 migration runs the table
 * does not exist and these return nothing.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FieldStatus } from "@/lib/fieldJob";

export interface FieldStatusTap {
  estimateId: string;
  workDate: string;
  status: FieldStatus;
  createdAt: string;
  createdBy: string | null;
}

export async function latestTapsForEstimate(supabase: SupabaseClient, estimateId: string, limit = 5): Promise<FieldStatusTap[]> {
  const { data, error } = await supabase
    .from("field_job_status")
    .select("estimate_id, work_date, status, created_at, created_by")
    .eq("estimate_id", estimateId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []).map(toTap);
}

/** Latest status per estimate for one day. */
export async function statusesForDay(supabase: SupabaseClient, companyId: string, day: string): Promise<Map<string, FieldStatus>> {
  const { data, error } = await supabase
    .from("field_job_status")
    .select("estimate_id, work_date, status, created_at, created_by")
    .eq("company_id", companyId)
    .eq("work_date", day)
    .order("created_at", { ascending: true });
  if (error) return new Map();
  const out = new Map<string, FieldStatus>();
  for (const t of (data ?? []).map(toTap)) out.set(t.estimateId, t.status);
  return out;
}

function toTap(r: { estimate_id: string; work_date: string; status: string; created_at: string; created_by: string | null }): FieldStatusTap {
  return { estimateId: r.estimate_id, workDate: r.work_date, status: r.status as FieldStatus, createdAt: r.created_at, createdBy: r.created_by };
}
