/**
 * One palette and one set of control styles for the estimate's money and
 * assignment cards. Three colours only:
 *   green  #17794f (dark #105a3a)  active tab, Assign, table header accents
 *   mint   #f6fbf8 / #e3f2ea / #c5e3d3  card body, table header, hairlines
 *   gold   #c98a1a (soft #fef6e4, border #f3d59b)  count badges, tags, row hover
 * Red is used only for Remove and Clear tab on hover.
 */

/** Card body surface. */
export const CARD = "rounded-[10px] border border-[#c5e3d3] bg-[#f6fbf8] p-4";

/** Field label above a control. */
export const LABEL = "mb-1 block text-xs font-medium text-[#4b6358]";

/** Select, text and number inputs. */
export const FIELD =
  "h-[38px] w-full rounded-md border border-[#c5e3d3] bg-white px-3 text-sm text-[#0f1f18] placeholder:text-[#4b6358]/60 outline-none transition-colors focus:border-[#17794f] focus:ring-[3px] focus:ring-[#17794f]/15";

/** Tab button: a 3- or 4-column row, one active at a time. */
export const TAB_BASE =
  "flex h-[34px] min-w-0 items-center justify-center gap-1 rounded-md border px-1 text-xs whitespace-nowrap transition-colors sm:px-2 sm:text-[13px]";
export const TAB_ACTIVE = "border-[#105a3a] bg-[#17794f] font-semibold text-white";
export const TAB_IDLE = "border-[#c5e3d3] bg-white font-medium text-[#0f1f18] hover:border-[#17794f] hover:bg-[#e3f2ea]";

/** Count pill on a tab: gold, inverted when its tab is active. */
/* Two full class strings, never one plus an override: conflicting colour
 * utilities on one element let the soft tint win over the active fill. */
export const COUNT_BADGE =
  "rounded-full border border-[#f3d59b] bg-[#fef6e4] px-1.5 text-[11px] leading-4 font-semibold tabular-nums text-[#8a5a07]";
export const COUNT_BADGE_ACTIVE =
  "rounded-full border border-[#c98a1a] bg-[#c98a1a] px-1.5 text-[11px] leading-4 font-semibold tabular-nums text-white";

/** Item tag pill, e.g. "Lead" or "Final". */
export const TAG_PILL =
  "inline-flex shrink-0 items-center rounded-full border border-[#f3d59b] bg-[#fef6e4] px-2 py-px text-[11px] font-medium text-[#8a5a07]";

/* Small buttons. The shape has no display class, so a caller can add
 * `hidden sm:inline-flex` without two display utilities fighting. */
const SM_BTN =
  "h-8 shrink-0 items-center justify-center gap-1 rounded-md border px-3 text-xs font-semibold transition-[transform,box-shadow,background-color] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:cursor-not-allowed disabled:opacity-45";
export const SM_PRIMARY = "border-[#105a3a] bg-[#17794f] text-white shadow-[0_2px_0_#105a3a] enabled:hover:bg-[#105a3a]";
export const SM_NEUTRAL = "border-[#c5e3d3] bg-white font-medium text-[#0f1f18] shadow-[0_2px_0_#c5e3d3] hover:bg-[#e3f2ea]";
export const SM_BTN_BASE = SM_BTN;

/** Primary action with a bottom lip and a press shift. */
export const PRIMARY_BTN =
  "h-[38px] shrink-0 rounded-md border border-[#105a3a] bg-[#17794f] px-4 text-sm font-semibold text-white shadow-[0_2px_0_#105a3a] transition-[transform,box-shadow,background-color] enabled:hover:bg-[#105a3a] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:cursor-not-allowed disabled:opacity-45";
export const PRIMARY_BTN_SM = `inline-flex ${SM_BTN} ${SM_PRIMARY}`;
export const NEUTRAL_BTN_SM = `inline-flex ${SM_BTN} ${SM_NEUTRAL}`;

/** Remove on a row: neutral, red on hover. */
export const REMOVE_BTN =
  "h-7 shrink-0 rounded-md border border-[#c5e3d3] bg-white px-2.5 text-xs font-medium text-[#0f1f18] shadow-[0_2px_0_#c5e3d3] transition-[transform,box-shadow,color,background-color,border-color] hover:border-[#fca5a5] hover:bg-[#fef2f2] hover:text-[#b91c1c] hover:shadow-[0_2px_0_#dc2626] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:opacity-40";

/** Clear tab in the tab row: neutral, red on hover. */
export const CLEAR_BTN =
  "h-[34px] shrink-0 rounded-md border border-[#c5e3d3] bg-white px-3 text-xs font-semibold text-[#0f1f18] shadow-[0_2px_0_#c5e3d3] transition-[transform,box-shadow,color,background-color,border-color] hover:border-[#fca5a5] hover:bg-[#fef2f2] hover:text-[#b91c1c] hover:shadow-[0_2px_0_#dc2626] enabled:active:translate-y-[2px] enabled:active:shadow-none disabled:opacity-40";

/** Table: a bordered box, a green-accented header row, gold row hover. */
export const TABLE = "overflow-hidden rounded-md border border-[#c5e3d3] bg-white";
export const TABLE_HEAD =
  "flex items-center justify-between border-b border-[#c5e3d3] bg-[#e3f2ea] px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#105a3a]";
export const TABLE_ROW = "bg-white px-3 py-2.5 transition-colors hover:bg-[#fef6e4]";

/** Dashed box when a tab has nothing assigned. */
export const EMPTY =
  "rounded-md border border-dashed border-[#c5e3d3] bg-white px-3 py-5 text-center text-sm text-[#4b6358]";
