import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";

const LINK_SECONDS = 60 * 60;

/** Signed links for all of a job's photos in one call, for someone on the
 * job. The page shows images straight from storage instead of one
 * /api/field-jobs/photo request (session + RPC + full download) per image.
 * Access is checked once with the caller's own session. */
export async function GET(request: NextRequest) {
  const estimateId = request.nextUrl.searchParams.get("estimateId") ?? "";
  if (!estimateId) return NextResponse.json({ error: "Missing job." }, { status: 400 });
  const supabase = await createServerSupabaseClient();
  const { data: photos, error } = await supabase.rpc("field_job_photos", { p_estimate_id: estimateId });
  if (error || !Array.isArray(photos)) return NextResponse.json({ urls: {} });
  const paths = (photos as Array<{ storage_path: string }>).map((p) => p.storage_path);
  const admin = createServiceRoleClient();
  if (!admin || !paths.length) return NextResponse.json({ urls: {} });
  const { data: signed } = await admin.storage.from("estimate-photos").createSignedUrls(paths, LINK_SECONDS);
  const urls: Record<string, string> = {};
  for (const s of signed ?? []) if (s.path && s.signedUrl) urls[s.path] = s.signedUrl;
  return NextResponse.json({ urls }, { headers: { "Cache-Control": "private, no-store" } });
}
