import { describe, test, expect } from "vitest";
import { createInMemoryServices } from "../lib/services/testing/inMemoryServices";
import type { InvoiceListQuery } from "../lib/services/invoiceService";

/**
 * The invoices list reads one page and a summary from the database. These
 * tests pin the same rules against the test double: tabs, search, sort,
 * paid invoices last, paging totals, and the company-wide figures.
 */
const COMPANY = "company-1";
const TODAY = "2027-03-10";

async function setup() {
  const services = createInMemoryServices();
  const client = await services.clientService.create({ companyId: COMPANY, name: "Smith Roofing" });
  const otherClient = await services.clientService.create({ companyId: COMPANY, name: "Jones Decks" });
  const gone = await services.clientService.create({ companyId: COMPANY, name: "Gone Co" });
  const project = await services.projectService.create({ companyId: COMPANY, clientId: client.id, name: "Kitchen remodel" });

  const make = async (opts: { clientId: string; total: number; dueDate: string; sentStatus?: boolean; paid?: number }) => {
    const invoice = await services.invoiceService.createStandalone({
      companyId: COMPANY,
      projectId: project.id,
      clientId: opts.clientId,
      lineItems: [{ category: "material", name: "Work", description: null, quantity: 1, unitPrice: opts.total, taxable: false } as never],
      issueDate: "2027-01-05",
      dueDate: opts.dueDate,
    });
    if (opts.sentStatus) await services.invoiceService.changeStatus(invoice.id, "sent");
    if (opts.paid) {
      await services.paymentService.record({
        companyId: COMPANY,
        invoiceId: invoice.id,
        amount: opts.paid,
        method: "check",
        paymentDate: "2027-03-01",
      });
    }
    return invoice;
  };

  const draft = await make({ clientId: client.id, total: 100, dueDate: "2027-04-01" });
  const overdue = await make({ clientId: otherClient.id, total: 200, dueDate: "2027-03-01", sentStatus: true, paid: 50 });
  const paidInFull = await make({ clientId: client.id, total: 300, dueDate: "2027-04-01", sentStatus: true, paid: 300 });
  const cancelled = await make({ clientId: client.id, total: 400, dueDate: "2027-04-01" });
  await services.invoiceService.changeStatus(cancelled.id, "cancelled");
  const deleted = await make({ clientId: gone.id, total: 500, dueDate: "2027-04-01" });
  await services.invoiceService.softDelete(deleted.id, "test");

  return { services, draft, overdue, paidInFull, cancelled, project };
}

const query = (overrides: Partial<InvoiceListQuery> = {}): InvoiceListQuery => ({
  tab: "all",
  search: "",
  sort: "createdAt",
  page: 1,
  pageSize: 50,
  today: TODAY,
  ...overrides,
});

describe("invoiceService.listPage", () => {
  test("'all' lists every live invoice, with paid ones last", async () => {
    const { services, paidInFull } = await setup();

    const page = await services.invoiceService.listPage({ companyId: COMPANY }, query());

    expect(page.total).toBe(4);
    expect(page.rows.map((r) => r.status).at(-1)).toBe("paid");
    expect(page.rows.at(-1)?.id).toBe(paidInFull.id);
  });

  test("'open' holds only invoices still owed money, and derives overdue against today", async () => {
    const { services, overdue } = await setup();

    const page = await services.invoiceService.listPage({ companyId: COMPANY }, query({ tab: "open" }));

    expect(page.rows.map((r) => r.id)).toEqual([overdue.id]);
    expect(page.rows[0].status).toBe("overdue");
    expect(page.rows[0].remainingBalance).toBe(150);
    expect(page.rows[0].amountPaid).toBe(50);
  });

  test("search matches client name, case-insensitively, and returns the client name on the row", async () => {
    const { services } = await setup();

    const page = await services.invoiceService.listPage({ companyId: COMPANY }, query({ search: "  SMITH  " }));

    expect(page.total).toBe(3);
    expect(page.rows.every((r) => r.clientName === "Smith Roofing")).toBe(true);
  });

  test("search matches project name", async () => {
    const { services } = await setup();

    const page = await services.invoiceService.listPage({ companyId: COMPANY }, query({ search: "kitchen" }));

    expect(page.total).toBe(4);
  });

  test("a deleted client's name is not shown or searched", async () => {
    const { services } = await setup();

    const page = await services.invoiceService.listPage({ companyId: COMPANY }, query({ search: "gone" }));

    expect(page.total).toBe(0);
  });

  test("paging returns the requested slice and the total across all pages", async () => {
    const { services } = await setup();

    const second = await services.invoiceService.listPage({ companyId: COMPANY }, query({ pageSize: 2, page: 2 }));
    const beyond = await services.invoiceService.listPage({ companyId: COMPANY }, query({ pageSize: 2, page: 9 }));

    expect(second.rows).toHaveLength(2);
    expect(second.total).toBe(4);
    expect(beyond.rows).toHaveLength(0);
    expect(beyond.total).toBe(0);
  });

  test("sorting by total puts the largest first", async () => {
    const { services } = await setup();

    const page = await services.invoiceService.listPage({ companyId: COMPANY }, query({ sort: "total", tab: "all" }));

    const totals = page.rows.map((r) => r.total);
    const unpaid = totals.slice(0, 3);
    expect(unpaid).toEqual([...unpaid].sort((a, b) => b - a));
  });
});

describe("invoiceService.listSummary", () => {
  test("counts every tab and gives company-wide amounts, ignoring tab and search", async () => {
    const { services } = await setup();

    const summary = await services.invoiceService.listSummary(COMPANY, TODAY);

    expect(summary.counts).toEqual({ all: 4, open: 1, draft: 1, paid: 1, cancelled: 1, void: 0, closed_out: 0 });
    expect(summary.overdue).toEqual({ amount: 150, count: 1 });
    expect(summary.outstanding).toEqual({ amount: 150, count: 1 });
    expect(summary.drafts).toEqual({ amount: 100, count: 1 });
    expect(summary.paidInFull).toEqual({ amount: 300, count: 1 });
  });
});
