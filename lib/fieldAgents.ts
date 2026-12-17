import { supabase } from "@/lib/supabase/client";
import { fieldAgentOptions } from "@/lib/fieldSchedule";

/**
 * Logins that can go to a job (the estimate's Field agents tab and the
 * Calendar's "Assigned to"), field leads first. Admin-visible list from
 * list_company_members; returns [] when the caller can't read it.
 */
export async function loadFieldAgents(): Promise<Array<{ id: string; label: string }>> {
  const { data, error } = await supabase.rpc("list_company_members");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{ id: string; email: string | null; role: string | null; disabled_at: string | null; full_name?: string | null }>;
  return fieldAgentOptions(
    rows.map((r) => ({ id: r.id, label: r.full_name?.trim() || r.email || "Unnamed user", role: r.role, disabled: !!r.disabled_at }))
  );
}
