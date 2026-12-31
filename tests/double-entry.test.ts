import { describe, expect, it } from "vitest";
import { doubleEntryRange, looksLikeSameEntry, type EntryToCheck } from "@/lib/services/doubleEntry";
import { earlierPayment, loadContractRows, contractPaymentExpense, splitAcrossJobs } from "@/lib/services/subcontractorPayroll";
import { createInMemoryServices } from "@/lib/services/testing/inMemoryServices";

const base: EntryToCheck = { amount: 3500, date: "2026-08-02", projectId: "p", estimateId: "e", payeeId: "sandro", name: "Sandro Concrete", type: "subcontractor" };
const same = (change: Partial<EntryToCheck>) => looksLikeSameEntry(base, { ...base, ...change });

describe("a cost that looks already recorded", () => {
  it("matches the real case: one copy on the estimate, one on the project, a day apart", () => {
    expect(same({ estimateId: null, date: "2026-08-03" })).toBe(true);
  });
  it("needs the same amount, job and person", () => {
    expect(same({ amount: 3500.01 })).toBe(false);
    expect(same({ estimateId: "other" })).toBe(false);
    expect(same({ estimateId: null, projectId: "other" })).toBe(false);
    expect(same({ payeeId: "bnc" })).toBe(false);
  });
  it("lets a weekly payment of the same amount through", () => {
    expect(same({ date: "2026-08-08" })).toBe(true);
    expect(same({ date: "2026-08-09" })).toBe(false);
    expect(doubleEntryRange("2026-08-02")).toEqual({ from: "2026-07-27", to: "2026-08-08" });
  });
  it("compares names when there is no person on file, ignoring case and spaces", () => {
    expect(same({ payeeId: null, name: " sandro  concrete" })).toBe(true);
    expect(same({ payeeId: null, name: "Home Depot" })).toBe(false);
  });
  it("without a name, needs the same kind of cost", () => {
    expect(same({ payeeId: null, name: null })).toBe(true);
    expect(same({ payeeId: null, name: null, type: "materials" })).toBe(false);
  });
  it("two bill numbers are two bills", () => {
    const bill = { ...base, billNumber: "A-1" };
    expect(looksLikeSameEntry(bill, { ...bill, billNumber: "A-2" })).toBe(false);
    expect(looksLikeSameEntry(bill, { ...bill, billNumber: null })).toBe(true);
  });
  it("company costs with no job are compared with each other only", () => {
    const office = { ...base, projectId: null, estimateId: null };
    expect(looksLikeSameEntry(office, office)).toBe(true);
    expect(looksLikeSameEntry(office, base)).toBe(false);
  });
});

describe("Payroll", () => {
  async function row(paidOn: string | null) {
    const s = createInMemoryServices();
    const project = await s.projectService.create({ companyId: "c", name: "Job", clientId: null } as never);
    const agent = await s.agentCommissionService.createAgent({ companyId: "c", name: "Agent-1" });
    await s.agentCommissionService.assignToProject({ companyId: "c", projectId: project.id, agentId: agent.id, assignedAmount: 200 });
    const load = async () => (await loadContractRows(s, "c", () => "Job")).find((r) => r.payeeId === agent.id)!;
    if (paidOn) {
      const r = await load();
      await s.expenseService.create(contractPaymentExpense(r, r.lines[0], { companyId: "c", amount: 88, paidOn, paymentMethod: "Check", checkId: "1" }));
    }
    return load();
  }
  it("points at an equal payment made days before, and only then", async () => {
    const r = await row("2026-08-09");
    expect(earlierPayment(r, 88, "2026-08-10")?.amount).toBe(88);
    expect(earlierPayment(r, 50, "2026-08-10")).toBeNull();
    expect(earlierPayment(r, 88, "2026-08-20")).toBeNull();
    expect(earlierPayment(await row(null), 88, "2026-08-10")).toBeNull();
  });
  it("splits a payment across jobs in order, never past what each is owed", () => {
    const line = (assignmentId: string, outstanding: number) => ({ assignmentId, estimateId: null, projectId: "p", label: "", contracted: 0, paid: 0, outstanding });
    const sub = { lines: [line("a", 100), line("b", 0), line("c", 50)] } as never;
    expect(splitAcrossJobs(sub, 120).map((p) => [p.line.assignmentId, p.amount])).toEqual([["a", 100], ["c", 20]]);
  });
});
