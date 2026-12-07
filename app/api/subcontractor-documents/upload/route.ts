import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createSupabaseSubcontractorDocumentService } from "@/lib/services/supabase/subcontractorDocumentService";
import { createValidationService } from "@/lib/services/validationService";
import { SUB_DOCUMENT_TYPES, type SubDocumentType } from "@/lib/services/subcontractorDocumentService";
import { checkUploadFile, SUBCONTRACTOR_DOCUMENT_EXTENSIONS } from "@/lib/uploads/validateUpload";
import { NextRequest, NextResponse } from "next/server";

/**
 * Uploads a subcontractor's document (W-9, insurance certificate,
 * license, agreement...) to the private `company-documents` bucket, then
 * writes its `subcontractor_documents` row. Same order as
 * app/api/company-documents/upload: file first, row second, so a row
 * never points at a file that failed to land.
 *
 * Path: documents/<company_id>/subcontractors/<subcontractor_id>/<ts>.<ext>
 * — element 2 is the company id, which is what the bucket's storage
 * policies check. Files are read back through
 * /api/company-documents/download, which serves this bucket.
 */

const text = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s === "" ? null : s;
};

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const subcontractorId = text(formData.get("subcontractorId"));
    const docType = text(formData.get("docType"));

    if (!file) return NextResponse.json({ error: "Missing file" }, { status: 400 });
    if (!subcontractorId) return NextResponse.json({ error: "Missing subcontractor" }, { status: 400 });
    if (!docType || !SUB_DOCUMENT_TYPES.includes(docType as SubDocumentType)) {
      return NextResponse.json({ error: "Missing or invalid document type" }, { status: 400 });
    }
    // Size limit, extension allowlist and a check that the file's contents are
    // really that type. The stored content type comes from the extension, never
    // from the browser's file.type, so a file can't be saved as a type it isn't.
    const check = await checkUploadFile(file, SUBCONTRACTOR_DOCUMENT_EXTENSIONS);
    if (check.error !== undefined) return NextResponse.json({ error: check.error }, { status: 400 });
    const ext = (file.name.split(".").pop() || "").toLowerCase();

    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data: profile } = await supabase.from("profiles").select("company_id").eq("id", user.id).single();
    if (!profile?.company_id) return NextResponse.json({ error: "User has no company" }, { status: 400 });

    // RLS limits this read to the caller's company, so a sub id from
    // another company comes back empty.
    const { data: sub } = await supabase
      .from("subcontractors")
      .select("id")
      .eq("id", subcontractorId)
      .eq("company_id", profile.company_id)
      .maybeSingle();
    if (!sub) return NextResponse.json({ error: "Subcontractor not found" }, { status: 404 });

    const storagePath = `documents/${profile.company_id}/subcontractors/${subcontractorId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("company-documents")
      .upload(storagePath, Buffer.from(await file.arrayBuffer()), { contentType: check.contentType, upsert: false });
    if (uploadError) {
      return NextResponse.json({ error: `Failed to upload file: ${uploadError.message}` }, { status: 500 });
    }

    const coverage = text(formData.get("coverageAmount"));
    const additionalInsured = text(formData.get("additionalInsured"));
    const service = createSupabaseSubcontractorDocumentService(supabase, createValidationService(), async () => user.id);
    const document = await service.create({
      companyId: profile.company_id,
      subcontractorId,
      docType: docType as SubDocumentType,
      name: text(formData.get("name")) ?? file.name,
      storagePath,
      fileType: check.contentType,
      fileSize: file.size,
      issuedDate: text(formData.get("issuedDate")),
      expirationDate: text(formData.get("expirationDate")),
      carrier: text(formData.get("carrier")),
      policyNumber: text(formData.get("policyNumber")),
      coverageAmount: coverage == null ? null : Number(coverage) || null,
      additionalInsured: additionalInsured == null ? null : additionalInsured === "true",
      notes: text(formData.get("notes")),
    });

    return NextResponse.json({ success: true, document });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to upload document" }, { status: 500 });
  }
}
