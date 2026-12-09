import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createEditableCopyToken, EDITABLE_COPY_TTL_DAYS } from "@/lib/pdf/editableCopyLink";

/**
 * Staff-only: mints the shareable "editable PDF copy" link for one
 * estimate. The signed-in user must be able to read the estimate under
 * RLS (same company), otherwise 404. Returns a path; the caller puts its
 * own brand origin in front, same as the portal link.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: estimate } = await supabase.from("estimates").select("id").eq("id", id).is("deleted_at", null).maybeSingle();
    if (!estimate) return NextResponse.json({ error: "Estimate not found." }, { status: 404 });

    return NextResponse.json({
      path: `/estimate-copy/${createEditableCopyToken(estimate.id)}`,
      expiresInDays: EDITABLE_COPY_TTL_DAYS,
    });
  } catch (error) {
    console.error("Editable link error:", error);
    return NextResponse.json({ error: "Could not create the link." }, { status: 500 });
  }
}
