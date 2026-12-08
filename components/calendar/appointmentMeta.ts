import type { CSSProperties } from "react";
import type { AppointmentType } from "@/lib/services/appointmentService";
import { localDate } from "./calendarStatus";

/**
 * Per-type metadata for appointment chips on the Calendar.
 *
 * Colours live as `--cal-appt-<type>` CSS variables in globals.css,
 * defined under both `[data-theme]` blocks — read through `apptStyle`/
 * `apptDotStyle` rather than Tailwind `dark:` utilities, for the same
 * reason the job palette does (this app themes off `data-theme`, not
 * prefers-color-scheme). Unlike job chips (a filled tint), appointment
 * chips are OUTLINED — a dashed border + a square dot in the type
 * colour — so a glance tells an event apart from a job.
 */
export const APPOINTMENT_META: Record<AppointmentType, { label: string }> = {
  site_visit: { label: "Site visit" },
  inspection: { label: "Inspection" },
  meeting: { label: "Meeting" },
  other: { label: "Event" },
};

export const ALL_APPOINTMENT_TYPES: AppointmentType[] = [
  "site_visit",
  "inspection",
  "meeting",
  "other",
];

/** Outline style for an appointment chip of this type — a type-coloured
 * border and text over the theme's own muted surface. */
export function apptStyle(type: AppointmentType): CSSProperties {
  return {
    borderColor: `var(--cal-appt-${type})`,
    color: `var(--cal-appt-${type})`,
  };
}

/** Background fill for the square type dot. */
export function apptDotStyle(type: AppointmentType): CSSProperties {
  return { backgroundColor: `var(--cal-appt-${type})` };
}

// ---------------------------------------------------------------------------
// Datetime helpers. Appointments store full timestamps (starts_at/ends_at);
// the grid is keyed by local YYYY-MM-DD, so collapse each instant to its
// local calendar date the same `en-CA` way the job helpers do.
// ---------------------------------------------------------------------------

/** Local calendar date (YYYY-MM-DD) of an ISO datetime string. */
export function localDateOf(isoDateTime: string): string {
  return localDate(new Date(isoDateTime));
}

/** Short local time label ("3:00 PM") of an ISO datetime string. */
export function timeLabel(isoDateTime: string): string {
  return new Date(isoDateTime).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/**
 * Combine a local YYYY-MM-DD date with an HH:mm (24h) time into an ISO
 * datetime string at that local wall-clock moment. Used by the form and
 * by drag-to-reschedule so a dropped event keeps its time of day.
 */
export function toISO(day: string, time: string): string {
  // `${day}T${time}` with no zone is parsed as LOCAL time by the Date
  // constructor — exactly the wall-clock moment the user picked.
  return new Date(`${day}T${time}:00`).toISOString();
}

/** The local HH:mm (24h) of an ISO datetime string — for a time <input>. */
export function timeInputValue(isoDateTime: string): string {
  const d = new Date(isoDateTime);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}
