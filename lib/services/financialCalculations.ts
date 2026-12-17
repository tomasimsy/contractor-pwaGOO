/**
 * Layer 0 — the pure-math core of FinancialService. Every financial
 * FORMULA in the application lives here and nowhere else: line item
 * totals, subtotals, markup/discount/tax, deposit rules, change-order
 * revenue, payment status, committed cost, outstanding balances. No
 * I/O, no Supabase, no knowledge of "estimates" vs "invoices" as
 * database tables — just the arithmetic, so it can be shared by every
 * layer that needs it without creating a dependency-direction problem.
 *
 * WHY THIS IS ITS OWN LAYER-0 FILE AND NOT INSIDE financialEngine.ts:
 * FinancialEngine is Layer 3 — Layer 2 services (EstimateService,
 * InvoiceService, PaymentService, ChangeOrderService) are not allowed
 * to depend on it (see SERVICE_LAYER_DESIGN.md's dependency rule, and
 * TaxService's own doc comment on why "one exception" was the wrong
 * fix last time this came up). But an estimate's total and an
 * invoice's total need the EXACT SAME subtotal/markup/discount/tax
 * formula, and "is this invoice paid/partial/overpaid" needs the exact
 * same status logic whether it's read from PaymentService or
 * FinancialEngine. Before this file existed, that formula was
 * implemented THREE separate times (financialEngine.ts's
 * derivePaymentStatus, the in-memory InvoiceService.refreshStatus, and
 * the in-memory PaymentService.getSummaryForInvoice) — this file is
 * what collapses those three into one. Putting the math at Layer 0
 * lets both Layer 2 services and FinancialEngine (Layer 3) import it
 * with no dependency-direction violation in either direction.
 *
 * `FinancialEngine.ts` (exported publicly as `FinancialService`) is
 * still THE single object pages/components call — see its own
 * `calculateDocumentTotal`/`derivePaymentStatus`/etc. passthrough
 * methods, added so "all pages must use FinancialService" has a
 * concrete method to call rather than needing to import this file
 * directly. Layer 2 services import this file directly (Layer 0 is
 * always an allowed dependency) rather than going through
 * FinancialEngine, which would create the exact upward-dependency
 * problem TaxService's reclassification to Layer 3 already fixed once.
 */
import type { PaymentStatus } from "./types";

// ============================================================
// Document totals — estimates, invoices: subtotal -> markup/discount -> tax
// ============================================================

export interface LineItemLike {
  quantity: number;
  unitPrice: number;
}

/** The ONE line-item total formula — quantity * unit price. Used by
 * EstimateService and InvoiceService alike; neither computes this
 * itself anymore. */
export function calculateLineItemTotal(item: LineItemLike): number {
  return item.quantity * item.unitPrice;
}

/** Sum of line item totals — the subtotal, before markup/discount/tax. */
export function calculateSubtotal(lineItems: Array<{ total: number }>): number {
  return lineItems.reduce((sum, item) => sum + item.total, 0);
}

/** The ONE Roof Area "Estimated Repair Cost" formula — material + labor.
 * Area tax was dropped: tax is applied once, by the estimate's tax rate.
 * Used by both RoofingAreaService (so the stored value is always derived,
 * never caller-computed) and the RoofingAreasEditorV2 UI (for the live
 * read-only preview before saving), so the two can never drift apart. */
export function calculateAreaRepairCost(materialCost: number, laborCost: number): number {
  return materialCost + laborCost;
}

export interface DocumentTotal {
  subtotal: number;
  taxedBase: number; // subtotal + markup - discount, before tax
  tax: number;
  total: number;
}

/** The ONE subtotal -> markup -> discount -> tax -> total formula.
 * Estimates use it directly; an invoice generated FROM an estimate
 * carries the estimate's markup/discount/taxRate through this same
 * function rather than re-deriving its own total from raw line items
 * (the bug the automated test suite caught: a $4,300 estimate — after
 * markup/discount — was converting to a $4,000 invoice because the
 * invoice recomputed from scratch instead of reusing this). A
 * standalone invoice (no source estimate) has no markup/discount
 * concept and calls this with markup=0, discount=0. */
export function calculateDocumentTotal(subtotal: number, markup: number, discount: number, taxRate: number): DocumentTotal {
  const taxedBase = subtotal + markup - discount;
  const tax = taxedBase * (taxRate / 100);
  return { subtotal, taxedBase, tax, total: taxedBase + tax };
}

/** The self-healing-read decision: does a stored subtotal/total need
 * to be rewritten to match what calculateSubtotal/calculateDocumentTotal
 * would produce right now, from the CURRENT source data? Extracted as
 * its own pure function so this comparison — the exact thing that
 * catches an estimate whose stored total went stale from an edit made
 * outside this app (e.g. contractor-pwa's original UI soft-deleting
 * line items without recalculating) — is unit-testable without a
 * database, real or mocked. Floating-point-safe: compares rounded to
 * the cent, since subtotal/total are always currency amounts and an
 * exact `!==` on floats would false-positive on harmless rounding
 * noise (e.g. 0.1 + 0.2 !== 0.3) and self-heal (write) on every read. */
export function needsTotalRecalculation(
  stored: { subtotal: number; total: number },
  computed: { subtotal: number; total: number }
): boolean {
  const round = (n: number) => Math.round(n * 100);
  return round(stored.subtotal) !== round(computed.subtotal) || round(stored.total) !== round(computed.total);
}

// ============================================================
// Deposits — a proposal term, not a payment-tracking field (see
// EstimateService's doc comment on depositAmount for the full
// reasoning: collecting one is a real invoice + a real payment, never
// a cached deposit_paid boolean). The math itself is still centralized
// here so a future rule (e.g. "deposit must be a % of total, not a
// flat dollar amount") has exactly one place to change.
// ============================================================

export interface DepositValidation {
  valid: boolean;
  message?: string;
}

/** A requested deposit must be positive and cannot exceed the
 * document's own total — the one rule guarding
 * EstimateService.create/update's depositAmount field. */
/** A discount may not be negative or exceed what it applies to (subtotal plus markup). */
export function validateDiscount(subtotal: number, markup: number, discount: number): { valid: boolean; message?: string } {
  if (discount < 0) return { valid: false, message: "Discount cannot be negative." };
  if (discount > subtotal + markup) return { valid: false, message: "Discount cannot exceed the subtotal plus markup." };
  return { valid: true };
}

export function validateDepositAmount(depositAmount: number, documentTotal: number): DepositValidation {
  if (depositAmount < 0) return { valid: false, message: "Deposit amount cannot be negative." };
  // "No deposit requested" (0) must always be valid regardless of the
  // document's total, including a negative one (an over-discounted
  // estimate — see calculateDocumentTotal's own doc comment on that
  // being allowed). Found by the stress-test suite: with no floor
  // here, a $0 deposit against a negative total failed
  // `0 > documentTotal` and rejected EVERY over-discounted estimate
  // from being created at all, not just ones that actually requested a
  // deposit.
  if (depositAmount === 0) return { valid: true };
  if (depositAmount > documentTotal) return { valid: false, message: "Deposit amount cannot exceed the total." };
  return { valid: true };
}

/** How much to actually invoice when a deposit is requested — identity
 * today (a flat dollar amount), but centralized so a percentage-based
 * deposit rule is a one-function change, not a hunt through every
 * caller that currently assumes "invoice for exactly depositAmount." */
export function calculateDepositInvoiceAmount(depositAmount: number): number {
  return depositAmount;
}

// ============================================================
// Change orders — revenue booked at approval (see
// ChangeOrderService.approveChangeOrder's doc comment: this is an
// accrual event, the same moment InvoiceService books "invoice_issued").
// ============================================================

/** A change order's revenue contribution once approved — total + tax.
 * Was inlined separately in ChangeOrderService.approveChangeOrder AND
 * in ReconciliationService's cross-check of the same number; both now
 * call this one function so they can never independently drift. */
export function calculateChangeOrderRevenue(totalAmount: number, tax: number): number {
  return totalAmount + tax;
}

/** THE invoice total formula: subtotal + flat tax dollar amount. An
 * invoice — unlike an estimate — has no markup/discount/tax-RATE
 * concept, so calculateDocumentTotal doesn't apply here (it expects a
 * percentage rate, not a flat amount); this is its own, equally-one,
 * function rather than each invoice write path adding `subtotal + tax`
 * inline. Found duplicated in InvoiceService.updateLineItems (a bare
 * `subtotal + invoice.tax`) during the post-Estimate-audit pass over
 * Invoices. */
export function calculateInvoiceTotal(subtotal: number, tax: number): number {
  return subtotal + tax;
}

export interface ChangeOrderRevenueLike {
  status: string;
  totalAmount: number;
  tax: number;
}

/** THE "how much approved-change-order revenue applies here" formula —
 * filters to status === "approved" (draft/pending/rejected contribute
 * nothing) and sums calculateChangeOrderRevenue per item. Before this
 * function existed, this exact filter+reduce was written independently
 * in the Estimate Detail page, the Project Detail page, the Change
 * Order Detail page's "Estimate Impact" section, and the estimate PDF
 * route — four copies that could each silently drift from one another
 * (and from FinancialEngine's own equivalent). Every one of those now
 * calls this. Callers pass whatever change-order list they already
 * fetched (already excludes soft-deleted rows — every listForProject/
 * listForEstimate query filters deleted_at IS NULL at the source, so
 * this function doesn't need to filter that again).
 */
export function sumApprovedChangeOrderRevenue(changeOrders: ChangeOrderRevenueLike[]): number {
  return changeOrders
    .filter((co) => co.status === "approved")
    .reduce((sum, co) => sum + calculateChangeOrderRevenue(co.totalAmount, co.tax), 0);
}

/** THE "Revised Total" formula for an estimate: its own total plus
 * every approved change order's revenue. Deliberately never written
 * back onto estimates.total (see ChangeOrderService's doc comment) —
 * this is always a derived read, computed fresh from the estimate's
 * CURRENT total and the CURRENT set of approved change orders, so it
 * can never go stale the way a cached/cascaded column could. */
export function calculateRevisedEstimateTotal(estimateTotal: number, approvedChangeOrders: ChangeOrderRevenueLike[]): number {
  return estimateTotal + sumApprovedChangeOrderRevenue(approvedChangeOrders);
}

// ============================================================
// Payment status — invoices, and (by the same logic) any billed
// document with a total and an amount paid against it.
// ============================================================

/** THE payment-status formula. Before this file existed there were
 * THREE independent implementations of this exact ternary chain
 * (FinancialEngine's own derivePaymentStatus, InvoiceService.
 * refreshStatus, and PaymentService.getSummaryForInvoice) — found
 * during the FinancialService consolidation pass. All three now call
 * this. */
export function derivePaymentStatus(totalAmount: number, amountPaid: number): PaymentStatus {
  if (totalAmount > 0 && amountPaid > totalAmount) return "overpaid";
  if (amountPaid >= totalAmount && totalAmount > 0) return "paid";
  if (amountPaid > 0) return "partial";
  return "unpaid";
}

// ============================================================
// Payable state — is somebody assigned to a job still owed money?
// ============================================================

/** THE rule for "is this job done, so the people who worked it have
 * earned their pay" (owner decision Dec 17 2026: the field taps Done and
 * the office confirms; that sets estimates.job_completed_at).
 *
 * Per ESTIMATE, never per project: a project can hold several jobs, and
 * completing or archiving one must never touch another (R2). Project
 * status plays no part, so archiving a finished project keeps its pay
 * earned (R1). The job_completion migration backfilled this marker for
 * every estimate whose project was completed or archived, and for the
 * legacy `completed`/`converted` estimate statuses.
 *
 * Every screen that asks "complete?" (Payroll, labor cost, payables,
 * Expenses filter, estimate and project pages) calls this one function. */
export function isJobComplete(estimate: { jobCompletedAt?: string | null } | null | undefined): boolean {
  return !!estimate?.jobCompletedAt;
}

export type PayableState =
  /** Work isn't finished — nothing is owed yet, so stay silent. */
  | "not_due"
  /** Finished, but nobody has said what they're owed. Cannot be paid
   * until an amount exists. */
  | "needs_amount"
  | "unpaid"
  | "partial"
  | "settled";

/**
 * THE rule for "does this assignment still need my attention".
 *
 * A CLASSIFIER, NOT A CALCULATION. It computes no money: `contracted`
 * and `paid` are handed in exactly as FinancialEngine.getPayeeBalances
 * produced them. It is the sibling of derivePaymentStatus above — same
 * shape, same file, same purpose — for the payables side.
 *
 * WHY THIS EXISTS. Every payables view previously filtered on
 * `outstanding > 0`, which silently hides the case that matters most:
 * somebody assigned to a finished job whose amount was never entered.
 * `contracted = 0` gives `outstanding = 0`, so the row vanishes at
 * precisely the moment you need reminding. Verified live: 8 of 25
 * subcontractor assignments currently carry `amount = 0` and are
 * invisible in every payables view.
 *
 * AMBIGUITY OF ZERO — a known, accepted limitation. A `contracted` of 0
 * cannot distinguish "not priced yet" from "genuinely costs nothing",
 * so a deliberately-free assignment on a finished job will keep asking.
 * The semantically correct fix is a nullable amount (NULL = unpriced,
 * 0 = priced at zero), which alters an existing NOT NULL column on
 * three tables — not worth it unless false positives actually appear.
 * All 8 current cases are genuinely unpriced.
 */
export function derivePayableState(input: {
  contracted: number;
  paid: number;
  jobComplete: boolean;
}): PayableState {
  const { contracted, paid, jobComplete } = input;

  // Money already moved always matters, finished or not — a part-paid
  // assignment is a live obligation regardless of job status.
  if (paid > 0 && paid < contracted) return "partial";
  if (contracted > 0 && paid >= contracted) return "settled";

  if (!jobComplete) return "not_due";
  if (contracted <= 0) return paid > 0 ? "settled" : "needs_amount";
  return paid > 0 ? "partial" : "unpaid";
}

/** Rows a payables worklist should show.
 *
 * AN ASSIGNMENT STAYS VISIBLE UNTIL IT IS FULLY PAID — including one
 * whose job has not been completed yet ("not_due"). Committing money to
 * somebody is the obligation; job status only says whether it is due
 * *now*, not whether it is owed. Hiding an unfinished job's assignment
 * made the list a poor reminder: work assigned months ago simply was
 * not there.
 *
 * "settled" is the only state dropped, and only ever per ASSIGNMENT —
 * a payee's balances are never netted together, so paying one job
 * cannot make another disappear.
 *
 * Kept next to the classifier so no view re-states it. */
export function isActionablePayable(state: PayableState): boolean {
  return state !== "settled";
}

/** The stored, human-driven half of an invoice's status. */
export type InvoiceLifecycleStatusLike = "draft" | "sent" | "viewed" | "cancelled" | "void";
/** The full status a user sees — lifecycle plus the payment/date-derived states. */
export type DerivedInvoiceStatus = InvoiceLifecycleStatusLike | "partially_paid" | "paid" | "overdue";

/**
 * THE invoice status formula. An invoice's displayed status is DERIVED,
 * never stored: only the lifecycle half (draft/sent/viewed/cancelled/
 * void) lives in the database, and everything payment- or date-driven
 * is computed here from source data on every read.
 *
 * This exists because the live `invoices` table carries BOTH a `status`
 * and a `payment_status` column that nothing kept in sync — audited
 * 2026-07-24: 5 of 8 production invoices had `status='paid'` alongside
 * `payment_status='pending'`, and all 8 claimed "paid" while having
 * zero payment rows. Deriving removes the possibility by construction.
 *
 * Precedence, highest first:
 *  1. `cancelled`/`void` — terminal administrative states. A voided
 *     invoice is not "overdue" no matter how old, and is not "paid"
 *     even if money was received against it before voiding.
 *  2. `paid` — fully settled (or overpaid) beats a date. An invoice
 *     settled after its due date reads "paid", not "overdue".
 *  3. `overdue` — an issued (sent/viewed) invoice with a balance still
 *     owed past its due date. This includes PARTIALLY paid invoices:
 *     money received does not clear an overdue balance. A DRAFT is
 *     never overdue: it was never sent, so nothing is owed yet.
 *  4. `partially_paid` — some money received, not yet past due.
 *  5. The stored lifecycle status as-is.
 */
export function deriveInvoiceStatus(input: {
  lifecycleStatus: InvoiceLifecycleStatusLike;
  total: number;
  amountPaid: number;
  dueDate: string | null;
  /** Injected, never `new Date()` internally — a status formula that
   * reads the clock itself can't be tested deterministically. */
  today: string;
}): DerivedInvoiceStatus {
  const { lifecycleStatus, total, amountPaid, dueDate, today } = input;

  if (lifecycleStatus === "cancelled" || lifecycleStatus === "void") return lifecycleStatus;

  const paymentStatus = derivePaymentStatus(total, amountPaid);
  if (paymentStatus === "paid" || paymentStatus === "overpaid") return "paid";

  const isIssued = lifecycleStatus === "sent" || lifecycleStatus === "viewed";
  if (isIssued && dueDate && dueDate < today) return "overdue";

  if (paymentStatus === "partial") return "partially_paid";

  return lifecycleStatus;
}

/** Total billed minus total paid, floored at... deliberately NOT
 * floored at 0 — a negative remaining balance IS the overpaid amount,
 * and callers that want "how much is still owed" (never negative)
 * should combine this with derivePaymentStatus rather than lose the
 * overpayment information here. */
export function calculateRemainingBalance(totalAmount: number, amountPaid: number): number {
  return totalAmount - amountPaid;
}

// ============================================================
// Committed cost / outstanding balances — subcontractor and agent
// assignments, and (by the same logic) agent reimbursement liabilities.
// ============================================================

export interface CommittedCostBalance {
  committed: number;
  outstanding: number;
}

/** The ONE assigned-vs-paid formula: committed cost is the greater of
 * what was assigned or what's actually been paid (an assignment is a
 * real cost the moment it's made, not when paid); outstanding is
 * assigned minus paid, floored at zero. Was duplicated between
 * TransactionService.getAssignmentBalance and (with slightly different
 * variable names) TransactionService.getReimbursementBalance before
 * this consolidation — both now call this. */
export function calculateCommittedCostBalance(assigned: number, paid: number): CommittedCostBalance {
  // Rounded to cents: summing many small payments leaves float dust
  // (e.g. 2.3 - 2.3000000000000003), which showed as "$0.00 owed".
  const cents = (n: number) => Math.round(n * 100) / 100;
  return {
    committed: cents(Math.max(assigned, paid)),
    outstanding: cents(Math.max(0, assigned - paid)),
  };
}

/** The four normalized cost sources a job's total cost is assembled
 * from — exactly the four listed in FinancialEngine's own file header.
 * Both project-level and estimate-level financials feed this same
 * shape. */
export interface JobCostInputs {
  /** EVERY active expense row's amount — materials, labor, permit AND
   * the subcontractor / agent_commission rows. One payment is one
   * expense record (ExpenseService is the only cost-record system), so
   * this single figure already contains all contracted-labour cost. */
  expenseItems: number;
  /** Mileage reimbursement, from ExpenseService's `mileage_trips`.
   * The only cost that is NOT an expense row. */
  mileageCosts: number;
  /** Sum of expenseType === "subcontractor" rows. A BREAKDOWN of
   * `expenseItems`, not an addition to it — adding it would count the
   * same payment twice. Used only for grossProfit and for display. */
  subcontractorCosts: number;
  /** Work COMMITTED to a payee that has not been paid yet:
   * `assigned − paid`, floored at zero, per payee.
   *
   * The ONE cost input that is genuinely additive, and the only shape
   * in which a commitment can be, because it is a REMAINDER. What has
   * been paid is already inside `expenseItems`; this is the part that
   * has not. The two together are max(assigned, paid) — never
   * assigned + paid — so paying the work moves money from this term
   * into `expenseItems` and the total does not budge.
   *
   * This is what lets an assigned-but-unpaid team member show up as
   * cost on the job without the double count that removed
   * assignment-committed costing from this function before. */
  committedRemaining?: number;
  /** Sum of expenseType === "agent_commission" rows. Same breakdown-not-
   * addition rule as subcontractorCosts. */
  agentCosts: number;
  /** Labor from APPROVED time entries: hours × rate, per employee. Its own
   * cost source, added once. It is never an expense row, so it cannot double
   * count with `expenseItems`. Unapproved hours are not counted. */
  laborCost?: number;
}

export interface JobProfit extends JobCostInputs {
  totalExpenses: number;
  grossProfit: number;
  netProfit: number;
  /** Percent. Zero when there's no revenue to take a margin of. */
  profitMargin: number;
}

/**
 * THE definition of total cost and profit for a job — used by BOTH
 * FinancialEngine.getProjectFinancials and getEstimateFinancials so a
 * project and its estimates can never disagree about what "total cost"
 * or "net profit" mean.
 *
 * ONE PAYMENT = ONE EXPENSE RECORD. Every cost — including subcontractor
 * payments and agent commissions — is an `estimate_expenses` row written
 * through ExpenseService. `subcontractorCosts`/`agentCosts` are therefore
 * SUBSETS of `expenseItems` (its `byType` buckets), never separate addends:
 *
 *   totalExpenses = expenseItems + mileageCosts
 *   grossProfit   = revenue − (subcontractorCosts + agentCosts)
 *   netProfit     = revenue − totalExpenses
 *
 * This restores the design `EXPENSE_TYPES`' own doc describes — the
 * `subcontractor`/`agent_commission` types exist so those modules "read
 * these rows as their cost source rather than introducing a parallel
 * calculation." An earlier revision instead added assignment COMMITTED
 * cost (`max(assigned, paid)`) on top of `expenseItems`, which counted
 * the same payment twice whenever it was recorded as both. Assignments
 * are still tracked — they define the CONTRACTED amount, and outstanding
 * is `contracted − paid` — but they contribute no cost of their own.
 *
 * `grossProfit` deliberately subtracts only the two contracted-labour
 * costs — what's left after the people doing the work are paid, before
 * materials and overhead.
 */
export function calculateJobProfit(revenue: number, costs: JobCostInputs): JobProfit {
  // sub/agent are buckets INSIDE expenseItems — adding them here is the
  // double-count this model exists to prevent.
  const totalExpenses = costs.expenseItems + costs.mileageCosts + (costs.committedRemaining ?? 0) + (costs.laborCost ?? 0);
  const grossProfit = revenue - (costs.subcontractorCosts + costs.agentCosts);
  const netProfit = revenue - totalExpenses;
  return {
    ...costs,
    totalExpenses,
    grossProfit,
    netProfit,
    profitMargin: revenue > 0 ? (netProfit / revenue) * 100 : 0,
  };
}

export interface AgentCommissionSplit {
  /** Revenue left over after every cost recorded against the estimate —
   * the commissionable base. */
  remainingProfit: number;
  totalCommission: number;
  /** Equal share per agent; 0 when no agents are selected. */
  perAgentCommission: number;
  /** What the company keeps after paying every selected agent. */
  companyRemaining: number;
  /** True when the commission would exceed what's actually left. */
  exceedsRemainingProfit: boolean;
}

/** THE agent-commission allocation formula — an equal split of a
 * percentage of whatever profit remains on the ESTIMATE (not the
 * project: a commission is earned on the job that was sold, and a
 * project can carry several estimates).
 *
 * `remainingProfit` is passed in as EstimateFinancials.netProfit
 * (revised revenue − every cost recorded against that estimate:
 * materials, labor, subcontractors, change orders, …), which
 * FinancialEngine already computes — this function never rebuilds it.
 *
 * Lives at Layer 0 because BOTH the preview (AgentCommissionPreview)
 * and the write path (ExpenseDialog, deciding what amount to persist
 * per agent) need identical numbers. They each had their own copy of
 * this arithmetic before, so the figure a user approved in the preview
 * was not guaranteed to be the figure that got saved. */
export function calculateAgentCommissionSplit(
  remainingProfit: number,
  commissionPercent: number | null,
  agentCount: number
): AgentCommissionSplit {
  const totalCommission = remainingProfit * ((commissionPercent ?? 0) / 100);
  return {
    remainingProfit,
    totalCommission,
    perAgentCommission: agentCount > 0 ? totalCommission / agentCount : 0,
    companyRemaining: remainingProfit - totalCommission,
    exceedsRemainingProfit: totalCommission > remainingProfit,
  };
}

/** An agent's total outstanding balance = commission earned (committed,
 * from calculateCommittedCostBalance) + reimbursements owed (sum of
 * that agent's pending-reimbursement Expense rows — ExpenseService
 * stays the one source of truth for those, never duplicated here)
 * minus everything actually paid so far (commission payments +
 * settled reimbursement payments). Distinct from
 * AgentCommissionService.getBalance's own `outstanding`, which only
 * covers the commission half — this is the composite figure the
 * Agent panel's balance breakdown shows, not a second calculation of
 * either half. */
export function calculateAgentOutstandingBalance(
  commissionEarned: number,
  reimbursementsOwed: number,
  paymentsMade: number
): number {
  return commissionEarned + reimbursementsOwed - paymentsMade;
}

// ============================================================
// Expense totals — the single cost formula
// ============================================================

/** The minimum an expense row must expose to be costed. Deliberately
 * structural rather than importing ExpenseService's `Expense`: Layer 0
 * must not depend on Layer 2, and it lets both the Supabase and
 * in-memory implementations feed the same function. */
export interface ExpenseCostLike {
  amount: number;
  expenseType: string;
  paidByType: string;
  isPaid: boolean;
  reimbursable: boolean;
  reimbursementStatus: string;
  deletedAt?: string | null;
}

export interface ExpenseTotalsBreakdown {
  total: number;
  byType: Record<string, number>;
  companyPaid: number;
  outstandingReimbursements: number;
  unpaid: number;
  /** Expenses the CUSTOMER paid directly (paid_by = customer). Pass-
   * through: shown on the job, never a company cost, never in `total`,
   * `byType`, profit or the tax figures (owner decision Dec 17 2026). */
  customerPaid: number;
}

/**
 * THE expense-cost formula. Every "total expenses" figure in the app —
 * FinancialEngine, the Project page, the Estimate page, Reports —
 * resolves to this one function, so they cannot drift apart.
 *
 * Two rules worth stating explicitly, because getting either wrong is a
 * silent money bug this codebase has already been bitten by:
 *
 *  1. A soft-deleted expense contributes NOTHING. Filtered here as well
 *     as at the query, so an in-memory caller passing an unfiltered
 *     array still gets the right answer.
 *
 *  2. A reimbursement is NOT an extra cost. If an agent buys $300 of
 *     materials, the project cost $300 — once. Repaying the agent moves
 *     cash but creates no new cost. `outstandingReimbursements` is
 *     therefore reported as a LIABILITY alongside the total, never
 *     added into it. (The same double-count was found and fixed in
 *     FinancialEngine's ledger path; this keeps the property structural
 *     rather than something each caller has to remember.)
 */
export function calculateExpenseTotals(expenses: ExpenseCostLike[]): ExpenseTotalsBreakdown {
  const active = expenses.filter((e) => !e.deletedAt);

  const byType: Record<string, number> = {};
  let total = 0;
  let companyPaid = 0;
  let outstandingReimbursements = 0;
  let unpaid = 0;
  let customerPaid = 0;

  for (const e of active) {
    if (e.paidByType === "customer") {
      customerPaid += e.amount;
      continue;
    }
    total += e.amount;
    byType[e.expenseType] = (byType[e.expenseType] ?? 0) + e.amount;
    if (e.paidByType === "company") companyPaid += e.amount;
    if (e.reimbursable && e.reimbursementStatus === "pending") outstandingReimbursements += e.amount;
    if (!e.isPaid) unpaid += e.amount;
  }

  return { total, byType, companyPaid, outstandingReimbursements, unpaid, customerPaid };
}


// ============================================================
// Sales tax (owner decision Dec 17 2026: North Carolina only; collected
// sales tax is a LIABILITY owed to the state, never income, and never in
// profit or the income-tax estimate). Master spec R4.
// ============================================================

/** Sales tax inside a set of revenue documents: each invoice's own tax
 * plus the tax of every approved change order (a change order's tax is
 * in its revenue whether it is still unbilled or already folded into an
 * invoice line, so counting it once here always matches revenue). */
export function sumSalesTax(
  invoices: Array<{ tax?: number | null }>,
  approvedChangeOrders: Array<{ status?: string; tax?: number | null }>
): number {
  const inv = invoices.reduce((s, i) => s + (Number(i.tax) || 0), 0);
  const cos = approvedChangeOrders
    .filter((c) => c.status === undefined || c.status === "approved")
    .reduce((s, c) => s + (Number(c.tax) || 0), 0);
  return Math.round((inv + cos) * 100) / 100;
}

/** The sales-tax part of one customer payment, cash basis: the payment
 * is split in the same proportion as the invoice it pays (tax / total).
 * Never more than the payment, never negative. */
export function salesTaxShareOfPayment(paymentAmount: number, invoiceTotal: number, invoiceSalesTax: number): number {
  if (!(invoiceTotal > 0) || !(invoiceSalesTax > 0) || !(paymentAmount > 0)) return 0;
  const share = paymentAmount * Math.min(1, invoiceSalesTax / invoiceTotal);
  return Math.round(share * 100) / 100;
}
