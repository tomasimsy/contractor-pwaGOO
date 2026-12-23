"use client";

/**
 * With `invoice` set, this sends that draft invoice's link instead
 * (app/api/invoices/[id]/send-email), which also marks it Sent.
 *
 * "Email Customer" — sends the estimate PDF via Resend, through
 * app/api/estimates/[id]/send-email/route.ts. Distinct from
 * SharePortalPanel's mailto "Email" button (components/portal/
 * SharePortalPanel.tsx), which just opens the staff member's own mail
 * client with no attachment — this is the real transactional send,
 * with a PDF attached and delivery reported back to the UI.
 *
 * Subject/message are always staff-edited before sending, never sent
 * verbatim from a hardcoded template — same discipline as the mailto
 * flow, just with an actual send button instead of a mail client
 * hand-off.
 */
import { useDialog } from "@/components/ui/useDialog";
import { useEffect, useState } from "react";
import { defaultInvoiceMessage } from "@/lib/email/invoiceEmail";
import { X, Mail, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";

export interface EmailCustomerModalProps {
  open: boolean;
  onClose: () => void;
  /** Called once the send actually succeeds — lets the parent refresh
   * the Email History panel without this modal knowing that panel
   * exists. */
  onSent?: () => void;
  estimateId: string;
  estimateNumber: string;
  clientName: string;
  clientEmail: string | null;
  companyName: string;
  /** This estimate's resolved sending address (Business Profile
   * override applied if one is selected — see lib/company.ts's
   * mergeProfileOverrides) — the SAME address app/api/estimates/[id]/
   * send-email actually sends from. Null/placeholder means no address
   * is configured, so Resend's own EMAIL_FROM_ADDRESS env default will
   * be used instead. Shown so staff can see, before sending, which
   * inbox this will appear to come from — not guessable otherwise
   * when a company has more than one Business Profile. */
  fromEmail: string | null;
  hasPortalLink: boolean;
  /** This estimate's resolved Business Profile message override, if
   * any — see buildDefaultMessage above. */
  messageTemplate?: string | null;
  /** Send this invoice instead of the proposal. `due` is ready to display. */
  invoice?: { id: string; number: string; total: string; due: string | null } | null;
}

/** Same "unconfigured placeholder" rule sendEstimateEmail.ts applies
 * server-side — DEFAULT_COMPANY_SETTINGS.company_email starts with
 * "Add your", and showing that verbatim here would look like a real
 * address. */
function realFromEmail(value: string | null): string | null {
  return value && !value.startsWith("Add your") ? value : null;
}

/** `messageTemplate` is a Business Profile's own override (Settings →
 * Business Profiles → Email Message Template), with `{clientName}`/
 * `{companyName}` placeholders substituted — falls back to this
 * built-in default when the profile has none set. */
export function buildDefaultMessage(clientName: string, companyName: string, messageTemplate?: string | null): string {
  const name = clientName || "there";
  if (messageTemplate && messageTemplate.trim()) {
    return messageTemplate.replaceAll("{clientName}", name).replaceAll("{companyName}", companyName);
  }
  return `Hi ${name},\n\nThank you for the opportunity to work with you. Please find your proposal attached, and you can also view it online using the button in this email.\n\nIf you have any questions or would like to move forward, just sign the proposal by clicking the link.\n\nBest regards,\n${companyName}`;
}

type SendState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "success"; note?: string }
  | { status: "error"; message: string };

export function EmailCustomerModal({
  open,
  onClose,
  onSent,
  estimateId,
  estimateNumber,
  clientName,
  clientEmail,
  companyName,
  fromEmail,
  hasPortalLink,
  messageTemplate,
  invoice = null,
}: EmailCustomerModalProps) {
  const defaultSubject = invoice ? `Invoice ${invoice.number} from ${companyName}` : `Your Proposal from ${companyName} — #${estimateNumber}`;
  const defaultMessage = invoice
    ? defaultInvoiceMessage(clientName, companyName, invoice.total, invoice.due)
    : buildDefaultMessage(clientName, companyName, messageTemplate);
  const [to, setTo] = useState(clientEmail ?? "");
  const [subject, setSubject] = useState(defaultSubject);
  const [message, setMessage] = useState(defaultMessage);
  const [state, setState] = useState<SendState>({ status: "idle" });
  const dialogRef = useDialog(open, onClose);

  // Reset to fresh defaults every time the modal is (re)opened, so a
  // previous send's success/error state never lingers into the next one.
  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTo(clientEmail ?? "");
      setSubject(defaultSubject);
      setMessage(defaultMessage);
      setState({ status: "idle" });
    }
  }, [open, clientEmail, defaultSubject, defaultMessage]);

  if (!open) return null;

  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  const canSend = emailLooksValid && subject.trim().length > 0 && message.trim().length > 0 && hasPortalLink && state.status !== "sending";

  async function handleSend() {
    setState({ status: "sending" });
    try {
      const res = await fetch(invoice ? `/api/invoices/${invoice.id}/send-email` : `/api/estimates/${estimateId}/send-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.trim(), subject: subject.trim(), message }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: "Unexpected response from the server." }));
      if (!res.ok || !data.ok) {
        setState({ status: "error", message: data.error || "Failed to send the email." });
        return;
      }
      setState({ status: "success", note: typeof data.message === "string" ? data.message : undefined });
      onSent?.();
    } catch {
      setState({ status: "error", message: "Network error — the email was not sent. Check your connection and try again." });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={invoice ? "Send invoice" : "Email customer"} tabIndex={-1} className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-y-auto rounded-xl bg-card shadow-xl outline-none">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Mail className="size-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">{invoice ? `Send invoice ${invoice.number}` : "Email Customer"}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-my-2 -mr-2 inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          {!hasPortalLink && (
            <div className="flex items-start gap-2 rounded-lg border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] p-3 text-xs text-[var(--doc-notice-text)]">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              {invoice ? "This invoice has no customer link, so it can't be emailed." : "This estimate has no portal link yet. Re-save it, then try again."}
            </div>
          )}

          <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            Sending from{" "}
            <span className="font-medium text-foreground">
              {companyName}
              {realFromEmail(fromEmail) ? ` <${realFromEmail(fromEmail)}>` : " (default sender — no email configured for this business profile)"}
            </span>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="email-to">
              To
            </label>
            <input
              id="email-to"
              type="email"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="customer@example.com"
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            {!clientEmail && <p className="mt-1 text-xs text-muted-foreground">No email on file for this client — enter one manually.</p>}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="email-subject">
              Subject
            </label>
            <input
              id="email-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="email-message">
              Message
            </label>
            <textarea
              id="email-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={7}
              className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {invoice
                ? "A link to the invoice is added below your message. Sending locks the invoice, so change orders approved after this need a new one."
                : "The proposal PDF is attached automatically, and a link to view it online is added below your message."}
            </p>
          </div>

          {state.status === "error" && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              {state.message}
            </div>
          )}
          {state.status === "success" && (
            <div className="flex items-start gap-2 rounded-lg border border-[var(--doc-accent)]/30 bg-[var(--doc-accent-tint)] p-3 text-xs text-[var(--doc-accent-strong)]">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
              <div>
                Email sent to {to}.
                {state.note && <div className="mt-1 text-[var(--doc-notice-text)]">{state.note}</div>}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-4">
          <button type="button" onClick={onClose} className="rounded-lg border border-input px-3 py-1.5 max-lg:min-h-11 text-xs font-medium text-foreground hover:bg-muted">
            {state.status === "success" ? "Close" : "Cancel"}
          </button>
          {state.status !== "success" && (
            <button
              type="button"
              onClick={handleSend}
              disabled={!canSend}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 max-lg:min-h-11 text-xs font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {state.status === "sending" ? <Loader2 className="size-3.5 animate-spin" /> : <Mail className="size-3.5" />}
              {state.status === "sending" ? "Sending…" : invoice ? "Send invoice" : "Send Email"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
