import type { CSSProperties } from "react";
import type { ProjectStatus } from "@/lib/services";

/**
 * Per-status metadata for job chips on the Calendar.
 *
 * Colors live as `--cal-<status>-{bg,fg,dot}` CSS variables in
 * globals.css, defined under both `[data-theme]` blocks. We read them
 * through `chipStyle`/`dotStyle` rather than Tailwind `dark:` utilities:
 * this app drives its theme off the `data-theme` attribute, while
 * Tailwind's `dark:` keys off `prefers-color-scheme`, so `dark:` would
 * light up against the wrong theme. Chips are a filled tint + a solid
 * status dot (no left-border accent bar).
 */
export const STATUS_META: Record<ProjectStatus, { label: string; strike?: boolean }> = {
  draft: { label: "Draft" },
  active: { label: "Active" },
  in_progress: { label: "In progress" },
  on_hold: { label: "On hold" },
  completed: { label: "Completed" },
  cancelled: { label: "Cancelled", strike: true },
  archived: { label: "Archived" },
};

/** Inline background + text color for a job chip of this status. */
export function chipStyle(status: ProjectStatus): CSSProperties {
  return {
    backgroundColor: `var(--cal-${status}-bg)`,
    color: `var(--cal-${status}-fg)`,
  };
}

/** Inline background color for a status dot. */
export function dotStyle(status: ProjectStatus): CSSProperties {
  return { backgroundColor: `var(--cal-${status}-dot)` };
}

export const ALL_STATUSES: ProjectStatus[] = [
  "draft",
  "active",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
  "archived",
];

/** Statuses hidden when the "hide finished" toggle is on. */
export const FINISHED_STATUSES: ProjectStatus[] = ["completed", "cancelled", "archived"];

// ---------------------------------------------------------------------------
// Local-date helpers (YYYY-MM-DD, no timezone drift) — same `en-CA` approach
// the Crew page uses so a job's date never shifts a day across timezones.
// ---------------------------------------------------------------------------

/** Local calendar date as YYYY-MM-DD. */
export function localDate(d: Date = new Date()): string {
  return d.toLocaleDateString("en-CA");
}

/** Parse a YYYY-MM-DD string to a Date at local midnight. */
export function parseLocal(day: string): Date {
  return new Date(`${day}T00:00:00`);
}

/** Add `n` days to a YYYY-MM-DD string, returning YYYY-MM-DD. */
export function addDays(day: string, n: number): string {
  const d = parseLocal(day);
  d.setDate(d.getDate() + n);
  return localDate(d);
}

/** Whole-day difference `b - a` (both YYYY-MM-DD). */
export function dayDelta(a: string, b: string): number {
  const ms = parseLocal(b).getTime() - parseLocal(a).getTime();
  return Math.round(ms / 86_400_000);
}

/** The Monday (YYYY-MM-DD) of the week containing `day`. */
export function mondayOf(day: string): string {
  const d = parseLocal(day);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDate(d);
}

/** The seven YYYY-MM-DD dates of the week starting on `monday`. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/**
 * The calendar grid for the month containing `day`: whole weeks
 * (Monday-first) that cover the month — 5 or 6 rows of 7 YYYY-MM-DD.
 */
export function monthMatrix(day: string): string[][] {
  const first = parseLocal(day);
  first.setDate(1);
  const gridStart = mondayOf(localDate(first));
  const monthIdx = first.getMonth();

  const weeks: string[][] = [];
  let cursor = gridStart;
  // Keep adding weeks until we've passed the end of the target month.
  for (let w = 0; w < 6; w++) {
    const week = weekDays(cursor);
    weeks.push(week);
    cursor = addDays(cursor, 7);
    const lastDay = parseLocal(week[6]);
    if (lastDay.getMonth() !== monthIdx && lastDay > first && w >= 3) break;
  }
  return weeks;
}

/** True when `day` falls within a job's [start, end] inclusive range. */
/** Inclusive YYYY-MM-DD span the grid draws for `anchor` in `view` — the
 * full first-to-last week in month view, the Monday-to-Sunday week otherwise. */
export function visibleRange(view: "month" | "week", anchor: string): { from: string; to: string } {
  if (view === "month") {
    const weeks = monthMatrix(anchor);
    return { from: weeks[0][0], to: weeks[weeks.length - 1][6] };
  }
  const monday = mondayOf(anchor);
  return { from: monday, to: addDays(monday, 6) };
}

export function isWithinRange(day: string, start: string, end: string | null): boolean {
  const last = end && end >= start ? end : start;
  return day >= start && day <= last;
}

export function monthTitle(day: string): string {
  return parseLocal(day).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function weekTitle(monday: string): string {
  const start = parseLocal(monday);
  const end = parseLocal(addDays(monday, 6));
  const sameMonth = start.getMonth() === end.getMonth();
  const startStr = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const endStr = sameMonth
    ? `${end.getDate()}, ${end.getFullYear()}`
    : end.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return `${startStr} – ${endStr}`;
}

export function dayOfMonth(day: string): number {
  return parseLocal(day).getDate();
}

export function isSameMonth(day: string, reference: string): boolean {
  return parseLocal(day).getMonth() === parseLocal(reference).getMonth();
}
