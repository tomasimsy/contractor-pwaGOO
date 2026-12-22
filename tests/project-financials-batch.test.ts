/**
 * The Projects list asks for many projects' figures at once. They must be
 * the figures each project shows on its own page, and the number of reads
 * must not grow with the number of projects.
 */
import { describe, test, expect } from "vitest";
import { createInMemoryServices, createInMemoryStore, type InMemoryServices, type InMemoryStore } from "../lib/services/testing/inMemoryServices";
import { createFinancialEngine } from "../lib/services/financialEngine";

const CO = "batch-co";
const OTHER_CO = "batch-other-co";

/** Jobs that differ in every input: payments, tax, a voided invoice, change
 * orders, assignments, an expense reached only through its estimate, a
 * deleted estimate, a deleted project, an empty project, a second company. */
export async function seed(services: InMemoryServices, store: InMemoryStore, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    const companyId = n % 7 === 0 ? OTHER_CO : CO;
    const project = await services.projectService.create({ companyId, clientId: "c1", name: `Job ${n}` });
    ids.push(project.id);
    if (n % 5 === 0) continue;
    const makeEstimate = (unitPrice: number) =>
      services.estimateService.create({
        companyId, projectId: project.id, clientId: "c1",
        lineItems: [{ category: "material", name: "Scope", description: "", quantity: 1, unitPrice, taxable: true }],
        markup: 0, discount: 0, taxRate: n % 2 ? 0.0725 : 0,
      });
    const estimate = await makeEstimate(1000.37 * n);
    await services.estimateService.changeStatus(estimate.id, "sent");
    await services.estimateService.changeStatus(estimate.id, "approved");
    const invoice = await services.invoiceService.createFromEstimate(estimate.id, { issueDate: "2026-01-01", dueDate: "2026-01-31" });
    await services.invoiceService.changeStatus(invoice.id, "sent");
    await services.paymentService.record({ companyId, invoiceId: invoice.id, amount: 311.11 * n, method: "check", paymentDate: "2026-01-10" });
    if (n % 3 === 0) await services.invoiceService.changeStatus(invoice.id, "void");
    if (n % 2 === 0) {
      const co = await services.changeOrderService.createChangeOrder({
        companyId, projectId: project.id, estimateId: estimate.id, title: "Extra", changeOrderNumber: `CO-${n}`,
        lineItems: [{ type: "addition", description: "Extra", quantity: 1, unitPrice: 75.5 * n }],
        totalAmount: 75.5 * n, tax: n,
      });
      if (n % 4 === 0) await services.changeOrderService.approveChangeOrder(co.id);
    }
    await services.subcontractorService.assignToProject({ companyId, projectId: project.id, subcontractorId: "s1", contractedAmount: 400 * n });
    await services.agentCommissionService.assignToProject({ companyId, projectId: project.id, agentId: "a1", assignedAmount: 90 * n });
    await services.expenseService.create({ companyId, projectId: project.id, expenseType: "subcontractor", amount: 150 * n, expenseDate: "2026-01-11", payeeType: "subcontractor", payeeId: "s1", isPaid: true });
    await services.expenseService.create({ companyId, projectId: null, estimateId: estimate.id, expenseType: "materials", amount: 33.33 * n, expenseDate: "2026-01-12", isPaid: false });
    const dropped = await makeEstimate(500);
    await services.expenseService.create({ companyId, projectId: null, estimateId: dropped.id, expenseType: "permit", amount: 12 * n, expenseDate: "2026-01-13", isPaid: true });
    // Set directly: softDelete refuses these now, but older rows are in this state.
    store.estimates.get(dropped.id)!.deletedAt = "2026-01-14T00:00:00Z";
    if (n === 4) store.projects.get(project.id)!.deletedAt = "2026-01-14T00:00:00Z";
  }
  return ids;
}

describe("getFinancialsForProjects", () => {
  test("gives each project the same figures as asking for it alone", async () => {
    const store = createInMemoryStore();
    const services = createInMemoryServices(store);
    const ids = await seed(services, store, 14);
    const batch = await services.financialEngine.getFinancialsForProjects(ids);
    expect([...batch.keys()]).toEqual(ids);
    for (const id of ids) expect(batch.get(id)).toEqual(await services.financialEngine.getProjectFinancials(id));
  });

  test("counts an expense that is only on the estimate, also a deleted estimate's", async () => {
    const store = createInMemoryStore();
    const services = createInMemoryServices(store);
    const [first] = await seed(services, store, 1);
    const f = (await services.financialEngine.getFinancialsForProjects([first])).get(first)!;
    expect(f.expenseItems).toBeCloseTo(150 + 33.33 + 12, 2);
    expect(f.amountPaid).toBeCloseTo(311.11, 2);
    expect(f.outstandingSubcontractor).toBeCloseTo(250, 2);
  });

  test("reads once per kind of record, however many projects", async () => {
    const reads = async (count: number) => {
      const store = createInMemoryStore();
    const services = createInMemoryServices(store);
      const ids = await seed(services, store, count);
      let calls = 0;
      const counted = <T extends object>(service: T): T =>
        new Proxy(service, {
          get(target, key) {
            const value = Reflect.get(target, key);
            // Mileage has no table yet, so it costs no request.
            if (typeof value !== "function" || key === "listMileageForProject") return value;
            return (...args: unknown[]) => {
              calls++;
              return value.apply(target, args);
            };
          },
        });
      const deps = Object.fromEntries(
        Object.entries(services).map(([name, service]) => [name, counted(service as object)])
      ) as unknown as Parameters<typeof createFinancialEngine>[0];
      await createFinancialEngine(deps).getFinancialsForProjects(ids);
      return calls;
    };
    expect(await reads(6)).toBe(await reads(4));
  });

  test("an unknown project is an error, not a zero", async () => {
    const store = createInMemoryStore();
    const services = createInMemoryServices(store);
    await expect(services.financialEngine.getFinancialsForProjects(["nope"])).rejects.toThrow("no project found");
  });
});
