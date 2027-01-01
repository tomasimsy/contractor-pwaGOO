"use client";

import { useState } from "react";
import { Copy, Check, Mail, MessageSquare, ExternalLink } from "lucide-react";
import { NEUTRAL_BTN_SM, PRIMARY_BTN_SM, SM_BTN_BASE } from "@/components/estimates/cardTheme";

// Exported so other "text the customer a link" spots (e.g. EstimateDetail's
// header toolbar SMS button) build the exact same sms: URI instead of a
// second, possibly-drifting implementation.
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits.length > 4 ? digits : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits.length >= 7 ? digits : null;
}

export function buildSmsHref(phone: string, body: string): string {
  const isAppleDevice = typeof navigator !== "undefined" && /iP(hone|ad|od)|Macintosh/.test(navigator.userAgent);
  return `sms:${phone}${isAppleDevice ? "&" : "?"}body=${encodeURIComponent(body)}`;
}

function maskPortalUrl(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    return `${host}${pathname.replace(/\/[^/]*$/, "/…")}`;
  } catch {
    return url;
  }
}

export function SharePortalPanel({
  portalUrl,
  clientName,
  clientPhone,
  clientEmail,
  documentLabel,
  companyName,
  onEmail,
}: {
  portalUrl: string;
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  documentLabel: string;
  companyName?: string | null;
  /** Adds an Email button first. Every button is plain then: the page that
   * passes this already has its one green button. */
  onEmail?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phone = normalizePhone(clientPhone);
  const greeting = clientName ? `Hi ${clientName.split(" ")[0]}, ` : "Hi, ";
  const from = companyName ? ` from ${companyName}` : "";
  const smsBody = `${greeting}here's your ${documentLabel}${from}. You can review, approve, and download it here: ${portalUrl}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(portalUrl);
      setCopied(true);
      setError(null);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Couldn't copy automatically. Use the link below.");
    }
  }

  return (
    <div className="space-y-1.5">
      {/* Action buttons - super compact */}
      <div className={`grid gap-1 ${onEmail ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
        {onEmail && (
          <button type="button" onClick={onEmail} className={NEUTRAL_BTN_SM}>
            <Mail className="size-2.5" /> Email
          </button>
        )}
        <button
          type="button"
          onClick={copy}
          className={NEUTRAL_BTN_SM}
        >
          {copied ? <Check className="size-2.5" /> : <Copy className="size-2.5" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>

        {phone ? (
          <a
            href={buildSmsHref(phone, smsBody)}
            className={onEmail ? NEUTRAL_BTN_SM : PRIMARY_BTN_SM}
          >
            <MessageSquare className="size-2.5" /> SMS
          </a>
        ) : (
          <span
            className={`inline-flex ${SM_BTN_BASE} cursor-not-allowed border-[var(--doc-line)] bg-[var(--doc-tint)] font-medium text-[var(--doc-hint)]`}
            title="No phone number on file"
          >
            <MessageSquare className="size-2.5" /> SMS
          </span>
        )}

        <a
          href={portalUrl}
          target="_blank"
          rel="noreferrer"
          className={NEUTRAL_BTN_SM}
        >
          <ExternalLink className="size-2.5" /> Preview
        </a>
      </div>

      {/* URL display - super compact */}
      <div className="rounded bg-[var(--doc-tint)] px-1.5 py-0.5">
        <p
          className="truncate font-mono text-[11px] text-[var(--doc-accent-strong)]"
          title={portalUrl}
        >
          {maskPortalUrl(portalUrl)}
        </p>
      </div>

      {error && (
        <p className="text-[11px] text-[var(--doc-danger)]">{error}</p>
      )}
      
      {!phone && (
        <p className="text-[11px] text-[var(--doc-accent-strong)]">
          No phone on file
        </p>
      )}
    </div>
  );
}