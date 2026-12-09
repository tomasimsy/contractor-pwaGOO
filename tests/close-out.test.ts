import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";
import { signEstimate } from "../lib/services/estimateWorkflow";
import { runCloseOuts, noResponseCloseOutDate } from "../lib/services/closeOut";
import type { InvoiceListQuery } from "../lib/services/invoiceService";

/**
 * Close-out hides finished paperwork from the working lists and never
 * deletes it. These tests pin: which lists show closed-out rows, which
 * documents may be closed out, the nightly rules, and reopen-on-sign.
 */
const COMPANY = "co-close-out";
const TODAY = "2027-03-10";
const SIGNATURE = { type: "type" as const, value: "Jane Customer", date: "2027-03-10" };

async function setup() {
  const services = createInMemoryServices();
  const client = await services.clientService.create({ companyId: COMPANY, name: "Smith Roofing" });
  const project = await services.projectService.create({ companyId: COMPANY, clientId: client.id, name: "Roof replacement" });

  const estimate = async (status: "draft" | "sent" | "approved") => {
    const e = await services.estimateService.create({
      companyId: COMPANY, projectId: project.id, clientId: client.id, title: `Estimate ${status}`,
      lineItems: [{ category: "material", name: "Shingles", description: null, quantity: 1, unitPrice: 1000, taxable: false }],
      markup: 0, discount: 0, taxRate: 0,
    });
    if (status !== "draft") await services.estimateService.changeStatus(e.id, "sent");
    if (status === "approved") await services.estimateService.changeStatus(e.id, "approved");
    return e;
  };

  const invoice = async (opts: { sent?: boolean; paid?: number }) => {
    const inv = await services.invoiceService.createStandalone({
      companyId: COMPANY, projectId: project.id, clientId: client.id,
      lineItems: [{ category: "material", name: "Work", description: null, quantity: 1, unitPrice: 300, taxable: false } as never],
      issueDate: "2027-01-05", dueDate: "2027-04-01",
    });
    if (opts.sent) await services.invoiceService.changeStatus(inv.id, "sent");
    if (opts.paid) {
      await services.paymentService.record({ companyId: COMPANY, invoiceId: inv.id, amount: opts.paid, method: "check", paymentDate: "2027-03-01" });
    }
    return inv;
  };

  return { services, project, estimate, invoice };
}

const invoiceQuery = (overrides: Partial<InvoiceListQuery> = {}): InvoiceListQuery => ({
  tab: "all", search: "", sort: "createdAt", page: 1, pageSize: 50, today: TODAY, ...overrides,
});

const listEstimates = (services: ReturnType<typeof createInMemoryServices>, lifecycle: Parameters<typeof services.estimateService.listPage>[0]["lifecycle"]) =>
  services.estimateService.listPage({ companyId: COMPANY, lifecycle, page: 1, pageSize: 50 });

describe("estimate lists", () => {
  test("Active holds drafts, sent and signed; Closed out holds only closed-out ones", async () => {
    const { services, estimate } = await setup();
    const draft = await estimate("draft");
    const sent = await estimate("sent");
    const signed = await estimate("approved");

    expect((await listEstimates(services, "active")).rows.map((r) => r.id).sort()).toEqual([draft.id, sent.id, signed.id].sort());

    await services.estimateService.closeOut(sent.id, "manual");

    expect((await listEstimates(services, "active")).rows.map((r) => r.id).sort()).toEqual([draft.id, signed.id].sort());
    expect((await listEstimates(services, "sent")).total).toBe(0);
    expect((await listEstimates(services, "all")).total).toBe(2);
    const closed = await listEstimates(services, "closed_out");
    expect(closed.rows.map((r) => r.id)).toEqual([sent.id]);
    expect(closed.rows[0].closedOutReason).toBe("manual");
  });

  test("closing out keeps the estimate's status, and reopen brings it back", async () => {
    const { services, estimate } = await setup();
    const sent = await estimate("sent");

    const closed = await services.estimateService.closeOut(sent.id, "manual");
    expect(closed.status).toBe("sent");
    expect(closed.deletedAt ?? null).toBeNull();

    await services.estimateService.reopen(sent.id);
    expect((await listEstimates(services, "active")).rows.map((r) => r.id)).toEqual([sent.id]);
  });

  test("an estimate already turned into an invoice cannot be closed out", async () => {
    const { services, estimate } = await setup();
    const e = await estimate("approved");
    await services.estimateService.changeStatus(e.id, "converted_to_invoice");

    await expect(services.estimateService.closeOut(e.id, "manual")).rejects.toThrow(/invoice/);
  });
});

describe("invoice lists", () => {
  test("closed-out invoices leave All and the tab counts, and show under Closed out", async () => {
    const { services, invoice } = await setup();
    const open = await invoice({ sent: true, paid: 100 });
    const paid = await invoice({ sent: true, paid: 300 });

    await services.invoiceService.closeOut(paid.id, "paid");

    const all = await services.invoiceService.listPage({ companyId: COMPANY }, invoiceQuery());
    expect(all.rows.map((r) => r.id)).toEqual([open.id]);
    const closed = await services.invoiceService.listPage({ companyId: COMPANY }, invoiceQuery({ tab: "closed_out" }));
    expect(closed.rows.map((r) => r.id)).toEqual([paid.id]);
    expect(closed.rows[0].closedOutAt).not.toBeNull();

    const summary = await services.invoiceService.listSummary(COMPANY, TODAY);
    expect(summary.counts.all).toBe(1);
    expect(summary.counts.paid).toBe(0);
    expect(summary.counts.closed_out).toBe(1);
    // The money strip still covers every invoice.
    expect(summary.paidInFull).toEqual({ amount: 300, count: 1 });
  });

  test("an invoice still owed money, or a draft, cannot be closed out", async () => {
    const { services, invoice } = await setup();
    const owed = await invoice({ sent: true, paid: 100 });
    const draft = await invoice({});

    await expect(services.invoiceService.closeOut(owed.id, "manual")).rejects.toThrow(/paid, cancelled or void/);
    await expect(services.invoiceService.closeOut(draft.id, "manual")).rejects.toThrow(/paid, cancelled or void/);
  });

  test("closing out never changes the invoice's money", async () => {
    const { services, invoice } = await setup();
    const paid = await invoice({ sent: true, paid: 300 });
    const before = await services.invoiceService.getById(paid.id);

    const after = await services.invoiceService.closeOut(paid.id, "paid");

    expect(after.total).toBe(before!.total);
    expect(after.status).toBe("paid");
    expect((await services.invoiceService.listForCompany({ companyId: COMPANY })).map((i) => i.id)).toContain(paid.id);
  });
});

describe("nightly close-out", () => {
  const notice = { value: 30, unit: "days" as const };

  test("no-reply close-out lands 7 days after the 30-day notice", () => {
    expect(noResponseCloseOutDate("2026-10-01T00:00:00.000Z", notice).toISOString()).toBe("2026-11-07T00:00:00.000Z");
  });

  test("closes paid invoices and unanswered estimates; leaves everything else", async () => {
    const { services, estimate, invoice } = await setup();
    const paid = await invoice({ sent: true, paid: 300 });
    const owed = await invoice({ sent: true, paid: 100 });
    const stale = await estimate("sent");
    const fresh = await estimate("sent");
    const signed = await estimate("approved");
    const beforeCutoff = await estimate("sent");

    const now = new Date("2026-12-09T12:00:00Z");
    const result = await runCloseOuts(services, COMPANY, [
      { entityId: stale.id, anchorAt: "2026-10-01T00:00:00Z" },   // past day 37
      { entityId: fresh.id, anchorAt: "2026-11-20T00:00:00Z" },   // only day 19
      { entityId: signed.id, anchorAt: "2026-10-01T00:00:00Z" },  // signed: never
      { entityId: beforeCutoff.id, anchorAt: "2026-07-01T00:00:00Z" }, // before automations shipped
    ], notice, now);

    expect(result).toEqual({ invoices: 1, estimates: 1, errors: 0 });
    expect((await services.invoiceService.getById(paid.id))?.closedOutReason).toBe("paid");
    expect((await services.invoiceService.getById(owed.id))?.closedOutAt ?? null).toBeNull();
    expect((await services.estimateService.getById(stale.id))?.closedOutReason).toBe("no_response");
    for (const e of [fresh, signed, beforeCutoff]) {
      expect((await services.estimateService.getById(e.id))?.closedOutAt ?? null).toBeNull();
    }

    // A second run finds nothing new.
    expect(await runCloseOuts(services, COMPANY, [{ entityId: stale.id, anchorAt: "2026-10-01T00:00:00Z" }], notice, now))
      .toEqual({ invoices: 0, estimates: 0, errors: 0 });
  });
});

describe("customer signs a closed-out estimate", () => {
  test("it reopens and goes on to be approved", async () => {
    const { services, estimate } = await setup();
    const e = await estimate("sent");
    await services.estimateService.closeOut(e.id, "no_response");

    const result = await signEstimate(
      { estimateService: services.estimateService, invoiceService: services.invoiceService, paymentService: services.paymentService, projectService: services.projectService },
      e.id,
      SIGNATURE
    );

    expect(result.ok).toBe(true);
    const after = await services.estimateService.getById(e.id);
    expect(after?.closedOutAt ?? null).toBeNull();
    expect(after?.status).not.toBe("sent");
  });
});
