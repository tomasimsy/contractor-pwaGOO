import { describe, test, expect } from "vitest";
import { createReconciliationCashFlowAdapter } from "../lib/services/reconciliationCashFlowAdapter";
import type { BankMove } from "../lib/services/bankBalance";

const move = (o: Partial<BankMove>): BankMove => ({ id: "m", date: "2026-01-15", enteredAt: "2026-01-15T00:00:00Z", description: "Payment received", amount: 500, ...o });

describe("createReconciliationCashFlowAdapter", () => {
  test("passes the bank moves through as signed cash-flow lines", async () => {
    const adapter = createReconciliationCashFlowAdapter({
      bankBalanceService: { listMoves: async () => [move({ id: "p1" }), move({ id: "e1", date: "2026-01-16", description: "Home Depot", amount: -120 })] },
    });
    const result = await adapter.getCashFlow({ companyId: "company-1" });
    expect(result.lines).toEqual([
      { transactionId: "p1", date: "2026-01-15", description: "Payment received", amount: 500 },
      { transactionId: "e1", date: "2026-01-16", description: "Home Depot", amount: -120 },
    ]);
    expect(result.netCashChange).toBe(380);
  });

  test("asks only for the statement's own days", async () => {
    const asked: string[][] = [];
    const adapter = createReconciliationCashFlowAdapter({ bankBalanceService: { listMoves: async (...args) => { asked.push(args); return []; } } });
    await adapter.getCashFlow({ companyId: "company-1", dateRange: { start: new Date("2026-01-01"), end: new Date("2026-01-31") } });
    expect(asked).toEqual([["company-1", "2026-01-01", "2026-01-31"]]);
  });

  test("getProfitAndLoss and getBalanceSheet reject rather than return a fabricated statement", async () => {
    const adapter = createReconciliationCashFlowAdapter({ bankBalanceService: { listMoves: async () => [] } });
    await expect(adapter.getProfitAndLoss({ companyId: "company-1" })).rejects.toThrow();
    await expect(adapter.getBalanceSheet({ companyId: "company-1" })).rejects.toThrow();
  });
});
