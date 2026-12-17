import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif" };

/** A job photo for someone on the job (field lead or crew). Access is
 * checked with the caller's own session; the path must be one of this
 * job's photos. */
export async function GET(request: NextRequest) {
  const estimateId = request.nextUrl.searchParams.get("estimateId") ?? "";
  const path = request.nextUrl.searchParams.get("path") ?? "";
  if (!estimateId || !path.startsWith(`estimate-photos/${estimateId}/`) || path.includes("..")) {
    return new NextResponse("Not found", { status: 404 });
  }
  const supabase = await createServerSupabaseClient();
  const { data: photos, error } = await supabase.rpc("field_job_photos", { p_estimate_id: estimateId });
  if (error || !Array.isArray(photos) || !photos.some((p: { storage_path: string }) => p.storage_path === path)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const admin = createServiceRoleClient();
  if (!admin) return new NextResponse("Not available", { status: 500 });
  const { data, error: dlError } = await admin.storage.from("estimate-photos").download(path);
  if (dlError || !data) return new NextResponse("Not found", { status: 404 });
  const ext = path.split(".").pop()?.toLowerCase() ?? "jpg";
  return new NextResponse(await data.arrayBuffer(), {
    headers: { "Content-Type": TYPES[ext] ?? "image/jpeg", "Cache-Control": "private, max-age=86400" },
  });
}
