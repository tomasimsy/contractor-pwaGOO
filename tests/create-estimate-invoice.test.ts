/** When "Create invoice" is offered on an estimate, and what it makes. */
import { describe, test, expect } from "vitest";
import { createInMemoryServices, createInMemoryStore } from "../lib/services/testing/inMemoryServices";
import { ensureInvoiceForEstimate, invoiceGap } from "../lib/services/ensureEstimateInvoice";
import type { Estimate } from "../lib/services/estimateService";
import type { Invoice } from "../lib/services/invoiceService";

const estimate = (over: Partial<Estimate> = {}) => ({ id: "e1", status: "approved", total: 500, signature: null, ...over }) as Estimate;
const invoice = (over: Partial<Invoice> = {}) => ({ id: "i1", estimateId: "e1", lifecycleStatus: "draft", deletedAt: null, createdAt: "2026-12-01", ...over }) as Invoice;

describe("invoiceGap", () => {
  test("ready when approved or invoiced, above $0, with no live invoice", () => {
    expect(invoiceGap(estimate(), [])).toBe("ready");
    expect(invoiceGap(estimate({ status: "converted_to_invoice" }), [])).toBe("ready");
    expect(invoiceGap(estimate(), [invoice({ lifecycleStatus: "void" }), invoice({ estimateId: "other" })])).toBe("ready");
  });
  test("nothing to offer when a live invoice exists", () => {
    expect(invoiceGap(estimate(), [invoice()])).toBeNull();
  });
  test("not before signing, at $0, or while a new total waits for the customer", () => {
    expect(invoiceGap(estimate({ status: "sent" }), [])).toBe("unsigned");
    expect(invoiceGap(estimate({ total: 0 }), [])).toBe("zero-total");
    const signature = { type: "type", value: "Jane", date: "2026-12-01", pendingTotal: { total: 500, requestedAt: "2026-12-02" } } as Estimate["signature"];
    expect(invoiceGap(estimate({ signature }), [])).toBe("pending-total");
  });
});

test("creates one draft invoice; asking again returns the same one", async () => {
  const services = createInMemoryServices(createInMemoryStore());
  const project = await services.projectService.create({ companyId: "co", clientId: "c", name: "Job" });
  const e = await services.estimateService.create({
    companyId: "co", projectId: project.id, clientId: "c", title: "Roof",
    lineItems: [{ category: "material", name: "Roof", description: null, quantity: 1, unitPrice: 900, taxable: false }],
    markup: 0, discount: 0, taxRate: 0,
  });
  await services.estimateService.changeStatus(e.id, "sent");
  await services.estimateService.changeStatus(e.id, "approved");

  const first = await ensureInvoiceForEstimate(services, e.id);
  expect(first).toMatchObject({ status: "created", invoice: { total: 900, lifecycleStatus: "draft" } });
  expect((await services.estimateService.getById(e.id))?.status).toBe("converted_to_invoice");

  const again = await ensureInvoiceForEstimate(services, e.id);
  expect(again).toMatchObject({ status: "exists", invoice: { id: (first as { invoice: Invoice }).invoice.id } });
  expect(await services.invoiceService.listForProject(project.id)).toHaveLength(1);
});
