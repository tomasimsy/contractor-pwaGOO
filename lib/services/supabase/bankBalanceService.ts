/** Supabase-backed BankBalanceService. Reads only the days and columns a check needs. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { businessDateString } from "@/lib/businessDate";
import {
  toBankMoves,
  type BankBalancePoint, type BankBalanceService, type ExpenseMoveRow, type PaymentMoveRow, type PayrollMoveRow,
} from "../bankBalance";
import { readAll } from "./readAll";

const POINT = "balance, as_of, created_at";
const toPoint = (r: { balance: number | string; as_of: string; created_at: string }): BankBalancePoint => ({
  balance: Number(r.balance),
  asOf: r.as_of,
  savedAt: r.created_at,
});

export function createSupabaseBankBalanceService(supabase: SupabaseClient): BankBalanceService {
  return {
    async latest(companyId) {
      const { data, error } = await supabase
        .from("bank_balance_checks").select(POINT).eq("company_id", companyId)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new Error(`Couldn't load your last bank balance: ${error.message}`);
      return data ? toPoint(data) : null;
    },

    async save(companyId, balance, asOf = businessDateString()) {
      const { data, error } = await supabase
        .from("bank_balance_checks").insert({ company_id: companyId, balance, as_of: asOf }).select(POINT).single();
      if (error) throw new Error(`Couldn't save your bank balance: ${error.message}`);
      return toPoint(data);
    },

    async listMoves(companyId, from, to) {
      const [payments, expenses, payroll] = await Promise.all([
        readAll<PaymentMoveRow>(
          supabase.from("invoice_payments").select("id, amount, payment_date, reference_number, created_at")
            .eq("company_id", companyId).is("deleted_at", null).gte("payment_date", from).lte("payment_date", to)
            .order("id", { ascending: true }),
          "Couldn't load customer payments"
        ),
        readAll<ExpenseMoveRow>(
          supabase.from("estimate_expenses")
            .select("id, amount, expense_date, vendor, description, paid_by, is_paid, paid_on, reimbursement_status, reimbursed_on, created_at, updated_at")
            .eq("company_id", companyId).is("deleted_at", null)
            // Any date that could put it in the range; toBankMoves picks the right one.
            .or(`expense_date.gte.${from},paid_on.gte.${from},reimbursed_on.gte.${from},and(reimbursement_status.eq.reimbursed,updated_at.gte.${from})`)
            .order("id", { ascending: true }),
          "Couldn't load expenses"
        ),
        readAll<PayrollMoveRow>(
          supabase.from("payee_payments").select("id, amount, paid_on, payee_kind, payment_kind, expense_id, reference, created_at, allocations")
            .eq("company_id", companyId).is("reversed_at", null).gte("paid_on", from).lte("paid_on", to)
            .order("id", { ascending: true }),
          "Couldn't load payroll"
        ),
      ]);
      return toBankMoves({ payments, expenses, payroll }, from, to);
    },
  };
}
