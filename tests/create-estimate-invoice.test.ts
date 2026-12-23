/** When "Create invoice" is offered on an estimate, and what it makes. */
import { describe, test, expect } from "vitest";
import { createInMemoryServices, createInMemoryStore } from "../lib/services/testing/inMemoryServices";
import { ensureInvoiceForEstimate, invoiceGap, withdrawInvoiceApproval } from "../lib/services/ensureEstimateInvoice";
import { afterEstimateSave } from "../lib/services/totalApprovalWorkflow";
import { signEstimate } from "../lib/services/estimateWorkflow";
import type { Estimate } from "../lib/services/estimateService";
import type { Invoice } from "../lib/services/invoiceService";

const estimate = (over: Partial<Estimate> = {}) => ({ id: "e1", status: "approved", total: 500, signature: null, ...over }) as Estimate;
const invoice = (over: Partial<Invoice> = {}) => ({ id: "i1", estimateId: "e1", lifecycleStatus: "draft", deletedAt: null, createdAt: "2026-12-01", ...over }) as Invoice;

describe("invoiceGap", () => {
  test("ready above $0 with no live invoice, signed or not", () => {
    expect(invoiceGap(estimate(), [])).toBe("ready");
    expect(invoiceGap(estimate({ status: "draft" }), [])).toBe("ready");
    expect(invoiceGap(estimate({ status: "sent" }), [])).toBe("ready");
    expect(invoiceGap(estimate({ status: "converted_to_invoice" }), [])).toBe("ready");
    expect(invoiceGap(estimate(), [invoice({ lifecycleStatus: "void" }), invoice({ estimateId: "other" })])).toBe("ready");
  });
  test("nothing to offer when a live invoice exists", () => {
    expect(invoiceGap(estimate(), [invoice()])).toBeNull();
  });
  test("not when rejected, at $0, or while a new total waits for the customer", () => {
    expect(invoiceGap(estimate({ status: "rejected" }), [])).toBe("rejected");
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

describe("invoice made before the customer signs", () => {
  const lines = (unitPrice: number) => [{ category: "material" as const, name: "Roof", description: null, quantity: 1, unitPrice, taxable: false }];
  async function seed() {
    const services = createInMemoryServices(createInMemoryStore());
    const project = await services.projectService.create({ companyId: "co", clientId: "c", name: "Job" });
    const e = await services.estimateService.create({
      companyId: "co", projectId: project.id, clientId: "c", title: "Roof", lineItems: lines(900), markup: 0, discount: 0, taxRate: 0,
    });
    await services.estimateService.changeStatus(e.id, "sent");
    const made = await ensureInvoiceForEstimate(services, e.id);
    expect(made.status).toBe("created");
    const invoices = () => services.invoiceService.listForProject(project.id);
    return { services, id: e.id, invoices };
  }
  const SIGNATURE = { type: "type" as const, value: "Jane", date: "2026-12-23" };

  test("creating it approves the estimate without a signature, and starts the project", async () => {
    const { services, id } = await seed();
    const e = (await services.estimateService.getById(id))!;
    expect(e).toMatchObject({ status: "converted_to_invoice", signature: null });
    expect((await services.projectService.getById(e.projectId))?.status).toBe("in_progress");
  });

  test("deleting or voiding it takes the approval back, and it can be invoiced again", async () => {
    const { services, id, invoices } = await seed();
    await withdrawInvoiceApproval(services, id);
    expect((await services.estimateService.getById(id))?.status).toBe("converted_to_invoice"); // still has its invoice
    await services.invoiceService.softDelete((await invoices())[0].id, "customer backed out");
    await withdrawInvoiceApproval(services, id);
    expect((await services.estimateService.getById(id))?.status).toBe("draft");
    expect((await ensureInvoiceForEstimate(services, id)).status).toBe("created");
  });

  test("a signed estimate and a completed job keep their status when the invoice goes", async () => {
    for (const settle of [
      (s: Awaited<ReturnType<typeof seed>>) => signEstimate(s.services, s.id, SIGNATURE),
      (s: Awaited<ReturnType<typeof seed>>) => s.services.estimateService.markJobComplete(s.id),
    ]) {
      const s = await seed();
      await settle(s);
      await s.services.invoiceService.softDelete((await s.invoices())[0].id, "test");
      await withdrawInvoiceApproval(s.services, s.id);
      expect((await s.services.estimateService.getById(s.id))?.status).toBe("converted_to_invoice");
    }
  });

  test("saving a new price updates the same invoice", async () => {
    const { services, id, invoices } = await seed();
    await services.estimateService.updateLineItems(id, lines(1200));
    expect(await afterEstimateSave(services, id)).toMatchObject({ ok: true, invoiceSync: { updated: true } });
    expect((await invoices()).map((i) => i.total)).toEqual([1200]);
  });

  test("saving an unsigned estimate with no invoice makes none", async () => {
    const { services, id, invoices } = await seed();
    await services.invoiceService.softDelete((await invoices())[0].id, "test");
    expect(await afterEstimateSave(services, id)).toMatchObject({ ok: true, message: undefined });
    expect(await invoices()).toHaveLength(0);
  });

  test("signing keeps that invoice, matches it to the signed total, and moves to Invoiced", async () => {
    const { services, id, invoices } = await seed();
    const [before] = await invoices();
    await services.estimateService.updateLineItems(id, lines(1500));
    const signed = await signEstimate(services, id, SIGNATURE);
    expect(signed).toMatchObject({ ok: true, estimate: { status: "converted_to_invoice" } });
    expect(signed.message).toBeUndefined();
    expect((await invoices()).map((i) => [i.id, i.total])).toEqual([[before.id, 1500]]);
  });
});
