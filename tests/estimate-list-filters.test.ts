import { afterEach, describe, expect, test, vi } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";
import { markEstimateSent } from "../lib/services/estimateWorkflow";
import { ensureInvoiceForEstimate, withdrawInvoiceApproval } from "../lib/services/ensureEstimateInvoice";
import { inactiveText, shownStatus, statusNote } from "../components/estimates/estimateStatus";
import { ESTIMATE_REMINDERS_ON, findSentEstimates } from "../lib/services/emailAutomationRegistry";
import { readListView } from "../lib/estimateListUrl";
import type { EstimateListLifecycle } from "../lib/services/estimateService";

const COMPANY = "co-filters";

async function setup() {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00Z") });
  const services = createInMemoryServices();
  const client = await services.clientService.create({ companyId: COMPANY, name: "Smith" });
  const project = await services.projectService.create({ companyId: COMPANY, clientId: client.id, name: "Roof" });
  const estimate = (title: string) =>
    services.estimateService.create({
      companyId: COMPANY, projectId: project.id, clientId: client.id, title,
      lineItems: [{ category: "material", name: "Shingles", description: null, quantity: 1, unitPrice: 1000, taxable: false }],
      markup: 0, discount: 0, taxRate: 0,
    });
  const titles = async (lifecycle: EstimateListLifecycle, search?: string) =>
    (await services.estimateService.listPage({ companyId: COMPANY, lifecycle, search, page: 1, pageSize: 50 })).rows.map((r) => r.title).sort();
  return { services, estimate, titles };
}

const later = (days: number) => vi.setSystemTime(new Date(Date.now() + days * 86_400_000));

afterEach(() => vi.useRealTimers());

describe("Estimates list filters", () => {
  test("marking a draft sent moves it from To send to Waiting for signature", async () => {
    const { services, estimate, titles } = await setup();
    const e = await estimate("A");
    expect(await titles("draft")).toEqual(["A"]);
    expect((await markEstimateSent(services.estimateService, e.id)).status).toBe("sent");
    expect(await titles("draft")).toEqual([]);
    expect(await titles("sent")).toEqual(["A"]);
    // Sending again is fine.
    expect((await markEstimateSent(services.estimateService, e.id)).status).toBe("sent");
  });

  test("an unsigned estimate goes to Inactive after 30 days, search still finds it, and sending brings it back", async () => {
    const { services, estimate, titles } = await setup();
    const e = await estimate("Quiet");
    later(29);
    expect(await titles("inactive")).toEqual([]);
    later(2);
    expect(await titles("all")).toEqual([]);
    expect(await titles("draft")).toEqual([]);
    expect(await titles("inactive")).toEqual(["Quiet"]);
    expect(await titles("all", "quiet")).toEqual(["Quiet"]);
    await markEstimateSent(services.estimateService, e.id);
    expect(await titles("inactive")).toEqual([]);
    expect(await titles("sent")).toEqual(["Quiet"]);
  });

  test("Reopen brings back quiet and closed-out estimates alike", async () => {
    const { services, estimate, titles } = await setup();
    const quiet = await estimate("Quiet");
    later(31);
    const closed = await estimate("Closed");
    await services.estimateService.closeOut(closed.id, "manual");
    expect(await titles("inactive")).toEqual(["Closed", "Quiet"]);
    await services.estimateService.reopen(quiet.id);
    await services.estimateService.reopen(closed.id);
    expect(await titles("inactive")).toEqual([]);
    expect(await titles("all")).toEqual(["Closed", "Quiet"]);
  });

  test("an unsigned estimate with a live invoice is under Invoiced and never goes quiet", async () => {
    const { services, estimate, titles } = await setup();
    const e = await estimate("Billed");
    const result = await ensureInvoiceForEstimate(services, e.id);
    if (result.status !== "created") throw new Error(result.status);
    later(90);
    expect(await titles("invoiced")).toEqual(["Billed"]);
    for (const tab of ["draft", "sent", "inactive"] as const) expect(await titles(tab)).toEqual([]);
    expect(await titles("all")).toEqual(["Billed"]);
    // The invoice is gone: it is an open estimate again.
    await services.invoiceService.changeStatus(result.invoice.id, "cancelled");
    await withdrawInvoiceApproval(services, e.id);
    expect(await titles("invoiced")).toEqual([]);
    expect(await titles("draft")).toEqual(["Billed"]);
  });

  test("approved estimates never go quiet", async () => {
    const { services, estimate, titles } = await setup();
    const e = await estimate("Won");
    await services.estimateService.changeStatus(e.id, "approved");
    later(200);
    expect(await titles("signed")).toEqual(["Won"]);
    expect(await titles("inactive")).toEqual([]);
  });
});

describe("what a row says", () => {
  const base = { updatedAt: new Date().toISOString(), closedOutAt: null, closedOutReason: null };
  test("a draft that was emailed before Dec 23 reads as waiting", () => {
    const e = { ...base, status: "draft" as const, emailed: true, invoiced: false };
    expect(shownStatus(e)).toBe("sent");
    expect(statusNote(e)).toBe("For signature");
  });
  test("an unsigned invoiced one says so", () => {
    const e = { ...base, status: "sent" as const, emailed: true, invoiced: true };
    expect(shownStatus(e)).toBe("converted_to_invoice");
    expect(statusNote(e)).toBe("Not signed");
  });
  test("a quiet one says since when", () => {
    const e = { ...base, updatedAt: "2020-03-04T12:00:00Z", status: "draft" as const, invoiced: false };
    expect(inactiveText(e)).toMatch(/^Quiet since /);
  });
  test("old Closed out links open Inactive", () => {
    expect(readListView(new URLSearchParams("tab=closed_out")).tab).toBe("inactive");
  });
});

test("estimate reminders stay off: a sent estimate is no candidate for customer emails or the nightly close-out", async () => {
  expect(ESTIMATE_REMINDERS_ON).toBe(false);
  const untouchable = new Proxy({}, { get: () => { throw new Error("queried"); } });
  expect(await findSentEstimates(untouchable as never, COMPANY)).toEqual([]);
});
