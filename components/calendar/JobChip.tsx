"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { STATUS_META, chipStyle, dotStyle } from "./calendarStatus";
import type { CalendarJob } from "./types";

/**
 * A single job on the calendar: a filled, tinted pill with a status dot,
 * the job name, and (optionally) assigned-crew initials. Clicking opens
 * the job; it is also an HTML5 drag source for rescheduling. No
 * left-border accent bar — the status reads from the fill + dot.
 */
export function JobChip({
  job,
  compact = false,
  showCrew = true,
  showFieldStatus = false,
  wrap = false,
  draggable = false,
  onDragStart,
  onDragEnd,
  pointerHandlers,
}: {
  job: CalendarJob;
  compact?: boolean;
  showCrew?: boolean;
  /** Show today's field status on the chip (only in today's cell). */
  showFieldStatus?: boolean;
  /** Show the whole name on as many lines as it takes (phone day list). */
  wrap?: boolean;
  draggable?: boolean;
  onDragStart?: (job: CalendarJob) => void;
  onDragEnd?: () => void;
  /** Touch press-and-hold to reschedule (see useTouchDrag). */
  pointerHandlers?: { onPointerDown: (e: React.PointerEvent) => void };
}) {
  const meta = STATUS_META[job.status];
  const crewTitle = job.crewNames.length ? ` · ${job.crewNames.join(", ")}` : "";

  return (
    <Link
      href={`/projects/${job.id}`}
      // Next.js prefetches every visible Link by default; a month of chips
      // would fire that many project-page prefetches. Clicks still navigate.
      prefetch={false}
      draggable={draggable}
      onDragStart={(e) => {
        // Let the drop target read the id; image is the chip itself.
        e.dataTransfer.setData("text/plain", job.id);
        e.dataTransfer.effectAllowed = "move";
        onDragStart?.(job);
      }}
      onDragEnd={() => onDragEnd?.()}
      {...pointerHandlers}
      title={`${job.ticketLabel ? `${job.ticketLabel} · ` : ""}${job.name} — ${meta.label}${job.fieldStatusToday ? ` · ${job.fieldStatusToday} today` : ""}${crewTitle}`}
      style={chipStyle(job.status)}
      className={cn(
        "group flex items-center gap-1.5 rounded-md font-medium transition-[filter]",
        "hover:brightness-95",
        meta.strike && "line-through",
        draggable && "cursor-grab active:cursor-grabbing",
        compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-1 text-xs max-sm:min-h-11",
        wrap && "text-sm",
      )}
    >
      <span
        className="size-1.5 shrink-0 rounded-full"
        style={dotStyle(job.status)}
        aria-hidden="true"
      />
      {job.ticketLabel && !compact && (
        <span className="shrink-0 text-[10px] font-bold tracking-[0.04em] opacity-75">{job.ticketLabel}</span>
      )}
      <span className={wrap ? "min-w-0 break-words" : "truncate"}>{job.name}</span>
      {showFieldStatus && job.fieldStatusToday && (
        <span className="sr-only">{` ${job.fieldStatusToday} today`}</span>
      )}
      {showFieldStatus && job.fieldStatusToday && !compact && (
        <span aria-hidden="true" className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.04em] opacity-75">{job.fieldStatusToday}</span>
      )}
      {showCrew && job.crewInitials.length > 0 && (
        <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-1">
          {job.crewInitials.slice(0, 3).map((initials, i) => (
            <span
              key={i}
              className="inline-flex size-4 items-center justify-center rounded-full bg-background/70 text-[9px] font-semibold text-foreground ring-1 ring-border"
            >
              {initials}
            </span>
          ))}
          {job.crewInitials.length > 3 && (
            <span className="text-[9px] font-semibold opacity-70">+{job.crewInitials.length - 3}</span>
          )}
        </span>
      )}
    </Link>
  );
}
