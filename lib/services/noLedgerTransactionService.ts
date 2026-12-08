/**
 * TransactionService for the production wiring, where no `financial_
 * transactions` table exists yet (see ServicesProvider.tsx). Nothing reads
 * the ledger for a number any more: FinancialEngine computes every figure
 * from the real Supabase rows, so this only has to satisfy the interface.
 *
 * Writes (append / recordAdjustment) return the row they describe and keep
 * nothing. Reads return empty results. It lives here, not in
 * testing/inMemoryServices.ts, so that the browser bundle does not carry
 * the whole in-memory test double just to get this stub.
 */
import type { AppendTransactionInput, TransactionService } from "./transactionService";
import type { Transaction, TransactionAdjustmentInput, UUID } from "./types";
import { asCommittedCost } from "./types";

function syntheticRow(input: AppendTransactionInput | TransactionAdjustmentInput, base: Partial<Transaction>): Transaction {
  return {
    id: crypto.randomUUID(),
    companyId: input.companyId,
    projectId: input.projectId,
    type: "type" in input ? input.type : "adjustment",
    amount: input.amount,
    referenceId: "referenceId" in input ? input.referenceId : crypto.randomUUID(),
    referenceType: "referenceType" in input ? input.referenceType : "adjustment",
    createdBy: "createdBy" in input ? input.createdBy : null,
    createdAt: new Date().toISOString(),
    transactionDate: input.transactionDate,
    notes: null,
    adjustmentDirection: null,
    ...base,
  } as Transaction;
}

export function createNoLedgerTransactionService(): TransactionService {
  return {
    async getProjectLedger(_projectId: UUID) {
      return [];
    },
    async getCompanyLedger() {
      return [];
    },
    async getTotalByType() {
      return 0;
    },
    async getTotalByEffect() {
      return 0;
    },
    async getAssignmentBalance() {
      return { assigned: 0, paid: 0, committed: asCommittedCost(0), outstanding: asCommittedCost(0) };
    },
    async getReimbursementBalance() {
      return { owed: 0, paid: 0, outstanding: 0 };
    },
    async getAuditTrail() {
      return [];
    },
    async append(input: AppendTransactionInput) {
      return syntheticRow(input, {});
    },
    async recordAdjustment(input: TransactionAdjustmentInput) {
      return syntheticRow(input, { type: "adjustment", referenceType: "adjustment", adjustmentDirection: input.direction, notes: input.reason, createdBy: input.actorUserId });
    },
  };
}
