import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyCopyImage, verifyEditableCopyToken } from "@/lib/pdf/editableCopyLink";

/**
 * Images (photos, logo) for the public editable estimate copy. Serves a
 * file only when the link is valid AND the per-file signature the page
 * minted matches, so the link can't be used to read other storage files.
 */
const BUCKETS = new Set(["estimate-photos", "company-documents"]);
const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const q = request.nextUrl.searchParams;
  const bucket = q.get("b") ?? "";
  const path = q.get("path") ?? "";
  const sig = q.get("s") ?? "";
  if (!verifyEditableCopyToken(token) || !BUCKETS.has(bucket) || !path || !verifyCopyImage(token, bucket, path, sig)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return new NextResponse("Not available", { status: 500 });

  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin.storage.from(bucket).download(path);
  if (error || !data) return new NextResponse("Not found", { status: 404 });

  const ext = path.split(".").pop()?.toLowerCase() ?? "jpg";
  return new NextResponse(await data.arrayBuffer(), {
    headers: {
      "Content-Type": TYPES[ext] ?? "image/jpeg",
      "Cache-Control": "private, max-age=3600",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
