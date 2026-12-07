import type { Resend } from "resend";

type ResendSendPayload = Parameters<Resend["emails"]["send"]>[0];
type Attachments = ResendSendPayload["attachments"];

export interface SendOfficeCopyInput {
  resend: Resend;
  /** Same "Company <address>" From the customer email used. */
  from: string;
  replyTo?: string;
  /** Office addresses that should get a copy: the sending mailbox
   * itself and/or company.bcc_email. Blank, duplicate and
   * customer-address entries are dropped here, so callers can pass
   * the raw list. */
  recipients: Array<string | null | undefined>;
  /** Who the original went to — excluded from the copy and named in
   * the copy's banner. */
  customerAddress: string;
  subject: string;
  html: string;
  attachments?: Attachments;
}

export type SendOfficeCopyResult =
  | { status: "skipped" }
  | { status: "sent"; emailId: string | null; recipients: string[] }
  | { status: "failed"; error: string; recipients: string[] };

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Sends the office's own copy of a customer email as a SEPARATE
 * Resend message addressed directly To the office inbox(es), instead
 * of riding along as a hidden Bcc on the customer's message.
 *
 * Why not Bcc: a Bcc recipient never shows up as its own email in the
 * Resend dashboard and gets no delivery/bounce status of its own, so
 * when the office copy silently went missing there was no way to tell
 * whether it was sent, bounced, suppressed, or filtered by the
 * receiving mailbox. A separate message is listed in Resend with its
 * own status, and a failure is reported back to the caller.
 *
 * Best-effort by design: it never throws, and a failed copy never
 * un-sends the customer's email. Callers decide whether to surface
 * the failure.
 */
export async function sendOfficeCopy(input: SendOfficeCopyInput): Promise<SendOfficeCopyResult> {
  const customer = input.customerAddress.trim().toLowerCase();
  const seen = new Set<string>();
  const recipients: string[] = [];
  for (const raw of input.recipients) {
    const addr = raw?.trim();
    if (!addr) continue;
    const key = addr.toLowerCase();
    if (key === customer || seen.has(key)) continue;
    seen.add(key);
    recipients.push(addr);
  }
  if (recipients.length === 0) return { status: "skipped" };

  const banner =
    `<div style="max-width:560px;margin:0 auto;padding:12px 24px 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#6b7280;">` +
    `Office copy. The email below was sent to <strong style="color:#374151;">${escapeHtml(input.customerAddress)}</strong>.` +
    `</div>`;
  const html = /<body[^>]*>/i.test(input.html)
    ? input.html.replace(/<body([^>]*)>/i, `<body$1>${banner}`)
    : banner + input.html;

  try {
    const result = await input.resend.emails.send({
      from: input.from,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      to: recipients,
      subject: `Copy: ${input.subject}`,
      html,
      ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
    });
    if (result.error) {
      console.error("Resend rejected the office copy:", result.error);
      return { status: "failed", error: result.error.message || "The email provider rejected the office copy.", recipients };
    }
    return { status: "sent", emailId: result.data?.id ?? null, recipients };
  } catch (error) {
    console.error("Failed to send the office copy:", error);
    return { status: "failed", error: error instanceof Error ? error.message : "Unknown error", recipients };
  }
}
