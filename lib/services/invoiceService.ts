/**
 * Layer 2 — owns `invoices` + `invoice_items`. A project can have
 * several invoices (deposit, progress billing, final) once project_id
 * (not estimate_id) is the real parent — this service's whole job is
 * making that N-per-project shape normal instead of the old 0..1
 * assumption everywhere. Payment recording itself belongs to
 * PaymentService, not here — this service only owns what's BILLED,
 * not what's been RECEIVED.
 */
import type { UUID, AuditedEntity, QueryScope, ValidationResult, CloseOutReason } from "./types";

/**
 * The full invoice lifecycle. Split deliberately into two kinds of
 * state, because conflating them is what produced the live data
 * corruption this module was built to fix (audited 2026-07-24: five of
 * eight production invoices had `status='paid'` while
 * `payment_status='pending'`, and every single one said "paid"
 * regardless of having zero payments — a stored status nobody
 * recomputed).
 *
 * LIFECYCLE statuses are explicit, human-driven decisions and ARE
 * stored: draft -> sent -> viewed, plus the terminal cancelled/void.
 *
 * PAYMENT-DERIVED statuses are never stored: `partially_paid`, `paid`,
 * and `overdue` are computed from active payments + total + due date
 * every time they're read (see deriveInvoiceStatus in
 * financialCalculations.ts). An invoice cannot "be" paid in the
 * database and un-paid in its payment rows, because there is no
 * database field that can disagree.
 */
export type InvoiceLifecycleStatus = "draft" | "sent" | "viewed" | "cancelled" | "void";

export type InvoiceStatus = InvoiceLifecycleStatus | "partially_paid" | "paid" | "overdue";

export interface InvoiceLineItem {
  id: UUID;
  /** invoice_items.category has always existed in the DB but was never
   * modeled here — the PDF's Category column always rendered "-" as a
   * result. Null/undefined for legacy rows and for lines that never
   * had a meaningful category (e.g. a Change Order carry-over line). */
  category?: "material" | "labor" | "travel" | "other" | null;
  name: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface Invoice extends AuditedEntity {
  projectId: UUID;
  estimateId: UUID | null; // which estimate this invoice was generated from, if any
  clientId: UUID | null;
  invoiceNumber: string;
  /** The STORED half — the only status a human sets directly, and the
   * only one persisted. Changed exclusively via changeStatus(), which
   * runs ValidationService.validateInvoiceStatusTransition first. */
  lifecycleStatus: InvoiceLifecycleStatus;
  /** DERIVED — never stored, never settable. Computed on every read by
   * financialCalculations.deriveInvoiceStatus from lifecycleStatus +
   * active payments + total + due date. This is what every UI shows.
   * See InvoiceStatus's doc comment for the live data corruption
   * (status='paid' vs payment_status='pending' on 5 of 8 production
   * invoices) that made deriving this mandatory. */
  status: InvoiceStatus;
  /** DERIVED — never set directly. Sum of active line items
   * (calculateSubtotal), or — when generated from an estimate — the
   * estimate's own taxedBase (calculateDocumentTotal's output), never
   * a value a caller supplies. There is no generic update() on this
   * interface that accepts subtotal/tax/total as input; the only
   * writers are createFromEstimate/createStandalone (initial value)
   * and updateLineItems (full recompute) — see this file's header. */
  subtotal: number;
  tax: number;
  /** DERIVED — never set directly. Always
   * calculateInvoiceTotal(subtotal, tax) = subtotal + tax (an invoice
   * has no markup/discount/tax-RATE concept, unlike an estimate, so
   * this is its own formula, not calculateDocumentTotal).
   *
   * An APPROVED change order DOES contribute to this field, as an
   * ordinary line item added by changeOrderInvoiceSync — the customer
   * has to be billed for extra work they approved, and previously they
   * were not. (This reverses the earlier rule, which kept change
   * orders out of every invoice total; that left the customer billed
   * for the original scope while internal reports counted the larger
   * one.) FinancialEngine.getProjectFinancials compensates on the
   * revenue side: it adds only change orders NOT yet billed on an
   * invoice, so the same money is never counted twice. See that file's
   * header and changeOrderInvoiceSync.ts. */
  total: number;
  issueDate: string | null;
  dueDate: string | null;
  isLocked: boolean; // locked once signed — no further line-item edits
  /** Opaque per-invoice capability token backing the public customer
   * page. Safe to expose to STAFF (they need it to build the share
   * link); never returned by the public RPC itself, which would let a
   * holder of one link mint others. Null on invoices predating the
   * token backfill. */
  customerToken: string | null;
  /** Which brand/business profile this invoice presents as — copied
   * from the source estimate at creation time (see
   * InvoiceService.createFromEstimate), the same way company_id
   * already is. Null = the company's own default identity, exactly
   * today's behavior. */
  profileId: UUID | null;
  /** Set once the invoice is closed out (hidden from the working lists).
   * Never a delete or a void: it still counts in every report. Optional
   * so older fixtures need no change; absent and null both mean open. */
  closedOutAt?: string | null;
  closedOutReason?: CloseOutReason | null;
}

/** Which invoices the list shows. "active" is everything still needing work
 * (drafts and unpaid); "open" is unpaid only. Being closed out hides an
 * invoice from none of them. */
export type InvoiceListTab = "active" | "open" | "draft" | "paid" | "all" | "cancelled" | "void";
export type InvoiceListSort = "createdAt" | "dueDate" | "total";

export interface InvoiceListQuery {
  tab: InvoiceListTab;
  /** Matches invoice number, project name, client name or estimate title,
   * case-insensitively. Blank means no search. */
  search: string;
  sort: InvoiceListSort;
  /** 1-based. */
  page: number;
  pageSize: number;
  /** Business date (YYYY-MM-DD) the statuses are derived against. */
  today: string;
}

/** One row of the invoices list: the invoice, its derived status and
 * balance, and the names the row shows and searches by. A name is null
 * when the project, client or estimate is missing or soft-deleted. */
export interface InvoiceListRow {
  id: UUID;
  companyId: UUID;
  projectId: UUID | null;
  estimateId: UUID | null;
  clientId: UUID | null;
  invoiceNumber: string;
  issueDate: string | null;
  dueDate: string | null;
  createdAt: string;
  total: number;
  lifecycleStatus: InvoiceLifecycleStatus;
  status: InvoiceStatus;
  amountPaid: number;
  /** Total less payments. Negative when overpaid. */
  remainingBalance: number;
  projectName: string | null;
  clientName: string | null;
  estimateTitle: string | null;
  closedOutAt: string | null;
}

export interface InvoiceListPage {
  rows: InvoiceListRow[];
  /** Rows matching the tab and search across every page. Zero when the
   * requested page is past the end, since no row came back to count. */
  total: number;
}

/** Company-wide figures for the list. Ignores the tab and the search. */
export interface InvoiceListSummary {
  counts: Record<InvoiceListTab, number>;
  /** Billed, still open, with a balance to collect. Amount is remaining balances. */
  outstanding: { amount: number; count: number };
  /** Amount is remaining balances. */
  overdue: { amount: number; count: number };
  /** Amount is invoice totals. */
  drafts: { amount: number; count: number };
  /** Amount is invoice totals. */
  paidInFull: { amount: number; count: number };
}

export interface InvoiceService {
  /** `hasTotalDrift` flags an ISSUED invoice whose stored total no
   * longer matches its own line items — almost always a legacy row
   * whose billed amount included work (e.g. approved change orders)
   * that was never written as a line item. It is reported, never
   * auto-corrected: rewriting an issued invoice's total would falsify
   * what the customer was actually billed and agreed to. The remedy is
   * to void and reissue. Drafts self-heal instead, so this is always
   * false for them. */
  getById(invoiceId: UUID): Promise<(Invoice & { lineItems: InvoiceLineItem[]; hasTotalDrift?: boolean }) | null>;

  /** Active line items for many invoices in one round trip. Read-only:
   * unlike getById it never self-heals a draft's total, so it is safe on
   * every Dashboard load. Invoices with no lines map to []. */
  listLineItemsForInvoices(invoiceIds: UUID[]): Promise<Map<UUID, InvoiceLineItem[]>>;
  listForProject(projectId: UUID): Promise<Invoice[]>;
  /** Live invoices of several projects in one read, newest first. Empty
   * input returns [] without a query. */
  listForProjects(projectIds: UUID[]): Promise<Invoice[]>;

  /** Company-wide, date-ranged — the read path
   * FinancialEngine.getCompanyFinancials needs for totalInvoiced and
   * for the same billed-vs-collected comparison it does per-project,
   * just scoped to every project in the company for a period instead
   * of one project's whole history. */
  listForCompany(scope: QueryScope): Promise<Invoice[]>;

  /** One page of the invoices list, filtered, sorted and paged by the
   * database (see the list_invoices_page migration). Derived status and
   * balances come from the same formulas as getById and listForCompany. */
  listPage(scope: QueryScope, query: InvoiceListQuery): Promise<InvoiceListPage>;

  /** Company-wide counts and totals for the list. Ignores tab and search. */
  listSummary(companyId: UUID, today: string): Promise<InvoiceListSummary>;

  /** Generates a new invoice from an estimate's current line items
   * (+ any approved change orders) — the one implementation of the
   * estimate -> invoice conversion, replacing whatever ad hoc "convert
   * to invoice" logic existed per page in contractor-pwa. Always
   * appends "invoice_issued" to the ledger for the invoice's total —
   * revenue is booked here, at creation (accrual), not later when a
   * payment arrives against it (that's "customer_payment", a
   * completely separate ledger row — see PaymentService). */
  createFromEstimate(estimateId: UUID, input: { issueDate: string; dueDate: string }): Promise<Invoice>;

  /** A SUPPLEMENTAL invoice for an estimate whose first invoice already
   * has payments (owner decision Dec 17 2026, R8): a price change or a
   * change order approved after the customer paid is billed here,
   * linked to the estimate, and the paid invoice is left untouched.
   * Carries its own tax. A draft, issued today, due in 30 days. */
  createSupplementalForEstimate(estimateId: UUID, input: {
    lineItems: Omit<InvoiceLineItem, "id" | "total">[];
    tax: number;
    issueDate: string;
    dueDate: string;
  }): Promise<Invoice>;

  /** A standalone invoice not generated from a specific estimate
   * (progress billing against approved change-order work, e.g.) —
   * still requires a projectId, never estimateId-only. Also appends
   * "invoice_issued" to the ledger, same as createFromEstimate. */
  createStandalone(input: {
    companyId: UUID;
    projectId: UUID;
    clientId: UUID | null;
    lineItems: Omit<InvoiceLineItem, "id" | "total">[];
    issueDate: string;
    dueDate: string;
  }): Promise<Invoice>;

  /** Edit — only legal while `isLocked` is false (i.e. before a
   * customer signature exists). ValidationService rejects the call
   * once locked rather than this method silently no-op'ing; a locked
   * invoice must be corrected via a new invoice or a credit, not a
   * silent rewrite of a document a customer already signed. Recomputes
   * subtotal/tax/total from the new line items — same "one formula"
   * discipline as EstimateService.recalculateTotal. */
  updateLineItems(invoiceId: UUID, lineItems: Omit<InvoiceLineItem, "id" | "total">[]): Promise<ValidationResult & { invoice?: Invoice }>;

  /** Change-order sync only. Same as updateLineItems for a draft. For a sent
   * (locked) invoice it is allowed only while no payment has been recorded;
   * once paid, the invoice is fixed and the change order goes on a new invoice. */
  appendChangeOrderLines(invoiceId: UUID, lineItems: Omit<InvoiceLineItem, "id" | "total">[]): Promise<ValidationResult & { invoice?: Invoice }>;

  /** Signed-estimate edit sync only (estimateInvoiceSync). Replaces the
   * invoice's lines and flat tax with the estimate's current ones. Allowed on
   * a draft or sent invoice while no payment is recorded; refused with code
   * "has-payments" once money came in, and "closed" when void/cancelled. */
  replaceEstimateLines(
    invoiceId: UUID,
    lineItems: Array<Omit<InvoiceLineItem, "id" | "total"> & { allowNegativeUnitPrice?: boolean }>,
    tax: number
  ): Promise<ValidationResult & { invoice?: Invoice }>;

  lock(invoiceId: UUID): Promise<Invoice>;

  recordSignature(invoiceId: UUID, signature: { type: "draw" | "type"; value: string; date: string }): Promise<Invoice>;

  /** The ONE way an invoice's stored lifecycle status changes. Runs
   * ValidationService.validateInvoiceStatusTransition first, so an
   * illegal move (e.g. void -> sent) is rejected rather than silently
   * written. Issuing (sent/viewed) also locks financials. Note there
   * is deliberately no way to "set paid" — that is derived from
   * payments (see Invoice.status). */
  changeStatus(invoiceId: UUID, toStatus: InvoiceLifecycleStatus): Promise<ValidationResult & { invoice?: Invoice }>;

  /** Derives status purely from amountPaid vs total via PaymentService
   * — never reads/writes a free-text status column directly, avoiding
   * the "status vs payment_status vs computed" three-way disagreement
   * documented on invoices in contractor-pwa. */
  refreshStatus(invoiceId: UUID): Promise<Invoice>;

  /** See EstimateService.softDelete's doc comment — same required-reason
   * enforcement via ValidationService.validateDeleteReason. */
  softDelete(invoiceId: UUID, reason: string): Promise<void>;

  /** Was missing entirely — every other soft-deletable entity already
   * has a matching restore(); invoice never got one. Same contract as
   * ProjectService.restore: clears deleted_at/deleted_by/delete_reason,
   * nothing else. */
  restore(invoiceId: UUID): Promise<void>;

  /** Hides the invoice from the working lists (sets closed_out_at). Only
   * for an invoice that needs nothing more: paid in full, cancelled or
   * void. An invoice still owed money, or a draft, is refused. Never
   * touches totals, payments or the ledger. No-op when already closed. */
  closeOut(invoiceId: UUID, reason: CloseOutReason): Promise<Invoice>;

  /** Clears closed_out_at/closed_out_reason. No-op when open. */
  reopen(invoiceId: UUID): Promise<Invoice>;
}

/** Statuses an invoice may be closed out from. */
export const CLOSABLE_INVOICE_STATUSES: readonly InvoiceStatus[] = ["paid", "cancelled", "void"];
