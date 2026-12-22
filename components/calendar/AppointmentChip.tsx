"use client";

import { cn } from "@/lib/utils";
import { APPOINTMENT_META, apptStyle, apptDotStyle } from "./appointmentMeta";
import type { CalendarAppointment } from "./types";

/** The dataTransfer type that marks a drag as an appointment (vs a job,
 * which uses the plain `text/plain` id). Kept distinct so the grid's drop
 * handler can route the two without ambiguity. */
export const APPT_DND_TYPE = "application/x-appointment-id";

/**
 * A single standalone event on the calendar: an OUTLINED pill — dashed
 * border + a square type dot — deliberately different from the filled,
 * rounded job chips so the two never read as the same thing. Clicking
 * opens it for editing; it is also an HTML5 drag source for rescheduling.
 * No left-border accent bar — the type reads from the border + dot.
 */
export function AppointmentChip({
  appointment,
  compact = false,
  showMeta = true,
  wrap = false,
  draggable = false,
  onEdit,
  onDragStart,
  onDragEnd,
  pointerHandlers,
}: {
  appointment: CalendarAppointment;
  compact?: boolean;
  /** Show the time / link line (week view). */
  showMeta?: boolean;
  /** Show the whole title, with the link line under it (phone day list). */
  wrap?: boolean;
  draggable?: boolean;
  onEdit?: (appointmentId: string) => void;
  onDragStart?: (appointment: CalendarAppointment) => void;
  onDragEnd?: () => void;
  /** Touch press-and-hold to reschedule (see useTouchDrag). */
  pointerHandlers?: { onPointerDown: (e: React.PointerEvent) => void };
}) {
  const meta = APPOINTMENT_META[appointment.type];
  const timePrefix = appointment.allDay ? "All day" : appointment.timeLabel;
  const tooltipParts = [
    appointment.title,
    meta.label,
    appointment.allDay ? "All day" : appointment.timeLabel,
    appointment.projectName ? `Job: ${appointment.projectName}` : null,
    appointment.clientName ? `Client: ${appointment.clientName}` : null,
    appointment.assigneeName ? `Assigned: ${appointment.assigneeName}` : null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      draggable={draggable}
      onClick={() => onEdit?.(appointment.id)}
      onDragStart={(e) => {
        e.dataTransfer.setData(APPT_DND_TYPE, appointment.id);
        // Also set text/plain so browsers that require it still allow the
        // drag; the drop handler checks the appointment type first.
        e.dataTransfer.setData("text/plain", appointment.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart?.(appointment);
      }}
      onDragEnd={() => onDragEnd?.()}
      {...pointerHandlers}
      title={tooltipParts.join(" — ")}
      style={apptStyle(appointment.type)}
      className={cn(
        "group flex w-full items-center gap-1.5 rounded-md border border-dashed bg-muted/40 text-left font-medium transition-[filter]",
        "hover:brightness-95",
        draggable && "cursor-grab active:cursor-grabbing",
        compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs",
        wrap && "flex-wrap text-sm",
      )}
    >
      <span
        className="size-1.5 shrink-0 rounded-[2px]"
        style={apptDotStyle(appointment.type)}
        aria-hidden="true"
      />
      {timePrefix && !compact && (
        <span className="shrink-0 tabular-nums opacity-80">{timePrefix}</span>
      )}
      <span className={wrap ? "min-w-0 flex-1 break-words" : "truncate"}>{appointment.title}</span>
      {showMeta && (appointment.projectName || appointment.clientName || appointment.assigneeName) && (
        <span className={cn("font-normal", wrap ? "w-full pl-3 text-xs" : "ml-auto truncate pl-1 text-[10px] opacity-70")}>
          {appointment.projectName ?? appointment.clientName ?? appointment.assigneeName}
        </span>
      )}
    </button>
  );
}
