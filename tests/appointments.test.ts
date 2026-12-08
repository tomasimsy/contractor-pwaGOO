/**
 * AppointmentService contract — standalone calendar events (site visits,
 * inspections, meetings). Exercises the same CRUD + soft-delete/restore +
 * company-scoping discipline every other Layer 2 service follows, plus
 * the one appointment-specific rule (ends_at may not precede starts_at)
 * and the "deleted records never appear" requirement.
 *
 * Run against the in-memory double, which mirrors the real Supabase
 * implementation's contract (see inMemoryServices.ts's header).
 */
import { describe, test, expect, beforeEach } from "vitest";
import { createInMemoryServices, type InMemoryServices } from "../lib/services/testing/inMemoryServices";

const COMPANY_ID = "company-1";
const OTHER_COMPANY_ID = "company-2";

describe("AppointmentService", () => {
  let services: InMemoryServices;

  beforeEach(() => {
    services = createInMemoryServices();
  });

  test("create returns a fully-shaped appointment with sensible defaults", async () => {
    const appt = await services.appointmentService.create({
      companyId: COMPANY_ID,
      title: "Roof site visit",
      type: "site_visit",
      startsAt: "2026-12-10T15:00:00.000Z",
    });

    expect(appt.id).toBeTruthy();
    expect(appt.companyId).toBe(COMPANY_ID);
    expect(appt.title).toBe("Roof site visit");
    expect(appt.type).toBe("site_visit");
    expect(appt.startsAt).toBe("2026-12-10T15:00:00.000Z");
    // Defaults
    expect(appt.endsAt).toBeNull();
    expect(appt.allDay).toBe(false);
    expect(appt.projectId).toBeNull();
    expect(appt.clientId).toBeNull();
    expect(appt.assignedEmployeeId).toBeNull();
    expect(appt.notes).toBeNull();
    expect(appt.deletedAt).toBeNull();
  });

  test("create persists optional links and all-day flag", async () => {
    const appt = await services.appointmentService.create({
      companyId: COMPANY_ID,
      title: "Final inspection",
      type: "inspection",
      startsAt: "2026-12-12T00:00:00.000Z",
      endsAt: "2026-12-12T23:59:59.000Z",
      allDay: true,
      projectId: "project-abc",
      clientId: "client-xyz",
      assignedEmployeeId: "emp-1",
      notes: "Bring the moisture meter",
    });

    expect(appt.allDay).toBe(true);
    expect(appt.endsAt).toBe("2026-12-12T23:59:59.000Z");
    expect(appt.projectId).toBe("project-abc");
    expect(appt.clientId).toBe("client-xyz");
    expect(appt.assignedEmployeeId).toBe("emp-1");
    expect(appt.notes).toBe("Bring the moisture meter");

    const fetched = await services.appointmentService.getById(appt.id);
    expect(fetched).not.toBeNull();
    expect(fetched!.title).toBe("Final inspection");
  });

  test("end before start is rejected on create and on update", async () => {
    await expect(
      services.appointmentService.create({
        companyId: COMPANY_ID,
        title: "Bad window",
        type: "meeting",
        startsAt: "2026-12-12T15:00:00.000Z",
        endsAt: "2026-12-12T14:00:00.000Z",
      })
    ).rejects.toThrow(/end .* before .* start/i);

    const appt = await services.appointmentService.create({
      companyId: COMPANY_ID,
      title: "Crew meeting",
      type: "meeting",
      startsAt: "2026-12-12T15:00:00.000Z",
    });
    await expect(
      services.appointmentService.update(appt.id, { endsAt: "2026-12-12T14:00:00.000Z" })
    ).rejects.toThrow(/end .* before .* start/i);
  });

  test("update changes only the fields passed", async () => {
    const appt = await services.appointmentService.create({
      companyId: COMPANY_ID,
      title: "Meeting",
      type: "meeting",
      startsAt: "2026-12-10T15:00:00.000Z",
      notes: "original",
    });

    const moved = await services.appointmentService.update(appt.id, {
      startsAt: "2026-12-11T09:00:00.000Z",
      endsAt: "2026-12-11T10:00:00.000Z",
      type: "site_visit",
    });

    expect(moved.startsAt).toBe("2026-12-11T09:00:00.000Z");
    expect(moved.endsAt).toBe("2026-12-11T10:00:00.000Z");
    expect(moved.type).toBe("site_visit");
    // Untouched fields survive.
    expect(moved.title).toBe("Meeting");
    expect(moved.notes).toBe("original");
  });

  test("list is company-scoped and sorted by start time", async () => {
    await services.appointmentService.create({ companyId: COMPANY_ID, title: "B later", type: "other", startsAt: "2026-12-20T10:00:00.000Z" });
    await services.appointmentService.create({ companyId: COMPANY_ID, title: "A earlier", type: "other", startsAt: "2026-12-05T10:00:00.000Z" });
    await services.appointmentService.create({ companyId: OTHER_COMPANY_ID, title: "Other co", type: "other", startsAt: "2026-12-01T10:00:00.000Z" });

    const mine = await services.appointmentService.list({ companyId: COMPANY_ID });
    expect(mine.map((a) => a.title)).toEqual(["A earlier", "B later"]);
    expect(mine.every((a) => a.companyId === COMPANY_ID)).toBe(true);
  });

  test("list can be narrowed to a single project", async () => {
    await services.appointmentService.create({ companyId: COMPANY_ID, title: "Linked", type: "site_visit", startsAt: "2026-12-10T10:00:00.000Z", projectId: "project-1" });
    await services.appointmentService.create({ companyId: COMPANY_ID, title: "Unlinked", type: "site_visit", startsAt: "2026-12-10T11:00:00.000Z" });

    const forProject = await services.appointmentService.list({ companyId: COMPANY_ID, projectId: "project-1" });
    expect(forProject).toHaveLength(1);
    expect(forProject[0].title).toBe("Linked");
  });

  test("soft delete requires a reason and hides the appointment; restore brings it back", async () => {
    const appt = await services.appointmentService.create({
      companyId: COMPANY_ID,
      title: "Cancelled visit",
      type: "site_visit",
      startsAt: "2026-12-10T15:00:00.000Z",
    });

    await expect(services.appointmentService.softDelete(appt.id, "   ")).rejects.toThrow(/reason/i);

    await services.appointmentService.softDelete(appt.id, "Client rescheduled");
    // Hidden from list and from a plain getById...
    expect(await services.appointmentService.list({ companyId: COMPANY_ID })).toHaveLength(0);
    expect(await services.appointmentService.getById(appt.id)).toBeNull();
    // ...but still fetchable as context, and the reason is recorded.
    const deleted = await services.appointmentService.getById(appt.id, true);
    expect(deleted).not.toBeNull();
    expect(deleted!.deletedAt).not.toBeNull();
    expect(deleted!.deleteReason).toBe("Client rescheduled");
    // ...and still present when a deleted-inclusive list is asked for.
    expect(await services.appointmentService.list({ companyId: COMPANY_ID, includeDeleted: true })).toHaveLength(1);

    await services.appointmentService.restore(appt.id);
    const restored = await services.appointmentService.list({ companyId: COMPANY_ID });
    expect(restored).toHaveLength(1);
    expect(restored[0].deletedAt).toBeNull();
    expect(restored[0].deleteReason).toBeNull();
  });
});
