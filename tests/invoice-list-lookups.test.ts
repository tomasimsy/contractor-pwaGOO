import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";

/**
 * The invoices list searches by client, project and estimate title. It now
 * reads those as id+name / id+title lists instead of full rows. These tests
 * pin what those lists return, so the search keeps matching the same things.
 */
const COMPANY = "company-1";

describe("clientService.listNames", () => {
  test("returns live clients by id and name, sorted, without deleted ones", async () => {
    const services = createInMemoryServices();
    await services.clientService.create({ companyId: COMPANY, name: "Zeta Holdings" });
    const alpha = await services.clientService.create({ companyId: COMPANY, name: "Alpha Roofing" });
    const gone = await services.clientService.create({ companyId: COMPANY, name: "Gone Co" });
    await services.clientService.softDelete(gone.id, "test");

    const names = await services.clientService.listNames({ companyId: COMPANY });

    expect(names.map((n) => n.name)).toEqual(["Alpha Roofing", "Zeta Holdings"]);
    expect(names.find((n) => n.id === alpha.id)).toEqual({ id: alpha.id, name: "Alpha Roofing" });
  });
});

describe("estimateService.listTitles", () => {
  test("returns live estimates by id and title, leaving out deleted ones", async () => {
    const services = createInMemoryServices();
    const project = await services.projectService.create({ companyId: COMPANY, clientId: "client-1", name: "Job" });
    const make = (title: string) =>
      services.estimateService.create({
        companyId: COMPANY,
        projectId: project.id,
        clientId: "client-1",
        title,
        lineItems: [{ category: "material", name: "Lumber", description: null, quantity: 1, unitPrice: 10, taxable: false }],
        markup: 0,
        discount: 0,
        taxRate: 0,
      });
    const kept = await make("Roof replacement");
    const gone = await make("Old quote");
    await services.estimateService.softDelete(gone.id, "test");

    const titles = await services.estimateService.listTitles({ companyId: COMPANY });

    expect(titles).toEqual([{ id: kept.id, title: "Roof replacement" }]);
  });
});
