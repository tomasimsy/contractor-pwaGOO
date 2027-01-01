/**
 * Feeds BankReconciliationService (CSV matching) with the real money moves,
 * the same list the bank balance check counts (bankBalance.ts), so the two
 * can't disagree about what left the bank.
 *
 * Only `getCashFlow` is implemented: it's the only method reconcile() calls.
 * The other FinancialStatementsService methods reject rather than return a
 * wrong statement.
 */
import type { BankBalanceService } from "./bankBalance";
import type {
  FinancialStatementsService,
  ProfitAndLossStatement,
  BalanceSheetStatement,
} from "./financialStatementsService";

const day = (d: Date) => d.toISOString().slice(0, 10);

export function createReconciliationCashFlowAdapter(deps: { bankBalanceService: Pick<BankBalanceService, "listMoves"> }): FinancialStatementsService {
  const notImplemented = (name: string): Promise<never> =>
    Promise.reject(new Error(`${name} is not implemented by the reconciliation cash-flow adapter — only getCashFlow is used by BankReconciliationService.`));

  return {
    async getCashFlow(scope) {
      const moves = await deps.bankBalanceService.listMoves(
        scope.companyId,
        scope.dateRange ? day(scope.dateRange.start) : "0001-01-01",
        scope.dateRange ? day(scope.dateRange.end) : "9999-12-31"
      );
      const lines = moves.map((m) => ({ transactionId: m.id, date: m.date, description: m.description, amount: m.amount }));
      return { scope, lines, netCashChange: lines.reduce((sum, l) => sum + l.amount, 0) };
    },
    getProfitAndLoss: (): Promise<ProfitAndLossStatement> => notImplemented("getProfitAndLoss"),
    getBalanceSheet: (): Promise<BalanceSheetStatement> => notImplemented("getBalanceSheet"),
  };
}
