/**
 * Signed estimate edited later -> its signing invoice follows
 * (lib/services/estimateInvoiceSync.ts). Owner decision Dec 14 2026:
 * signed estimates stay editable and keep the signature.
 */
import { describe, test, expect, beforeEach } from "vitest";
import { createInMemoryServices, createInMemoryStore, type InMemoryStore, type InMemoryServices } from "../lib/services/testing/inMemoryServices";
import { syncInvoiceWithEstimate } from "../lib/services/estimateInvoiceSync";
import { buildEstimateInvoiceLines, isEstimateAdjustmentLine } from "../lib/services/estimateInvoiceLines";
import { approveChangeOrder } from "../lib/services/changeOrderWorkflow";
import { signEstimate } from "../lib/services/estimateWorkflow";

const COMPANY_ID = "co-est-sync";
const SIGNATURE = { type: "type" as const, value: "Jane Customer", date: "2026-01-02" };

let store: InMemoryStore;
let services: InMemoryServices;

beforeEach(() => {
  store = createInMemoryStore();
  services = createInMemoryServices(store);
});

const deps = () => ({ estimateService: services.estimateService, invoiceService: services.invoiceService });

async function seedSigned(price = 10_000) {
  const project = await services.projectService.create({ companyId: COMPANY_ID, clientId: "client-1", name: "Job" });
  const estimate = await services.estimateService.create({
    companyId: COMPANY_ID, projectId: project.id, clientId: "client-1", title: "Roof",
    lineItems: [{ category: "material", name: "Roof", description: null, quantity: 1, unitPrice: price, taxable: false }],
    markup: 0, discount: 0, taxRate: 0,
  });
  await services.estimateService.changeStatus(estimate.id, "sent");
  const signed = await signEstimate(
    { estimateService: services.estimateService, invoiceService: services.invoiceService, paymentService: services.paymentService, projectService: services.projectService },
    estimate.id,
    SIGNATURE
  );
  expect(signed.ok).toBe(true);
  const invoice = (await services.invoiceService.listForProject(project.id))[0];
  return { project, estimate, invoice };
}

async function editPrice(estimateId: string, price: number) {
  await services.estimateService.updateLineItems(estimateId, [
    { category: "material", name: "Roof", description: null, quantity: 1, unitPrice: price, taxable: false },
  ]);
}

describe("signed estimate edit updates its invoice", () => {
  test("draft invoice takes the new lines and total", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await editPrice(estimate.id, 12_000);

    const result = await syncInvoiceWithEstimate(deps(), estimate.id);
    expect(result).toMatchObject({ ok: true, updated: true });
    expect(result.message).toContain("updated to $12,000.00");

    const after = await services.invoiceService.getById(invoice.id);
    expect(after?.total).toBe(12_000);
    expect(after?.lineItems.map((l) => l.unitPrice)).toEqual([12_000]);
    // Same invoice, not a new one.
    expect(await services.invoiceService.listForProject(estimate.projectId)).toHaveLength(1);
  });

  test("tax and discount follow the estimate", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await services.estimateService.update(estimate.id, { discount: 500, taxRate: 10 });
    await services.estimateService.recalculateTotal(estimate.id);
    const fresh = await services.estimateService.getById(estimate.id);

    await syncInvoiceWithEstimate(deps(), estimate.id);
    const after = await services.invoiceService.getById(invoice.id);
    expect(after?.total).toBeCloseTo(fresh!.total, 2);
    expect(after?.lineItems.find((l) => l.name === "Discount")?.unitPrice).toBeLessThan(0);
  });

  test("sent invoice is updated and the message asks to send it again", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await services.invoiceService.changeStatus(invoice.id, "sent");
    await editPrice(estimate.id, 9_000);

    const result = await syncInvoiceWithEstimate(deps(), estimate.id);
    expect(result.updated).toBe(true);
    expect(result.message).toContain("send it again");
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(9_000);
  });

  test("after a payment the paid invoice is left alone and the increase goes on a linked invoice (R8)", async () => {
    const { project, estimate, invoice } = await seedSigned(10_000);
    await services.paymentService.record({ companyId: COMPANY_ID, invoiceId: invoice.id, amount: 1_000, method: "check", paymentDate: "2026-01-10" });
    await editPrice(estimate.id, 12_000);

    const result = await syncInvoiceWithEstimate({ ...deps(), paymentService: services.paymentService }, estimate.id);
    expect(result.ok).toBe(true);
    expect(result.message).toContain("new draft invoice");
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(10_000);
    expect(await services.paymentService.listForInvoice(invoice.id)).toHaveLength(1);

    const live = (await services.invoiceService.listForProject(project.id)).filter((i) => i.estimateId === estimate.id);
    expect(live).toHaveLength(2);
    const extra = live.find((i) => i.id !== invoice.id)!;
    expect(extra.total).toBe(2_000);

    // A second edit updates that same unpaid supplemental invoice.
    await editPrice(estimate.id, 12_500);
    await syncInvoiceWithEstimate({ ...deps(), paymentService: services.paymentService }, estimate.id);
    expect((await services.invoiceService.getById(extra.id))?.total).toBe(2_500);
    expect((await services.invoiceService.listForProject(project.id)).filter((i) => i.estimateId === estimate.id)).toHaveLength(2);

    // Project revenue = both invoices, counted once.
    const f = await services.financialEngine.getProjectFinancials(project.id);
    expect(f.revisedTotal).toBe(12_500);
  });

  test("a change order approved after payment is billed on a linked invoice (R8)", async () => {
    const { project, estimate, invoice } = await seedSigned(10_000);
    await services.paymentService.record({ companyId: COMPANY_ID, invoiceId: invoice.id, amount: 1_000, method: "check", paymentDate: "2026-01-10" });
    const co = await services.changeOrderService.createChangeOrder({
      companyId: COMPANY_ID, projectId: project.id, estimateId: estimate.id, changeOrderNumber: "CO-1", title: "Extra", totalAmount: 2_000, tax: 0,
    });
    const r = await approveChangeOrder({ ...deps(), changeOrderService: services.changeOrderService, paymentService: services.paymentService }, co.id);
    expect(r.message).toContain("new draft invoice");
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(10_000);
    const f = await services.financialEngine.getProjectFinancials(project.id);
    expect(f.revisedTotal).toBe(12_000);
  });

  test("approved change-order lines on the invoice are kept", async () => {
    const { project, estimate, invoice } = await seedSigned(10_000);
    const co = await services.changeOrderService.createChangeOrder({
      companyId: COMPANY_ID, projectId: project.id, estimateId: estimate.id, changeOrderNumber: "CO-1", title: "Extra", totalAmount: 2_000, tax: 0,
    });
    await approveChangeOrder({ ...deps(), changeOrderService: services.changeOrderService }, co.id);
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(12_000);

    await editPrice(estimate.id, 11_000);
    await syncInvoiceWithEstimate(deps(), estimate.id);
    const after = await services.invoiceService.getById(invoice.id);
    expect(after?.total).toBe(13_000);

    // Revenue counts the change order once.
    const fin = await services.financialEngine.getProjectFinancials(project.id);
    expect(fin.revisedTotal).toBe(13_000);
  });

  test("no change, no write; $0 estimate is not pushed; no invoice is fine", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    const before = await services.invoiceService.getById(invoice.id);
    // In-memory signing invoice has the same lines: first sync may rewrite,
    // the second must be a no-op.
    await syncInvoiceWithEstimate(deps(), estimate.id);
    expect((await syncInvoiceWithEstimate(deps(), estimate.id)).skipped).toBe("unchanged");
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(before?.total);

    await services.estimateService.updateLineItems(estimate.id, []);
    const zero = await syncInvoiceWithEstimate(deps(), estimate.id);
    expect(zero.skipped).toBe("zero-total");
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(10_000);

    const project = await services.projectService.create({ companyId: COMPANY_ID, clientId: "client-1", name: "Empty" });
    const unsigned = await services.estimateService.create({
      companyId: COMPANY_ID, projectId: project.id, clientId: "client-1", title: "x",
      lineItems: [{ category: "material", name: "x", description: null, quantity: 1, unitPrice: 5, taxable: false }],
      markup: 0, discount: 0, taxRate: 0,
    });
    expect((await syncInvoiceWithEstimate(deps(), unsigned.id)).skipped).toBe("no-invoice");
  });

  test("void invoice is never touched", async () => {
    const { estimate, invoice } = await seedSigned(10_000);
    await services.invoiceService.changeStatus(invoice.id, "sent");
    expect((await services.invoiceService.changeStatus(invoice.id, "void")).valid).toBe(true);
    await editPrice(estimate.id, 12_000);
    expect((await syncInvoiceWithEstimate(deps(), estimate.id)).skipped).toBe("no-invoice");
    expect((await services.invoiceService.getById(invoice.id))?.total).toBe(10_000);
  });
});

describe("shared line builder", () => {
  test("adds a Markup or Discount line only when they net to non-zero", () => {
    const scope = [{ id: "a", category: "material" as const, name: "A", description: null, quantity: 2, unitPrice: 50, total: 100, source: "estimate_item" as const }];
    expect(buildEstimateInvoiceLines({ subtotal: 100, markup: 0, discount: 0, taxRate: 0 }, scope).adjustment).toBeNull();
    const withDiscount = buildEstimateInvoiceLines({ subtotal: 100, markup: 0, discount: 10, taxRate: 0 }, scope);
    expect(withDiscount.adjustment).toMatchObject({ name: "Discount", unitPrice: -10, allowNegativeUnitPrice: true });
  });

  test("the Discount line is recognised when passed back unflagged (change-order sync, invoice edit)", () => {
    const scope = [{ id: "a", category: "material" as const, name: "A", description: null, quantity: 1, unitPrice: 100, total: 100, source: "estimate_item" as const }];
    const { adjustment } = buildEstimateInvoiceLines({ subtotal: 100, markup: 0, discount: 10, taxRate: 0 }, scope);
    const { allowNegativeUnitPrice: _flag, ...asStored } = adjustment!;
    expect(isEstimateAdjustmentLine(asStored)).toBe(true);
    expect(isEstimateAdjustmentLine({ name: "Discount", description: "typed by staff" })).toBe(false);
    expect(isEstimateAdjustmentLine({ name: "Roof", description: "Carried from the approved estimate" })).toBe(false);
  });
});
