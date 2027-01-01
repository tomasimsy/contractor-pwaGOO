import { describe, test, expect } from "vitest";
import { compareBalance, parseBalance, toBankMoves, type BankMove, type ExpenseMoveRow, type PayrollMoveRow } from "../lib/services/bankBalance";

const start = { balance: 1000, asOf: "2026-12-10", savedAt: "2026-12-10T15:00:00Z" };
const mv = (amount: number, date: string, enteredAt = `${date}T12:00:00Z`): BankMove => ({ id: `${date}${amount}`, date, enteredAt, description: "x", amount });
const exp = (o: Partial<ExpenseMoveRow>): ExpenseMoveRow => ({
  id: "e", amount: 50, expense_date: "2026-12-12", vendor: "Lowe's", description: null, paid_by: "company", is_paid: true, paid_on: null,
  reimbursement_status: "not_applicable", reimbursed_on: null, created_at: "2026-12-12T12:00:00", updated_at: "2026-12-12T12:00:00", ...o,
});
const pay = (o: Partial<PayrollMoveRow>): PayrollMoveRow => ({
  id: "p", amount: 300, paid_on: "2026-12-12", payee_kind: "employee", payment_kind: "pay", expense_id: null, reference: null, created_at: "2026-12-12T12:00:00Z", allocations: null, ...o,
});
const moves = (expenses: ExpenseMoveRow[], payroll: PayrollMoveRow[] = []) => toBankMoves({ payments: [], expenses, payroll }, "2026-12-01", "2026-12-31").map((m) => [m.date, m.amount]);

describe("what leaves the bank", () => {
  test("unpaid bills and expenses someone else paid for don't", () => {
    expect(moves([exp({ is_paid: false }), exp({ paid_by: "employee" }), exp({ paid_by: "customer" })])).toEqual([]);
  });
  test("a bill leaves the day it is paid", () => {
    expect(moves([exp({ expense_date: "2026-11-01", paid_on: "2026-12-20" }), exp({ expense_date: "2026-12-05", paid_on: "2027-01-02" })])).toEqual([["2026-12-20", -50]]);
  });
  test("paying back an agent counts on the payback day; an employee's is a payroll row", () => {
    const done = { reimbursement_status: "reimbursed" };
    expect(moves(
      [exp({ paid_by: "agent", ...done, reimbursed_on: "2026-12-15" }), exp({ paid_by: "agent", ...done, updated_at: "2026-12-18T02:00:00" }), exp({ paid_by: "employee", ...done })],
      [pay({ payee_kind: "team", payment_kind: "reimbursement", amount: 50, allocations: [{ kind: "reimbursement", amount: 50, expenseIds: ["e"] }] })]
    )).toEqual([["2026-12-15", -50], ["2026-12-17", -50], ["2026-12-12", -50]]);
  });
  test("payroll counts once: not what is already an expense, not corrections", () => {
    expect(moves([], [
      pay({}),
      pay({ payment_kind: "adjustment" }),
      pay({ payee_kind: "team", expense_id: "e1" }),
      pay({ payee_kind: "team", amount: 340, allocations: [{ kind: "job", amount: 300, expenseIds: ["e2"] }, { kind: "reimbursement", amount: 40, expenseIds: ["e3"] }] }),
    ])).toEqual([["2026-12-12", -300], ["2026-12-12", -40]]);
  });
  test("a store return puts money back", () => {
    expect(moves([exp({ amount: -45.36 })])).toEqual([["2026-12-12", 45.36]]);
  });
});

describe("compareBalance", () => {
  test("matches to the cent", () => {
    const r = compareBalance(start, [mv(0.1, "2026-12-11"), mv(0.2, "2026-12-12"), mv(-100, "2026-12-12")], 900.3);
    expect(r).toMatchObject({ matches: true, difference: 0, expected: 900.3, moneyIn: 0.3, moneyOut: 100, clue: null });
  });
  test("same-day records count only when entered after the last balance", () => {
    const r = compareBalance(start, [mv(-20, "2026-12-10", "2026-12-10T14:00:00Z"), mv(-30, "2026-12-10", "2026-12-10T16:00:00+00:00"), mv(-99, "2026-12-09")], 970);
    expect(r.matches).toBe(true);
  });
  test("a past day's ending balance already holds that whole day", () => {
    const yearEnd = { balance: 1000, asOf: "2026-12-31", savedAt: "2027-01-04T15:00:00Z" };
    const r = compareBalance(yearEnd, [mv(-40, "2026-12-31", "2027-01-05T12:00:00Z"), mv(-60, "2027-01-01"), mv(500, "2027-01-02")], 1440);
    expect(r).toMatchObject({ matches: true, moneyIn: 500, moneyOut: 60 });
  });
  test("names the one record that hasn't reached the bank", () => {
    const r = compareBalance(start, [mv(-86.4, "2026-12-12"), mv(200, "2026-12-11")], 1200);
    expect(r.difference).toBe(86.4);
    expect(r.clue).toMatchObject({ why: "not_at_bank", move: { amount: -86.4 } });
  });
  test("names an old check that cleared after the start", () => {
    expect(compareBalance(start, [mv(-500, "2026-12-08")], 500).clue).toMatchObject({ why: "before_start", move: { amount: -500 } });
  });
  test("no clue when nothing fits", () => {
    expect(compareBalance(start, [mv(-10, "2026-12-12")], 700).clue).toBeNull();
  });
});

test("parseBalance reads what people type", () => {
  expect(["$12,450.75", " 900 ", "-35.10", ".5", "12."].map(parseBalance)).toEqual([12450.75, 900, -35.1, 0.5, 12]);
  expect(["", "abc", "1.234", "-", "1-2"].map(parseBalance)).toEqual([null, null, null, null, null]);
});
