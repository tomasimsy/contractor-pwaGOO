import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import { createServerAppServices } from "@/lib/services/server";
import { sendPushToUsers } from "@/lib/push/sendPush";
import { hasPermission, ROLES, type Role } from "@/lib/services/permissions";
import { fillEstimateFromReport, removeDeletedDefects, type FillResult } from "@/lib/fieldReports/fill";

/**
 * Submits a field report, and phone alerts for field reports.
 *
 * - "submitted": a field agent on the job taps Submit. This one request saves
 *   the cost summary note, marks the report submitted, fills the estimate and
 *   alerts every office login that can edit estimates (not field agents, crew,
 *   subs or sales agents). One request, so a lost signal can't leave the report
 *   submitted with the estimate empty: the agent sees an error and taps again.
 * - "defect_removed": the agent removed a defect. It comes off the estimate;
 *   if it is priced or signed it stays, and the office is alerted.
 * - "sent_back": the office sent the report back. The field agents on
 *   the job get "Report sent back" with the office note.
 *
 * Alerts carry only the job name, who, and the note. Never prices.
 *
 * Only a draft estimate is filled (lib/fieldReports/fill.ts). The alert says
 * what happened to it.
 */
type Event = "submitted" | "sent_back" | "defect_removed";

/** Every login that can edit estimates. */
async function officeLogins(admin: SupabaseClient, companyId: string): Promise<string[]> {
  const { data: people } = await admin.from("profiles").select("id, role").eq("company_id", companyId).is("disabled_at", null);
  return (people ?? [])
    .filter((p: { role: string }) => (ROLES as string[]).includes(p.role) && hasPermission(p.role as Role, "estimate", "update"))
    .map((p: { id: string }) => p.id);
}

/** Removed defects the estimate still shows, because they are priced or it is signed. */
const leftText = (titles: string[]) => (titles.length ? `Still on the estimate: ${titles.join(", ")}` : "");

/** What the office alert says about the estimate. */
function fillText(fill: FillResult | null): string {
  if (!fill) return "Estimate NOT filled, add it by hand";
  if (fill.filled) return "Estimate filled, please check it";
  return fill.reason === "not_draft" ? "Estimate already sent, not changed" : "";
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { estimateId?: string; event?: string; note?: string; summary?: string; defectId?: string };
    const estimateId = typeof body.estimateId === "string" ? body.estimateId : "";
    const event = body.event as Event;
    if (!estimateId || (event !== "submitted" && event !== "sent_back" && event !== "defect_removed")) {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 140) : "";

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Field agents cannot read estimates or other profiles under RLS, so
    // lookups run with the service role after the caller is checked here.
    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ error: "Server setup is incomplete" }, { status: 503 });

    const { data: me } = await admin.from("profiles").select("company_id, role, full_name").eq("id", user.id).is("disabled_at", null).maybeSingle();
    const myRole = me?.role as Role | undefined;
    if (!me?.company_id || !myRole || !(ROLES as string[]).includes(myRole)) {
      return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    }

    const [{ data: estimate }, { data: team }] = await Promise.all([
      admin.from("estimates").select("id, title, company_id").eq("id", estimateId).maybeSingle(),
      admin.from("estimate_team_members").select("user_id").eq("estimate_id", estimateId).is("deleted_at", null),
    ]);
    if (!estimate || estimate.company_id !== me.company_id) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const teamIds = (team ?? []).map((t: { user_id: string }) => t.user_id);

    let targets: string[] = [];
    let payload: { title: string; body: string; url: string };
    const job = estimate.title || "a job";

    if (event === "submitted") {
      if (!teamIds.includes(user.id)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
      // The note first: the report must not read as submitted while something is missing.
      let oldSummaries: string[] = [];
      if (typeof body.summary === "string" && body.summary.trim()) {
        // Summaries from earlier submits, replaced below. One the office edited (updated_at set) stays.
        const { data: old } = await admin
          .from("estimate_notes")
          .select("id")
          .eq("estimate_id", estimateId)
          .in("created_by", teamIds)
          .like("body", "Report summary\n%Total: $%")
          .is("updated_at", null)
          .is("deleted_at", null);
        oldSummaries = (old ?? []).map((n: { id: string }) => n.id);
        const { error } = await supabase.rpc("field_job_add_note", { p_estimate_id: estimateId, p_body: body.summary });
        if (error) throw new Error(error.message);
      }
      const { error: subErr } = await supabase.rpc("field_job_submit_report", { p_estimate_id: estimateId });
      if (subErr) throw new Error(subErr.message);
      // Only now that the new one is in. A leftover copy is harmless, so a failure here doesn't fail the submit.
      if (oldSummaries.length) {
        const { error: oldErr } = await admin.from("estimate_notes").update({ deleted_at: new Date().toISOString(), deleted_by: user.id }).in("id", oldSummaries);
        if (oldErr) console.error("old report summary not removed", oldErr);
      }
      const gone = await removeDeletedDefects(admin, estimateId, me.company_id).catch((e) => { console.error("removed defects not taken off", e); return null; });
      const fill = await fillEstimateFromReport(admin, estimateId, me.company_id).catch((e) => { console.error("field report fill failed", e); return null; });
      targets = await officeLogins(admin, me.company_id);
      payload = {
        title: "Field report submitted",
        body: [job, me.full_name ? `by ${me.full_name}` : "", fillText(fill), leftText(gone?.left.map((d) => d.title) ?? [])].filter(Boolean).join(" · "),
        url: `/estimates/${estimateId}/field-report`,
      };
    } else if (event === "defect_removed") {
      if (!teamIds.includes(user.id)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
      const { left } = await removeDeletedDefects(admin, estimateId, me.company_id);
      const still = left.find((d) => d.id === body.defectId);
      if (!still) return NextResponse.json({ sent: 0, left: false });
      targets = await officeLogins(admin, me.company_id);
      payload = { title: "Defect removed in the field", body: [job, leftText([still.title])].join(" · "), url: `/estimates/${estimateId}` };
    } else {
      if (!hasPermission(myRole, "estimate", "update")) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
      targets = teamIds;
      payload = {
        title: "Report sent back",
        body: [job, note].filter(Boolean).join(" · "),
        url: `/today/${estimateId}`,
      };
    }

    targets = targets.filter((id) => id !== user.id);
    if (targets.length === 0) return NextResponse.json({ sent: 0, left: event === "defect_removed" });
    const { pushSubscriptionService } = createServerAppServices(admin, async () => user.id);
    const sent = await sendPushToUsers(pushSubscriptionService, me.company_id, targets, payload);
    return NextResponse.json({ sent, left: event === "defect_removed" });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Notify failed" }, { status: 500 });
  }
}
