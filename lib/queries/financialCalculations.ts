/**
 * UNIFIED FINANCIAL CALCULATION ENGINE
 *
 * Single source of truth for ALL financial calculations in the application.
 * Every page, report, dashboard, card, and export uses functions from this module.
 *
 * CRITICAL: Do not add calculation logic anywhere else in the codebase.
 * All financial math must go through these functions.
 *
 * This ensures:
 * - Numbers are identical across all pages
 * - Deleted data is handled consistently everywhere
 * - Bug fixes apply automatically to all features
 * - Tax calculations have a solid foundation
 */

import { supabase } from "@/lib/supabase/client";
import type { ProjectBundle } from "@/lib/types";
import { parseLedgerDate } from "@/lib/utils/ledgerDate";

/**
 * Complete financial data for a single project/estimate
 * Used by: Expense page, invoice detail, estimate detail, all PDFs, reports
 */
export interface ProjectFinancials {
  // Revenue
  originalEstimateTotal: number;
  approvedChangeOrderTotal: number;
  changeOrderTax: number;
  revisedTotal: number;

  // Expenses (by type)
  subcontractorCosts: number;
  agentCosts: number;
  expenseItems: number;
  mileageCosts: number;
  totalExpenses: number;

  // Profit
  grossProfit: number;
  netProfit: number;
  profitMargin: number;

  // Invoicing
  invoicesTotal: number;
  amountPaid: number;
  remainingBalance: number;

  // Outstanding (what's still owed to vendors)
  outstandingSubcontractor: number;
  outstandingAgent: number;
  outstandingTotal: number;

  // Status
  paymentStatus: "unpaid" | "partial" | "paid" | "overpaid";
  isFullyPaid: boolean;
  isOverdue: boolean;
}

/**
 * Company-wide financial data for a date range
 * Used by: Dashboard, statement, accounting page, reports
 */
export interface CompanyFinancials {
  // Revenue
  totalRevenue: number;
  completedProjects: number;
  convertedProjects: number;

  // Expenses (by type)
  subcontractorPaid: number;
  agentPaid: number;
  subcontractorAssigned: number;
  agentAssigned: number;
  expenseItems: number;
  mileageCosts: number;
  totalExpenses: number;

  // Profit
  netProfit: number;
  profitMargin: number;

  // Invoicing
  totalInvoiced: number;
  totalPaid: number;
  totalOutstanding: number;

  // Outstanding (payables)
  outstandingSubcontractor: number;
  outstandingAgent: number;
  outstandingTotal: number;

  // Pending
  pendingInvoices: number;
}

/**
 * Agent-specific financial data
 * Used by: Agent reports, commission tracking, payables
 */
export interface AgentFinancials {
  totalCommissions: number;
  totalReimbursements: number;
  totalPaid: number;
  outstandingPayable: number;
  ytdEarnings: number;
  projectCount: number;
}

/**
 * Subcontractor-specific financial data
 * Used by: Subcontractor reports, 1099 tracking, payables
 */
export interface SubcontractorFinancials {
  totalPaid: number;
  outstandingPayable: number;
  projectCount: number;
  w9Status: "pending" | "received" | "not_required";
  needs1099: boolean;
}

/**
 * Client-specific financial data
 * Used by: Client reports, receivables tracking
 */
export interface ClientFinancials {
  totalEstimated: number;
  totalInvoiced: number;
  totalPaid: number;
  outstandingReceivable: number;
  projectCount: number;
  avgProjectValue: number;
}

// ============================================================================
// CORE CALCULATION FUNCTIONS - SINGLE SOURCE OF TRUTH
// ============================================================================

/**
 * Calculate all financials for a single project/estimate
 *
 * SINGLE SOURCE OF TRUTH for project financial calculations.
 * Called by: Expense page, invoice detail, estimate detail, reports, PDFs
 *
 * @param bundle - Complete project data from getProjectBundle()
 * @returns Complete financial breakdown for the project
 */
export function calculateProjectFinancials(bundle: ProjectBundle): ProjectFinancials {
  // ========== REVENUE ==========
  const originalEstimateTotal = bundle.estimateItems
    .reduce((sum, item) => sum + (item.total || 0), 0);

  const approvedChangeOrders = bundle.changeOrders.filter(
    (co) => co.status === "approved"
  );

  const approvedChangeOrderTotal = approvedChangeOrders.reduce(
    (sum, co) => sum + (co.total_amount || 0),
    0
  );

  const changeOrderTax = approvedChangeOrders.reduce(
    (sum, co) => sum + (co.tax || 0),
    0
  );

  // The authoritative current total — items + markup/discount/tax +
  // approved change orders — already lives on the estimate, kept current
  // by approveChangeOrder() (see lib/queries/changeOrders.ts). Contract
  // invoices exclude change orders, which are billed on their own invoices. Recomputing it here as
  // originalEstimateTotal + approvedChangeOrderTotal silently dropped
  // markup/discount/tax and could diverge from what every other page
  // (and summarizeFinancials, the Expense page's engine) shows.
  // Use the same revenue figure as getProjectFinancialSnapshot (expenses.ts),
  // which the Expense page and profit split use. Reading invoices[0] here was
  // order-dependent and ignored change-order invoices.
  const revisedTotal = bundle.project.total || 0;

  // ========== EXPENSES ==========
  // Subcontractor costs: max(assigned, paid) per assignment
  const subcontractorAssignmentMap = new Map<string, number>();
  const subcontractorPaymentMap = new Map<string, number>();

  bundle.assignedSubcontractors.forEach((sub) => {
    subcontractorAssignmentMap.set(
      sub.estimateSubcontractorId,
      sub.contractedAmount || 0
    );
  });

  bundle.subcontractorPayments.forEach((payment) => {
    const estSubId = payment.estimate_subcontractor_id;
    if (estSubId) {
      subcontractorPaymentMap.set(
        estSubId,
        (subcontractorPaymentMap.get(estSubId) || 0) + (payment.amount || 0)
      );
    }
  });

  const subcontractorCosts = Array.from(subcontractorAssignmentMap.entries())
    .reduce((sum, [subId, assigned]) => {
      const paid = subcontractorPaymentMap.get(subId) || 0;
      return sum + Math.max(assigned, paid);
    }, 0);

  // Floored per assignment, so an overpayment on one assignment can't hide
  // an amount still owed on another.
  const outstandingSubcontractor = Array.from(
    subcontractorAssignmentMap.entries()
  ).reduce((sum, [subId, assigned]) => {
    const paid = subcontractorPaymentMap.get(subId) || 0;
    return sum + Math.max(assigned - paid, 0);
  }, 0);

  // Agent costs: max(assigned, paid) per assignment
  const agentAssignmentMap = new Map<string, number>();
  const agentPaymentMap = new Map<string, number>();

  bundle.assignedAgents.forEach((agent) => {
    agentAssignmentMap.set(agent.estimateAgentId, agent.assignedAmount || 0);
  });

  bundle.agentPayments.forEach((payment) => {
    const estAgentId = payment.estimate_agent_id;
    if (estAgentId) {
      agentPaymentMap.set(
        estAgentId,
        (agentPaymentMap.get(estAgentId) || 0) + (payment.amount || 0)
      );
    }
  });

  const agentCosts = Array.from(agentAssignmentMap.entries())
    .reduce((sum, [agentId, assigned]) => {
      const paid = agentPaymentMap.get(agentId) || 0;
      return sum + Math.max(assigned, paid);
    }, 0);

  const outstandingAgent = Array.from(agentAssignmentMap.entries()).reduce(
    (sum, [agentId, assigned]) => {
      const paid = agentPaymentMap.get(agentId) || 0;
      return sum + Math.max(assigned - paid, 0);
    },
    0
  );

  // Expense items (materials, labor, other)
  // Tax on an expense is a cost too; getProjectFinancialSnapshot includes it.
  const expenseItems = bundle.expenses.reduce(
    (sum, expense) => sum + (expense.amount || 0) + (expense.tax || 0),
    0
  );

  // Mileage reimbursements
  const mileageCosts = bundle.mileageTrips.reduce(
    (sum, trip) => sum + (trip.reimbursement || 0),
    0
  );

  const totalExpenses =
    subcontractorCosts + agentCosts + expenseItems + mileageCosts;

  // ========== PROFIT ==========
  const grossProfit = revisedTotal - (subcontractorCosts + agentCosts);
  const netProfit = revisedTotal - totalExpenses;
  const profitMargin = revisedTotal > 0 ? (netProfit / revisedTotal) * 100 : 0;

  // ========== INVOICING ==========
  const invoicesTotal = bundle.invoices.reduce(
    (sum, inv) => sum + (inv.total || 0),
    0
  );

  const amountPaid = bundle.invoices.reduce(
    (sum, inv) => sum + (inv.amount_paid || 0),
    0
  );

  const remainingBalance = invoicesTotal - amountPaid;

  // ========== PAYMENT STATUS ==========
  const paymentStatus = derivePaymentStatus(invoicesTotal, amountPaid);
  const isFullyPaid = amountPaid >= invoicesTotal && invoicesTotal > 0;
  // Overdue = an invoice past its due date (before today) that still has a balance.
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const isOverdue = bundle.invoices.some((inv) => {
    const due = parseLedgerDate(inv.due_date);
    const balance = (inv.total || 0) - (inv.amount_paid || 0);
    return due !== null && due < startOfToday && balance > 0.005;
  });

  // ========== COMPILE RESULTS ==========
  return {
    originalEstimateTotal,
    approvedChangeOrderTotal,
    changeOrderTax,
    revisedTotal,
    subcontractorCosts,
    agentCosts,
    expenseItems,
    mileageCosts,
    totalExpenses,
    grossProfit,
    netProfit,
    profitMargin,
    invoicesTotal,
    amountPaid,
    remainingBalance,
    outstandingSubcontractor,
    outstandingAgent,
    outstandingTotal: outstandingSubcontractor + outstandingAgent,
    paymentStatus,
    isFullyPaid,
    isOverdue,
  };
}

/**
 * Derive payment status from totals
 * SINGLE SOURCE OF TRUTH for payment status determination
 * Called by: derivePaymentStatus() callers throughout the app
 */
export function derivePaymentStatus(
  totalAmount: number,
  amountPaid: number
): "unpaid" | "partial" | "paid" | "overpaid" {
  if (amountPaid >= totalAmount && totalAmount > 0) {
    return "paid";
  }
  if (amountPaid > 0) {
    return "partial";
  }
  return "unpaid";
}

/**
 * Calculate company-wide financials for a time period
 * SINGLE SOURCE OF TRUTH for company financial calculations
 * Called by: Dashboard, statement, accounting page, reports
 */
export async function calculateCompanyFinancials(
  companyId: string,
  startDate: Date,
  endDate: Date
): Promise<CompanyFinancials> {
  const startDateStr = startDate.toISOString();
  // Exclusive upper bound (start of the day after endDate) — callers pass
  // endDate as local midnight of the last day (e.g. `new Date(year, month
  // + 1, 0)`), not that day's last instant, so an inclusive `.lte()` (or a
  // same-day comparison against a `date` column) could drop same-day rows
  // depending on server timezone. See the identical note on totalRevenue
  // below, which used to have this exact bug for invoice_payments.
  const endOfRangeExclusive = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + 1);
  const endOfRangeExclusiveStr = endOfRangeExclusive.toISOString();

  // Estimates in range — used ONLY for the completedProjects/convertedProjects
  // counts below. Money actually spent (subcontractors, agents, materials,
  // mileage) is NOT gated by this list or by estimate status anymore: a
  // dollar paid to a subcontractor on a project that's still "pending" or
  // "in progress" is a real, already-incurred cost, not a hypothetical one
  // that should wait for the project to reach "completed"/"converted"
  // before it counts. Previously this function only fetched estimates
  // with status IN ('completed','converted'), and every downstream
  // expense query was scoped to THOSE estimate ids only — so any spend
  // recorded via the Expense page's Subcontractor/Agent commission/Add
  // expense actions on a project at any other stage was silently excluded
  // from Dashboard, Dashboard v2, Tax Dashboard, and Analytics (all four
  // call this same function), even though the Expense page itself
  // (summarizeFinancials, a separate calculation) correctly counted it.
  const estimatesRes = await supabase
    .from("estimates")
    .select("id, status, created_at")
    .eq("company_id", companyId)
    .eq("is_deleted", false)
    .gte("created_at", startDateStr)
    .lt("created_at", endOfRangeExclusiveStr);

  const estimates = estimatesRes.data || [];
  const completedProjects = estimates.filter((e) => e.status === "completed").length;
  const convertedProjects = estimates.filter((e) => e.status === "converted").length;

  // Assignments — company-wide, no estimate-status or date gate at all.
  // "Assigned" is a standing commitment (what a subcontractor/agent is
  // contracted for), not a dated transaction, so it's always the current
  // total regardless of which period is being viewed.
  const [estSubsRes, estAgentsRes] = await Promise.all([
    supabase.from("estimate_subcontractors").select("id, amount").eq("company_id", companyId).is("deleted_at", null),
    supabase.from("estimate_agents").select("id, amount").eq("company_id", companyId).is("deleted_at", null),
  ]);

  const estSubs = estSubsRes.data || [];
  const estAgents = estAgentsRes.data || [];
  const estSubIds = estSubs.map((s) => s.id);
  const estAgentIds = estAgents.map((a) => a.id);

  const [
    subPaymentsRes,
    agentPaymentsRes,
    expensesRes,
    mileageRes,
    invoicesRes,
    invoicePaymentsRes,
  ] = await Promise.all([
    // Payments link via estimate_subcontractor_id, not estimate_id
    estSubIds.length > 0
      ? supabase
          .from("subcontractor_payments")
          .select("amount, payment_date, created_at, estimate_subcontractor_id")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .in("estimate_subcontractor_id", estSubIds)
      : Promise.resolve({ data: [] }),

    // Agent payments link via estimate_agent_id, not estimate_id
    estAgentIds.length > 0
      ? supabase
          .from("agent_payments")
          .select("amount, payment_date, estimate_agent_id")
          .eq("company_id", companyId)
          .is("deleted_at", null)
          .in("estimate_agent_id", estAgentIds)
      : Promise.resolve({ data: [] }),

    // Company-wide, not gated by which estimates are "in scope" — see the
    // note on the estimates query above.
    supabase
      .from("estimate_expenses")
      .select("amount, expense_date, created_at")
      .eq("company_id", companyId)
      .is("deleted_at", null),

    supabase
      .from("mileage_trips")
      .select("reimbursement, created_at")
      .eq("company_id", companyId)
      .is("deleted_at", null),

    // Fetch ALL invoices for date-range reporting
    supabase
      .from("invoices")
      .select("total, amount_paid, status")
      .eq("company_id", companyId)
      .eq("is_deleted", false)
      .gte("created_at", startDateStr)
      .lt("created_at", endOfRangeExclusiveStr),

    // Payments actually received within the date range, by their own
    // payment_date — NOT invoices.amount_paid (a cumulative, lifetime
    // figure) filtered by invoice creation date. Scoping by invoice
    // creation date used to mean a payment received this month against
    // an invoice created last month was silently excluded, and a
    // "closed" past month's reported revenue could keep changing on
    // later page loads as its invoices continued accruing payments.
    supabase
      .from("invoice_payments")
      .select("amount, payment_date, created_at")
      .eq("company_id", companyId)
      .is("deleted_at", null),
  ]);

  // Extract data
  const subPayments = subPaymentsRes.data || [];
  const agentPayments = agentPaymentsRes.data || [];
  const expenses = expensesRes.data || [];
  const mileage = mileageRes.data || [];
  const invoices = invoicesRes.data || [];
  const invoicePayments = invoicePaymentsRes.data || [];

  // A single, shared "did this happen within the requested period"
  // check — every dated cost/revenue item below uses it, keyed off its
  // own date column (falling back to created_at), not a proxy like the
  // parent estimate's creation date.
  const inRange = (dateStr: string | null | undefined) => {
    const d = parseLedgerDate(dateStr);
    return d !== null && d >= startDate && d < endOfRangeExclusive;
  };

  // REVENUE = payments whose own payment_date (falling back to
  // created_at for older rows recorded before that column existed)
  // falls within the requested period — a dated ledger, not a
  // point-in-time snapshot that drifts as invoices get paid later.
  const totalRevenue = invoicePayments.reduce(
    (sum, p: any) => (inRange(p.payment_date || p.created_at) ? sum + (p.amount || 0) : sum),
    0
  );

  // EXPENSES this period = actual cash spent within the period (dated by
  // each item's own date column), not "committed" assigned-vs-paid
  // floors — that model belongs at the project level (calculateProjectFinancials,
  // "what will this project ultimately cost regardless of timing"), not
  // here where a fixed calendar window is the whole point.
  const subcontractorPaid = subPayments.reduce(
    (sum: number, p: any) => (inRange(p.payment_date || p.created_at) ? sum + (p.amount || 0) : sum),
    0
  );
  const agentPaid = agentPayments.reduce(
    (sum: number, p: any) => (inRange(p.payment_date) ? sum + (p.amount || 0) : sum),
    0
  );
  const expenseItems = expenses.reduce(
    (sum: number, e: any) => (inRange(e.expense_date || e.created_at) ? sum + (e.amount || 0) : sum),
    0
  );
  const mileageCosts = mileage.reduce(
    (sum: number, m: any) => (inRange(m.created_at) ? sum + (m.reimbursement || 0) : sum),
    0
  );

  const totalExpenses = expenseItems + mileageCosts + subcontractorPaid + agentPaid;

  const netProfit = totalRevenue - totalExpenses;
  const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

  // Assigned/outstanding are lifetime balances (all-time assigned minus
  // all-time paid), independent of the requested period — matches
  // getCompanyPendingPayoutsDetailed's per-assignment model, just
  // aggregated, so this can't disagree with the Pending Payouts page.
  const subcontractorAssigned = estSubs.reduce((sum, s) => sum + (s.amount || 0), 0);
  const agentAssigned = estAgents.reduce((sum, a) => sum + (a.amount || 0), 0);

  // Floored per assignment, then summed. Matches calculateSubcontractorFinancials
  // and calculateAgentFinancials, so overpaying one assignment can't offset
  // an amount still owed on another.
  const subPaidByAssignment = new Map<string, number>();
  for (const p of subPayments as any[]) {
    if (!p.estimate_subcontractor_id) continue;
    subPaidByAssignment.set(p.estimate_subcontractor_id, (subPaidByAssignment.get(p.estimate_subcontractor_id) ?? 0) + (p.amount || 0));
  }
  const agentPaidByAssignment = new Map<string, number>();
  for (const p of agentPayments as any[]) {
    if (!p.estimate_agent_id) continue;
    agentPaidByAssignment.set(p.estimate_agent_id, (agentPaidByAssignment.get(p.estimate_agent_id) ?? 0) + (p.amount || 0));
  }
  const outstandingSubcontractor = estSubs.reduce(
    (sum, s) => sum + Math.max((s.amount || 0) - (subPaidByAssignment.get(s.id) ?? 0), 0),
    0
  );
  const outstandingAgent = estAgents.reduce(
    (sum, a) => sum + Math.max((a.amount || 0) - (agentPaidByAssignment.get(a.id) ?? 0), 0),
    0
  );

  const totalInvoiced = invoices.reduce((sum, i) => sum + (i.total || 0), 0);
  const totalPaid = invoices.reduce(
    (sum, i) => sum + (i.amount_paid || 0),
    0
  );
  const totalOutstanding = totalInvoiced - totalPaid;
  const pendingInvoices = invoices.filter(
    (i) => i.status === "pending" || i.status === "partial"
  ).length;

  return {
    totalRevenue,
    completedProjects,
    convertedProjects,
    subcontractorPaid,
    agentPaid,
    subcontractorAssigned,
    agentAssigned,
    expenseItems,
    mileageCosts,
    totalExpenses,
    netProfit,
    profitMargin,
    totalInvoiced,
    totalPaid,
    totalOutstanding,
    outstandingSubcontractor,
    outstandingAgent,
    outstandingTotal: outstandingSubcontractor + outstandingAgent,
    pendingInvoices,
  };
}

/**
 * Calculate financials for a specific agent
 * SINGLE SOURCE OF TRUTH for agent financial calculations
 * Called by: Agent reports, commission tracking, payables
 */
export async function calculateAgentFinancials(
  agentId: string,
  companyId: string
): Promise<AgentFinancials> {
  const [commissionsRes, reimbursementsRes, paymentsRes] = await Promise.all(
    [
      // Total commissions assigned, per assignment
      supabase
        .from("estimate_agents")
        .select("id, amount")
        .eq("agent_id", agentId)
        .eq("company_id", companyId)
        .is("deleted_at", null),

      // Reimbursements
      supabase
        .from("agent_payments")
        .select("amount")
        .eq("agent_id", agentId)
        .eq("company_id", companyId)
        .eq("payment_type", "reimbursement")
        .is("deleted_at", null),

      // Paid commissions, per assignment
      supabase
        .from("agent_payments")
        .select("estimate_agent_id, amount, payment_date")
        .eq("agent_id", agentId)
        .eq("company_id", companyId)
        .eq("payment_type", "commission")
        .is("deleted_at", null),
    ]
  );

  const commissions = commissionsRes.data || [];
  const reimbursements = reimbursementsRes.data || [];
  const payments = paymentsRes.data || [];

  const totalCommissions = commissions.reduce(
    (sum, c) => sum + (c.amount || 0),
    0
  );
  const totalReimbursements = reimbursements.reduce(
    (sum, r) => sum + (r.amount || 0),
    0
  );
  const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);

  // Floored per assignment, then summed — same reasoning as
  // calculateSubcontractorFinancials above: an overpaid commission on
  // one project can't offset an underpaid one on another.
  const paidByAssignment = new Map<string, number>();
  for (const p of payments) {
    if (!p.estimate_agent_id) continue;
    paidByAssignment.set(p.estimate_agent_id, (paidByAssignment.get(p.estimate_agent_id) ?? 0) + (p.amount || 0));
  }
  const outstandingPayable = commissions.reduce((sum, c: any) => {
    const paid = paidByAssignment.get(c.id) ?? 0;
    return sum + Math.max((c.amount || 0) - paid, 0);
  }, 0);

  // YTD earnings (current year)
  const currentYear = new Date().getFullYear();
  const ytdStart = `${currentYear}-01-01`;
  const ytdEarnings = payments
    .filter((p) => (p.payment_date ?? "") >= ytdStart)
    .reduce((sum, p) => sum + (p.amount || 0), 0);

  return {
    totalCommissions,
    totalReimbursements,
    totalPaid,
    outstandingPayable,
    ytdEarnings,
    projectCount: commissions.length,
  };
}

/**
 * Payments to a contractor in a calendar year that trigger a Form 1099.
 * VERIFY against current IRS guidance before relying on this: the threshold
 * has changed recently and is set per year.
 */
export function form1099Threshold(year: number): number {
  return year >= 2026 ? 2000 : 600;
}

/**
 * Calculate financials for a specific subcontractor
 * SINGLE SOURCE OF TRUTH for subcontractor financial calculations
 * Called by: Subcontractor reports, 1099 tracking, payables
 */
export async function calculateSubcontractorFinancials(
  subcontractorId: string,
  companyId: string
): Promise<SubcontractorFinancials> {
  // subcontractor_payments has no subcontractor_id column — only
  // estimate_subcontractor_id — so payments must be looked up via this
  // subcontractor's assignments, the same join getSubcontractorDetail()
  // (lib/queries/subcontractors.ts, the page actually live today) uses.
  const assignmentsRes = await supabase
    .from("estimate_subcontractors")
    .select("id, amount")
    .eq("subcontractor_id", subcontractorId)
    .eq("company_id", companyId)
    .is("deleted_at", null);

  const assignments = assignmentsRes.data || [];
  const assignmentIds = assignments.map((a) => a.id);

  const paymentsRes =
    assignmentIds.length > 0
      ? await supabase
          .from("subcontractor_payments")
          .select("estimate_subcontractor_id, amount, payment_date, created_at")
          .in("estimate_subcontractor_id", assignmentIds)
          .is("deleted_at", null)
      : { data: [] as { estimate_subcontractor_id: string | null; amount: number; payment_date: string | null; created_at: string | null }[] };

  const payments = paymentsRes.data || [];

  const taxInfoRes = await supabase
    .from("subcontractor_tax_info")
    .select("w9_received")
    .eq("subcontractor_id", subcontractorId)
    .eq("company_id", companyId)
    .maybeSingle();
  const w9Received = taxInfoRes.data?.w9_received === true;
  const paidByAssignment = new Map<string, number>();
  for (const p of payments) {
    if (!p.estimate_subcontractor_id) continue;
    paidByAssignment.set(
      p.estimate_subcontractor_id,
      (paidByAssignment.get(p.estimate_subcontractor_id) ?? 0) + (p.amount || 0)
    );
  }

  const totalPaid = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const totalAssigned = assignments.reduce((sum, a) => sum + (a.amount || 0), 0);
  // Floored per assignment, then summed — an overpayment on one project
  // can't offset an underpayment on another, matching
  // getSubcontractorDetail()'s totals exactly.
  const outstandingPayable = assignments.reduce((sum, a) => {
    const paid = paidByAssignment.get(a.id) ?? 0;
    return sum + Math.max((a.amount || 0) - paid, 0);
  }, 0);

  // 1099 reporting is per calendar year, so only this year's payments count.
  const taxYear = new Date().getFullYear();
  const paidThisYear = payments.reduce((sum: number, p: any) => {
    const d = parseLedgerDate(p.payment_date || p.created_at);
    return d !== null && d.getFullYear() === taxYear ? sum + (p.amount || 0) : sum;
  }, 0);

  return {
    totalPaid,
    outstandingPayable,
    projectCount: assignments.length,
    w9Status: w9Received ? "received" : "pending",
    needs1099: paidThisYear >= form1099Threshold(taxYear),
  };
}

/**
 * Calculate financials for a specific client
 * SINGLE SOURCE OF TRUTH for client financial calculations
 * Called by: Client reports, receivables tracking
 */
export async function calculateClientFinancials(
  clientId: string,
  companyId: string
): Promise<ClientFinancials> {
  const [estimatesRes, invoicesRes] = await Promise.all([
    supabase
      .from("estimates")
      .select("total")
      .eq("client_id", clientId)
      .eq("company_id", companyId)
      .eq("is_deleted", false),

    supabase
      .from("invoices")
      .select("total, amount_paid")
      .eq("client_id", clientId)
      .eq("company_id", companyId)
      .eq("is_deleted", false),
  ]);

  const estimates = estimatesRes.data || [];
  const invoices = invoicesRes.data || [];

  const totalEstimated = estimates.reduce((sum, e) => sum + (e.total || 0), 0);
  const totalInvoiced = invoices.reduce((sum, i) => sum + (i.total || 0), 0);
  const totalPaid = invoices.reduce(
    (sum, i) => sum + (i.amount_paid || 0),
    0
  );
  const outstandingReceivable = totalInvoiced - totalPaid;

  return {
    totalEstimated,
    totalInvoiced,
    totalPaid,
    outstandingReceivable,
    projectCount: estimates.length,
    avgProjectValue:
      estimates.length > 0 ? totalEstimated / estimates.length : 0,
  };
}
