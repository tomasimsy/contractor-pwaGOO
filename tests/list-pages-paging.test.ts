import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";

/**
 * The projects, clients and change orders lists read one page at a time.
 * These tests pin the page rules against the test double: search across
 * related names, filters, sorting, the total across pages, and the batched
 * per-project reads the list pages use for their row details.
 */
const COMPANY = "company-1";

const lineItem = (name: string, unitPrice: number) => ({
  category: "material" as const,
  name,
  description: null,
  quantity: 1,
  unitPrice,
  taxable: false,
});

async function setup() {
  const services = createInMemoryServices();
  const smith = await services.clientService.create({ companyId: COMPANY, name: "Smith Roofing", email: "smith@example.com" });
  const jones = await services.clientService.create({ companyId: COMPANY, name: "Jones Decks" });

  const kitchen = await services.projectService.create({ companyId: COMPANY, clientId: smith.id, name: "Kitchen remodel" });
  const deck = await services.projectService.create({ companyId: COMPANY, clientId: jones.id, name: "Deck build" });
  const garage = await services.projectService.create({ companyId: COMPANY, clientId: smith.id, name: "Garage roof" });
  await services.projectService.changeStatus(garage.id, "active");

  const kitchenEstimate = await services.estimateService.create({
    companyId: COMPANY, projectId: kitchen.id, clientId: smith.id, title: "Kitchen scope",
    lineItems: [lineItem("Cabinets", 1000)], markup: 0, discount: 0, taxRate: 0,
  });
  const deckEstimate = await services.estimateService.create({
    companyId: COMPANY, projectId: deck.id, clientId: jones.id, title: "Deck scope",
    lineItems: [lineItem("Boards", 2000)], markup: 0, discount: 0, taxRate: 0,
  });

  const co1 = await services.changeOrderService.createChangeOrder({
    companyId: COMPANY, projectId: kitchen.id, estimateId: kitchenEstimate.id,
    changeOrderNumber: "CO-1", title: "Extra cabinets", totalAmount: 500, tax: 0,
  });
  const co2 = await services.changeOrderService.createChangeOrder({
    companyId: COMPANY, projectId: deck.id, estimateId: deckEstimate.id,
    changeOrderNumber: "CO-2", title: "Railing", totalAmount: 900, tax: 0,
  });

  return { services, smith, jones, kitchen, deck, garage, kitchenEstimate, deckEstimate, co1, co2 };
}

const scope = { companyId: COMPANY };
const projectQuery = (overrides: Partial<Parameters<ReturnType<typeof createInMemoryServices>["projectService"]["listPage"]>[1]> = {}) => ({
  search: "",
  status: "all" as const,
  clientId: null,
  sort: "createdAt" as const,
  page: 1,
  pageSize: 50,
  ...overrides,
});

describe("projectService.listPage", () => {
  test("search matches the project name and the client's name", async () => {
    const { services } = await setup();

    const byClient = await services.projectService.listPage(scope, projectQuery({ search: "  SMITH " }));
    expect(byClient.total).toBe(2);
    expect(byClient.rows.map((p) => p.name).sort()).toEqual(["Garage roof", "Kitchen remodel"]);

    const byProject = await services.projectService.listPage(scope, projectQuery({ search: "deck" }));
    expect(byProject.rows.map((p) => p.name)).toEqual(["Deck build"]);
  });

  test("search characters that mean something in a filter are treated as plain text", async () => {
    const { services } = await setup();

    const page = await services.projectService.listPage(scope, projectQuery({ search: "a,b(c)%_" }));

    expect(page.total).toBe(0);
  });

  test("status and client filters narrow the total", async () => {
    const { services, smith } = await setup();

    const active = await services.projectService.listPage(scope, projectQuery({ status: "active" }));
    expect(active.rows.map((p) => p.name)).toEqual(["Garage roof"]);

    const smithsJobs = await services.projectService.listPage(scope, projectQuery({ clientId: smith.id }));
    expect(smithsJobs.total).toBe(2);
  });

  test("paging returns the requested slice, the total across pages, and nothing past the end", async () => {
    const { services } = await setup();

    const second = await services.projectService.listPage(scope, projectQuery({ sort: "name", pageSize: 2, page: 2 }));
    const beyond = await services.projectService.listPage(scope, projectQuery({ sort: "name", pageSize: 2, page: 9 }));

    expect(second.total).toBe(3);
    expect(second.rows.map((p) => p.name)).toEqual(["Kitchen remodel"]);
    expect(beyond.rows).toHaveLength(0);
    expect(beyond.total).toBe(3);
  });

  test("sorting by name is alphabetical", async () => {
    const { services } = await setup();

    const page = await services.projectService.listPage(scope, projectQuery({ sort: "name" }));

    expect(page.rows.map((p) => p.name)).toEqual(["Deck build", "Garage roof", "Kitchen remodel"]);
  });
});

describe("clientService.listPage", () => {
  test("search matches name and email, case-insensitively", async () => {
    const { services } = await setup();

    expect((await services.clientService.listPage(scope, { search: "jones", sort: "createdAt", page: 1, pageSize: 50 })).total).toBe(1);
    expect((await services.clientService.listPage(scope, { search: "SMITH@example", sort: "createdAt", page: 1, pageSize: 50 })).total).toBe(1);
  });

  test("paging reports the total across pages", async () => {
    const { services } = await setup();

    const page = await services.clientService.listPage(scope, { search: "", sort: "name", page: 1, pageSize: 1 });

    expect(page.rows).toHaveLength(1);
    expect(page.rows[0].name).toBe("Jones Decks");
    expect(page.total).toBe(2);
  });
});

describe("changeOrderService.listPage", () => {
  test("search matches the CO number, title, project name and estimate title", async () => {
    const { services } = await setup();

    const byNumber = await services.changeOrderService.listPage(scope, { search: "co-2", status: "all", sort: "createdAt", page: 1, pageSize: 50 });
    expect(byNumber.rows.map((c) => c.changeOrderNumber)).toEqual(["CO-2"]);

    const byProject = await services.changeOrderService.listPage(scope, { search: "kitchen remodel", status: "all", sort: "createdAt", page: 1, pageSize: 50 });
    expect(byProject.rows.map((c) => c.changeOrderNumber)).toEqual(["CO-1"]);

    const byEstimate = await services.changeOrderService.listPage(scope, { search: "deck scope", status: "all", sort: "createdAt", page: 1, pageSize: 50 });
    expect(byEstimate.rows.map((c) => c.changeOrderNumber)).toEqual(["CO-2"]);
  });

  test("sorting by amount puts the largest first, and the total counts every page", async () => {
    const { services } = await setup();

    const page = await services.changeOrderService.listPage(scope, { search: "", status: "all", sort: "totalAmount", page: 1, pageSize: 1 });

    expect(page.rows.map((c) => c.totalAmount)).toEqual([900]);
    expect(page.total).toBe(2);
  });

  test("a status filter narrows the total", async () => {
    const { services, co1 } = await setup();
    await services.changeOrderService.changeStatus(co1.id, "approved");

    const approved = await services.changeOrderService.listPage(scope, { search: "", status: "approved", sort: "createdAt", page: 1, pageSize: 50 });

    expect(approved.total).toBe(1);
    expect(approved.rows[0].changeOrderNumber).toBe("CO-1");
  });
});

describe("batched per-project and per-estimate reads", () => {
  test("estimateService.listForProjects returns only the requested projects' live estimates", async () => {
    const { services, kitchen, kitchenEstimate } = await setup();

    expect(await services.estimateService.listForProjects([])).toEqual([]);
    const rows = await services.estimateService.listForProjects([kitchen.id]);
    expect(rows.map((e) => e.id)).toEqual([kitchenEstimate.id]);
  });

  test("estimateService.listByIds leaves out deleted and unknown estimates", async () => {
    const { services, kitchen, kitchenEstimate } = await setup();
    // A spare estimate with nothing attached, so it can be deleted.
    const spare = await services.estimateService.create({
      companyId: COMPANY, projectId: kitchen.id, clientId: kitchen.clientId, title: "Spare",
      lineItems: [lineItem("Spare", 1)], markup: 0, discount: 0, taxRate: 0,
    });
    await services.estimateService.softDelete(spare.id, "test");

    const rows = await services.estimateService.listByIds([kitchenEstimate.id, spare.id, "missing"]);

    expect(rows.map((e) => e.id)).toEqual([kitchenEstimate.id]);
    expect(await services.estimateService.listByIds([])).toEqual([]);
  });

  test("invoiceService.listForProjects returns only the requested projects' live invoices", async () => {
    const { services, kitchen } = await setup();
    const invoice = await services.invoiceService.createStandalone({
      companyId: COMPANY,
      projectId: kitchen.id,
      clientId: kitchen.clientId ?? "client-x",
      lineItems: [lineItem("Work", 100) as never],
      issueDate: "2027-01-05",
      dueDate: "2027-02-05",
    });

    expect((await services.invoiceService.listForProjects([kitchen.id])).map((i) => i.id)).toEqual([invoice.id]);
    expect(await services.invoiceService.listForProjects([])).toEqual([]);
  });
});

describe("expenseService.listPage and totalsFor", () => {
  async function expenseSetup() {
    const services = createInMemoryServices();
    const client = await services.clientService.create({ companyId: COMPANY, name: "Smith Roofing" });
    const project = await services.projectService.create({ companyId: COMPANY, clientId: client.id, name: "Kitchen remodel" });
    const make = (expenseType: "materials" | "subcontractor", amount: number, extra: Record<string, unknown> = {}) =>
      services.expenseService.create({
        companyId: COMPANY, projectId: project.id, expenseType, amount, expenseDate: "2027-02-01", ...extra,
      } as never);
    await make("materials", 100, { vendor: "Home Depot", paidByType: "company" });
    await make("subcontractor", 200, { vendor: "Sub Inc", description: "tile work", isPaid: false });
    await make("materials", 300, { vendor: "Lumber Yard", notes: "rush order", paidByType: "company" });
    return { services };
  }

  test("search matches vendor, description and notes; type narrows the list", async () => {
    const { services } = await expenseSetup();
    const base = { sort: "newest" as const, page: 1, pageSize: 30 };

    expect((await services.expenseService.listPage(COMPANY, { ...base, search: "sub inc", type: "all" })).total).toBe(1);
    expect((await services.expenseService.listPage(COMPANY, { ...base, search: "tile", type: "all" })).total).toBe(1);
    expect((await services.expenseService.listPage(COMPANY, { ...base, search: "RUSH", type: "all" })).total).toBe(1);
    expect((await services.expenseService.listPage(COMPANY, { ...base, search: "", type: "materials" })).total).toBe(2);
  });

  test("paging returns the requested slice and the total across pages", async () => {
    const { services } = await expenseSetup();

    const page = await services.expenseService.listPage(COMPANY, { search: "", type: "all", sort: "oldest", page: 2, pageSize: 2 });
    const beyond = await services.expenseService.listPage(COMPANY, { search: "", type: "all", sort: "oldest", page: 9, pageSize: 2 });

    expect(page.rows).toHaveLength(1);
    expect(page.total).toBe(3);
    expect(beyond.rows).toHaveLength(0);
    expect(beyond.total).toBe(3);
  });

  test("totalsFor sums every matching expense, not just one page, with the shared formula", async () => {
    const { services } = await expenseSetup();
    const { calculateExpenseTotals } = await import("../lib/services/financialCalculations");

    const all = await services.expenseService.totalsFor(COMPANY, { search: "", type: "all" });
    const materials = await services.expenseService.totalsFor(COMPANY, { search: "", type: "materials" });

    // Same figures as the formula applied to the full register.
    expect(all).toEqual(calculateExpenseTotals(await services.expenseService.listForCompany(COMPANY)));
    expect(all.total).toBe(600);
    expect(all.unpaid).toBe(200);
    expect(materials.total).toBe(400);
  });
});
