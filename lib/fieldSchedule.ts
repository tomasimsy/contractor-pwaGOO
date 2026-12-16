/**
 * "Who goes and when" on the estimate form: the pure rules behind it.
 *
 * A job's people are the estimate's Field agents (estimate_team_members)
 * and crew (estimate_employees). Its dates and crew notes live on the
 * project (start_date, end_date, description), which the Calendar
 * already shows. Nothing here does I/O, so the rules are tested alone.
 */

export interface CurrentAgent {
  assignmentId: string;
  userId: string;
  /** Assigned labor. Above zero means money is attached: the form leaves it alone. */
  amount: number;
}

export interface ScheduleSyncPlan {
  addAgents: string[];
  /** Assignment ids to remove (no assigned labor on them). */
  removeAssignments: string[];
  /** People the form asked to remove who carry assigned labor: kept. */
  keptAgents: string[];
  addCrew: string[];
  removeCrew: string[];
}

export function planScheduleSync(
  current: { agents: CurrentAgent[]; crewIds: string[] },
  wanted: { agentIds: string[]; crewIds: string[] }
): ScheduleSyncPlan {
  const wantAgents = new Set(wanted.agentIds);
  const haveAgents = new Set(current.agents.map((a) => a.userId));
  const wantCrew = new Set(wanted.crewIds);
  const haveCrew = new Set(current.crewIds);
  const dropped = current.agents.filter((a) => !wantAgents.has(a.userId));
  return {
    addAgents: wanted.agentIds.filter((id) => !haveAgents.has(id)),
    removeAssignments: dropped.filter((a) => a.amount <= 0).map((a) => a.assignmentId),
    keptAgents: dropped.filter((a) => a.amount > 0).map((a) => a.userId),
    addCrew: wanted.crewIds.filter((id) => !haveCrew.has(id)),
    removeCrew: current.crewIds.filter((id) => !wantCrew.has(id)),
  };
}

/** Inclusive date ranges (YYYY-MM-DD). A missing end means one day. */
export function rangesOverlap(aStart: string, aEnd: string | null, bStart: string, bEnd: string | null): boolean {
  const ae = aEnd && aEnd >= aStart ? aEnd : aStart;
  const be = bEnd && bEnd >= bStart ? bEnd : bStart;
  return aStart <= be && bStart <= ae;
}

/**
 * How many OTHER jobs each person is on during the chosen dates. A job
 * counts once per project, and only when its project has dates. The
 * current project never counts against its own people.
 */
export function busyByPerson(input: {
  start: string;
  end: string | null;
  currentProjectId: string | null;
  assignments: Array<{ userId: string; projectId: string | null }>;
  projectDates: Map<string, { startDate: string | null; endDate: string | null }>;
}): Map<string, number> {
  const seen = new Map<string, Set<string>>();
  if (!input.start) return new Map();
  for (const a of input.assignments) {
    if (!a.projectId || a.projectId === input.currentProjectId) continue;
    const dates = input.projectDates.get(a.projectId);
    if (!dates?.startDate) continue;
    if (!rangesOverlap(input.start, input.end, dates.startDate, dates.endDate)) continue;
    const set = seen.get(a.userId) ?? new Set<string>();
    set.add(a.projectId);
    seen.set(a.userId, set);
  }
  return new Map([...seen].map(([id, s]) => [id, s.size]));
}

/** Roles that can be a field agent: internal logins, not crew or outside parties. */
const NOT_FIELD_AGENT = new Set(["employee", "subcontractor", "agent"]);

export function fieldAgentOptions(
  members: Array<{ id: string; label: string; role: string | null; disabled: boolean }>
): Array<{ id: string; label: string }> {
  return members
    .filter((m) => !m.disabled && !NOT_FIELD_AGENT.has(m.role ?? ""))
    .sort((a, b) => {
      const af = a.role === "field_lead" ? 0 : 1;
      const bf = b.role === "field_lead" ? 0 : 1;
      return af - bf || a.label.localeCompare(b.label);
    })
    .map(({ id, label }) => ({ id, label }));
}
