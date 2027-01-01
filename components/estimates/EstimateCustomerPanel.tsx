"use client";

/**
 * Everything done with the customer on one estimate: signature, portal link,
 * email, text, mark as sent, editable copy and the emails already sent. The
 * Customer panel of the full estimate page and the Customer tab of the drawer.
 *
 * Renders a list of sections; the caller wraps and spaces them. The signature
 * state belongs to the caller, because the full page reloads around this.
 */
import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { EmailHistoryPanel } from "@/components/estimates/EmailHistoryPanel";
import { SignaturePad } from "@/components/estimates/SignaturePad";
import { NEUTRAL_BTN_SM } from "@/components/estimates/cardTheme";
import { SharePortalPanel } from "@/components/portal/SharePortalPanel";
import { displayDate } from "@/lib/formatDate";
import type { Client } from "@/lib/services/clientService";
import type { Estimate } from "@/lib/services/estimateService";

const PANEL_HEADING = "text-sm font-semibold text-[var(--doc-ink)]";

export type SignatureNotice = { tone: "error" | "success"; message: string };

export function EstimateCustomerPanel({
  estimate, client, portalOrigin, canMarkSent, emailsKey, signing, onSigningChange, signatureBusy, signatureNotice, paid, onSign, onRemoveSignature, onEmail, onMarkSent,
}: {
  estimate: Estimate;
  client: Client | null;
  portalOrigin: string;
  /** Not sent yet, as far as the app knows. */
  canMarkSent: boolean;
  /** Change it to read the sent emails again. */
  emailsKey: number;
  /** The signature pad is showing. */
  signing: boolean;
  onSigningChange: (open: boolean) => void;
  signatureBusy: boolean;
  signatureNotice: SignatureNotice | null;
  /** A payment is recorded, so the signature can't be replaced. */
  paid: boolean;
  onSign: (signature: NonNullable<Estimate["signature"]>) => Promise<{ ok: boolean; message?: string }>;
  onRemoveSignature: () => void;
  onEmail: () => void;
  onMarkSent: () => void;
}) {
  const [copyLinkState, setCopyLinkState] = useState<"idle" | "working" | "copied" | "error">("idle");
  const [copyLinkUrl, setCopyLinkUrl] = useState<string | null>(null);
  const signedOn = estimate.signature ? displayDate(estimate.signature.date) : null;
  const portalUrl = estimate.customerToken ? `${portalOrigin}/portal/${estimate.id}?token=${encodeURIComponent(estimate.customerToken)}` : null;

  return (
    <>
      <section>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className={`break-words ${PANEL_HEADING}`}>{client?.name ?? "No client attached"}</h2>
            <p className="text-xs text-[var(--doc-muted)]">{signedOn ? `Signed ${signedOn}` : "Not signed"}</p>
          </div>
          <button
            type="button"
            aria-expanded={signing}
            onClick={() => onSigningChange(!signing)}
            className={NEUTRAL_BTN_SM}
          >
            {signing ? "Close" : estimate.signature ? "Manage signature" : "Sign here"}
          </button>
        </div>
        {signing && (
          <div className="mt-3">
            {signatureNotice && (
              <div
                role="status"
                className={`mb-2 rounded border px-2 py-1 text-xs ${
                  signatureNotice.tone === "error"
                    ? "border-[var(--doc-danger)]/30 bg-[var(--doc-danger-tint)] text-[var(--doc-danger)]"
                    : "border-[var(--doc-line)] bg-[var(--doc-tint)] text-[var(--doc-muted)]"
                }`}
              >
                {signatureNotice.message}
              </div>
            )}
            <div className={signatureBusy ? "pointer-events-none opacity-60" : ""}>
              <SignaturePad
                existingSignature={estimate.signature}
                // Not after removing one: the notice has to be read first.
                startOpen={!estimate.signature && !signatureNotice}
                onSave={onSign}
                onRemove={onRemoveSignature}
                resignBlockedReason={
                  paid
                    ? "A payment is recorded on this estimate's invoice, so the signature can't be replaced. Void or refund the payment first."
                    : null
                }
                resignNote="Saving replaces the current signature. An unpaid invoice is archived and a new one is made from this estimate."
              />
            </div>
          </div>
        )}
      </section>

      <section>
        <h2 className={`mb-2 ${PANEL_HEADING}`}>Customer link</h2>
        {portalUrl ? (
          <SharePortalPanel
            portalUrl={portalUrl}
            clientName={client?.name ?? null}
            clientPhone={client?.phone ?? null}
            clientEmail={client?.email ?? null}
            documentLabel="estimate"
            onEmail={onEmail}
          />
        ) : (
          <p className="text-xs text-[var(--doc-muted)]">No customer link yet. Open Edit and save to create one.</p>
        )}
        {/* A text or a paper copy: the app can't see it arrive. */}
        {canMarkSent && (
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-[var(--doc-muted)]">
            <span>Texted it or handed it over?</span>
            <button type="button" onClick={onMarkSent} className={NEUTRAL_BTN_SM}>Mark as sent</button>
          </div>
        )}
      </section>

      {/* Editable PDF copy: a separate link from the portal. Whoever
          opens it can change any text and save their own PDF; it can't
          sign or approve, and edits never reach this estimate. */}
      <section>
        <div className="flex items-center justify-between gap-2">
          <h2 className={PANEL_HEADING}>Editable PDF copy</h2>
          <div className="flex shrink-0 gap-1">
            <button
              type="button"
              disabled={copyLinkState === "working"}
              onClick={async () => {
                setCopyLinkState("working");
                try {
                  const res = await fetch(`/api/estimates/${estimate.id}/editable-link`, { method: "POST" });
                  const body = await res.json();
                  if (!res.ok || !body.path) throw new Error(body.error || "failed");
                  const url = `${portalOrigin}${body.path}`;
                  setCopyLinkUrl(url);
                  try { await navigator.clipboard.writeText(url); } catch { /* link still shown below */ }
                  setCopyLinkState("copied");
                  window.setTimeout(() => setCopyLinkState((s) => (s === "copied" ? "idle" : s)), 2500);
                } catch {
                  setCopyLinkState("error");
                }
              }}
              className={NEUTRAL_BTN_SM}
            >
              {copyLinkState === "copied" ? <Check className="size-2.5" /> : <Copy className="size-2.5" />}
              <span>{copyLinkState === "working" ? "Creating…" : copyLinkState === "copied" ? "Copied" : "Copy link"}</span>
            </button>
            {copyLinkUrl && (
              <a href={copyLinkUrl} target="_blank" rel="noreferrer" className={NEUTRAL_BTN_SM}>
                <ExternalLink className="size-2.5" /> Open
              </a>
            )}
          </div>
        </div>
        <p className="mt-1.5 text-xs leading-snug text-[var(--doc-muted)]">
          {copyLinkState === "error"
            ? <span className="text-[var(--doc-danger)]">Couldn&apos;t create the link. Try again.</span>
            : "Anyone with this link can change names, phone, email or any text and save their own PDF. Can't sign. Your estimate stays as is. Expires in 30 days."}
        </p>
      </section>

      <section>
        <h2 className={`mb-2 ${PANEL_HEADING}`}>Emails sent</h2>
        <EmailHistoryPanel key={emailsKey} estimateId={estimate.id} />
      </section>
    </>
  );
}
