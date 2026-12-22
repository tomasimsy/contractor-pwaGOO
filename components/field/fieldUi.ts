/**
 * Shared look and formatting for the "OSR Estimates" app (/field).
 * Colours are the app's existing --doc-* tokens and the estimate status
 * colours already used by the Estimates spreadsheet page.
 */
import type { EstimateStatus } from "@/lib/services";
import { formatMoney } from "@/lib/format";

export const FIELD_BASE = "/field";

export const STATUS_LABEL: Record<EstimateStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  approved: "Approved",
  rejected: "Rejected",
  converted_to_invoice: "Invoiced",
};

/** Status ring (left of a row) and tag (right of a row). */
export const STATUS_STYLE: Record<EstimateStatus, { ring: string; tag: string; dot?: boolean }> = {
  draft: { ring: "border-[#6B6B6B]", tag: "bg-[#ECEAE6] text-[#4A4A4A]" },
  sent: { ring: "border-[#B7791F]", tag: "bg-[#FCE8CC] text-[#7A4E12]" },
  viewed: { ring: "border-[#B7791F]", tag: "bg-[#FCE8CC] text-[#7A4E12]", dot: true },
  approved: { ring: "border-[#2A4F72]", tag: "bg-[#DCE8F4] text-[#2A4F72]" },
  rejected: { ring: "border-[#8A2B20]", tag: "bg-[#F6DAD6] text-[#8A2B20]" },
  converted_to_invoice: { ring: "border-[#2F5D2A]", tag: "bg-[#DDEBD9] text-[#2F5D2A]" },
};

/** Statuses that make up the "Active" list. */
export const ACTIVE_STATUSES: EstimateStatus[] = ["draft", "sent", "viewed", "approved"];

/** Money without ".00" on whole dollars, for lists and summary figures. */
export const money = (n: number) => formatMoney(n).replace(/\.00$/, "");

const time = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/, "");

function dayDiff(d: Date, now = new Date()) {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** "today 8:40", "yesterday", "3 days ago", "Dec 3". */
export function relativeLong(iso: string): string {
  const d = new Date(iso);
  const days = dayDiff(d);
  if (days <= 0) return `today ${time(d)}`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "today 8:40", "Mon", "Dec 3": the compact desktop form. */
export function relativeShort(iso: string): string {
  const d = new Date(iso);
  const days = dayDiff(d);
  if (days <= 0) return `today ${time(d)}`;
  if (days < 7) return d.toLocaleDateString("en-US", { weekday: "short" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** What happened last, in words: "Created", "Edited", "Sent", "Viewed", "Approved". */
export function activityVerb(status: EstimateStatus, createdAt: string, updatedAt: string): string {
  if (status === "draft") return Math.abs(new Date(updatedAt).getTime() - new Date(createdAt).getTime()) < 60_000 ? "Created" : "Edited";
  return STATUS_LABEL[status];
}

export const todayLabel = () => new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" }).replace(/^(\w+)/, "$1,");

/** Dark pill: the one primary action on a screen. */
export const PILL_DARK =
  "inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--doc-ink)] font-semibold text-[var(--doc-surface)] hover:opacity-90 disabled:opacity-50";
/** Outline pill: secondary actions. */
export const PILL_OUTLINE =
  "inline-flex items-center justify-center rounded-full border border-[var(--doc-line)] bg-[var(--doc-surface)] font-semibold text-[var(--doc-ink)] hover:bg-[var(--doc-tint)] disabled:opacity-50";
/** White rounded surface used for rows and panels. */
export const SURFACE = "rounded-[14px] bg-[var(--doc-surface)] shadow-[0_0_0_1px_rgba(27,36,48,0.06),0_1px_2px_rgba(27,36,48,0.04)]";
/** Small uppercase section label. */
export const SECTION_LABEL = "text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--doc-muted)]";
/** Small "Send" chip on draft rows. */
export const SEND_CHIP =
  "rounded-lg bg-[var(--doc-accent-tint)] px-2.5 py-1 text-[12.5px] font-semibold text-[var(--doc-accent-strong)] hover:bg-[var(--doc-accent)] hover:text-white";

/** Milliseconds since an ISO time. */
export const ageMs = (iso: string) => Date.now() - new Date(iso).getTime();
