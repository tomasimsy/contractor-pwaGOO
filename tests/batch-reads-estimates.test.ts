import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";

/**
 * Batched estimate line-item read used by the budget comparison. It must
 * return exactly the line items getById returns, without the getById side
 * effects (self-healing writes, scope-line reads).
 */
const COMPANY = "company-1";

describe("estimateService.listLineItemsForEstimates", () => {
  test("matches getById's line items for every estimate, and [] for unknown ids", async () => {
    const services = createInMemoryServices();
    const project = await services.projectService.create({ companyId: COMPANY, clientId: "client-1", name: "Job" });
    const first = await services.estimateService.create({
      companyId: COMPANY,
      projectId: project.id,
      clientId: "client-1",
      lineItems: [
        { category: "material", name: "Lumber", description: null, quantity: 10, unitPrice: 5, taxable: false },
        { category: "labor", name: "Framing", description: null, quantity: 4, unitPrice: 60, taxable: false },
      ],
      markup: 0,
      discount: 0,
      taxRate: 0,
    });
    const second = await services.estimateService.create({
      companyId: COMPANY,
      projectId: project.id,
      clientId: "client-1",
      lineItems: [{ category: "material", name: "Paint", description: null, quantity: 2, unitPrice: 30, taxable: false }],
      markup: 0,
      discount: 0,
      taxRate: 0,
    });

    const batched = await services.estimateService.listLineItemsForEstimates([first.id, second.id, "no-such-estimate"]);

    expect(batched.get(first.id)).toEqual((await services.estimateService.getById(first.id))?.lineItems);
    expect(batched.get(second.id)).toEqual((await services.estimateService.getById(second.id))?.lineItems);
    expect(batched.get("no-such-estimate")).toEqual([]);
  });
});
