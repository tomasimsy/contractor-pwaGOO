import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServerAppServices } from "@/lib/services/server";
import { sendPushToUsers } from "@/lib/push/sendPush";
import { hasPermission, ROLES, type Role } from "@/lib/services/permissions";

/**
 * Phone alert to people just put on a job (field agents by login, crew
 * through their employee record's login). Called by the estimate form
 * after it saves who goes. Best effort: never fails the save.
 *
 * Only office users who can edit estimates may call it, and only people
 * actually on that estimate are notified.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { estimateId?: string; userIds?: string[]; employeeIds?: string[] };
    const estimateId = body.estimateId ?? "";
    const userIds = Array.isArray(body.userIds) ? body.userIds.filter((x) => typeof x === "string") : [];
    const employeeIds = Array.isArray(body.employeeIds) ? body.employeeIds.filter((x) => typeof x === "string") : [];
    if (!estimateId || (userIds.length === 0 && employeeIds.length === 0)) return NextResponse.json({ sent: 0 });

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { data: profile } = await supabase.from("profiles").select("company_id, role").eq("id", user.id).single();
    const role = profile?.role as Role | undefined;
    if (!profile?.company_id || !role || !(ROLES as string[]).includes(role) || !hasPermission(role, "estimate", "update")) {
      return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    }

    const [{ data: estimate }, { data: team }, { data: crew }] = await Promise.all([
      supabase.from("estimates").select("id, title, project_id, company_id").eq("id", estimateId).maybeSingle(),
      supabase.from("estimate_team_members").select("user_id").eq("estimate_id", estimateId).is("deleted_at", null),
      employeeIds.length
        ? supabase.from("estimate_employees").select("employee_id, employees!inner(profile_id)").eq("estimate_id", estimateId).in("employee_id", employeeIds)
        : Promise.resolve({ data: [] as unknown[] }),
    ]);
    if (!estimate || estimate.company_id !== profile.company_id) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const onTeam = new Set((team ?? []).map((t: { user_id: string }) => t.user_id));
    const targets = new Set(userIds.filter((id) => onTeam.has(id)));
    for (const row of (crew ?? []) as Array<{ employees: { profile_id: string | null } | Array<{ profile_id: string | null }> }>) {
      const emp = Array.isArray(row.employees) ? row.employees[0] : row.employees;
      if (emp?.profile_id) targets.add(emp.profile_id);
    }
    targets.delete(user.id);
    if (targets.size === 0) return NextResponse.json({ sent: 0 });

    let when = "";
    if (estimate.project_id) {
      const { data: project } = await supabase.from("projects").select("name, start_date").eq("id", estimate.project_id).maybeSingle();
      if (project?.start_date) {
        when = new Date(`${project.start_date}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
      }
    }
    const { pushSubscriptionService } = createServerAppServices(supabase, async () => user.id);
    const sent = await sendPushToUsers(pushSubscriptionService, profile.company_id, [...targets], {
      title: "You're on a new job",
      body: [estimate.title, when].filter(Boolean).join(" · ") || "Open Today to see it.",
      url: `/today/${estimateId}`,
    });
    return NextResponse.json({ sent });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Notify failed" }, { status: 500 });
  }
}
