import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/serviceRole";
import { logoStoragePath } from "@/lib/portalImages";

/**
 * Photos and the company logo for customer pages and PDFs, no login.
 * The customer token is the credential, as on the page itself. A photo is
 * served only if that estimate lists it, and the logo path is read from the
 * company's own settings, never from the request, so the link can't be used
 * to open any other stored file.
 */
const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };
const notFound = () => new NextResponse("Not found", { status: 404 });

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const token = q.get("token") ?? "";
  const wantLogo = q.get("logo") === "1";
  let path = q.get("path") ?? "";
  if (!token || (!wantLogo && !path)) return notFound();
  const admin = createServiceRoleClient();
  if (!admin) return new NextResponse("Not available", { status: 500 });

  const find = (table: "estimates" | "invoices") =>
    admin.from(table).select("id, company_id, profile_id").eq("customer_token", token).is("deleted_at", null).maybeSingle();

  if (wantLogo) {
    const doc = (await find("estimates")).data ?? (await find("invoices")).data;
    if (!doc) return notFound();
    const [{ data: settings }, { data: profile }] = await Promise.all([
      admin.from("company_settings").select("logo_url").eq("company_id", doc.company_id).maybeSingle(),
      doc.profile_id
        ? admin.from("company_profiles").select("logo_url").eq("id", doc.profile_id).eq("company_id", doc.company_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    path = logoStoragePath(profile?.logo_url || settings?.logo_url) ?? "";
    if (path.split("/")[1] !== doc.company_id) return notFound();
  } else {
    const { data: estimate } = await find("estimates");
    if (!estimate) return notFound();
    const [own, area] = await Promise.all([
      admin.from("estimate_photos").select("id").eq("estimate_id", estimate.id).eq("storage_path", path).is("deleted_at", null).limit(1),
      admin.from("estimate_area_photos").select("id, estimate_areas!inner(estimate_id, deleted_at)")
        .eq("estimate_areas.estimate_id", estimate.id).is("estimate_areas.deleted_at", null)
        .eq("storage_path", path).is("deleted_at", null).limit(1),
    ]);
    if (!own.data?.length && !area.data?.length) return notFound();
  }

  const { data, error } = await admin.storage.from(wantLogo ? "company-documents" : "estimate-photos").download(path);
  if (error || !data) return notFound();
  const type = TYPES[path.split(".").pop()?.toLowerCase() ?? ""];
  // Only known picture types: anything else could be markup.
  if (!type) return notFound();
  return new NextResponse(await data.arrayBuffer(), {
    headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" },
  });
}
