import { describe, expect, it } from "vitest";
import { busyByPerson, fieldAgentOptions, planScheduleSync, rangesOverlap } from "@/lib/fieldSchedule";
import { addDays, dayOfLabel, isOnDay, itemsForDay, rowToFieldItem, weekOf, withLabel, type FieldItem } from "@/lib/fieldDay";

describe("planScheduleSync", () => {
  it("adds new people and removes only zero-amount agents", () => {
    const plan = planScheduleSync(
      {
        agents: [
          { assignmentId: "a1", userId: "u1", amount: 0 },
          { assignmentId: "a2", userId: "u2", amount: 500 },
        ],
        crewIds: ["e1", "e2"],
      },
      { agentIds: ["u3"], crewIds: ["e2", "e3"] }
    );
    expect(plan.addAgents).toEqual(["u3"]);
    expect(plan.removeAssignments).toEqual(["a1"]);
    expect(plan.keptAgents).toEqual(["u2"]);
    expect(plan.addCrew).toEqual(["e3"]);
    expect(plan.removeCrew).toEqual(["e1"]);
  });

  it("does nothing when nothing changed", () => {
    const plan = planScheduleSync(
      { agents: [{ assignmentId: "a1", userId: "u1", amount: 0 }], crewIds: ["e1"] },
      { agentIds: ["u1"], crewIds: ["e1"] }
    );
    expect(plan).toEqual({ addAgents: [], removeAssignments: [], keptAgents: [], addCrew: [], removeCrew: [] });
  });
});

describe("busy hints", () => {
  it("overlaps treat a missing end as one day", () => {
    expect(rangesOverlap("2026-12-17", "2026-12-18", "2026-12-18", null)).toBe(true);
    expect(rangesOverlap("2026-12-17", null, "2026-12-18", "2026-12-19")).toBe(false);
  });

  it("counts other overlapping projects per person, not this one", () => {
    const projectDates = new Map([
      ["p1", { startDate: "2026-12-17", endDate: "2026-12-18" }],
      ["p2", { startDate: "2026-12-18", endDate: null }],
      ["p3", { startDate: "2026-12-20", endDate: null }],
    ]);
    const busy = busyByPerson({
      start: "2026-12-17",
      end: "2026-12-18",
      currentProjectId: "p1",
      assignments: [
        { userId: "u1", projectId: "p1" },
        { userId: "u1", projectId: "p2" },
        { userId: "u1", projectId: "p2" },
        { userId: "u2", projectId: "p3" },
      ],
      projectDates,
    });
    expect(busy.get("u1")).toBe(1);
    expect(busy.has("u2")).toBe(false);
  });
});

describe("fieldAgentOptions", () => {
  it("lists every active login, like the Field agents tab; field leads first", () => {
    const out = fieldAgentOptions([
      { id: "1", label: "Zed", role: "admin", disabled: false },
      { id: "2", label: "Luis", role: "field_lead", disabled: false },
      { id: "3", label: "Crew", role: "employee", disabled: false },
      { id: "4", label: "Sub", role: "subcontractor", disabled: false },
      { id: "5", label: "Gone", role: "field_lead", disabled: true },
    ]);
    expect(out.map((o) => o.id)).toEqual(["2", "3", "4", "1"]);
  });
});

describe("Today screen helpers", () => {
  const job = (over: Partial<FieldItem> = {}): FieldItem => ({
    kind: "job", id: "x", estimateId: "x", projectId: "p", title: "Lopez roof", projectName: null, clientName: null,
    address: null, startDate: "2026-12-17", endDate: "2026-12-18", startsAt: null, endsAt: null, allDay: true,
    details: null, crew: [], completed: false, ...over,
  });

  it("weeks run Monday to Sunday", () => {
    expect(weekOf("2026-12-17")).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("multi-day jobs show on each day with Day N of M", () => {
    expect(isOnDay(job(), "2026-12-18")).toBe(true);
    expect(isOnDay(job(), "2026-12-19")).toBe(false);
    expect(dayOfLabel(job(), "2026-12-18")).toBe("Day 2 of 2");
    expect(dayOfLabel(job({ endDate: null }), "2026-12-17")).toBeNull();
  });

  it("names the others, not me", () => {
    expect(withLabel(["Luis Gomez", "Ana Perez", "José Ruiz"], ["Luis Gomez"])).toBe("with Ana P., José R.");
    expect(withLabel(["Luis Gomez"], ["luis gomez"])).toBe("just you");
  });

  it("puts done items last and timed events after all-day jobs", () => {
    const items = [
      job({ id: "done", completed: true }),
      job({ id: "evt", kind: "event", allDay: false, startsAt: "2026-12-17T13:30:00Z", endDate: null }),
      job({ id: "job" }),
    ];
    const { open, done } = itemsForDay(items, "2026-12-17");
    expect(open.map((i) => i.id)).toEqual(["job", "evt"]);
    expect(done.map((i) => i.id)).toEqual(["done"]);
  });

  it("maps RPC rows, falling back to the project name", () => {
    const item = rowToFieldItem({
      kind: "event", id: "a", estimate_id: null, project_id: null, title: " ", project_name: "Greenway HOA", client_name: null,
      address: null, start_date: "2026-12-17", end_date: null, starts_at: null, ends_at: null, all_day: null, details: null, crew: null, completed: null,
    });
    expect(item).toMatchObject({ kind: "event", title: "Greenway HOA", crew: [], completed: false, allDay: false });
  });
});
