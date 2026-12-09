import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { pdfDocument } from "@/lib/pdf/pdfLayout";
import { loadEstimateProposalData, renderEstimateProposalHtml } from "@/lib/pdf/estimateProposal";
import { signCopyImage, verifyEditableCopyToken } from "@/lib/pdf/editableCopyLink";

/**
 * Public "editable PDF copy" of an estimate, reached from a link staff
 * share (Estimate > Customer > Editable PDF copy). Same proposal HTML as
 * the PDF route, plus the "Edit text" bar: the recipient changes any text
 * in their own browser and saves it with the browser's Save as PDF.
 * Nothing is ever written back; this route only reads.
 *
 * Auth is the signed link itself (lib/pdf/editableCopyLink.ts), so data
 * is read with the service role, scoped to exactly the signed estimate id.
 * Photos and the logo normally load from session-cookie routes the
 * recipient can't use; they are re-pointed at ./img with a per-file
 * signature so only files this page references can be fetched.
 */
const IMAGE_ROUTES: Record<string, string> = {
  "/api/estimate-photos/download": "estimate-photos",
  "/api/company-documents/download": "company-documents",
};

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const id = verifyEditableCopyToken(token);
  if (!id) return expired();

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    console.error("SUPABASE_SERVICE_ROLE_KEY is not set — editable estimate copy cannot run.");
    return new NextResponse("Not available", { status: 500 });
  }

  try {
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const origin = request.nextUrl.origin;
    const data = await loadEstimateProposalData(admin, id, { origin });
    if (!data) return expired();

    const { docTitle, bodyHtml } = renderEstimateProposalHtml(data, { editableCopy: true });
    const imgBase = `${origin}/estimate-copy/${encodeURIComponent(token)}/img`;
    const rewritten = bodyHtml.replace(/src="([^"]+)"/g, (whole, raw: string) => {
      const url = raw.replace(/&amp;/g, "&");
      if (!url.startsWith(origin)) return whole;
      const u = new URL(url);
      const bucket = IMAGE_ROUTES[u.pathname];
      const path = u.searchParams.get("path");
      if (!bucket || !path) return whole;
      const q = new URLSearchParams({ b: bucket, path, s: signCopyImage(token, bucket, path) });
      return `src="${imgBase}?${q.toString().replace(/&/g, "&amp;")}"`;
    });

    const html = pdfDocument({ docTitle, bodyHtml: rewritten, editable: true });
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    console.error("Editable estimate copy error:", error);
    return new NextResponse("Error loading the estimate", { status: 500 });
  }
}

function expired() {
  return new NextResponse(
    `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link expired</title>` +
      `<body style="font-family:Helvetica,Arial,sans-serif;color:#1f2429;padding:48px 20px;max-width:520px;margin:0 auto">` +
      `<h1 style="font-size:18px;margin:0 0 8px">This link has expired or isn't valid.</h1>` +
      `<p style="font-size:14px;color:#4b5563;line-height:1.5;margin:0">Ask the contractor who sent it for a new one.</p></body>`,
    { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" } }
  );
}
