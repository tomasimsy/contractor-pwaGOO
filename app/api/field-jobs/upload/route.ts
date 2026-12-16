import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import { checkUploadFile, PHOTO_EXTENSIONS, RECEIPT_EXTENSIONS } from "@/lib/uploads/validateUpload";

/**
 * Upload from a field job page: a job photo or an expense receipt.
 *
 * Field logins (field leads and crew) have no direct storage or table
 * access to estimates, so the caller's access is checked first with
 * field_job_can_access (their own session), and only then are the bytes
 * stored with the server's service role. The row itself is written by
 * the caller's RPC afterwards (field_job_add_photo / field_job_add_expense),
 * which checks access again and checks the path.
 *
 * Paths match the existing buckets:
 *   photo   -> estimate-photos/<estimateId>/field/<ts>.<ext>          (bucket estimate-photos)
 *   receipt -> receipts/<companyId>/field/<estimateId>/<ts>.<ext>     (bucket expense-receipts)
 */
export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get("file") as File | null;
    const estimateId = String(form.get("estimateId") ?? "");
    const kind = String(form.get("kind") ?? "");
    if (!file || !estimateId || (kind !== "photo" && kind !== "receipt")) {
      return NextResponse.json({ error: "Missing file, job or kind." }, { status: 400 });
    }
    const check = await checkUploadFile(file, kind === "photo" ? PHOTO_EXTENSIONS : RECEIPT_EXTENSIONS);
    if (check.error) return NextResponse.json({ error: check.error }, { status: 400 });

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: allowed, error: accessError } = await supabase.rpc("field_job_can_access", { p_estimate_id: estimateId });
    if (accessError) return NextResponse.json({ error: accessError.message }, { status: 500 });
    if (!allowed) return NextResponse.json({ error: "You are not on this job." }, { status: 403 });

    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ error: "Uploads are not set up on this server." }, { status: 500 });

    const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
    const stamp = Date.now();
    const bytes = Buffer.from(await file.arrayBuffer());

    if (kind === "photo") {
      // Before/after is decided by field_job_add_photo from the job's status.
      const storagePath = `estimate-photos/${estimateId}/field/${stamp}.${ext}`;
      const { error } = await admin.storage.from("estimate-photos").upload(storagePath, bytes, { contentType: check.contentType, upsert: false });
      if (error) return NextResponse.json({ error: `Photo not saved: ${error.message}` }, { status: 500 });
      return NextResponse.json({ storagePath });
    }

    const { data: profile } = await supabase.from("profiles").select("company_id").eq("id", user.id).single();
    if (!profile?.company_id) return NextResponse.json({ error: "User has no company" }, { status: 400 });
    const storagePath = `receipts/${profile.company_id}/field/${estimateId}/${stamp}.${ext}`;
    const { error } = await admin.storage.from("expense-receipts").upload(storagePath, bytes, { contentType: check.contentType, upsert: false });
    if (error) return NextResponse.json({ error: `Receipt not saved: ${error.message}` }, { status: 500 });
    const { data: pub } = admin.storage.from("expense-receipts").getPublicUrl(storagePath);
    return NextResponse.json({ storagePath, url: pub.publicUrl, fileName: file.name });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Upload failed" }, { status: 500 });
  }
}
