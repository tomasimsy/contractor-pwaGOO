"use client";

/**
 * "Who goes and when" — the office enters a job once, here on the
 * estimate form: the field agents and crew who go, the dates, and the
 * job details for the crew. Saving writes them where they already live,
 * so they show everywhere else without re-entry:
 *   - field agents -> the estimate's Field agents tab (estimate_team_members)
 *   - crew         -> the estimate's Employees tab (estimate_employees)
 *   - dates and job details -> the project (start_date, end_date,
 *     description), which the Calendar and the field Today screen read.
 *
 * Everything is optional. The section loads its own data and saves
 * through `save()`, which the form calls once the estimate exists.
 */

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { autoResizeTextarea } from "@/lib/autoResizeTextarea";
import { useServices } from "@/components/providers/ServicesProvider";
import { loadFieldAgents } from "@/lib/fieldAgents";
import type { Project } from "@/lib/services/projectService";
import { supabase } from "@/lib/supabase/client";
import { FIELD_TICKET_TYPES, ticketTypeOf, type FieldTicketType } from "@/lib/fieldTicket";
import { busyByPerson, planScheduleSync, type CurrentAgent } from "@/lib/fieldSchedule";

const CONTROL =
  "h-11 lg:h-8 w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 lg:px-2.5 text-[13px] text-[var(--doc-ink)] focus:border-[var(--doc-accent-strong)] focus:outline-none";
const LABEL = "flex items-baseline gap-2 text-xs font-medium text-[var(--doc-muted)]";

interface Option {
  id: string;
  label: string;
}

export interface FieldScheduleSectionRef {
  /** Writes people, dates and details. Returns a note for anything it could not do, or null. */
  save(estimateId: string, projectId: string | null): Promise<string | null>;
}

export const FieldScheduleSection = forwardRef<FieldScheduleSectionRef, {
  companyId: string | null;
  estimateId: string | null;
  projectId: string;
  projects: Project[];
  /** Names of the people picked (field agents, then crew); feeds Quick quote's tech count. */
  onPeopleChange?: (names: string[]) => void;
  /** Called when the user changes anything here (not when data loads). */
  onEdited?: () => void;
}>(function FieldScheduleSection({ companyId, estimateId, projectId, projects, onPeopleChange, onEdited }, ref) {
  const { teamAssignmentService, employeeService, projectService } = useServices();

  const [agentOptions, setAgentOptions] = useState<Option[]>([]);
  const [crewOptions, setCrewOptions] = useState<Option[]>([]);
  const [allAssignments, setAllAssignments] = useState<Array<{ userId: string; projectId: string | null }>>([]);
  const [currentAgents, setCurrentAgents] = useState<CurrentAgent[]>([]);
  const [currentCrew, setCurrentCrew] = useState<string[]>([]);

  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [crewIds, setCrewIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [details, setDetails] = useState("");
  const [open, setOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ticketType, setTicketType] = useState<FieldTicketType | null>(null);
  const [savedTicketType, setSavedTicketType] = useState<FieldTicketType | null>(null);

  // The visit type lives on the estimate (field_ticket_type). Missing column = migration not run yet; stay quiet.
  useEffect(() => {
    if (!estimateId) return;
    let cancelled = false;
    supabase.from("estimates").select("field_ticket_type").eq("id", estimateId).maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        const t = ticketTypeOf((data as { field_ticket_type?: unknown }).field_ticket_type);
        setTicketType(t);
        setSavedTicketType(t);
      });
    return () => { cancelled = true; };
  }, [estimateId]);

  // Who can go: field agents (logins) and crew (employees).
  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    // Each list loads on its own, so one failing never empties the others.
    const fail = (what: string) => (err: unknown) => {
      if (!cancelled) setLoadError(`Couldn't load ${what}: ${err instanceof Error ? err.message : "unknown error"}`);
    };
    loadFieldAgents()
      .then((agents) => !cancelled && setAgentOptions(agents))
      .catch(fail("field agents"));
    employeeService
      .list({ companyId })
      .then((employees) => !cancelled && setCrewOptions(employees.filter((e) => e.isActive !== false).map((e) => ({ id: e.id, label: e.name }))))
      .catch(fail("crew"));
    teamAssignmentService
      .listAssignments({ companyId })
      .then((assignments) => !cancelled && setAllAssignments(assignments.map((a) => ({ userId: a.userId, projectId: a.projectId }))))
      .catch(() => { /* only feeds the "busy" hint */ });
    return () => { cancelled = true; };
  }, [companyId, employeeService, teamAssignmentService]);

  // Who is already on this estimate (editing).
  useEffect(() => {
    if (!estimateId) return;
    let cancelled = false;
    Promise.all([teamAssignmentService.listForEstimate(estimateId), employeeService.listForEstimate(estimateId)])
      .then(([agents, crew]) => {
        if (cancelled) return;
        const current = agents.map((a) => ({ assignmentId: a.id, userId: a.userId, amount: a.amount }));
        setCurrentAgents(current);
        setAgentIds(current.map((a) => a.userId));
        setCurrentCrew(crew.map((e) => e.id));
        setCrewIds(crew.map((e) => e.id));
      })
      .catch((err) => !cancelled && setLoadError(err instanceof Error ? err.message : "Couldn't load who is on this job."));
    return () => { cancelled = true; };
  }, [estimateId, teamAssignmentService, employeeService]);

  const peopleKey = useMemo(() => {
    const label = (opts: Option[], id: string) => opts.find((o) => o.id === id)?.label ?? "";
    return [...agentIds.map((id) => label(agentOptions, id)), ...crewIds.map((id) => label(crewOptions, id))].filter(Boolean).join("\u0000");
  }, [agentIds, crewIds, agentOptions, crewOptions]);
  useEffect(() => {
    onPeopleChange?.(peopleKey ? peopleKey.split("\u0000") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peopleKey]);

  // Dates and details come from the chosen project, and follow it when it changes.
  const project = projects.find((p) => p.id === projectId) ?? null;
  const loadedFor = useRef<string | null>(null);
  const detailsRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const key = project?.id ?? "";
    if (loadedFor.current === key) return;
    loadedFor.current = key;
    setStartDate(project?.startDate ?? "");
    setEndDate(project?.endDate ?? "");
    setDetails(project?.description ?? "");
  }, [project]);

  const projectDates = useMemo(
    () => new Map(projects.map((p) => [p.id, { startDate: p.startDate, endDate: p.endDate }])),
    [projects]
  );
  const busy = useMemo(
    () => busyByPerson({ start: startDate, end: endDate || null, currentProjectId: projectId || null, assignments: allAssignments, projectDates }),
    [startDate, endDate, projectId, allAssignments, projectDates]
  );
  const onThisJob = useMemo(
    () => new Set(allAssignments.filter((a) => projectId && a.projectId === projectId).map((a) => a.userId)),
    [allAssignments, projectId]
  );
  const locked = useMemo(() => new Set(currentAgents.filter((a) => a.amount > 0).map((a) => a.userId)), [currentAgents]);

  useImperativeHandle(ref, () => ({
    async save(savedEstimateId, savedProjectId) {
      const problems: string[] = [];
      const plan = planScheduleSync(
        { agents: estimateId === savedEstimateId ? currentAgents : [], crewIds: estimateId === savedEstimateId ? currentCrew : [] },
        { agentIds, crewIds }
      );
      if (!companyId) return null;
      if (ticketType !== (estimateId === savedEstimateId ? savedTicketType : null)) {
        const { error } = await supabase.from("estimates").update({ field_ticket_type: ticketType }).eq("id", savedEstimateId);
        if (error) problems.push(`Visit type not saved: ${error.message}`);
        else setSavedTicketType(ticketType);
      }
      for (const userId of plan.addAgents) {
        try {
          await teamAssignmentService.assign({ companyId, estimateId: savedEstimateId, projectId: savedProjectId, userId, amount: 0 });
        } catch (err) {
          problems.push(err instanceof Error ? err.message : "A field agent was not added.");
        }
      }
      for (const assignmentId of plan.removeAssignments) {
        try {
          await teamAssignmentService.softDelete(assignmentId, "Removed on the estimate form");
        } catch (err) {
          problems.push(err instanceof Error ? err.message : "A field agent was not removed.");
        }
      }
      if (plan.keptAgents.length) problems.push("A field agent with assigned labor stays on the job. Remove them on the estimate page.");
      for (const employeeId of plan.addCrew) {
        try {
          await employeeService.assignToEstimate({ companyId, estimateId: savedEstimateId, employeeId });
        } catch (err) {
          problems.push(err instanceof Error ? err.message : "A crew member was not added.");
        }
      }
      for (const employeeId of plan.removeCrew) {
        try {
          await employeeService.unassignFromEstimate({ estimateId: savedEstimateId, employeeId });
        } catch (err) {
          problems.push(err instanceof Error ? err.message : "A crew member was not removed.");
        }
      }
      if (savedProjectId) {
        const before = projects.find((p) => p.id === savedProjectId);
        const start = startDate || null;
        const end = startDate ? (endDate && endDate >= startDate ? endDate : startDate) : null;
        const text = details.trim() || null;
        const changes: { startDate?: string | null; endDate?: string | null; description?: string | null } = {};
        // On Auto the job was found at save, so its dates were never on screen:
        // a blank here means "not filled in", never "clear what the job has".
        const canClear = !!projectId;
        if ((before?.startDate ?? null) !== start && (start || canClear)) changes.startDate = start;
        if ((before?.endDate ?? null) !== end && (end || canClear)) changes.endDate = end;
        if ((before?.description ?? null) !== text && (text || (before && canClear))) changes.description = text;
        if (Object.keys(changes).length) {
          try {
            await projectService.update(savedProjectId, changes as Parameters<typeof projectService.update>[1]);
          } catch (err) {
            problems.push(err instanceof Error ? `Dates not saved: ${err.message}` : "The dates were not saved.");
          }
        }
      }
      // Phone alert to the people just put on this job. Best effort; after the dates are saved.
      if (plan.addAgents.length || plan.addCrew.length) {
        void fetch("/api/field-jobs/notify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ estimateId: savedEstimateId, userIds: plan.addAgents, employeeIds: plan.addCrew }),
          keepalive: true,
        }).catch(() => {});
      }
      return problems.length ? `Estimate saved. ${problems.join(" ")}` : null;
    },
  }), [companyId, estimateId, ticketType, savedTicketType, currentAgents, currentCrew, agentIds, crewIds, startDate, endDate, details, projectId, projects, teamAssignmentService, employeeService, projectService]);

  // What is already set, so nothing is hidden by the section being closed.
  const summary = [
    FIELD_TICKET_TYPES.find((t) => t.value === ticketType)?.label,
    peopleKey.split("\u0000").join(", "),
    startDate && new Date(`${startDate}T00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    details.trim() && "Crew notes",
  ].filter(Boolean).join(" · ");

  return (
    <div className="border-t border-[var(--doc-line)] pt-3" onChange={onEdited}>
      {/* Collapsed until needed: it is optional, and pricing the job comes first. */}
      <button type="button" onClick={() => {
        setOpen(!open);
        requestAnimationFrame(() => autoResizeTextarea(detailsRef.current));
      }} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-3 text-left lg:min-h-8">
        <span className="shrink-0 text-[13px] font-semibold text-[var(--doc-ink)]">Who goes and when</span>
        <span className="min-w-0 truncate text-xs text-[var(--doc-muted)]">{open ? "Hide" : summary || "Optional"}</span>
      </button>
      {loadError && <p role="alert" className="mb-2 text-[11px] text-danger">{loadError}</p>}
      <div className={open ? "pt-1" : "hidden"}>
      <p className="mb-2 text-[11px] text-[var(--doc-hint)]">Fill in now or once the job is sold. The crew sees it on their phone on these days.</p>
      <div className="mb-2 flex flex-col gap-1">
        <span className={LABEL}>Visit type</span>
        <div role="radiogroup" aria-label="Visit type" className="flex flex-wrap gap-1.5">
          {[{ value: null, label: "None" }, ...FIELD_TICKET_TYPES].map((t) => {
            const on = ticketType === t.value;
            return (
              <button
                key={t.label}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => { setTicketType(t.value as FieldTicketType | null); onEdited?.(); }}
                className={`h-11 rounded-md border px-3 text-[13px] lg:h-8 ${on ? "border-[var(--doc-ink)] bg-[var(--doc-ink)] text-[var(--doc-surface)]" : "border-[var(--doc-line)] bg-[var(--doc-surface)] text-[var(--doc-ink)] hover:border-[var(--doc-accent-strong)]"}`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        {ticketType && <span className="text-[11px] text-[var(--doc-hint)]">{FIELD_TICKET_TYPES.find((t) => t.value === ticketType)?.hint}</span>}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-[1.25fr_1.25fr_0.7fr_0.7fr]">
        <PeoplePicker
          label="Field agent"
          options={agentOptions}
          value={agentIds}
          onChange={(ids) => { setAgentIds(ids); onEdited?.(); }}
          locked={locked}
          firstGroup={onThisJob}
          hint={(id) => {
            const n = busy.get(id) ?? 0;
            return n ? { text: `${n} other job${n === 1 ? "" : "s"} these days`, warn: true } : startDate ? { text: "free" } : null;
          }}
        />
        <PeoplePicker label="Crew" sublabel="employees" options={crewOptions} value={crewIds} onChange={(ids) => { setCrewIds(ids); onEdited?.(); }} />
        <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
          Start
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={CONTROL} />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--doc-muted)]">
          End
          <input type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} className={CONTROL} />
        </label>
      </div>
      <label className="mt-2 flex flex-col gap-1">
        <span className="flex flex-col gap-0.5 text-xs font-medium text-[var(--doc-muted)] sm:flex-row sm:items-baseline sm:gap-2">
          Job details for the crew
          <span className="text-[11px] font-normal text-[var(--doc-hint)]">Shared by every estimate on this project. Never shows prices.</span>
        </span>
        <textarea
          ref={detailsRef}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          rows={2}
          placeholder="Gate code, pets, where to park, what to bring…"
          className="w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 py-1.5 text-[13px] text-[var(--doc-ink)] focus:border-[var(--doc-accent-strong)] focus:outline-none"
        />
      </label>
      </div>
    </div>
  );
});

/** Chips plus a "Choose…" list of people already in the app. People already on this job are listed first. */
function PeoplePicker({
  label,
  sublabel,
  options,
  value,
  onChange,
  locked,
  firstGroup,
  hint,
}: {
  label: string;
  sublabel?: string;
  options: Option[];
  value: string[];
  onChange: (ids: string[]) => void;
  locked?: Set<string>;
  firstGroup?: Set<string>;
  hint?: (id: string) => { text: string; warn?: boolean } | null;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const unpicked = options.filter((o) => !value.includes(o.id));
  const first = firstGroup ? unpicked.filter((o) => firstGroup.has(o.id)) : [];
  const rest = unpicked.filter((o) => !first.includes(o));

  const row = (o: Option) => {
    const h = hint?.(o.id);
    return (
      <button
        key={o.id}
        type="button"
        onClick={() => { onChange([...value, o.id]); setOpen(false); }}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 lg:min-h-0 text-left text-[13px] text-[var(--doc-ink)] hover:bg-[var(--doc-accent-tint)]"
      >
        <span className="min-w-0 truncate">{o.label}</span>
        {h && <span className={`shrink-0 text-[11px] ${h.warn ? "text-[var(--doc-warn)]" : "text-[var(--doc-hint)]"}`}>{h.text}</span>}
      </button>
    );
  };

  return (
    <div ref={boxRef} className="relative col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
      <span className={LABEL}>
        {label}
        {sublabel && <span className="text-[11px] font-normal text-[var(--doc-hint)]">{sublabel}</span>}
      </span>
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-1.5 py-1 lg:min-h-8">
        {value.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 rounded-md border border-[var(--doc-line)] bg-[var(--doc-tint)] py-0.5 pl-2 pr-1 text-[12.5px] text-[var(--doc-ink)]">
            <span className="max-w-[10rem] truncate">{byId.get(id)?.label ?? "…"}</span>
            {locked?.has(id) ? (
              <span title="Has assigned labor. Remove on the estimate page." className="px-1 text-[11px] text-[var(--doc-hint)]">$</span>
            ) : (
              <button type="button" aria-label={`Remove ${byId.get(id)?.label ?? "person"}`} onClick={() => onChange(value.filter((v) => v !== id))} className="px-1 text-[12px] text-[var(--doc-hint)] hover:text-[var(--doc-ink)]">
                ✕
              </button>
            )}
          </span>
        ))}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={unpicked.length === 0}
          className="min-w-[5rem] flex-1 self-stretch px-1 text-left text-[13px] text-[var(--doc-hint)] hover:text-[var(--doc-ink)] disabled:opacity-60"
        >
          {options.length === 0 ? "None in the app yet" : unpicked.length === 0 ? "Everyone added" : "Choose…"}
        </button>
      </div>
      {open && unpicked.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] p-1 shadow-lg">
          {first.length > 0 && (
            <>
              <div className="px-2 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--doc-hint)]">On this job</div>
              {first.map(row)}
              <div className="px-2 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--doc-hint)]">Everyone</div>
            </>
          )}
          {rest.map(row)}
        </div>
      )}
    </div>
  );
}
