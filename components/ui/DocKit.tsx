/**
 * Shared pieces for the redesigned estimate pages (the new layout from the
 * design file: white cards on a cool background, Fraunces headings, Inter
 * body, one teal action colour). Presentation only: no data or handlers.
 */
import type { ReactNode } from "react";
import { buttonClass } from "./Button";

/** A white bordered card with an optional heading row. */
export function DocCard({
  title,
  aside,
  children,
  className = "",
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-5 ${className}`}>
      {(title || aside) && (
        <div className="mb-3 flex items-center gap-2">
          {title && <h2 className="font-[family-name:var(--font-doc-display)] text-base font-semibold text-[var(--doc-ink)]">{title}</h2>}
          {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Small rounded status label. `tone` picks the colour pair. */
export function DocPill({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: "neutral" | "done" | "signed" | "warning" | "danger";
  className?: string;
}) {
  const tones = {
    neutral: "bg-[var(--doc-tint)] text-[var(--doc-muted)]",
    signed: "bg-[var(--doc-accent-tint)] text-[var(--doc-accent-strong)]",
    done: "bg-[var(--doc-accent)] text-white",
    warning: "bg-[var(--doc-notice)] text-[var(--doc-notice-text)]",
    danger: "bg-[var(--doc-danger-tint)] text-[var(--doc-danger)]",
  };
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${tones[tone]} ${className}`}>{children}</span>;
}

/** The completed banner shown under the document title once a job is done. */
export function CompletedBanner({ text }: { text: ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-[var(--doc-accent-tint)] px-3.5 py-2.5 text-sm font-semibold text-[var(--doc-accent-strong)]">
      <span aria-hidden="true">&#10003;</span>
      <span>{text}</span>
    </div>
  );
}

/**
 * Button styles used in the action bars. These now derive from the shared
 * buttonClass() so the app has a single button definition and one height —
 * the estimate action bars used to be 2px taller with 14px text, which is
 * the inconsistency this removes.
 */
export const DOC_BUTTON = buttonClass("secondary");
export const DOC_BUTTON_PRIMARY = buttonClass("primary");
export const DOC_BUTTON_TEAL = buttonClass("teal");
export const DOC_BUTTON_DANGER = buttonClass("danger");
