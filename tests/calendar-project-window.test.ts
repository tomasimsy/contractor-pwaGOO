import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";
import { visibleRange } from "../components/calendar/calendarStatus";

/**
 * The calendar fetches only the projects its grid can draw, plus every
 * unscheduled one (the tray lists them all). Event pickers and event job
 * names use the separate id+name list, which covers every live project.
 */
const COMPANY = "company-1";
const JANUARY_WINDOW = { from: "2027-01-01", to: "2027-01-07" };

async function setup() {
  const services = createInMemoryServices();
  const make = async (name: string, dates?: { startDate: string; endDate: string | null }) => {
    const project = await services.projectService.create({ companyId: COMPANY, clientId: "client-1", name });
    if (dates) await services.projectService.update(project.id, dates);
    return project;
  };
  return { services, make };
}

describe("projectService.listForCalendar", () => {
  test("returns scheduled jobs overlapping the range and every unscheduled job, nothing else", async () => {
    const { services, make } = await setup();
    await make("Inside", { startDate: "2027-01-03", endDate: "2027-01-05" });
    await make("Spanning in from before", { startDate: "2026-12-28", endDate: "2027-01-02" });
    await make("Open-ended inside", { startDate: "2027-01-06", endDate: null });
    await make("Open-ended before", { startDate: "2026-12-20", endDate: null });
    await make("Later", { startDate: "2027-02-01", endDate: "2027-02-02" });
    await make("Unscheduled");
    const deleted = await make("Deleted", { startDate: "2027-01-04", endDate: "2027-01-04" });
    await services.projectService.softDelete(deleted.id, "test");

    const names = (await services.projectService.listForCalendar({ companyId: COMPANY }, JANUARY_WINDOW))
      .map((p) => p.name)
      .sort();

    expect(names).toEqual(["Inside", "Open-ended inside", "Spanning in from before", "Unscheduled"]);
  });

  test("includes unscheduled jobs no matter how far the range is from them", async () => {
    const { services, make } = await setup();
    await make("Unscheduled");

    const far = await services.projectService.listForCalendar(
      { companyId: COMPANY },
      { from: "2031-06-01", to: "2031-06-30" },
    );

    expect(far.map((p) => p.name)).toEqual(["Unscheduled"]);
  });
});

describe("projectService.listNames", () => {
  test("lists every live project by id and name, sorted by name, excluding deleted ones", async () => {
    const { services, make } = await setup();
    const zed = await make("Zed house");
    await make("Alpha deck", { startDate: "2031-01-01", endDate: "2031-01-02" });
    const gone = await make("Gone");
    await services.projectService.softDelete(gone.id, "test");

    const names = await services.projectService.listNames({ companyId: COMPANY });

    expect(names.map((n) => n.name)).toEqual(["Alpha deck", "Zed house"]);
    expect(names.find((n) => n.id === zed.id)?.name).toBe("Zed house");
  });
});

describe("visibleRange", () => {
  test("week view spans Monday through Sunday of the anchor's week", () => {
    // 2027-01-06 is a Wednesday.
    expect(visibleRange("week", "2027-01-06")).toEqual({ from: "2027-01-04", to: "2027-01-10" });
  });

  test("month view spans every day the month grid draws, including the leading and trailing weeks", () => {
    const range = visibleRange("month", "2027-01-15");
    // The grid starts on the Monday of the week containing Jan 1 (a Friday)
    // and ends on the Sunday of the last week drawn.
    expect(range.from).toBe("2026-12-28");
    expect(range.to).toBe("2027-02-07");
  });
});
