import type { ProjectStatus } from "@/lib/services";
import type { AppointmentType } from "@/lib/services/appointmentService";

/**
 * A job as the Calendar needs it — flattened from a Project plus its
 * derived client name and assigned crew. The calendar is a view over
 * `projects`; it never stores its own copy.
 */
export interface CalendarJob {
  id: string;
  name: string;
  status: ProjectStatus;
  /** YYYY-MM-DD. Null means unscheduled (shown in the tray, not the grid). */
  startDate: string | null;
  /** YYYY-MM-DD. Null means a single-day job on `startDate`. */
  endDate: string | null;
  clientName: string | null;
  address: string | null;
  /** Employee ids assigned via this job's estimate(s), de-duped — for filtering. */
  crewIds: string[];
  /** Initials of crew assigned via this job's estimate(s), de-duped. */
  crewInitials: string[];
  /** Full crew names, for the chip tooltip. */
  crewNames: string[];
  /** What the field tapped on this job today ("Started"), if anything. */
  fieldStatusToday?: string | null;
  /** SERVICE / FIELD BID / INSPECTION, from the estimate's visit type. */
  ticketLabel?: string | null;
}

/**
 * A standalone event as the Calendar needs it — flattened from an
 * Appointment plus its derived link names. The calendar is a view over
 * `appointments`; it never stores its own copy. Timestamps are collapsed
 * to local YYYY-MM-DD for grid placement (see appointmentMeta.localDateOf).
 */
export interface CalendarAppointment {
  id: string;
  title: string;
  type: AppointmentType;
  /** YYYY-MM-DD local date the event starts on. */
  startDate: string;
  /** YYYY-MM-DD local date it ends on (>= startDate), or null for a
   * single-day event. */
  endDate: string | null;
  allDay: boolean;
  /** Short local start time ("3:00 PM"), or null for an all-day event. */
  timeLabel: string | null;
  clientName: string | null;
  projectName: string | null;
  assigneeName: string | null;
}
