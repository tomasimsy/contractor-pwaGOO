"use client";

/**
 * Reusable stat tile — two per row on a phone, one row on desktop.
 *
 * Color-coded by `tone`: a colored left border + a tinted icon chip,
 * so the row of tiles reads at a glance (green = good/money in, red =
 * needs action, amber = money out, blue = collected/informational) —
 * not just the value text, which is all the previous version colored.
 *
 * `dark`: an opt-in second palette for the Dashboard's forest-green
 * theme — default false, so the Team page's own (light) usage of this
 * same component is completely unaffected. Never a global dark-mode
 * toggle; just a second, explicit style set this one page opts into.
 */
import { TrendingUp, TrendingDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";

const TONE_STYLES: Record<
  "neutral" | "success" | "danger" | "warning" | "info",
  { border: string; iconBg: string; iconText: string; valueText: string }
> = {
  neutral: { border: "border-l-border", iconBg: "bg-muted", iconText: "text-muted-foreground", valueText: "text-foreground" },
  success: { border: "border-l-emerald-500", iconBg: "bg-emerald-100", iconText: "text-emerald-700", valueText: "text-success" },
  danger: { border: "border-l-rose-500", iconBg: "bg-rose-100", iconText: "text-rose-700", valueText: "text-danger" },
  warning: { border: "border-l-amber-500", iconBg: "bg-amber-100", iconText: "text-amber-700", valueText: "text-warning-foreground" },
  info: { border: "border-l-blue-500", iconBg: "bg-blue-100", iconText: "text-blue-700", valueText: "text-foreground" },
};

const DARK_TONE_STYLES: typeof TONE_STYLES = {
  neutral: { border: "border-l-emerald-800/60", iconBg: "bg-white/[0.06]", iconText: "text-emerald-300/80", valueText: "text-emerald-50" },
  success: { border: "border-l-emerald-400", iconBg: "bg-emerald-400/15", iconText: "text-emerald-300", valueText: "text-emerald-50" },
  danger: { border: "border-l-rose-400", iconBg: "bg-rose-400/15", iconText: "text-rose-300", valueText: "text-rose-300" },
  warning: { border: "border-l-amber-400", iconBg: "bg-amber-400/15", iconText: "text-amber-300", valueText: "text-emerald-50" },
  info: { border: "border-l-sky-400", iconBg: "bg-sky-400/15", iconText: "text-sky-300", valueText: "text-emerald-50" },
};

export function StatCard({
  label,
  value,
  icon: Icon,
  tone = "neutral",
  hint,
  size = "sm",
  trendPercent,
  trendUpIs = "good",
  dark = false,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
  tone?: "neutral" | "success" | "danger" | "warning" | "info";
  hint?: string;
  size?: "sm" | "md";
  /** Optional period-over-period % change — renders as a small
   * up/down pill before the hint, matching the label's own tinted-chip
   * language. Omit entirely (not 0) when there's no real prior-period
   * figure to compare against; never pass a fabricated number. */
  trendPercent?: number | null;
  /** Whether a rise is good news. Costs pass "bad", so a rise reads red. */
  trendUpIs?: "good" | "bad";
  /** Opt into the dark forest-green palette — see file header. */
  dark?: boolean;
}) {
  const t = dark ? DARK_TONE_STYLES[tone] : TONE_STYLES[tone];
  const hasTrend = trendPercent !== undefined && trendPercent !== null;
  const trendUp = hasTrend && trendPercent >= 0;
  const trendGood = trendUp === (trendUpIs === "good");

  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden rounded-md border border-l-4 ${t.border} ${
        dark ? "border-white/[0.06] bg-white/[0.03]" : "border-border bg-card"
      } px-2.5 py-2 shadow-xs`}
    >
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0">
          {/* Header row: tinted icon chip + label */}
          <div className={`flex items-start gap-1.5 text-[12px] font-medium leading-4 ${dark ? "text-emerald-200/80" : "text-muted-foreground"}`}>
            <span className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full ${t.iconBg}`}>
              <Icon className={`size-2.5 ${t.iconText}`} />
            </span>
            <span>{label}</span>
          </div>

          <div
            className={`mt-1 text-[15px] font-bold leading-tight tabular-nums sm:text-base ${t.valueText}`}
          >
            {value}
          </div>
        </div>
      </div>

      {(hint || hasTrend) && (
        <div className={`mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] leading-4 ${dark ? "text-emerald-200/70" : "text-muted-foreground"}`}>
          {hasTrend && (
            <span
              className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums ${
                dark
                  ? trendGood ? "bg-emerald-400/15 text-emerald-300" : "bg-rose-400/15 text-rose-300"
                  : trendGood ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
              }`}
            >
              {trendUp ? <TrendingUp className="size-2.5" /> : <TrendingDown className="size-2.5" />}
              <span className="sr-only">{trendUp ? "Up" : "Down"} </span>
              {Math.abs(trendPercent).toFixed(1)}%
            </span>
          )}
          {hint}
        </div>
      )}
    </div>
  );
}

export function StatCardSkeleton({ className = "", dark = false }: { className?: string; dark?: boolean }) {
  return (
    <div
      className={`flex flex-col justify-between rounded-md border px-2.5 py-2 shadow-xs ${
        dark ? "border-white/[0.06] bg-white/[0.03]" : "border-border bg-card"
      } ${className}`}
    >
      <div className="flex items-center gap-0.5">
        <div className={`size-2.5 animate-pulse rounded ${dark ? "bg-white/10" : "bg-muted"}`} />
        <div className={`h-2 w-10 animate-pulse rounded ${dark ? "bg-white/10" : "bg-muted"}`} />
      </div>
      <div className={`mt-1 h-3 w-12 animate-pulse rounded ${dark ? "bg-white/10" : "bg-muted"}`} />
    </div>
  );
}
