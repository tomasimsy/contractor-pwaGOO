"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { JobChip } from "./JobChip";
import { AppointmentChip, APPT_DND_TYPE } from "./AppointmentChip";
import type { TouchDragControls } from "./useTouchDrag";
import type { CalendarJob, CalendarAppointment } from "./types";
import {
  dayOfMonth,
  isSameMonth,
  isWithinRange,
  localDate,
  mondayOf,
  monthMatrix,
  weekDays,
} from "./calendarStatus";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_CELL_MAX = 3;

export function CalendarGrid({
  view,
  anchor,
  jobs,
  appointments = [],
  onReschedule,
  onRescheduleAppointment,
  onEditAppointment,
  touchDrag,
}: {
  view: "month" | "week";
  /** Any YYYY-MM-DD inside the month (month view) or week (week view). */
  anchor: string;
  /** Scheduled, already-filtered jobs (startDate is non-null). */
  jobs: CalendarJob[];
  /** Already-filtered standalone events. */
  appointments?: CalendarAppointment[];
  /** Called when a job is dropped on `day` (YYYY-MM-DD). */
  onReschedule: (jobId: string, day: string) => void;
  /** Called when an appointment is dropped on `day` (YYYY-MM-DD). */
  onRescheduleAppointment?: (appointmentId: string, day: string) => void;
  /** Called when an appointment chip is clicked. */
  onEditAppointment?: (appointmentId: string) => void;
  /** Touch rescheduling, shared with the unscheduled tray on the page. */
  touchDrag?: TouchDragControls;
}) {
  const today = localDate();
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);

  const weeks = useMemo(
    () => (view === "month" ? monthMatrix(anchor) : [weekDays(mondayOf(anchor))]),
    [view, anchor],
  );

  // Jobs overlapping each day, computed once per render.
  const jobsFor = useMemo(() => {
    const byDay = new Map<string, CalendarJob[]>();
    for (const week of weeks) {
      for (const day of week) {
        byDay.set(
          day,
          jobs.filter((j) => j.startDate && isWithinRange(day, j.startDate, j.endDate)),
        );
      }
    }
    return byDay;
  }, [weeks, jobs]);

  // Appointments overlapping each day, same inclusive-range rule as jobs.
  const apptsFor = useMemo(() => {
    const byDay = new Map<string, CalendarAppointment[]>();
    for (const week of weeks) {
      for (const day of week) {
        byDay.set(
          day,
          appointments.filter((a) => isWithinRange(day, a.startDate, a.endDate)),
        );
      }
    }
    return byDay;
  }, [weeks, appointments]);

  function handleDrop(e: React.DragEvent, day: string) {
    e.preventDefault();
    setDragOverDay(null);
    // Appointment drags carry a dedicated type; check it before the
    // plain-text job id (appointments set both — see AppointmentChip).
    const apptId = e.dataTransfer.getData(APPT_DND_TYPE);
    if (apptId) {
      onRescheduleAppointment?.(apptId, day);
      return;
    }
    const jobId = e.dataTransfer.getData("text/plain");
    if (jobId) onReschedule(jobId, day);
  }

  const dayCellProps = (day: string) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dragOverDay !== day) setDragOverDay(day);
    },
    onDragLeave: () => setDragOverDay((d) => (d === day ? null : d)),
    onDrop: (e: React.DragEvent) => handleDrop(e, day),
  });

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card" {...touchDrag?.containerProps}>
      {/* Weekday header */}
      <div className="grid grid-cols-7 border-b border-border bg-muted/50">
        {WEEKDAYS.map((label) => (
          <div
            key={label}
            className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
          >
            <span className="sm:hidden">{label.charAt(0)}</span>
            <span className="hidden sm:inline">{label}</span>
          </div>
        ))}
      </div>

      {/* Weeks */}
      <div className="divide-y divide-border">
        {weeks.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 divide-x divide-border">
            {week.map((day) => {
              const dayJobs = jobsFor.get(day) ?? [];
              const dayAppts = apptsFor.get(day) ?? [];
              const outside = view === "month" && !isSameMonth(day, anchor);
              const isToday = day === today;
              // Month view caps the cell at MONTH_CELL_MAX items total
              // (jobs first, then appointments); week view shows all.
              const visibleJobs = view === "month" ? dayJobs.slice(0, MONTH_CELL_MAX) : dayJobs;
              const apptBudget = view === "month" ? Math.max(0, MONTH_CELL_MAX - visibleJobs.length) : dayAppts.length;
              const visibleAppts = view === "month" ? dayAppts.slice(0, apptBudget) : dayAppts;
              const overflow =
                dayJobs.length - visibleJobs.length + (dayAppts.length - visibleAppts.length);

              return (
                <div
                  key={day}
                  data-day={day}
                  {...dayCellProps(day)}
                  className={cn(
                    "flex flex-col gap-1 p-1.5",
                    view === "month" ? "min-h-[84px] sm:min-h-[112px]" : "min-h-[220px]",
                    outside && "bg-muted/30",
                    (dragOverDay === day || touchDrag?.overDay === day) && "ring-2 ring-inset ring-primary/60 bg-primary/5",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        "inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold",
                        outside ? "text-muted-foreground/60" : "text-foreground",
                        isToday && "bg-primary text-primary-foreground",
                      )}
                    >
                      {dayOfMonth(day)}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    {visibleJobs.map((job) => (
                      <JobChip
                        key={job.id}
                        job={job}
                        compact={view === "month"}
                        showCrew={view === "week"}
                        showFieldStatus={isToday}
                        draggable
                        pointerHandlers={touchDrag?.bind("job", job.id)}
                      />
                    ))}
                    {visibleAppts.map((appt) => (
                      <AppointmentChip
                        key={appt.id}
                        appointment={appt}
                        compact={view === "month"}
                        showMeta={view === "week"}
                        draggable
                        onEdit={onEditAppointment}
                        pointerHandlers={touchDrag?.bind("appointment", appt.id)}
                      />
                    ))}
                    {overflow > 0 && (
                      <span
                        className="px-1.5 text-[11px] font-medium text-muted-foreground"
                        title={[
                          ...dayJobs.slice(visibleJobs.length).map((j) => j.name),
                          ...dayAppts.slice(visibleAppts.length).map((a) => a.title),
                        ].join(", ")}
                      >
                        +{overflow} more
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
