import type { SupabaseClient } from "@supabase/supabase-js";
import { loadEstimateProposalData, renderEstimateProposalHtml } from "@/lib/pdf/estimateProposal";
import { pdfDocument } from "@/lib/pdf/pdfLayout";
import { htmlToPdfBuffer } from "@/lib/pdf/htmlToPdfBuffer";
import { getResendClient, getFromAddress } from "@/lib/email/resendClient";
import { resolvePortalOrigin } from "@/lib/portalDomain";
import { recordEmailSent } from "@/lib/email/emailTracking";
import { sendOfficeCopy } from "@/lib/email/sendOfficeCopy";

export interface SendEstimateEmailInput {
  supabase: SupabaseClient;
  estimateId: string;
  /** The app's own origin (e.g. https://app.example.com) — used both
   * to build absolute photo URLs inside the attached PDF and to build
   * the customer portal link. Never trusted from the request; the
   * caller (the API route) supplies it from a trusted source. */
  origin: string;
  /** Overrides the client's stored email — lets staff redirect a send
   * to a different address without editing the client record. */
  to?: string;
  subject: string;
  /** Plain text, staff-edited. Line breaks preserved when rendered
   * into the email HTML. */
  message: string;
  /** Who's sending — attributed on the estimate_emails row. Null is
   * fine (matches every other createdBy in this codebase's actor
   * model); tracking a send is not worth failing over a missing actor. */
  actorUserId: string | null;
}

export type SendEstimateEmailResult =
  | { ok: true; emailId: string | null; message?: string }
  | { ok: false; error: string };

/** Simple, safe-enough HTML escaping for the one thing we interpolate
 * that's genuinely free text (the staff-edited message). Everything
 * else in this template is either static copy or already-trusted
 * server data (company name, client name). */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Display formatting only (e.g. "(704) 303-4112") — never used for
 * anything dialable, unlike SharePortalPanel's E.164 normalizePhone.
 * Falls back to the raw value for anything that isn't a plain 10 or
 * 11-digit US number, so an international/unusual number still shows
 * rather than getting mangled. */
function formatPhoneDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const tenDigit = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (tenDigit.length !== 10) return raw;
  return `(${tenDigit.slice(0, 3)}) ${tenDigit.slice(3, 6)}-${tenDigit.slice(6)}`;
}

/** Resend rejects the whole request over ~40MB (subject/body/headers +
 * every attachment, base64-encoded). Base64 inflates raw bytes by
 * ~4/3, so a PDF has to stay under roughly 30MB on disk to survive
 * encoding — this threshold leaves headroom for the HTML body/headers
 * too, rather than cutting it exactly at the theoretical max. */
const MAX_ATTACHMENT_BYTES = 28 * 1024 * 1024;

function buildEmailHtml(opts: {
  companyName: string;
  companyDba: string | null;
  companyPhone: string | null;
  companyEmail: string | null;
  companyWebsite: string | null;
  companyWebsite2: string | null;
  clientName: string;
  message: string;
  portalUrl: string;
  estimateNumber: string;
  footerMessage: string;
  /** When the generated PDF is too large for Resend's request-size
   * limit, the attachment is skipped entirely (see sendEstimateEmail)
   * — this swaps the "also attached" line for one that doesn't lie
   * about a file that was never actually sent. */
  attachmentSkipped: boolean;
}): string {
  const messageHtml = escapeHtml(opts.message).replace(/\n/g, "<br>");
  const displayName = opts.companyDba
    ? `${opts.companyName} (dba ${opts.companyDba})`
    : opts.companyName;
  // Signature block — company name, then dba/phone/email/website(s)
  // each on their own line, same "one field, one line, only if set"
  // convention the portal header and PDF header already use. Both
  // websites share one line (site A · site B) rather than two, since
  // they're the same kind of fact rather than two different ones.
  const websiteLine = [opts.companyWebsite, opts.companyWebsite2].filter(Boolean).join(" · ") || null;
  const signatureLines = [
    opts.companyDba ? `dba ${opts.companyDba}` : null,
    opts.companyPhone ? formatPhoneDisplay(opts.companyPhone) : null,
    opts.companyEmail || null,
    websiteLine,
  ]
    .filter((line): line is string => !!line)
    .map((line) => `<div>${line}</div>`)
    .join("");
  return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"></head>
    <body style="margin:0; padding:0; background:#f4f5f6; font-family: Helvetica, Arial, sans-serif;">
      <div style="max-width: 560px; margin: 0 auto; padding: 32px 24px;">
        <div style="background:#ffffff; border:1px solid #e5e7eb; border-radius: 10px; padding: 32px;">
          <div style="font-size: 13px; font-weight: 700; color: #111827; letter-spacing: 0.02em; margin-bottom: 24px;">
            ${displayName}
          </div>
          <div style="font-size: 14px; line-height: 1.6; color: #1f2429; white-space: normal;">
            ${messageHtml}
          </div>
          <div style="margin: 28px 0;">
            <a href="${opts.portalUrl}" style="display: inline-block; background:#111827; color:#ffffff; text-decoration:none; font-weight:600; font-size:13px; padding: 12px 22px; border-radius: 8px;">
              View Proposal Online

              
            </a>
          </div>
          <div style="font-size: 12px; color: #6b7280; line-height: 1.6;">
            ${
              opts.attachmentSkipped
                ? `Proposal #${opts.estimateNumber} is too large to attach to this email — view or download the full PDF using the button above.`
                : `The full proposal (#${opts.estimateNumber}) is also attached to this email as a PDF.`
            }
          </div>
          <div style="margin-top: 20px; padding-top: 16px; border-top: 1px solid #e5e7eb; font-size: 12px; color: #6b7280; line-height: 1.6;">
            <div style="font-weight: 600; color: #374151;">${opts.companyName}</div>
            ${signatureLines}
          </div>
        </div>
        <div style="text-align:center; margin-top: 20px; font-size: 11px; color: #9ca3af;">
          ${opts.footerMessage}
        </div>
      </div>
    </body>
    </html>
  `;
}

/** Default message body, prefilled in the "Email Customer" modal and
 * editable by staff before sending — never sent verbatim without a
 * human seeing it, same discipline SharePortalPanel's mailto flow
 * already follows for SMS/email. */
export function buildDefaultEstimateMessage(clientName: string, companyName: string): string {
  return `Hi ${clientName || "there"},\n\nThank you for the opportunity to work with you. Please find your proposal attached, and you can also view it online using the button below.\n\nIf you have any questions or would like to move forward, just reply to this email.\n\nBest regards,\n${companyName}`;
}

/**
 * Loads the estimate, renders the SAME proposal HTML the "Save as
 * PDF" button and the browser preview use, converts it to a real PDF,
 * and sends it via Resend with the customer portal link in the body.
 *
 * Returns a result object rather than throwing for expected failure
 * modes (missing client email, Resend API error) so the API route can
 * report a clean success/failure message — throws only for genuinely
 * unexpected errors, which the route's own try/catch handles.
 */
export async function sendEstimateEmail(input: SendEstimateEmailInput): Promise<SendEstimateEmailResult> {
  const data = await loadEstimateProposalData(input.supabase, input.estimateId, { origin: input.origin });
  if (!data) {
    return { ok: false, error: "Estimate not found." };
  }

  const recipient = input.to || data.client?.email;
  if (!recipient) {
    return { ok: false, error: "This client has no email address on file. Add one, or enter a recipient manually." };
  }

  if (!data.estimate.customer_token) {
    return { ok: false, error: "This estimate has no portal link yet. Re-save the estimate to generate one, then try again." };
  }
  // Brand-resolved by profile id, not request.nextUrl.origin — see
  // lib/portalDomain.ts's header. input.origin is only the fallback
  // for a null/unmapped profile.
  const portalUrl = `${await resolvePortalOrigin(input.supabase, data.estimate.profile_id)}/portal/${data.estimate.id}?token=${encodeURIComponent(data.estimate.customer_token)}`;

  const { docTitle, bodyHtml } = renderEstimateProposalHtml(data);
  const proposalHtml = pdfDocument({ docTitle, bodyHtml });

  let pdfBuffer: Buffer;
  try {
    pdfBuffer = await htmlToPdfBuffer(proposalHtml);
  } catch (error) {
    console.error("Failed to render estimate PDF for email:", error);
    return { ok: false, error: "Failed to generate the PDF attachment. Nothing was sent." };
  }

  const estimateNumber = data.estimate.estimate_number || data.estimate.id.slice(0, 8);
  // DEFAULT_COMPANY_SETTINGS' unconfigured placeholders (lib/company.ts,
  // all start with "Add your …") — showing one verbatim in a customer
  // email would look broken, so each is treated the same as "not set".
  const unlessPlaceholder = (value: string | null | undefined) =>
    value && !value.startsWith("Add your") ? value : null;
  const companyPhone = unlessPlaceholder(data.company.company_phone);
  const companyEmail = unlessPlaceholder(data.company.company_email);
  const companyWebsite = unlessPlaceholder(data.company.company_website);
  const companyWebsite2 = unlessPlaceholder(data.company.company_website_2);
  // Skip the attachment rather than let Resend reject the whole send —
  // a customer who never receives an email at all is a worse outcome
  // than one whose email has no attachment but still has the portal
  // link (which shows/downloads the identical PDF). See
  // MAX_ATTACHMENT_BYTES' own comment for where 28MB comes from.
  const attachmentSkipped = pdfBuffer.length > MAX_ATTACHMENT_BYTES;
  const emailHtml = buildEmailHtml({
    companyName: data.company.company_name,
    companyDba: data.company.dba,
    companyPhone,
    companyEmail,
    companyWebsite,
    companyWebsite2,
    clientName: data.client?.name || "",
    message: input.message,
    portalUrl,
    estimateNumber,
    footerMessage: data.company.footer_message,
    attachmentSkipped,
  });

  // Whatever address is actually configured wins — no brand is
  // special-cased. companyEmail is this estimate's resolved brand
  // identity (Business Profile override applied, if one is selected —
  // see lib/company.ts's mergeProfileOverrides), so a profile-A
  // estimate sends from A's own address and profile-B from B's own,
  // automatically, for every estimate type. Falls back to
  // EMAIL_FROM_ADDRESS only when the estimate has no profile/company
  // email configured at all.
  const resolvedFromEmail = getFromAddress(companyEmail);
  const fromAddress = `${data.company.company_name} <${resolvedFromEmail}>`;
  // Replies and the mailbox's own copy both go back to that SAME
  // resolved address — whichever inbox a message appears to come from
  // is also where a customer's reply should land, and where the
  // sender's own copy should show up (Resend/SES sends never touch
  // that mailbox's own SMTP, so nothing reaches its Sent folder
  // without an explicit Bcc — see resendClient.ts).
  const replyToAddress = resolvedFromEmail;
  // The office gets its own copy for two DIFFERENT reasons, kept
  // distinct: resolvedFromEmail, so a copy lands in the sending mailbox
  // itself (Resend/SES never touches that mailbox's own SMTP — see
  // resendClient.ts), and separately data.company.bcc_email — an
  // explicitly configured extra recipient (e.g. an office/accounting
  // inbox). Sent as a separate message after the customer's, not as a
  // hidden Bcc — see lib/email/sendOfficeCopy.ts for why.
  const officeCopyRecipients = [resolvedFromEmail, data.company.bcc_email];
  const attachments = attachmentSkipped
    ? undefined
    : [
        {
          filename: `Proposal-${estimateNumber}.pdf`,
          content: pdfBuffer,
        },
      ];

  try {
    const resend = getResendClient();
    const result = await resend.emails.send({
      from: fromAddress,
      ...(replyToAddress ? { replyTo: replyToAddress } : {}),
      to: recipient,
      subject: input.subject,
      html: emailHtml,
      ...(attachments ? { attachments } : {}),
    });

    if (result.error) {
      console.error("Resend rejected the estimate email:", result.error);
      return { ok: false, error: result.error.message || "The email provider rejected this message." };
    }

    const resendEmailId = result.data?.id ?? null;
    if (resendEmailId) {
      await recordEmailSent(input.supabase, {
        companyId: data.estimate.company_id,
        estimateId: input.estimateId,
        resendEmailId,
        toAddress: recipient,
        subject: input.subject,
        createdBy: input.actorUserId,
      });
    }

    const officeCopy = await sendOfficeCopy({
      resend,
      from: fromAddress,
      replyTo: replyToAddress,
      recipients: officeCopyRecipients,
      customerAddress: recipient,
      subject: input.subject,
      html: emailHtml,
      attachments,
    });

    const notes: string[] = [];
    if (attachmentSkipped) {
      notes.push("The PDF was too large to attach (over Resend's 40MB limit), so the email links to the portal instead.");
    }
    if (officeCopy.status === "failed") {
      notes.push(`The office copy to ${officeCopy.recipients.join(", ")} could not be sent: ${officeCopy.error}`);
    }

    return {
      ok: true,
      emailId: resendEmailId,
      ...(notes.length > 0 ? { message: `Sent to the customer. ${notes.join(" ")}` } : {}),
    };
  } catch (error) {
    console.error("Failed to send estimate email:", error);
    const message = error instanceof Error ? error.message : "Unknown error while sending.";
    return { ok: false, error: message };
  }
}
