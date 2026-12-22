"use client";

/**
 * "Send estimate" sheet for the OSR Estimates app: Email or Text, fields
 * prefilled, one Send button. A bottom sheet on phones, a centred panel
 * from sm up.
 *
 * No new sending logic: Email posts to the same /api/estimates/[id]/send-email
 * route as the main app's EmailCustomerModal (PDF attached by the server,
 * portal link added below the message), with the same default subject and
 * message. Text opens the phone's own messaging app with the portal link,
 * the same sms: link as the main app's SMS button.
 */
import { useEffect, useState } from "react";
import { buildDefaultMessage } from "@/components/estimates/EmailCustomerModal";
import { normalizePhone, buildSmsHref } from "@/components/portal/SharePortalPanel";
import { useEstimateContext, portalUrlFor, smsBodyFor } from "./useEstimateContext";
import { money, PILL_DARK } from "./fieldUi";

export type SendMode = "email" | "text";

type SendState = { status: "idle" } | { status: "sending" } | { status: "sent"; note?: string } | { status: "error"; message: string };

const FIELD_BOX = "block rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-2 focus-within:border-[var(--doc-accent-strong)]";
const FIELD_LABEL = "mb-0.5 block text-[11.5px] text-[var(--doc-muted)]";
const FIELD_INPUT = "w-full bg-transparent text-sm text-[var(--doc-ink)] outline-none";

export function SendSheet({
  estimateId,
  mode: initialMode,
  onClose,
  onSent,
}: {
  /** Null keeps the sheet closed. */
  estimateId: string | null;
  mode: SendMode;
  onClose: () => void;
  onSent?: () => void;
}) {
  const { ctx, loading, error } = useEstimateContext(estimateId);
  const [mode, setMode] = useState<SendMode>(initialMode);
  const [to, setTo] = useState("");
  const [phone, setPhone] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [smsText, setSmsText] = useState("");
  const [state, setState] = useState<SendState>({ status: "idle" });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMode(initialMode);
    setState({ status: "idle" });
  }, [initialMode, estimateId]);

  // Fresh defaults each time an estimate's details arrive.
  useEffect(() => {
    if (!ctx) return;
    const companyName = ctx.company?.company_name ?? "Your Company";
    const number = ctx.estimate.estimateNumber ?? ctx.estimate.id.slice(0, 8);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTo(ctx.client?.email ?? "");
    setPhone(ctx.client?.phone ?? "");
    setSubject(`Your Proposal from ${companyName} — #${number}`);
    setMessage(buildDefaultMessage(ctx.client?.name ?? "", companyName, ctx.messageTemplate));
    setSmsText(smsBodyFor(ctx));
  }, [ctx]);

  useEffect(() => {
    if (!estimateId) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [estimateId, onClose]);

  if (!estimateId) return null;

  const firstName = ctx?.client?.name?.split(" ")[0] || "customer";
  const total = ctx ? money(ctx.estimate.total) : "";
  const hasPortalLink = !!(ctx && portalUrlFor(ctx));
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  const canEmail = !!ctx && hasPortalLink && emailOk && subject.trim() !== "" && message.trim() !== "" && state.status !== "sending";
  const smsPhone = normalizePhone(phone);
  const canText = !!ctx && hasPortalLink && !!smsPhone;

  async function sendEmail() {
    if (!ctx) return;
    setState({ status: "sending" });
    try {
      const res = await fetch(`/api/estimates/${ctx.estimate.id}/send-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.trim(), subject: subject.trim(), message }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: "Unexpected response from the server." }));
      if (!res.ok || !data.ok) {
        setState({ status: "error", message: data.error || "Failed to send the email." });
        return;
      }
      setState({ status: "sent", note: typeof data.message === "string" ? data.message : undefined });
      onSent?.();
    } catch {
      setState({ status: "error", message: "Network error — the email was not sent. Check your connection and try again." });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Send estimate">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-[rgba(15,20,25,0.45)]" />
      <div className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-[20px] bg-[var(--doc-surface)] px-[18px] pb-[calc(24px+env(safe-area-inset-bottom))] pt-2.5 text-[var(--doc-ink)] sm:max-w-[460px] sm:rounded-[16px] sm:pb-5 sm:pt-5">
        <div className="mx-auto mb-3.5 h-1 w-10 rounded bg-[var(--doc-line)] sm:hidden" />
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-bold">Send estimate</h2>
          <button type="button" onClick={onClose} className="text-sm font-medium text-[var(--doc-muted)] hover:text-[var(--doc-ink)]">
            Close
          </button>
        </div>

        <div className="mb-3 flex rounded-[10px] bg-[var(--doc-page)] p-[3px]" role="tablist">
          {(["email", "text"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => { setMode(m); setState({ status: "idle" }); }}
              className={`flex-1 rounded-lg py-2 text-sm ${mode === m ? "bg-[var(--doc-surface)] font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.08)]" : "text-[var(--doc-muted)]"}`}
            >
              {m === "email" ? "Email" : "Text"}
            </button>
          ))}
        </div>

        {loading && !ctx ? (
          <p className="py-10 text-center text-sm text-[var(--doc-muted)]">Loading…</p>
        ) : error && !ctx ? (
          <p className="py-10 text-center text-sm text-[var(--doc-danger)]">{error}</p>
        ) : state.status === "sent" ? (
          <div className="py-6 text-center">
            <p className="text-base font-semibold">Sent to {to.trim()}</p>
            <p className="mt-1 text-sm text-[var(--doc-muted)]">{state.note ?? "The PDF is attached and the customer can sign online."}</p>
            <button type="button" onClick={onClose} className={`${PILL_DARK} mt-5 w-full py-3.5 text-[15px]`}>Done</button>
          </div>
        ) : (
          <div className="space-y-2">
            {!hasPortalLink && (
              <p className="rounded-[10px] bg-[var(--doc-notice)] px-3 py-2 text-[13px] text-[var(--doc-notice-text)]">
                This estimate has no customer link yet. Open Edit and save it once, then send.
              </p>
            )}
            {mode === "email" ? (
              <>
                <label className={FIELD_BOX}>
                  <span className={FIELD_LABEL}>To</span>
                  <input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="customer@example.com" className={FIELD_INPUT} />
                </label>
                <label className={FIELD_BOX}>
                  <span className={FIELD_LABEL}>Subject</span>
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} className={FIELD_INPUT} />
                </label>
                <label className={FIELD_BOX}>
                  <span className={FIELD_LABEL}>Message</span>
                  <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} className={`${FIELD_INPUT} resize-none leading-snug`} />
                </label>
                <div className="flex justify-between border-b border-[var(--doc-line)] py-2.5 text-[13px]">
                  <span className="text-[var(--doc-muted)]">Attach PDF</span>
                  <span className="font-medium text-[var(--doc-accent-strong)]">On</span>
                </div>
                {state.status === "error" && <p role="alert" className="text-[13px] text-[var(--doc-danger)]">{state.message}</p>}
                <button type="button" disabled={!canEmail} onClick={sendEmail} className={`${PILL_DARK} !mt-3 w-full py-3.5 text-[15px]`}>
                  {state.status === "sending" ? "Sending…" : `Send to ${firstName} · ${total}`}
                </button>
              </>
            ) : (
              <>
                <label className={FIELD_BOX}>
                  <span className={FIELD_LABEL}>To</span>
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" className={FIELD_INPUT} />
                </label>
                <label className={FIELD_BOX}>
                  <span className={FIELD_LABEL}>Message</span>
                  <textarea value={smsText} onChange={(e) => setSmsText(e.target.value)} rows={5} className={`${FIELD_INPUT} resize-none leading-snug`} />
                </label>
                <p className="py-1 text-[12.5px] text-[var(--doc-muted)]">Opens your phone&apos;s messages app with this text. You press send there.</p>
                {canText && smsPhone ? (
                  <a href={buildSmsHref(smsPhone, smsText)} onClick={() => window.setTimeout(onClose, 300)} className={`${PILL_DARK} !mt-3 w-full py-3.5 text-[15px]`}>
                    Text {firstName} · {total}
                  </a>
                ) : (
                  <button type="button" disabled className={`${PILL_DARK} !mt-3 w-full py-3.5 text-[15px]`}>
                    {smsPhone ? `Text ${firstName}` : "Add a phone number"}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
