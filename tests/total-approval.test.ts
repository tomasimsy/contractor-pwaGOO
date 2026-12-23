/**
 * Changed total on a signed estimate waits for the customer's one-tap
 * approval before the invoice follows (lib/services/totalApprovalWorkflow.ts).
 */
import { describe, test, expect, beforeEach } from "vitest";
import { createInMemoryServices, createInMemoryStore, type InMemoryServices } from "../lib/services/testing/inMemoryServices";
import { afterEstimateSave, approvePendingTotal } from "../lib/services/totalApprovalWorkflow";
import { agreedTotal, isTotalPendingApproval } from "../lib/services/totalApproval";
import { resignEstimate, signEstimate, unsignEstimate } from "../lib/services/estimateWorkflow";

const COMPANY_ID = "co-total-approval";
const SIGNATURE = { type: "type" as const, value: "Jane Customer", date: "2026-01-02" };
let services: InMemoryServices;

beforeEach(() => {
  services = createInMemoryServices(createInMemoryStore());
});

const deps = () => ({ estimateService: services.estimateService, invoiceService: services.invoiceService });
const wfDeps = () => ({ ...deps(), paymentService: services.paymentService, projectService: services.projectService });

async function seedSigned(price = 10_000) {
  const project = await services.projectService.create({ companyId: COMPANY_ID, clientId: "client-1", name: "Job" });
  const estimate = await services.estimateService.create({
    companyId: COMPANY_ID, projectId: project.id, clientId: "client-1", title: "Roof",
    lineItems: [{ category: "material", name: "Roof", description: null, quantity: 1, unitPrice: price, taxable: false }],
    markup: 0, discount: 0, taxRate: 0,
  });
  await services.estimateService.changeStatus(estimate.id, "sent");
  expect((await signEstimate(wfDeps(), estimate.id, SIGNATURE)).ok).toBe(true);
  const invoice = (await services.invoiceService.listForProject(project.id))[0];
  return { estimate, invoice };
}

const price = (estimateId: string, p: number, name = "Roof") =>
  services.estimateService.updateLineItems(estimateId, [{ category: "material", name, description: null, quantity: 1, unitPrice: p, taxable: false }]);
const est = async (id: string) => (await services.estimateService.getById(id))!;
const inv = async (id: string) => (await services.invoiceService.getById(id))!;

describe("changed total after signing", () => {
  test("is pending, keeps the signature, and leaves the invoice alone", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await price(estimate.id, 12_000);

    const r = await afterEstimateSave(deps(), estimate.id);
    expect(r).toMatchObject({ ok: true, pendingApproval: true });
    expect(r.message).toContain("$12,000.00");

    const e = await est(estimate.id);
    expect(e.signature?.value).toBe("Jane Customer");
    expect(isTotalPendingApproval(e)).toBe(true);
    expect(agreedTotal(e)).toBe(10_000);
    expect((await inv(invoice.id)).total).toBe(10_000);
  });

  test("customer approval records it and the invoice follows", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await price(estimate.id, 12_000);
    await afterEstimateSave(deps(), estimate.id);

    const r = await approvePendingTotal(deps(), estimate.id, 12_000);
    expect(r.ok).toBe(true);
    const e = await est(estimate.id);
    expect(isTotalPendingApproval(e)).toBe(false);
    expect(agreedTotal(e)).toBe(12_000);
    expect(e.signature?.approvedTotals).toHaveLength(1);
    expect((await inv(invoice.id)).total).toBe(12_000);
  });

  test("approving a stale amount is refused", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await price(estimate.id, 12_000);
    await afterEstimateSave(deps(), estimate.id);
    await price(estimate.id, 13_000);
    await afterEstimateSave(deps(), estimate.id);

    const r = await approvePendingTotal(deps(), estimate.id, 12_000);
    expect(r.ok).toBe(false);
    expect((await inv(invoice.id)).total).toBe(10_000);
    expect((await approvePendingTotal(deps(), estimate.id, 13_000)).ok).toBe(true);
    expect((await inv(invoice.id)).total).toBe(13_000);
  });

  test("nothing to approve when no total is pending", async () => {
    const { estimate } = await seedSigned(10_000);
    expect((await approvePendingTotal(deps(), estimate.id, 10_000)).ok).toBe(false);
  });

  test("changing the total back drops the request and the invoice syncs", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await price(estimate.id, 12_000);
    await afterEstimateSave(deps(), estimate.id);
    await price(estimate.id, 10_000, "Roof (renamed)");

    const r = await afterEstimateSave(deps(), estimate.id);
    expect(r.pendingApproval).toBeUndefined();
    expect(isTotalPendingApproval(await est(estimate.id))).toBe(false);
    expect((await inv(invoice.id)).lineItems[0].name).toBe("Roof (renamed)");
  });

  test("same-total edits never ask the customer", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await price(estimate.id, 10_000, "Roof, 30 SQ");
    const r = await afterEstimateSave(deps(), estimate.id);
    expect(r.pendingApproval).toBeUndefined();
    expect((await inv(invoice.id)).lineItems[0].name).toBe("Roof, 30 SQ");
  });

  test("removing the signature clears the approval state", async () => {
    const { estimate } = await seedSigned(10_000);
    await price(estimate.id, 12_000);
    await afterEstimateSave(deps(), estimate.id);
    expect((await unsignEstimate(wfDeps(), estimate.id)).ok).toBe(true);
    const e = await est(estimate.id);
    expect(e.signature).toBeNull();
    expect(isTotalPendingApproval(e)).toBe(false);
  });

  test("unsigned estimate with no invoice: nothing to do", async () => {
    const project = await services.projectService.create({ companyId: COMPANY_ID, clientId: "client-1", name: "J" });
    const e = await services.estimateService.create({
      companyId: COMPANY_ID, projectId: project.id, clientId: "client-1", title: "x",
      lineItems: [{ category: "material", name: "x", description: null, quantity: 1, unitPrice: 5, taxable: false }],
      markup: 0, discount: 0, taxRate: 0,
    });
    expect(await afterEstimateSave(deps(), e.id)).toMatchObject({ ok: true, invoiceSync: { skipped: "no-invoice" } });
  });
});

describe("one ensure-invoice rule (R6, R7)", () => {
  test("signed with no price: approving the price creates the draft invoice (owner decision Dec 17)", async () => {
    const { estimate } = await seedSigned(0);
    expect(await services.invoiceService.listForProject(estimate.projectId)).toHaveLength(0);

    await price(estimate.id, 8_000);
    const saved = await afterEstimateSave(deps(), estimate.id);
    if (saved.pendingApproval) {
      const r = await approvePendingTotal(deps(), estimate.id, 8_000);
      expect(r.ok).toBe(true);
      expect(r.invoiceSync?.message).toMatch(/created as a draft/);
    }
    const invoices = await services.invoiceService.listForProject(estimate.projectId);
    expect(invoices).toHaveLength(1);
    expect(invoices[0].total).toBe(8_000);
    expect(invoices[0].lifecycleStatus).toBe("draft");
    expect((await est(estimate.id)).status).toBe("converted_to_invoice");
  });

  test("a voided invoice does not block a new one, and un-signing leaves it alone", async () => {
    const { estimate, invoice } = await seedSigned(5_000);
    await services.invoiceService.changeStatus(invoice.id, "sent");
    await services.invoiceService.changeStatus(invoice.id, "void");

    expect((await unsignEstimate(wfDeps(), estimate.id)).ok).toBe(true);
    expect((await inv(invoice.id)).deletedAt ?? null).toBeNull();

    await services.estimateService.changeStatus(estimate.id, "sent");
    expect((await signEstimate(wfDeps(), estimate.id, SIGNATURE)).ok).toBe(true);
    const live = (await services.invoiceService.listForProject(estimate.projectId)).filter((i) => i.lifecycleStatus !== "void");
    expect(live).toHaveLength(1);
    expect(live[0].id).not.toBe(invoice.id);
  });
});

describe("replacing a signature", () => {
  const NEW_SIGNATURE = { type: "type" as const, value: "John Customer", date: "2026-02-03" };

  test("signs the current total and makes a new invoice for it", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await price(estimate.id, 12_000);

    expect((await resignEstimate(wfDeps(), estimate.id, NEW_SIGNATURE)).ok).toBe(true);

    const e = await est(estimate.id);
    expect(e.signature?.value).toBe("John Customer");
    expect(e.status).toBe("converted_to_invoice");
    const active = (await services.invoiceService.listForProject(estimate.projectId)).filter((i) => !i.deletedAt);
    expect(active).toHaveLength(1);
    expect(active[0].id).not.toBe(invoice.id);
    expect(active[0].total).toBe(12_000);
  });

  test("is refused once a payment is recorded, and changes nothing", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await services.paymentService.record({ companyId: COMPANY_ID, invoiceId: invoice.id, amount: 500, method: "check", paymentDate: "2026-01-05" });

    const r = await resignEstimate(wfDeps(), estimate.id, NEW_SIGNATURE);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("payment");
    expect((await est(estimate.id)).signature?.value).toBe("Jane Customer");
    expect((await inv(invoice.id)).deletedAt ?? null).toBeNull();
  });
});
