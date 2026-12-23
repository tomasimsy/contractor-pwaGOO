import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createServerAppServices } from "@/lib/services/server";
import { enforcePermission } from "@/lib/services/supabase/enforcePermission";
import { getResendClient, getFromAddress } from "@/lib/email/resendClient";
import { recordEmailSent } from "@/lib/email/emailTracking";
import { buildInvoiceEmailHtml } from "@/lib/email/invoiceEmail";
import { resolvePortalOrigin } from "@/lib/portalDomain";
import { getCompanySettingsByCompanyId } from "@/lib/company";

/**
 * "Send invoice": emails the customer the link to their invoice, then marks
 * it Sent, which locks it. Staff-only, cookie-authenticated. Drafts only, so
 * an invoice already marked sent never emails again from here.
 *
 * Body: { to: string; subject: string; message: string }, as edited by staff
 * in EmailCustomerModal.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const text = (key: string): string => (typeof body?.[key] === "string" ? body[key].trim() : "");
    const [to, subject, message] = [text("to"), text("subject"), text("message")];
    if (!to || !subject || !message) {
      return NextResponse.json({ ok: false, error: "Recipient, subject and message are required." }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

    const { data: profile } = await supabase.from("profiles").select("company_id").eq("id", user.id).single();
    if (!profile?.company_id) return NextResponse.json({ ok: false, error: "User has no company" }, { status: 400 });

    const { invoiceService } = createServerAppServices(supabase, async () => user.id);
    const invoice = await invoiceService.getById(id);
    if (!invoice || invoice.deletedAt) return NextResponse.json({ ok: false, error: "Invoice not found." }, { status: 404 });
    const allowed = await enforcePermission(supabase, "invoice", "update").then(() => true, () => false);
    if (invoice.companyId !== profile.company_id || !allowed) {
      return NextResponse.json({ ok: false, error: "Your account can't send this invoice." }, { status: 403 });
    }
    if (invoice.lifecycleStatus !== "draft") {
      return NextResponse.json({ ok: false, error: "This invoice is no longer a draft, so nothing was emailed. Refresh the page." }, { status: 409 });
    }
    if (!invoice.customerToken) {
      return NextResponse.json({ ok: false, error: "This invoice has no customer link, so it can't be emailed." }, { status: 422 });
    }

    // Brand and addresses resolve the same way as the estimate email.
    const { data: row } = await supabase.from("invoices").select("profile_id").eq("id", id).single();
    const profileId = (row?.profile_id as string | null | undefined) ?? null;
    const [company, origin] = await Promise.all([
      getCompanySettingsByCompanyId(supabase, invoice.companyId, profileId),
      resolvePortalOrigin(supabase, profileId),
    ]);
    const companyEmail = company.company_email && !company.company_email.startsWith("Add your") ? company.company_email : null;
    const fromEmail = getFromAddress(companyEmail);

    const result = await getResendClient().emails.send({
      from: `${company.company_name} <${fromEmail}>`,
      replyTo: fromEmail,
      bcc: [fromEmail, company.bcc_email].filter((a): a is string => !!a),
      to,
      subject,
      html: buildInvoiceEmailHtml({
        companyName: company.company_name,
        message,
        url: `${origin}/invoice/${id}?token=${encodeURIComponent(invoice.customerToken)}`,
      }),
    });
    if (result.error) {
      console.error("Resend rejected the invoice email:", result.error);
      return NextResponse.json({ ok: false, error: result.error.message || "The email provider rejected this message." }, { status: 422 });
    }

    // The email is out from here on, so no failure below may read as "not sent".
    // estimate_emails needs an estimate, so a standalone invoice has no history row.
    if (invoice.estimateId && result.data?.id) {
      await recordEmailSent(supabase, {
        companyId: invoice.companyId,
        estimateId: invoice.estimateId,
        resendEmailId: result.data.id,
        toAddress: to,
        subject,
        createdBy: user.id,
      });
    }
    try {
      const marked = await invoiceService.changeStatus(id, "sent");
      if (!marked.valid) throw new Error(marked.issues[0]?.message);
    } catch (error) {
      console.error("Invoice emailed, but not marked as sent:", error);
      return NextResponse.json({ ok: true, message: "The invoice could not be marked as sent. Open it and tap Mark Sent." });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Invoice send-email route failed:", error);
    return NextResponse.json({ ok: false, error: "Unexpected server error while sending the email." }, { status: 500 });
  }
}
