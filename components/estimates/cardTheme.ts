/**
 * Control styles for the estimate's money and assignment cards. Colours are the
 * shared --doc-* tokens from app/globals.css, so they follow dark mode:
 *   accent  active tab, Assign
 *   tint    card body, table header
 *   notice  count badges, tags, row hover
 * Red is used only for Remove and Clear tab on hover.
 * Controls are 44px tall below lg (fingers) and compact above it.
 */

/** Card body surface. */
export const CARD = "rounded-[10px] border border-[var(--doc-line)] bg-[var(--doc-tint)] p-4";

/** Field label above a control. */
export const LABEL = "mb-1 block text-xs font-medium text-[var(--doc-muted)]";

/** Select, text and number inputs. */
export const FIELD =
  "h-11 lg:h-[38px] w-full rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-sm text-[var(--doc-ink)] placeholder:text-[var(--doc-hint)] outline-none transition-colors focus:border-[var(--doc-accent)] focus:ring-[3px] focus:ring-[var(--doc-accent)]/15";

/** Tab button: a 3- or 4-column row, one active at a time. */
export const TAB_BASE =
  "flex h-11 lg:h-[34px] min-w-0 items-center justify-center gap-1 rounded-md border px-1 text-xs whitespace-nowrap transition-colors sm:px-2 sm:text-[13px]";
export const TAB_ACTIVE = "border-[var(--doc-accent-hover)] bg-[var(--doc-accent)] font-semibold text-white";
export const TAB_IDLE = "border-[var(--doc-line)] bg-[var(--doc-surface)] font-medium text-[var(--doc-ink)] hover:border-[var(--doc-accent)] hover:bg-[var(--doc-tint)]";

/** Count pill on a tab: gold, plain when its tab is active. */
/* Two full class strings, never one plus an override: conflicting colour
 * utilities on one element let the soft tint win over the active fill. */
export const COUNT_BADGE =
  "rounded-full border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-1.5 text-[11px] leading-4 font-semibold tabular-nums text-[var(--doc-notice-text)]";
export const COUNT_BADGE_ACTIVE =
  "rounded-full border border-[var(--doc-notice-line)] bg-[var(--doc-surface)] px-1.5 text-[11px] leading-4 font-semibold tabular-nums text-[var(--doc-accent-strong)]";

/** Item tag pill, e.g. "Lead" or "Final". */
export const TAG_PILL =
  "inline-flex shrink-0 items-center rounded-full border border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-2 py-px text-[11px] font-medium text-[var(--doc-notice-text)]";

/* Small buttons. The shape has no display class, so a caller can add
 * `hidden sm:inline-flex` without two display utilities fighting. */
const SM_BTN =
  "h-11 lg:h-7 shrink-0 items-center justify-center gap-1 rounded-md border px-2.5 text-xs font-semibold transition-[transform,background-color] enabled:active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-45";
export const SM_PRIMARY = "border-[var(--doc-accent-hover)] bg-[var(--doc-accent)] text-white enabled:hover:bg-[var(--doc-accent-hover)]";
export const SM_NEUTRAL = "border-[var(--doc-line)] bg-[var(--doc-surface)] font-medium text-[var(--doc-ink)] hover:bg-[var(--doc-tint)]";
export const SM_BTN_BASE = SM_BTN;

/** Primary action with a bottom lip and a press shift. */
export const PRIMARY_BTN =
  "h-11 lg:h-[38px] shrink-0 rounded-md border border-[var(--doc-accent-hover)] bg-[var(--doc-accent)] px-4 text-sm font-semibold text-white shadow-[0_2px_0_var(--doc-accent-hover)] transition-[transform,box-shadow,background-color] enabled:hover:bg-[var(--doc-accent-hover)] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:cursor-not-allowed disabled:opacity-45";
export const PRIMARY_BTN_SM = `inline-flex ${SM_BTN} ${SM_PRIMARY}`;
export const NEUTRAL_BTN_SM = `inline-flex ${SM_BTN} ${SM_NEUTRAL}`;

/** Remove on a row: neutral, red on hover. */
export const REMOVE_BTN =
  "h-11 lg:h-7 shrink-0 rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2.5 text-xs font-medium text-[var(--doc-ink)] shadow-[0_2px_0_var(--doc-line)] transition-[transform,box-shadow,color,background-color,border-color] hover:border-[var(--doc-danger)]/40 hover:bg-[var(--doc-danger-tint)] hover:text-[var(--doc-danger)] hover:shadow-[0_2px_0_var(--doc-danger)] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:opacity-40";

/** Clear tab in the tab row: neutral, red on hover. */
export const CLEAR_BTN =
  "h-11 lg:h-[34px] shrink-0 rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-xs font-semibold text-[var(--doc-ink)] shadow-[0_2px_0_var(--doc-line)] transition-[transform,box-shadow,color,background-color,border-color] hover:border-[var(--doc-danger)]/40 hover:bg-[var(--doc-danger-tint)] hover:text-[var(--doc-danger)] hover:shadow-[0_2px_0_var(--doc-danger)] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:opacity-40";

/** Table: a bordered box, a tinted header row, gold row hover. */
export const TABLE = "overflow-hidden rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)]";
export const TABLE_HEAD =
  "flex items-center justify-between border-b border-[var(--doc-line)] bg-[var(--doc-tint)] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--doc-accent-strong)]";
export const TABLE_ROW = "bg-[var(--doc-surface)] px-3 py-2.5 transition-colors hover:bg-[var(--doc-notice)]";

/** Dashed box when a tab has nothing assigned. */
export const EMPTY =
  "rounded-md border border-dashed border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 py-5 text-center text-sm text-[var(--doc-muted)]";
