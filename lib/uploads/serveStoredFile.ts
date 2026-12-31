import { createServerSupabaseClient } from "@/lib/supabase/server";
import { NextRequest, NextResponse } from "next/server";

/** Serves ?path= from a private storage folder to a signed-in user. The
 * storage rules decide: the client carries the user's own session, so only
 * their company's files open. Content type comes from the extension here,
 * never from the request (see app/api/company-documents/download/route.ts). */

/** Extension -> type. The ONLY source of Content-Type. */
const EXT_TO_CONTENT_TYPE: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** Safe to render in the browser; everything else downloads. Compared
 * against the bare type so the charset-bearing entries still match. */
const INLINE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "text/plain",
  "text/csv",
]);

export async function serveStoredFile(request: NextRequest, bucket: "company-documents" | "expense-receipts") {
  try {
    const path = request.nextUrl.searchParams.get("path");
    if (!path) return NextResponse.json({ error: "Missing path parameter" }, { status: 400 });

    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { data, error } = await supabase.storage.from(bucket).download(path);
    if (error) return NextResponse.json({ error: "File not found" }, { status: 404 });

    const arrayBuffer = await data.arrayBuffer();

    const ext = path.split(".").pop()?.toLowerCase() || "";
    const contentType = EXT_TO_CONTENT_TYPE[ext] ?? "application/octet-stream";
    const bareType = contentType.split(";")[0].trim();
    const inline = INLINE_TYPES.has(bareType);

    // Filename for the download case. Quotes, backslashes and CR/LF are
    // stripped so the value cannot break out of the header.
    const filename = (path.split("/").pop() || "document").replace(/["\\\r\n]/g, "");

    return new NextResponse(arrayBuffer, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": inline ? "inline" : `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Failed to download file" }, { status: 500 });
  }
}
