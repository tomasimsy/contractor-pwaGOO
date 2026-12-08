import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";

/**
 * The batched reads that replaced per-project / per-invoice fan-outs on
 * the Dashboard, Change Orders page, and FinancialEngine. Each must return
 * exactly what the single-item call it replaces would have returned.
 */
const COMPANY = "company-1";

async function setup() {
  const services = createInMemoryServices();
  const p1 = await services.projectService.create({ companyId: COMPANY, clientId: "client-1", name: "Job one" });
  const p2 = await services.projectService.create({ companyId: COMPANY, clientId: "client-1", name: "Job two" });
  const estimate = await services.estimateService.create({
    companyId: COMPANY,
    projectId: p1.id,
    clientId: "client-1",
    lineItems: [{ category: "material", name: "Materials", description: null, quantity: 1, unitPrice: 1000, taxable: false }],
    markup: 0,
    discount: 0,
    taxRate: 0,
  });
  return { services, p1, p2, estimateId: estimate.id };
}

describe("changeOrderService.listForProjects", () => {
  test("returns the same change orders as one listForProject call per project, merged", async () => {
    const { services, p1, p2, estimateId } = await setup();
    const a = await services.changeOrderService.createChangeOrder({
      companyId: COMPANY, projectId: p1.id, estimateId, changeOrderNumber: "CO-1", title: "A", totalAmount: 100, tax: 0,
    });
    const b = await services.changeOrderService.createChangeOrder({
      companyId: COMPANY, projectId: p2.id, estimateId, changeOrderNumber: "CO-2", title: "B", totalAmount: 200, tax: 0,
    });

    const batched = await services.changeOrderService.listForProjects([p1.id, p2.id]);
    const perProject = [
      ...(await services.changeOrderService.listForProject(p1.id)),
      ...(await services.changeOrderService.listForProject(p2.id)),
    ];

    expect(batched.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(batched.map((c) => c.id).sort()).toEqual(perProject.map((c) => c.id).sort());
  });

  test("excludes soft-deleted change orders", async () => {
    const { services, p1, estimateId } = await setup();
    const co = await services.changeOrderService.createChangeOrder({
      companyId: COMPANY, projectId: p1.id, estimateId, changeOrderNumber: "CO-3", title: "C", totalAmount: 50, tax: 0,
    });
    await services.changeOrderService.softDelete(co.id, "entered in error");

    expect(await services.changeOrderService.listForProjects([p1.id])).toEqual([]);
  });

  test("an empty project list reads nothing and returns nothing", async () => {
    const { services } = await setup();
    expect(await services.changeOrderService.listForProjects([])).toEqual([]);
  });
});

describe("invoiceService.listLineItemsForInvoices", () => {
  test("maps each invoice to its own lines, and unknown ids to an empty list", async () => {
    const { services, p1 } = await setup();
    const invoice = await services.invoiceService.createStandalone({
      companyId: COMPANY,
      projectId: p1.id,
      clientId: "client-1",
      lineItems: [
        { name: "Framing", description: null, quantity: 1, unitPrice: 100 },
        { name: "Trim", description: null, quantity: 2, unitPrice: 25 },
      ],
      issueDate: "2026-03-01",
      dueDate: "2026-03-31",
    });

    const lines = await services.invoiceService.listLineItemsForInvoices([invoice.id, "no-such-invoice"]);

    expect(lines.get(invoice.id)?.map((l) => l.name)).toEqual(["Framing", "Trim"]);
    expect(lines.get("no-such-invoice")).toEqual([]);
  });

  test("agrees with getById's line items for the same invoice", async () => {
    const { services, p1 } = await setup();
    const invoice = await services.invoiceService.createStandalone({
      companyId: COMPANY,
      projectId: p1.id,
      clientId: "client-1",
      lineItems: [{ name: "Paint", description: null, quantity: 3, unitPrice: 40 }],
      issueDate: "2026-03-01",
      dueDate: "2026-03-31",
    });

    const batched = await services.invoiceService.listLineItemsForInvoices([invoice.id]);
    const single = await services.invoiceService.getById(invoice.id);

    expect(batched.get(invoice.id)).toEqual(single?.lineItems);
  });
});
