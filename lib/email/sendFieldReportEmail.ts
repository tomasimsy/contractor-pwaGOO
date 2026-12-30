import type { SupabaseClient } from "@supabase/supabase-js";
import { getResendClient, getFromAddress } from "@/lib/email/resendClient";
import { recordEmailSent } from "@/lib/email/emailTracking";
import { getCompanySettingsByCompanyId } from "@/lib/company";
import { DEFAULT_INSPECTION_DISCLAIMER, defectActionLabel, ticketTypeOf, type FieldTicketType } from "@/lib/fieldTicket";

/**
 * Emails the field report (what /estimates/<id>/field-report shows) to
 * the customer: defects with Found + Corrected/Recommended repair, and
 * Before/After photos. No prices, no job totals. Photos are signed
 * storage links (30 days) so the email stays small.
 */
const TITLE: Record<FieldTicketType, string> = { service: "Service report", field_bid: "Field bid", inspection: "Inspection report" };
const PHOTO_LINK_SECONDS = 60 * 60 * 24 * 30;

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
const nl = (t: string) => esc(t).replace(/\n/g, "<br>");

type Photo = { storage_path: string; photo_type: string; defect_id: string | null };

export async function sendFieldReportEmail(input: {
  supabase: SupabaseClient;
  estimateId: string;
  to?: string;
  subject: string;
  message: string;
  actorUserId: string;
}): Promise<{ ok: true; emailId: string | null } | { ok: false; error: string }> {
  const { supabase, estimateId } = input;
  const { data: e, error: eErr } = await supabase
    .from("estimates")
    .select("id, company_id, estimate_number, field_ticket_type, clients(name, email), properties(street, city, state, zip), projects!estimates_project_id_fkey(address)")
    .eq("id", estimateId)
    .is("deleted_at", null)
    .maybeSingle();
  if (eErr) {
    console.error("field report email load failed", eErr);
    return { ok: false, error: "The report could not be loaded. Please try again." };
  }
  if (!e) return { ok: false, error: "Estimate not found." };
  const est = e as unknown as {
    company_id: string; estimate_number: string | null; field_ticket_type: string | null;
    clients: { name?: string; email?: string } | null;
    properties: { street?: string; city?: string; state?: string; zip?: string } | null;
    projects: { address?: string } | null;
  };
  const recipient = input.to || est.clients?.email;
  if (!recipient) return { ok: false, error: "This client has no email address on file. Enter a recipient." };

  const [company, cs, d, p] = await Promise.all([
    getCompanySettingsByCompanyId(supabase, est.company_id).catch(() => null),
    supabase.from("company_settings").select("inspection_disclaimer").eq("company_id", est.company_id).maybeSingle(),
    supabase.from("field_job_defects").select("id, title, found, corrected").eq("estimate_id", estimateId).is("deleted_at", null).order("created_at"),
    supabase.from("estimate_photos").select("storage_path, photo_type, defect_id").eq("estimate_id", estimateId).is("deleted_at", null).order("created_at"),
  ]);
  if (!company) return { ok: false, error: "Company settings not found." };
  const defects = (d.data ?? []) as { id: string; title: string; found: string | null; corrected: string | null }[];
  const photos = ((p.data ?? []) as Photo[]).filter((x) => x.storage_path);

  const urls = new Map<string, string>();
  if (photos.length) {
    const { data: signed } = await supabase.storage.from("estimate-photos").createSignedUrls(photos.map((x) => x.storage_path), PHOTO_LINK_SECONDS);
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }

  const type = ticketTypeOf(est.field_ticket_type) ?? "service";
  const action = defectActionLabel(type);
  const prop = est.properties;
  const address = prop ? [prop.street, prop.city, [prop.state, prop.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : (est.projects?.address ?? "");
  const unlessPlaceholder = (v: string | null | undefined) => (v && !v.startsWith("Add your") ? v : null);
  const companyEmail = unlessPlaceholder(company.company_email);
  const companyPhone = unlessPlaceholder(company.company_phone);

  const grid = (list: Photo[]) =>
    (["Before", "After"] as const)
      .map((label) => {
        const ps = list.filter((x) => (label === "After" ? x.photo_type === "after" : x.photo_type !== "after")).filter((x) => urls.has(x.storage_path));
        if (!ps.length) return "";
        const imgs = ps.map((x) => `<a href="${esc(urls.get(x.storage_path)!)}"><img src="${esc(urls.get(x.storage_path)!)}" width="180" alt="${label} photo" style="width:180px;height:135px;object-fit:cover;border:1px solid #e5e5e5;margin:0 6px 6px 0;display:inline-block"></a>`).join("");
        return `<div style="margin-top:8px"><div style="font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#737373;margin-bottom:4px">${label}</div>${imgs}</div>`;
      })
      .join("");

  // One label and value line; nothing when the value is blank.
  const row = (label: string, value: string | null | undefined) =>
    value?.trim() ? `<tr><td style="color:#737373;padding:2px 16px 2px 0;vertical-align:top;white-space:nowrap">${esc(label)}</td><td style="word-break:break-word">${nl(value.trim())}</td></tr>` : "";
  const defectHtml = defects.length
    ? defects.map((df, i) => `<div style="border-top:1px solid #e5e5e5;padding:14px 0">
<div style="font-size:15px;font-weight:600"><span style="color:#a3a3a3">${i + 1}.</span> ${esc(df.title)}</div>
<table style="font-size:13px;margin-top:6px;border-collapse:collapse">${row("Found", df.found)}${row(action, df.corrected || (type === "service" ? "Not fixed" : null))}</table>
${grid(photos.filter((x) => x.defect_id === df.id))}</div>`).join("")
    : photos.length ? "" : `<p style="font-size:13px;color:#737373">No defects recorded.</p>`;
  const loose = photos.filter((x) => !x.defect_id || !defects.some((df) => df.id === x.defect_id));
  const looseHtml = loose.length ? `<div style="border-top:1px solid #e5e5e5;padding:14px 0"><div style="font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#737373">Job photos</div>${grid(loose)}</div>` : "";
  let disclaimer = "";
  if (type === "inspection") {
    const text = ((cs.data as { inspection_disclaimer?: string | null } | null)?.inspection_disclaimer ?? "").trim() || DEFAULT_INSPECTION_DISCLAIMER;
    disclaimer = `<p style="border-top:1px solid #e5e5e5;padding-top:10px;font-size:11px;line-height:1.5;color:#737373">${nl(text)}</p>`;
  }

  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f5f5f5;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#171717">
<div style="max-width:640px;margin:0 auto;background:#fff;padding:24px">
<p style="font-size:14px;line-height:1.55">${nl(input.message)}</p>
<div style="border-bottom:2px solid #171717;padding-bottom:10px;margin-top:20px">
<div style="font-size:15px;font-weight:700">${esc(company.company_name)}</div>
<div style="font-size:12px;color:#737373">${esc([companyPhone, companyEmail].filter(Boolean).join(" · "))}</div>
<div style="font-size:20px;font-weight:700;margin-top:8px">${TITLE[type]}${est.estimate_number ? ` <span style="font-size:12px;font-weight:400;color:#737373">Ref #${esc(String(est.estimate_number))}</span>` : ""}</div></div>
<table style="font-size:13px;margin:10px 0">${row("Client", est.clients?.name)}${row("Property", address)}</table>
${defectHtml}${looseHtml}${disclaimer}
${urls.size ? `<p style="font-size:11px;color:#a3a3a3;margin-top:16px">Tap a photo to open it full size. Photo links work for 30 days.</p>` : ""}
</div></body></html>`;

  const fromEmail = getFromAddress(companyEmail);
  const bcc = [fromEmail, company.bcc_email].filter((a): a is string => !!a);
  try {
    const result = await getResendClient().emails.send({
      from: `${company.company_name} <${fromEmail}>`,
      replyTo: fromEmail,
      ...(bcc.length ? { bcc } : {}),
      to: recipient,
      subject: input.subject,
      html,
    });
    if (result.error) return { ok: false, error: result.error.message || "The email provider rejected this message." };
    const emailId = result.data?.id ?? null;
    if (emailId) {
      await recordEmailSent(supabase, { companyId: est.company_id, estimateId, resendEmailId: emailId, toAddress: recipient, subject: input.subject, createdBy: input.actorUserId });
    }
    return { ok: true, emailId };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Unknown error while sending." };
  }
}
