import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import { createServerAppServices } from "@/lib/services/server";
import { sendPushToUsers } from "@/lib/push/sendPush";
import { hasPermission, ROLES, type Role } from "@/lib/services/permissions";
import { fillEstimateFromReport } from "@/lib/fieldReports/fill";

/**
 * Phone alerts for field reports. Best effort: never fails the action.
 *
 * - "submitted": a field agent on the job submitted the report. Every
 *   office login that can edit estimates (not field agents, crew, subs
 *   or sales agents) gets "Field report submitted".
 * - "sent_back": the office sent the report back. The field agents on
 *   the job get "Report sent back" with the office note.
 *
 * Alerts carry only the job name, who, and the note. Never prices.
 *
 * "submitted" also fills a draft estimate from the report
 * (lib/fieldReports/fill.ts) before the office is alerted.
 */
type Event = "submitted" | "sent_back";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { estimateId?: string; event?: string; note?: string };
    const estimateId = typeof body.estimateId === "string" ? body.estimateId : "";
    const event = body.event as Event;
    if (!estimateId || (event !== "submitted" && event !== "sent_back")) {
      return NextResponse.json({ error: "Bad request" }, { status: 400 });
    }
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 140) : "";

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Field agents cannot read estimates or other profiles under RLS, so
    // lookups run with the service role after the caller is checked here.
    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ sent: 0 });

    const { data: me } = await admin.from("profiles").select("company_id, role, full_name").eq("id", user.id).single();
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
    let filled = false;
    let payload: { title: string; body: string; url: string };
    const job = estimate.title || "a job";

    if (event === "submitted") {
      if (!teamIds.includes(user.id)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
      // Only a submitted report fills the estimate.
      const { data: report } = await admin.from("field_reports").select("submitted_at").eq("estimate_id", estimateId).maybeSingle();
      const fill = report?.submitted_at
        ? await fillEstimateFromReport(admin, estimateId, me.company_id).catch((e) => { console.error("field report fill failed", e); return null; })
        : null;
      filled = !!fill?.filled;
      const { data: people } = await admin.from("profiles").select("id, role").eq("company_id", me.company_id);
      targets = (people ?? [])
        .filter((p: { role: string }) => (ROLES as string[]).includes(p.role) && hasPermission(p.role as Role, "estimate", "update"))
        .map((p: { id: string }) => p.id);
      payload = {
        title: "Field report submitted",
        body: [job, me.full_name ? `by ${me.full_name}` : "", filled ? "Estimate filled, please check it" : ""].filter(Boolean).join(" · "),
        url: `/estimates/${estimateId}/field-report`,
      };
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
    if (targets.length === 0) return NextResponse.json({ sent: 0 });
    const { pushSubscriptionService } = createServerAppServices(admin, async () => user.id);
    const sent = await sendPushToUsers(pushSubscriptionService, me.company_id, targets, payload);
    return NextResponse.json({ sent });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Notify failed" }, { status: 500 });
  }
}
