"use client";

import { useState } from "react";
import { Copy, Check, MessageSquare, ExternalLink } from "lucide-react";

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
  phoneCompact = false,
}: {
  portalUrl: string;
  clientName: string | null;
  clientPhone: string | null;
  clientEmail: string | null;
  documentLabel: string;
  companyName?: string | null;
  /** Phones: hide SMS here (it is in the estimate's bottom action bar). */
  phoneCompact?: boolean;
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
      <div className={`grid gap-1 ${phoneCompact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-3"}`}>
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-5 items-center justify-center gap-0.5 rounded border border-[#E2E5E0] bg-white px-1.5 text-[9px] font-medium text-[#0B5F5E] hover:bg-[#F8F9F7]"
        >
          {copied ? <Check className="size-2.5" /> : <Copy className="size-2.5" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>

        {phone ? (
          <a
            href={buildSmsHref(phone, smsBody)}
            className={`${phoneCompact ? "hidden sm:inline-flex" : "inline-flex"} h-5 items-center justify-center gap-0.5 rounded bg-[#0B5F5E] px-1.5 text-[9px] font-medium text-white hover:bg-[#0B6666]`}
          >
            <MessageSquare className="size-2.5" /> SMS
          </a>
        ) : (
          <span
            className={`${phoneCompact ? "hidden sm:inline-flex" : "inline-flex"} h-5 cursor-not-allowed items-center justify-center gap-0.5 rounded border border-[#E2E5E0] bg-[#F8F9F7] px-1.5 text-[9px] font-medium text-[#8A93A0]`}
            title="No phone number on file"
          >
            <MessageSquare className="size-2.5" /> SMS
          </span>
        )}

        <a
          href={portalUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-5 items-center justify-center gap-0.5 rounded border border-[#E2E5E0] bg-white px-1.5 text-[9px] font-medium text-[#0B5F5E] hover:bg-[#F8F9F7]"
        >
          <ExternalLink className="size-2.5" /> Preview
        </a>
      </div>

      {/* URL display - super compact */}
      <div className="rounded bg-[#F8F9F7] px-1.5 py-0.5">
        <p
          className="truncate font-mono text-[9px] text-[#0B5F5E]"
          title={portalUrl}
        >
          {maskPortalUrl(portalUrl)}
        </p>
      </div>

      {error && (
        <p className="text-[9px] text-rose-600">{error}</p>
      )}
      
      {!phone && (
        <p className="text-[8px] text-[#0B5F5E]">
          No phone on file
        </p>
      )}
    </div>
  );
}