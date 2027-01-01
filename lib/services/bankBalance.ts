/**
 * "Does my bank balance match?" The owner types what the bank shows; the app
 * answers Match or Off by $X.
 *
 *   expected = last saved bank balance + money in since − money out since
 *
 * Money out is what actually left the COMPANY's account: paid expenses the
 * company paid, paybacks to people who fronted one, and payroll that isn't
 * already an expense row. Not counted: unpaid bills, and expenses someone
 * else paid for. The CSV reconciliation reads the same list.
 */
import { businessDateString } from "@/lib/businessDate";

/** One movement of the bank account: + in, − out. */
export interface BankMove {
  id: string;
  date: string;
  /** When it was entered or paid in the app: orders same-day records around a check. */
  enteredAt: string;
  description: string;
  amount: number;
}

/** A bank balance the app and the owner agreed on. The newest is where counting starts. */
export interface BankBalancePoint {
  balance: number;
  /** Business day the balance is for. Earlier than savedAt = that day's ending balance. */
  asOf: string;
  savedAt: string;
}

export interface BankBalanceResult {
  matches: boolean;
  /** Typed − expected: + the bank has more than the app, − less. */
  difference: number;
  expected: number;
  moneyIn: number;
  moneyOut: number;
  /** One record that alone explains the difference, when there is one. */
  clue: { move: BankMove; why: "not_at_bank" | "before_start" } | null;
}

export interface BankBalanceService {
  latest(companyId: string): Promise<BankBalancePoint | null>;
  /** `asOf` is a past day for a statement's ending balance; today when left out. */
  save(companyId: string, balance: number, asOf?: string): Promise<BankBalancePoint>;
  /** Everything that moved the bank account from `from` to `to`, both inclusive. */
  listMoves(companyId: string, from: string, to: string): Promise<BankMove[]>;
}

export interface PaymentMoveRow { id: string; amount: number | string; payment_date: string; reference_number: string | null; created_at: string }
export interface ExpenseMoveRow {
  id: string; amount: number | string; expense_date: string; vendor: string | null; description: string | null;
  paid_by: string | null; is_paid: boolean | null; paid_on: string | null;
  reimbursement_status: string | null; reimbursed_on: string | null; created_at: string; updated_at: string | null;
}
export interface PayrollMoveRow {
  id: string; amount: number | string; paid_on: string; payee_kind: string; payment_kind: string; expense_id: string | null;
  reference: string | null; created_at: string;
  allocations: Array<{ kind: string; amount: number; expenseIds: string[] }> | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;
/** Some tables store UTC without saying so. */
const instant = (ts: string) => (/(Z|[+-]\d\d(:?\d\d)?)$/.test(ts) ? ts : `${ts}Z`);
const FRONTED_BY = ["agent", "subcontractor", "employee", "customer"];

export function toBankMoves(rows: { payments: PaymentMoveRow[]; expenses: ExpenseMoveRow[]; payroll: PayrollMoveRow[] }, from: string, to: string): BankMove[] {
  const moves: BankMove[] = rows.payments.map((p) => ({
    id: p.id,
    date: p.payment_date,
    enteredAt: p.created_at,
    description: p.reference_number ? `Payment received — ${p.reference_number}` : "Payment received",
    amount: Number(p.amount),
  }));

  for (const e of rows.expenses) {
    const name = e.vendor || e.description || "Expense";
    if (!FRONTED_BY.includes(e.paid_by ?? "")) {
      if (e.is_paid === false) continue;
      // A bill leaves the bank the day it is paid, not the day it was written.
      moves.push({ id: e.id, date: e.paid_on ?? e.expense_date, enteredAt: (e.paid_on && e.updated_at) || e.created_at, description: name, amount: -Number(e.amount) });
    } else if (e.reimbursement_status === "reimbursed") {
      // Team and employee paybacks are payroll rows, and carry no date here.
      if (!e.reimbursed_on && (e.paid_by === "employee" || !e.updated_at)) continue;
      const date = e.reimbursed_on ?? businessDateString(new Date(instant(e.updated_at!)));
      moves.push({ id: e.id, date, enteredAt: e.updated_at ?? e.created_at, description: `Paid back — ${name}`, amount: -Number(e.amount) });
    }
  }

  for (const p of rows.payroll) {
    if (p.payment_kind === "adjustment") continue;
    if (p.payment_kind === "pay" && p.payee_kind === "team" && p.expense_id) continue;
    // Job parts of a team check are already labor expenses above.
    const asExpense = (p.allocations ?? []).filter((a) => a.kind === "job" && a.expenseIds.length > 0).reduce((s, a) => s + Number(a.amount), 0);
    const left = cents(Number(p.amount) - asExpense);
    if (left <= 0) continue;
    const name = p.payment_kind === "reimbursement" ? "Reimbursement" : "Payroll";
    moves.push({ id: p.id, date: p.paid_on, enteredAt: p.created_at, description: p.reference ? `${name} — ${p.reference}` : name, amount: -left });
  }

  return moves.filter((m) => m.date >= from && m.date <= to).map((m) => ({ ...m, enteredAt: instant(m.enteredAt) }));
}

/** `moves` may reach back before the start: those are only used for the clue. */
export function compareBalance(start: BankBalancePoint, moves: BankMove[], typed: number): BankBalanceResult {
  const savedAt = Date.parse(instant(start.savedAt));
  // A past day's ending balance already holds everything from that day.
  const typedSameDay = businessDateString(new Date(savedAt)) === start.asOf;
  const counts = (m: BankMove) => m.date > start.asOf || (typedSameDay && m.date === start.asOf && Date.parse(m.enteredAt) > savedAt);
  const counted = moves.filter(counts);
  const moneyIn = cents(counted.reduce((s, m) => s + Math.max(m.amount, 0), 0));
  const moneyOut = cents(counted.reduce((s, m) => s + Math.max(-m.amount, 0), 0));
  const expected = cents(start.balance + moneyIn - moneyOut);
  const difference = cents(typed - expected);

  let clue: BankBalanceResult["clue"] = null;
  if (difference !== 0) {
    const newest = [...moves].sort((a, b) => b.date.localeCompare(a.date));
    const notAtBank = newest.find((m) => counts(m) && cents(m.amount + difference) === 0);
    const before = newest.find((m) => !counts(m) && cents(m.amount - difference) === 0);
    if (notAtBank) clue = { move: notAtBank, why: "not_at_bank" };
    else if (before) clue = { move: before, why: "before_start" };
  }
  return { matches: difference === 0, difference, expected, moneyIn, moneyOut, clue };
}

/** "$12,450.75" -> 12450.75. Null when it isn't an amount. */
export function parseBalance(text: string): number | null {
  const t = text.replace(/[$,\s]/g, "");
  return /^-?(\d+\.?\d{0,2}|\.\d{1,2})$/.test(t) ? Number(t) : null;
}
