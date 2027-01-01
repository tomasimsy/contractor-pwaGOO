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
import { NEUTRAL_BTN_SM } from "@/components/estimates/cardTheme";
import { useDialog } from "@/components/ui/useDialog";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SkeletonLines } from "@/components/ui/Skeleton";
import { defaultInvoiceMessage } from "@/lib/email/invoiceEmail";
import { REWORD_STYLES, type RewordStyle } from "@/lib/email/rewordStyles";
import type { EstimateMessage, EstimateMessageKind } from "@/lib/email/estimateMessage";
import { X, Mail, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";

export interface EmailCustomerModalProps {
  open: boolean;
  onClose: () => void;
  /** Called once the send actually succeeds — lets the parent refresh
   * the Email History panel without this modal knowing that panel
   * exists. */
  onSent?: () => void;
  estimateId: string;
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
  /** The messages that fit this estimate, best first (lib/email/estimateMessage.ts).
   * Null while what they are written from is still loading. Not used for an invoice. */
  messages?: EstimateMessage[] | null;
  /** Shown instead of the form when those details could not be read. */
  loadError?: string | null;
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

type SendState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "success"; note?: string }
  | { status: "error"; message: string };

export function EmailCustomerModal({ open, ...props }: EmailCustomerModalProps) {
  // Mounted only while open, so each opening starts fresh. On the body, so a
  // panel it was opened from can't clip or cover it.
  return open ? createPortal(<EmailDialog {...props} />, document.body) : null;
}

type Draft = { subject: string; message: string };

function EmailDialog({
  onClose,
  onSent,
  estimateId,
  clientName,
  clientEmail,
  companyName,
  fromEmail,
  hasPortalLink,
  messages = null,
  loadError = null,
  invoice = null,
}: Omit<EmailCustomerModalProps, "open">) {
  // Null until staff type or choose, so details that load late still fill in.
  const [typedTo, setTo] = useState<string | null>(null);
  const [picked, setPicked] = useState<EstimateMessageKind | null>(null);
  // Kept per message type: switching away and back loses nothing.
  const [edits, setEdits] = useState<Partial<Record<EstimateMessageKind | "invoice", Partial<Draft>>>>({});
  const [state, setState] = useState<SendState>({ status: "idle" });
  // What was sent stays on screen: sending changes which message fits next.
  const [sent, setSent] = useState<Draft | null>(null);
  const [rewording, setRewording] = useState<RewordStyle | null>(null);
  const [rewordError, setRewordError] = useState<string | null>(null);
  /** The message before the AI touched it, until staff type or switch type. */
  const [beforeAi, setBeforeAi] = useState<string | null>(null);
  const styleRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialog(true, onClose);

  const choice = messages?.find((m) => m.kind === picked) ?? messages?.[0] ?? null;
  const loading = !invoice && !choice;
  const draftKey = invoice ? "invoice" : choice?.kind ?? "proposal";
  const written: Draft = invoice
    ? { subject: `Invoice ${invoice.number} from ${companyName}`, message: defaultInvoiceMessage(clientName, companyName, invoice.total, invoice.due) }
    : { subject: choice?.subject ?? "", message: choice?.message ?? "" };
  const { subject, message } = sent ?? { ...written, ...edits[draftKey] };
  const edit = (change: Partial<Draft>) => setEdits((prev) => ({ ...prev, [draftKey]: { ...prev[draftKey], ...change } }));
  const to = typedTo ?? clientEmail ?? "";
  const done = state.status === "success";

  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  const canSend = emailLooksValid && subject.trim().length > 0 && message.trim().length > 0 && !loading && !rewording && hasPortalLink && state.status !== "sending";

  async function reword(style: RewordStyle) {
    if (rewording || !message.trim()) return;
    setRewording(style);
    setRewordError(null);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/reword-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // From the words before the first tap, so trying all three never drifts.
        body: JSON.stringify({ message: beforeAi ?? message, style }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.message !== "string") throw new Error(data.error);
      setBeforeAi(beforeAi ?? message);
      edit({ message: data.message });
    } catch (err) {
      setRewordError((err instanceof Error && err.message) || "Couldn't reword that. Your message is unchanged.");
    } finally {
      setRewording(null);
    }
  }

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
      setSent({ subject, message });
      setState({ status: "success", note: typeof data.message === "string" ? data.message : undefined });
      onSent?.();
    } catch {
      setState({ status: "error", message: "Network error — the email was not sent. Check your connection and try again." });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={invoice ? "Send invoice" : "Email customer"} tabIndex={-1} className="flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl bg-card shadow-xl outline-none">
        <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4 max-sm:py-3">
          <div className="flex items-center gap-2">
            <Mail className="size-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">{invoice ? `Send invoice ${invoice.number}` : "Email Customer"}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-my-2 -mr-2 inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-4">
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

          {loading ? (
            loadError ? <p role="alert" className="text-sm text-destructive">{loadError}</p> : <SkeletonLines rows={6} />
          ) : (
          <>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="email-to">
              To
            </label>
            <input
              id="email-to"
              type="email"
              value={to}
              readOnly={done}
              onChange={(e) => setTo(e.target.value)}
              placeholder="customer@example.com"
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            {!clientEmail && <p className="mt-1 text-xs text-muted-foreground">No email on file for this client — enter one manually.</p>}
          </div>

          {!done && messages && choice && (
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="email-kind">
                Message type
              </label>
              <select
                id="email-kind"
                value={choice.kind}
                disabled={!!rewording}
                onChange={(e) => {
                  setPicked(e.target.value as EstimateMessageKind);
                  setBeforeAi(null);
                  setRewordError(null);
                }}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
              >
                {messages.map((m) => (
                  <option key={m.kind} value={m.kind}>{m.label}</option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">{choice.why}</p>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="email-subject">
              Subject
            </label>
            <input
              id="email-subject"
              type="text"
              value={subject}
              readOnly={done}
              onChange={(e) => edit({ subject: e.target.value })}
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
              readOnly={done || !!rewording}
              aria-busy={!!rewording}
              onChange={(e) => {
                edit({ message: e.target.value });
                setBeforeAi(null);
              }}
              rows={invoice ? 7 : 11}
              className="w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            {process.env.WRITE_UP_ON && !done && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <span className="mr-0.5 max-sm:w-full">Reword with AI</span>
                {(Object.keys(REWORD_STYLES) as RewordStyle[]).map((style, i) => (
                  // aria-disabled, not disabled: that would drop keyboard focus while it works.
                  <button key={style} ref={i === 0 ? styleRef : undefined} type="button" aria-disabled={!!rewording || !message.trim()} onClick={() => reword(style)} className={`${NEUTRAL_BTN_SM} aria-disabled:cursor-not-allowed aria-disabled:opacity-45`}>
                    {rewording === style ? "Rewording…" : REWORD_STYLES[style]}
                  </button>
                ))}
                {beforeAi !== null && !rewording && (
                  <button
                    type="button"
                    onClick={() => {
                      edit({ message: beforeAi });
                      setBeforeAi(null);
                      styleRef.current?.focus();
                    }}
                    className="px-2 font-medium text-foreground hover:underline max-lg:min-h-11"
                  >
                    Undo
                  </button>
                )}
                <p role="status" className={rewordError ? "w-full text-destructive" : "sr-only"}>
                  {rewordError ?? (beforeAi !== null ? "Message reworded. Read it before you send." : "")}
                </p>
              </div>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {invoice
                ? "A link to the invoice is added below your message. Sending locks the invoice, so change orders approved after this need a new one."
                : "The proposal PDF is attached automatically, and a link to view it online is added below your message."}
            </p>
          </div>
          </>
          )}
        </div>

        {/* Below the scrolling part with the buttons, so the result and Send are always in view. */}
        <div className="shrink-0 space-y-3 border-t border-border px-5 py-4 max-sm:py-3">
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
          <div className="flex items-center justify-end gap-2">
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
    </div>
  );
}
