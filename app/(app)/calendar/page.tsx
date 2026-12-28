"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/Button";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { CalendarGrid } from "@/components/calendar/CalendarGrid";
import { useTouchDrag } from "@/components/calendar/useTouchDrag";
import { JobChip } from "@/components/calendar/JobChip";
import {
  ALL_STATUSES,
  FINISHED_STATUSES,
  STATUS_META,
  dotStyle,
  addDays,
  dayDelta,
  localDate,
  mondayOf,
  monthTitle,
  parseLocal,
  visibleRange,
  weekTitle,
} from "@/components/calendar/calendarStatus";
import {
  ALL_APPOINTMENT_TYPES,
  APPOINTMENT_META,
  apptDotStyle,
  localDateOf,
  timeLabel,
  timeInputValue,
  toISO,
} from "@/components/calendar/appointmentMeta";
import { AppointmentForm } from "@/components/calendar/AppointmentForm";
import { loadFieldAgents } from "@/lib/fieldAgents";
import { supabase } from "@/lib/supabase/client";
import { ticketShort } from "@/lib/fieldTicket";
import { statusesForDay } from "@/lib/fieldStatusReads";
import { FIELD_STATUS_LABEL, type FieldStatus } from "@/lib/fieldJob";
import type { CalendarJob, CalendarAppointment } from "@/components/calendar/types";
import type { Project } from "@/lib/services/projectService";
import type { Client } from "@/lib/services/clientService";
import type { CompanyEstimate } from "@/lib/services/estimateService";
import type { Employee } from "@/lib/services/employeeService";
import type { Appointment } from "@/lib/services/appointmentService";
import type { ProjectStatus } from "@/lib/services";
import { cn } from "@/lib/utils";

const BUTTON_GHOST =
  "inline-flex items-center justify-center rounded-lg border border-input px-2.5 py-1.5 text-sm font-medium text-foreground hover:bg-muted";
const SELECT =
  "h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

type View = "month" | "week";

/** Two-letter initials from a name ("John Smith" -> "JS"). */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Shift a YYYY-MM-DD by whole months, clamping the day of month. */
function shiftMonth(day: string, months: number): string {
  const d = parseLocal(day);
  const targetMonthFirst = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const daysInTarget = new Date(
    targetMonthFirst.getFullYear(),
    targetMonthFirst.getMonth() + 1,
    0,
  ).getDate();
  targetMonthFirst.setDate(Math.min(d.getDate(), daysInTarget));
  return localDate(targetMonthFirst);
}

function CalendarContent() {
  const { projectService, clientService, estimateService, employeeService, appointmentService } = useServices();
  const { profile } = useAuth();
  const { ask, dialog } = useConfirmDialog();

  // Only the projects the grid draws (the visible span, plus every
  // unscheduled one) — see ProjectService.listForCalendar.
  const [projects, setProjects] = useState<Project[]>([]);
  // Every live project's id and name, for the event form's job picker and
  // for naming an event's job even when that job is outside the view.
  const [projectNames, setProjectNames] = useState<Array<{ id: string; name: string }>>([]);
  const [clientsById, setClientsById] = useState<Record<string, Client>>({});
  const [estimates, setEstimates] = useState<CompanyEstimate[]>([]);
  const [employeesById, setEmployeesById] = useState<Record<string, Employee>>({});
  const [fieldAgents, setFieldAgents] = useState<Array<{ id: string; name: string }>>([]);
  // Latest field status tapped today, by estimate id.
  const [todayStatus, setTodayStatus] = useState<Map<string, FieldStatus>>(new Map());
  const [assignments, setAssignments] = useState<Array<{ estimateId: string; employeeId: string }>>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<View>("month");
  const [anchor, setAnchor] = useState<string>(localDate());
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | "all">("all");
  const [crewFilter, setCrewFilter] = useState<string>("all");
  const [hideFinished, setHideFinished] = useState(false);
  const [showEvents, setShowEvents] = useState(true);

  // Appointment create/edit form.
  const [formOpen, setFormOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] = useState<Appointment | null>(null);

  const load = useCallback(async () => {
    if (!profile?.companyId) return;
    setLoading(true);
    setError(null);
    try {
      const companyId = profile.companyId;
      const [projectNameList, clientList, estimateList, employeeList, assignmentList] =
        await Promise.all([
          projectService.listNames({ companyId }),
          clientService.list({ companyId }),
          estimateService.list({ companyId }),
          employeeService.list({ companyId }),
          employeeService.listAssignments(companyId),
        ]);
      setProjectNames(projectNameList);
      setClientsById(Object.fromEntries(clientList.map((c) => [c.id, c])));
      setEstimates(estimateList);
      setEmployeesById(Object.fromEntries(employeeList.map((e) => [e.id, e])));
      setAssignments(assignmentList);

      // Appointments load separately and non-fatally: the jobs calendar
      // must still render if the events feature isn't available yet (e.g.
      // the appointments migration hasn't been applied to this database).
      try {
        setAppointments(await appointmentService.list({ companyId }));
      } catch {
        setAppointments([]);
      }
      // Field status taps today: non-fatal, empty before the migration.
      setTodayStatus(await statusesForDay(supabase, companyId, new Date().toLocaleDateString("en-CA")));
      // Field agents (logins) for "Assigned to": non-fatal like events.
      try {
        setFieldAgents((await loadFieldAgents()).map((a) => ({ id: a.id, name: a.label })));
      } catch {
        setFieldAgents([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the calendar.");
    } finally {
      setLoading(false);
    }
  }, [projectService, clientService, estimateService, employeeService, appointmentService, profile]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Jobs for the span on screen. Refetched as the view moves; a job dragged
  // outside the span leaves the grid, as it would on any calendar.
  const visible = useMemo(() => visibleRange(view, anchor), [view, anchor]);
  useEffect(() => {
    if (!profile?.companyId) return;
    let active = true;
    projectService
      .listForCalendar({ companyId: profile.companyId }, visible)
      .then((list) => {
        if (active) setProjects(list);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load the calendar.");
      });
    return () => {
      active = false;
    };
  }, [projectService, profile, visible]);

  // projectId -> visit type label. Quiet if the column isn't there yet.
  const [ticketByProject, setTicketByProject] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!profile?.companyId) return;
    let active = true;
    supabase.from("estimates").select("project_id, field_ticket_type").eq("company_id", profile.companyId)
      .not("field_ticket_type", "is", null).is("deleted_at", null)
      .then(({ data, error: e }) => {
        if (!active || e) return;
        const m = new Map<string, string>();
        for (const r of (data ?? []) as Array<{ project_id: string | null; field_ticket_type: string | null }>) {
          const label = ticketShort(r.field_ticket_type);
          if (r.project_id && label) m.set(r.project_id, label);
        }
        setTicketByProject(m);
      });
    return () => { active = false; };
  }, [profile]);

  // projectId -> Set<employeeId>, joining estimates (estimateId->projectId)
  // with assignments (estimateId->employeeId).
  const crewByProject = useMemo(() => {
    const estimateProject = new Map<string, string>();
    for (const est of estimates) estimateProject.set(est.id, est.projectId);
    const byProject = new Map<string, Set<string>>();
    for (const a of assignments) {
      const projectId = estimateProject.get(a.estimateId);
      if (!projectId) continue;
      if (!byProject.has(projectId)) byProject.set(projectId, new Set());
      byProject.get(projectId)!.add(a.employeeId);
    }
    return byProject;
  }, [estimates, assignments]);

  // projectId -> what the field tapped today on any of its estimates (latest wins).
  const fieldStatusByProject = useMemo(() => {
    const out = new Map<string, string>();
    for (const est of estimates) {
      const s = todayStatus.get(est.id);
      if (s && est.projectId) out.set(est.projectId, FIELD_STATUS_LABEL[s]);
    }
    return out;
  }, [estimates, todayStatus]);

  // All jobs, flattened for the calendar.
  const allJobs = useMemo<CalendarJob[]>(() => {
    return projects.map((p) => {
      const crewIds = [...(crewByProject.get(p.id) ?? [])];
      const names = crewIds
        .map((id) => employeesById[id]?.name)
        .filter((n): n is string => !!n);
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        startDate: p.startDate,
        endDate: p.endDate,
        clientName: p.clientId ? clientsById[p.clientId]?.name ?? null : null,
        address: p.address,
        crewIds,
        crewInitials: names.map(initials),
        crewNames: names,
        fieldStatusToday: fieldStatusByProject.get(p.id) ?? null,
        ticketLabel: ticketByProject.get(p.id) ?? null,
      };
    });
  }, [projects, crewByProject, employeesById, clientsById, fieldStatusByProject, ticketByProject]);

  const filteredJobs = useMemo(() => {
    return allJobs.filter((j) => {
      if (statusFilter !== "all" && j.status !== statusFilter) return false;
      if (hideFinished && FINISHED_STATUSES.includes(j.status)) return false;
      if (crewFilter !== "all" && !j.crewIds.includes(crewFilter)) return false;
      return true;
    });
  }, [allJobs, statusFilter, hideFinished, crewFilter]);

  const scheduledJobs = useMemo(() => filteredJobs.filter((j) => j.startDate), [filteredJobs]);
  const unscheduledJobs = useMemo(
    () => filteredJobs.filter((j) => !j.startDate).sort((a, b) => a.name.localeCompare(b.name)),
    [filteredJobs],
  );

  const employeeOptions = useMemo(
    () =>
      Object.values(employeesById)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => ({ id: e.id, name: e.name })),
    [employeesById],
  );

  const projectOptions = useMemo(
    () => [...projectNames].sort((a, b) => a.name.localeCompare(b.name)),
    [projectNames],
  );
  const projectNameById = useMemo(
    () => Object.fromEntries(projectNames.map((p) => [p.id, p.name])),
    [projectNames],
  );
  const clientOptions = useMemo(
    () =>
      Object.values(clientsById)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => ({ id: c.id, name: c.name })),
    [clientsById],
  );

  const fieldAgentNameById = useMemo(
    () => Object.fromEntries(fieldAgents.map((a) => [a.id, a.name])) as Record<string, string>,
    [fieldAgents],
  );

  // Raw appointments keyed by id — the form edits the raw record.
  const appointmentsById = useMemo(
    () => Object.fromEntries(appointments.map((a) => [a.id, a])),
    [appointments],
  );

  // Flattened for the calendar: local dates + resolved link names.
  const allAppointments = useMemo<CalendarAppointment[]>(() => {
    const projectName = (id: string | null) => (id ? projectNameById[id] ?? null : null);
    return appointments.map((a) => ({
      id: a.id,
      title: a.title,
      type: a.type,
      startDate: localDateOf(a.startsAt),
      endDate: a.endsAt ? localDateOf(a.endsAt) : null,
      allDay: a.allDay,
      timeLabel: a.allDay ? null : timeLabel(a.startsAt),
      clientName: a.clientId ? clientsById[a.clientId]?.name ?? null : null,
      projectName: projectName(a.projectId),
      assigneeName: a.assignedUserId
        ? fieldAgentNameById[a.assignedUserId] ?? null
        : a.assignedEmployeeId ? employeesById[a.assignedEmployeeId]?.name ?? null : null,
    }));
  }, [appointments, projectNameById, clientsById, employeesById, fieldAgentNameById]);

  const filteredAppointments = useMemo(() => {
    if (!showEvents) return [];
    return allAppointments.filter((a) => {
      // Crew filter applies by assignee; status filter is job-only.
      if (crewFilter !== "all") {
        const raw = appointmentsById[a.id];
        if (raw?.assignedEmployeeId !== crewFilter) return false;
      }
      return true;
    });
  }, [allAppointments, showEvents, crewFilter, appointmentsById]);

  // Move a job so it starts on `dropDay`, preserving its duration.
  const reschedule = useCallback(
    async (jobId: string, dropDay: string) => {
      const job = allJobs.find((j) => j.id === jobId);
      if (!job) return;
      const prevStart = job.startDate;
      const prevEnd = job.endDate;
      if (prevStart === dropDay) return;

      const newStart = dropDay;
      const newEnd =
        prevStart && prevEnd ? addDays(prevEnd, dayDelta(prevStart, dropDay)) : prevEnd;

      // Optimistic.
      setProjects((ps) =>
        ps.map((p) => (p.id === jobId ? { ...p, startDate: newStart, endDate: newEnd } : p)),
      );
      try {
        await projectService.update(jobId, { startDate: newStart, endDate: newEnd });
      } catch (err) {
        // Revert and surface the failure.
        setProjects((ps) =>
          ps.map((p) =>
            p.id === jobId ? { ...p, startDate: prevStart, endDate: prevEnd } : p,
          ),
        );
        setError(err instanceof Error ? err.message : "Couldn't reschedule that job.");
      }
    },
    [allJobs, projectService],
  );

  // Move an appointment to `dropDay`, preserving its time of day and, for
  // a multi-day event, its span (both ends shift by the same whole days).
  const rescheduleAppointment = useCallback(
    async (appointmentId: string, dropDay: string) => {
      const appt = appointmentsById[appointmentId];
      if (!appt) return;
      const startDay = localDateOf(appt.startsAt);
      const delta = dayDelta(startDay, dropDay);
      if (delta === 0) return;

      const startTime = appt.allDay ? "00:00" : timeInputValue(appt.startsAt);
      const newStartsAt = toISO(dropDay, startTime);
      let newEndsAt: string | null = null;
      if (appt.endsAt) {
        const newEndDay = addDays(localDateOf(appt.endsAt), delta);
        const endTime = appt.allDay ? "00:00" : timeInputValue(appt.endsAt);
        newEndsAt = toISO(newEndDay, endTime);
      }

      const prev = appointments;
      setAppointments((list) =>
        list.map((a) => (a.id === appointmentId ? { ...a, startsAt: newStartsAt, endsAt: newEndsAt } : a)),
      );
      try {
        await appointmentService.update(appointmentId, { startsAt: newStartsAt, endsAt: newEndsAt });
      } catch (err) {
        setAppointments(prev);
        setError(err instanceof Error ? err.message : "Couldn't move that event.");
      }
    },
    [appointmentsById, appointments, appointmentService],
  );

  // Reloads only the events list. Saving or deleting an event changes
  // nothing else on the page, so the other queries in load() are skipped.
  const loadAppointments = useCallback(async () => {
    if (!profile?.companyId) return;
    try {
      setAppointments(await appointmentService.list({ companyId: profile.companyId }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't refresh events.");
    }
  }, [appointmentService, profile]);

  function openNewAppointment() {
    setEditingAppointment(null);
    setFormOpen(true);
  }
  function openEditAppointment(appointmentId: string) {
    setEditingAppointment(appointmentsById[appointmentId] ?? null);
    setFormOpen(true);
  }
  async function handleFormSaved() {
    setFormOpen(false);
    setEditingAppointment(null);
    await loadAppointments();
  }
  const deleteAppointment = useCallback(
    async (appointmentId: string) => {
      const reason = await ask({
        title: "Delete this event?",
        message: "It will be removed from the calendar. This can be undone from the database if needed.",
        reasonLabel: "Reason",
        confirmLabel: "Delete",
        destructive: true,
      });
      if (reason === null) return;
      try {
        await appointmentService.softDelete(appointmentId, reason);
        setFormOpen(false);
        setEditingAppointment(null);
        await loadAppointments();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't delete that event.");
      }
    },
    [ask, appointmentService, loadAppointments],
  );

  function goPrev() {
    setAnchor((a) => (view === "month" ? shiftMonth(a, -1) : addDays(mondayOf(a), -7)));
  }
  function goNext() {
    setAnchor((a) => (view === "month" ? shiftMonth(a, 1) : addDays(mondayOf(a), 7)));
  }
  function goToday() {
    setAnchor(localDate());
  }

  const title = view === "month" ? monthTitle(anchor) : weekTitle(mondayOf(anchor));

  // Touch press-and-hold: the same two reschedule paths as the mouse drag.
  const touchDrag = useTouchDrag((kind, id, day) => {
    if (kind === "job") void reschedule(id, day);
    else void rescheduleAppointment(id, day);
  });

  return (
    <PageContainer>
      <PageHeader howItWorks={HOW_IT_WORKS.calendar}
        title="Calendar"
        description="Jobs and crew scheduled across time. Drag a job to reschedule it."
        actions={
          <div className="flex items-center gap-2">
            <div className="inline-flex overflow-hidden rounded-lg border border-input">
              {(["month", "week"] as View[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={cn(
                    "px-3 py-1.5 text-sm font-medium capitalize",
                    view === v ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
                  )}
                >
                  {v}
                </button>
              ))}
            </div>
            <Button variant="primary" onClick={openNewAppointment}>
              <Plus className="size-4" />
              New event
            </Button>
          </div>
        }
      />

      {error && (
        <div className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>
      )}

      {/* Navigation + filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button type="button" onClick={goPrev} className={BUTTON_GHOST} aria-label="Previous">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" onClick={goToday} className={BUTTON_GHOST}>
            Today
          </button>
          <button type="button" onClick={goNext} className={BUTTON_GHOST} aria-label="Next">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <span className="min-w-[8rem] text-base font-semibold text-foreground">{title}</span>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ProjectStatus | "all")}
            className={SELECT}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            {ALL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
          <select
            value={crewFilter}
            onChange={(e) => setCrewFilter(e.target.value)}
            className={SELECT}
            aria-label="Filter by crew member"
          >
            <option value="all">All crew</option>
            {employeeOptions.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-sm text-foreground">
            <input
              type="checkbox"
              checked={hideFinished}
              onChange={(e) => setHideFinished(e.target.checked)}
              className="size-4 rounded border-input"
            />
            Hide finished
          </label>
          <label className="inline-flex items-center gap-1.5 text-sm text-foreground">
            <input
              type="checkbox"
              checked={showEvents}
              onChange={(e) => setShowEvents(e.target.checked)}
              className="size-4 rounded border-input"
            />
            Show events
          </label>
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl border border-border bg-card p-12 text-center text-sm text-muted-foreground">
          Loading calendar…
        </div>
      ) : projectNames.length === 0 && appointments.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="Nothing scheduled yet"
          description="Create a project with start and end dates, or add an event with “New event”, and it will appear here."
        />
      ) : (
        <>
          <CalendarGrid
            view={view}
            anchor={anchor}
            jobs={scheduledJobs}
            appointments={filteredAppointments}
            onReschedule={reschedule}
            onRescheduleAppointment={rescheduleAppointment}
            onEditAppointment={openEditAppointment}
            touchDrag={touchDrag}
          />

          {/* Legend */}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {ALL_STATUSES.map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={dotStyle(s)} aria-hidden="true" />
                {STATUS_META[s].label}
              </span>
            ))}
            <span className="mx-1 h-3 w-px bg-border" aria-hidden="true" />
            <span className="font-medium text-foreground">Events:</span>
            {ALL_APPOINTMENT_TYPES.map((t) => (
              <span key={t} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-[2px]" style={apptDotStyle(t)} aria-hidden="true" />
                {APPOINTMENT_META[t].label}
              </span>
            ))}
          </div>

          {/* Unscheduled tray */}
          {unscheduledJobs.length > 0 && (
            <div className="mt-6" {...touchDrag.containerProps}>
              <h2 className="mb-1 text-sm font-semibold text-foreground">
                Unscheduled{" "}
                <span className="font-normal text-muted-foreground">({unscheduledJobs.length})</span>
              </h2>
              <p className="mb-3 text-xs text-muted-foreground">
                Jobs with no start date. Drag one onto a day to schedule it (on touch, press and hold first).
              </p>
              <div className="flex flex-wrap gap-2">
                {unscheduledJobs.map((job) => (
                  <div key={job.id} className="max-w-[16rem]">
                    <JobChip job={job} draggable pointerHandlers={touchDrag.bind("job", job.id)} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <AppointmentForm
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditingAppointment(null);
        }}
        onSaved={handleFormSaved}
        appointment={editingAppointment}
        initialDate={anchor}
        companyId={profile?.companyId ?? ""}
        projects={projectOptions}
        clients={clientOptions}
        employees={employeeOptions}
        fieldAgents={fieldAgents}
        onDelete={deleteAppointment}
      />
      {dialog}
    </PageContainer>
  );
}

export default function CalendarPage() {
  return (
    <RequirePermission resource="workspace" action="view">
      <CalendarContent />
    </RequirePermission>
  );
}
