import type { SupabaseClient } from "@supabase/supabase-js";

export interface EstimateGlance {
  /** Subcontractors, sales agents, field agents and employees on the job. */
  people: number;
  notes: number;
  lastNoteAt: string | null;
}

type Counted = { count: number }[];

/** The crew and note counts beside the estimate, in one request: counts and
 * one date only. The panels load the people and notes when opened. */
export async function readEstimateGlance(supabase: SupabaseClient, estimateId: string): Promise<EstimateGlance | null> {
  const { data, error } = await supabase
    .from("estimates")
    .select(
      "subs:estimate_subcontractors(count), agents:estimate_agents(count), team:estimate_team_members(count), employees:estimate_employees(count), notes:estimate_notes(count), last_note:estimate_notes(created_at)"
    )
    .eq("id", estimateId)
    .is("subs.deleted_at", null)
    .is("agents.deleted_at", null)
    .is("team.deleted_at", null)
    .is("notes.deleted_at", null)
    .is("last_note.deleted_at", null)
    .order("created_at", { referencedTable: "last_note", ascending: false })
    .limit(1, { referencedTable: "last_note" })
    .maybeSingle();
  if (error || !data) return null;
  const row = data as unknown as Record<"subs" | "agents" | "team" | "employees" | "notes", Counted> & { last_note: { created_at: string }[] };
  const n = (c: Counted) => c[0]?.count ?? 0;
  return {
    people: n(row.subs) + n(row.agents) + n(row.team) + n(row.employees),
    notes: n(row.notes),
    lastNoteAt: row.last_note[0]?.created_at ?? null,
  };
}
