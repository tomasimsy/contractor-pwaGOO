/**
 * Sales tax is a liability, never income (owner decision Dec 17 2026,
 * master spec R4): NC sales tax collected stays out of revenue, profit
 * and the income-tax estimate, including tax carried by change orders
 * folded into an invoice line. And once an estimate is invoiced, its
 * profit uses the project page's basis (R5, decision 10).
 */
import { describe, test, expect, beforeAll } from "vitest";
import { createInMemoryServices, type InMemoryServices } from "../lib/services/testing/inMemoryServices";
import { createFinancialEngine } from "../lib/services/financialEngine";
import { salesTaxShareOfPayment, sumSalesTax } from "../lib/services/financialCalculations";

const COMPANY = "sales-tax-co";
const RANGE = { start: new Date("2026-01-01"), end: new Date("2026-12-31") };

describe("sales tax helpers", () => {
  test("a payment carries the invoice's share of tax", () => {
    expect(salesTaxShareOfPayment(535, 1070, 70)).toBe(35);
    expect(salesTaxShareOfPayment(1070, 1070, 70)).toBe(70);
    expect(salesTaxShareOfPayment(100, 0, 0)).toBe(0);
    expect(salesTaxShareOfPayment(100, 100, 500)).toBe(100); // never more than the payment
  });
  test("invoice tax plus approved change-order tax, once each", () => {
    expect(sumSalesTax([{ tax: 70 }], [{ status: "approved", tax: 14 }, { status: "rejected", tax: 99 }])).toBe(84);
  });
});

describe("sales tax through the engine", () => {
  let services: InMemoryServices;
  let projectId: string;
  let estimateId: string;

  beforeAll(async () => {
    services = createInMemoryServices();
    const project = await services.projectService.create({ companyId: COMPANY, clientId: "c1", name: "Taxed job" });
    projectId = project.id;
    const estimate = await services.estimateService.create({
      companyId: COMPANY, projectId, clientId: "c1",
      lineItems: [{ category: "material", name: "Roof", description: null, quantity: 1, unitPrice: 1000, taxable: true }],
      markup: 0, discount: 0, taxRate: 7,
    });
    estimateId = estimate.id;
    expect(estimate.total).toBe(1070);
    await services.estimateService.changeStatus(estimateId, "sent");
    await services.estimateService.changeStatus(estimateId, "approved");
    const invoice = await services.invoiceService.createFromEstimate(estimateId, { issueDate: "2026-03-01", dueDate: "2026-03-31" });
    await services.invoiceService.changeStatus(invoice.id, "sent");
    await services.paymentService.record({ companyId: COMPANY, invoiceId: invoice.id, amount: 1070, method: "check", paymentDate: "2026-03-10" });
    await services.expenseService.create({ companyId: COMPANY, projectId, estimateId, expenseType: "materials", amount: 400, expenseDate: "2026-03-05" });
  });

  test("company revenue leaves the tax out and reports it as collected", async () => {
    const f = await services.financialEngine.getCompanyFinancials({ companyId: COMPANY, dateRange: RANGE });
    expect(f.totalPaid).toBe(1070);
    expect(f.salesTaxCollected).toBe(70);
    expect(f.totalRevenue).toBe(1000);
    expect(f.netProfit).toBe(600);
  });

  test("project and estimate profit agree and exclude tax", async () => {
    const p = await services.financialEngine.getProjectFinancials(projectId);
    const e = await services.financialEngine.getEstimateFinancials(estimateId);
    expect(p.salesTax).toBe(70);
    expect(p.revenueExTax).toBe(1000);
    expect(p.netProfit).toBe(600);
    expect(p.amountPaidExTax).toBe(1000);
    expect(e.revenueBasis).toBe("billed");
    expect(e.revenueExTax).toBe(1000);
    expect(e.netProfit).toBe(p.netProfit);
  });

  test("tax summary uses the CPA's rate and leaves sales tax out", async () => {
    const engine = createFinancialEngine({
      ...(services as unknown as Parameters<typeof createFinancialEngine>[0]),
      getIncomeTaxRate: async () => 0.2,
    });
    const t = await engine.getTaxSummary({ companyId: COMPANY, dateRange: RANGE });
    expect(t.taxableRevenue).toBe(1000);
    expect(t.salesTaxCollected).toBe(70);
    expect(t.taxRate).toBe(0.2);
    expect(t.estimatedTaxLiability).toBe(120);
  });

  test("with no rate set, no liability is invented", async () => {
    const t = await services.financialEngine.getTaxSummary({ companyId: COMPANY, dateRange: RANGE });
    expect(t.taxRate).toBe(0);
    expect(t.estimatedTaxLiability).toBe(0);
  });
});
