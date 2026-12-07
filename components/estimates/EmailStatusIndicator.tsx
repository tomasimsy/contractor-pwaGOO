/**
 * The email status indicator, shown everywhere an estimate's email status
 * appears: a colored dot WITH its word beside it, always visible. (It used to
 * be a 6px dot whose meaning only appeared on hover, which no one on a phone
 * can see.) One palette and one set of words, from lib/email/emailTracking.ts,
 * so the list, the detail page and the history panel never disagree.
 *
 *   gray   Sent          blue   Delivered     amber  Opened
 *   green  Clicked       red    Bounced / Marked as spam / Failed
 */
import { cn } from "@/lib/utils";
import {
  EMAIL_STATUS_DOT_COLOR,
  EMAIL_STATUS_DOT_LABEL,
  type EstimateEmailStatus,
} from "@/lib/email/emailTracking";

/** What each status means, in plain words (used as the hover text and the legend). */
export const EMAIL_STATUS_MEANING: Record<EstimateEmailStatus, string> = {
  sent: "Sent: the email left our system",
  delivered: "Delivered: it reached the customer's inbox",
  opened: "Opened: the customer opened the email",
  clicked: "Clicked: the customer opened the estimate link",
  bounced: "Bounced: the address didn't accept it",
  complained: "Marked as spam by the customer",
  failed: "Failed: it could not be sent",
};

export function EmailStatusChip({
  status,
  tone = "light",
  className,
}: {
  status: EstimateEmailStatus;
  /** "dark" for use on the dark green mobile cards. "plain" has no pill, for tight spots. */
  tone?: "light" | "dark" | "plain";
  className?: string;
}) {
  return (
    <span
      title={EMAIL_STATUS_MEANING[status]}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold leading-none",
        tone !== "plain" && "rounded-full px-1.5 py-1",
        tone === "light" && "bg-white text-foreground/80 ring-1 ring-border",
        tone === "dark" && "bg-white/15 text-white ring-1 ring-white/25",
        className
      )}
    >
      <span className={cn("size-2 shrink-0 rounded-full", EMAIL_STATUS_DOT_COLOR[status])} aria-hidden="true" />
      <span className="sr-only">Email </span>
      {EMAIL_STATUS_DOT_LABEL[status]}
    </span>
  );
}

const LEGEND_ORDER: EstimateEmailStatus[] = ["sent", "delivered", "opened", "clicked", "bounced"];

/** A one-line key to the colors, shown above the estimates list. */
export function EmailStatusLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground", className)} aria-label="Email status colors">
      <span className="font-semibold text-foreground/70">Email status:</span>
      {LEGEND_ORDER.map((status) => (
        <span key={status} className="inline-flex items-center gap-1" title={EMAIL_STATUS_MEANING[status]}>
          <span className={cn("size-2 rounded-full", EMAIL_STATUS_DOT_COLOR[status])} aria-hidden="true" />
          {status === "bounced" ? "Bounced / failed" : EMAIL_STATUS_DOT_LABEL[status]}
        </span>
      ))}
    </div>
  );
}
