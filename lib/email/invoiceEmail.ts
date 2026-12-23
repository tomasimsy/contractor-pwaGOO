import { escapeHtml } from "@/lib/html";

/** The invoice email staff review before sending. */
export function defaultInvoiceMessage(clientName: string, companyName: string, total: string, due: string | null): string {
  return `Hi ${clientName || "there"},\n\nYour invoice for ${total} is ready${due ? `, due ${due}` : ""}. You can view and download it using the button in this email.\n\nIf you have any questions, just reply to this email.\n\nBest regards,\n${companyName}`;
}

export function buildInvoiceEmailHtml(opts: { companyName: string; message: string; url: string }): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0; padding:0; background:#f4f5f6; font-family: Helvetica, Arial, sans-serif;">
  <div style="max-width: 560px; margin: 0 auto; padding: 32px 24px;">
    <div style="background:#ffffff; border:1px solid #e5e7eb; border-radius: 10px; padding: 32px;">
      <div style="font-size: 13px; font-weight: 700; color: #111827; margin-bottom: 24px;">${escapeHtml(opts.companyName)}</div>
      <div style="font-size: 14px; line-height: 1.6; color: #1f2429;">${escapeHtml(opts.message).replace(/\n/g, "<br>")}</div>
      <div style="margin: 28px 0 0;">
        <a href="${escapeHtml(opts.url)}" style="display: inline-block; background:#111827; color:#ffffff; text-decoration:none; font-weight:600; font-size:13px; padding: 12px 22px; border-radius: 8px;">View Invoice</a>
      </div>
    </div>
  </div>
</body>
</html>`;
}
