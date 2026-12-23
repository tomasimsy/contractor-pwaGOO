/**
 * Layer 2 — owns `estimates` + `estimate_items`. Scoped down to what
 * the original brief asked for: "customer proposal / contract offer,"
 * nothing else. Deliberately has NO method that returns profit,
 * outstanding balance, or cost data — that discipline is what stops
 * this table from sliding back into the overloaded role it played in
 * contractor-pwa (simultaneously sales doc + cost ledger parent +
 * payables parent). A project can have more than one estimate
 * (original + a revised-scope redo); this service treats that as the
 * normal case, not an edge case.
 *
 * Change orders moved out to ChangeOrderService (changeOrderService.ts)
 * during the service-layer completion pass — see that file's header
 * for why. This service now owns only the proposal document itself.
 */
import type { UUID, AuditedEntity, EstimateStatus, ProjectStatus, ValidationResult, QueryScope, CloseOutReason } from "./types";
import type { EstimateTermsTemplateKey } from "../estimateTerms";

export type EstimateLineItemUnit = "EA" | "SF" | "SQFT" | "SQ" | "LF" | "FT" | "HR" | "DAY" | "LS";

export interface EstimateLineItem {
  id: UUID;
  category: "material" | "labor" | "travel" | "other";
  name: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  /** Optional unit of measure (EA, SF, SQFT, SQ, LF, FT, HR, DAY, LS). Undefined/null for legacy rows. */
  unit?: EstimateLineItemUnit | null;
  total: number;
  taxable: boolean;
  /** Optional project/section grouping — items sharing the same
   * groupName render together with an automatically-computed project
   * total (sum of that group's items, via calculateSubtotal — never a
   * separately stored/editable number). Null/undefined = ungrouped,
   * rendered flat exactly as every estimate did before this field
   * existed; every pre-existing estimate_items row has no value here
   * and needs none for correct rendering. */
  groupName?: string | null;
}

/** The signed version of an estimate, as the database captured it. */
export interface SignedEstimateSnapshot {
  captured: "at_signing" | "backfilled";
  signedAt: string;
  title: string | null;
  total: number;
  itemCount: number;
}

/** An estimate as a list row shows it: no line items, no signature image. */
export interface EstimateSummary {
  id: UUID;
  projectId: UUID;
  clientId: UUID | null;
  estimateNumber: string | null;
  title: string | null;
  status: EstimateStatus;
  total: number;
  estimateType: "standard" | "roofing";
  createdAt: string;
  updatedAt: string;
  projectName: string;
  clientName: string;
}

/** Filters, sort and paging for listSummaries. Every filter is optional. */
export interface EstimateSummaryQuery {
  estimateType?: "standard" | "roofing";
  /** Matches any of these statuses. Empty or missing means all statuses. */
  statuses?: EstimateStatus[];
  /** Matches estimate #, title, project name or client name. */
  search?: string;
  estimateNumber?: string;
  title?: string;
  projectName?: string;
  clientName?: string;
  sortKey?: "createdAt" | "updatedAt" | "total" | "estimateNumber" | "title" | "status";
  sortDir?: "asc" | "desc";
  /** 1-based. */
  page?: number;
  pageSize?: number;
}

export interface EstimateSummaryPage {
  rows: EstimateSummary[];
  /** Rows matching the filters, across all pages. */
  total: number;
}

/** Statuses an estimate may be closed out from: anything not yet turned
 * into an invoice. */
export const CLOSABLE_ESTIMATE_STATUSES: readonly EstimateStatus[] = ["draft", "sent", "viewed", "approved", "rejected"];

/** Statuses still waiting on something: us to send it, or the customer to sign. */
export const UNANSWERED_ESTIMATE_STATUSES: readonly EstimateStatus[] = ["draft", "sent", "viewed"];

/** What an estimate's own status does not say. */
export interface EstimateFacts {
  /** At least one email about it went to the customer. */
  emailed: boolean;
  /** It has a live invoice (not deleted, void or cancelled), signed or not. */
  invoiced: boolean;
}

/** An unanswered estimate with no invoice that nobody has changed or emailed
 * for this long is quiet: the Estimates list moves it to Inactive. Nothing is
 * written, so any edit, send or Reopen (each updates updated_at) brings it back. */
export const QUIET_AFTER_DAYS = 30;
export function quietCutoff(now: Date = new Date()): string {
  return new Date(now.getTime() - QUIET_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
export function isQuietEstimate(
  e: { status: EstimateStatus; updatedAt: string } & Pick<EstimateFacts, "invoiced">,
  now: Date = new Date()
): boolean {
  return !e.invoiced && UNANSWERED_ESTIMATE_STATUSES.includes(e.status) && new Date(e.updatedAt) < new Date(quietCutoff(now));
}

/** The groups the Estimates list can show. See listPage's doc comment. */
export type EstimateListLifecycle =
  | "active" | "draft" | "sent" | "signed" | "invoiced" | "rejected" | "completed" | "archived" | "inactive" | "all";

export interface Estimate extends AuditedEntity {
  projectId: UUID;
  clientId: UUID | null;
  /** The property (job site) this estimate is for. Null/absent: use the
   * project's property (estimateJobPropertyId). A project can be done at
   * several of a client's properties, so this is per estimate. */
  propertyId?: UUID | null;
  estimateNumber: string | null;
  title: string | null;
  /** Free-text project overview shown on the estimate (and its PDF) —
   * the real, live `estimates.description` column (distinct from
   * `title`, which is a short document label). Previously never
   * mapped anywhere in this service, so existing description text on
   * live rows was invisible in the app despite being read and
   * rendered by the PDF route (app/api/estimates/[id]/pdf) all along. */
  description: string | null;
  status: EstimateStatus;
  /** DERIVED — never set directly. Always the sum of this estimate's
   * currently-active (non-soft-deleted) line items, computed by
   * financialCalculations.calculateSubtotal. The only writer is
   * lib/services/supabase/estimateService.ts's private
   * writeRecalculatedTotals (see that file's header for the full
   * "why this is derived" audit); every caller reaches it through
   * recalculateTotal(), never a bare field assignment. */
  subtotal: number;
  markup: number;
  discount: number;
  taxRate: number;
  /** DERIVED — never set directly. Always
   * calculateDocumentTotal(subtotal, markup, discount, taxRate).total,
   * recomputed from scratch on every write, never incremented/
   * decremented. A PROPOSAL figure only — FinancialEngine must never
   * read this as project revenue; see its own doc comment on why
   * revenue is computed from invoices/change orders instead. Approved
   * change orders NEVER contribute to this field — their effect is
   * always the separate, NEVER-PERSISTED "revised total"
   * (financialCalculations.calculateRevisedEstimateTotal = this total
   * + sum of currently-approved change orders), computed fresh by
   * every page that shows it, every time. There is no `revisedTotal`
   * column and there must never be one — persisting it would
   * reintroduce the exact "change order amount cached onto the
   * estimate" anti-pattern this rebuild removed (see
   * changeOrderService.ts's header). */
  total: number;
  // Requested deposit — a PROPOSAL TERM ("we require 30% down"), not a
  // payment-tracking field. Deliberately has no depositPaid/depositPaidAt
  // sibling: contractor-pwa duplicated that boolean across estimates AND
  // invoices and they drifted. Actually collecting a deposit means
  // generating a real invoice for this amount (InvoiceService) and
  // recording a real payment against it (PaymentService) — see
  // useEstimateForm's requestDeposit, which is workflow orchestration,
  // not a field this service tracks as "paid."
  depositAmount: number;
  signature: {
    type: "draw" | "type";
    value: string;
    date: string;
    /** A changed total waiting for the customer's one-tap approval (totalApproval.ts). */
    pendingTotal?: { total: number; requestedAt: string } | null;
    /** Every changed total the customer approved after signing, oldest first. */
    approvedTotals?: { total: number; at: string }[];
  } | null;
  /** What the customer signed, written by the database when the signature
   * is recorded (estimates.signed_snapshot). Staff may edit a signed
   * estimate afterwards; this keeps the signed version on record. Null
   * when unsigned, or before the 20261214090000 migration runs. */
  signedSnapshot?: SignedEstimateSnapshot | null;
  /** Opaque per-estimate capability token backing the customer portal.
   * Safe to expose to STAFF (they need it to build the share link);
   * never returned by the portal RPC itself. Null before the token
   * backfill migration. */
  customerToken: string | null;
  /** Estimate classification: 'standard' (line-item based) or
   * 'roofing' (area-based with photos). Defaults to 'standard'. */
  estimateType?: "standard" | "roofing";
  /** Which Terms & Conditions template this estimate was created with
   * (lib/estimateTerms.ts is the single source of truth for the actual
   * text). Frozen at creation, editable afterward like any other
   * document field — never recomputed, never inferred from
   * `estimateType`. Defaults to "custom". */
  termsTemplate: EstimateTermsTemplateKey;
  /** Which customer-facing brand/business profile this estimate
   * presents as (PDF/email/portal) — see CompanyProfileService and
   * lib/company.ts's getCompanySettingsByCompanyId. Null = the
   * company's own default identity, exactly today's behavior; not a
   * "needs backfilling" state. */
  profileId: UUID | null;
  /** Set once the estimate is closed out (hidden from the working
   * lists, never deleted). Optional so older fixtures need no change;
   * absent and null both mean open. */
  closedOutAt?: string | null;
  closedOutReason?: CloseOutReason | null;
  /** Set when the office confirms the JOB is done (normally after the
   * field taps Done). Job pay and field agent amounts are earned from
   * this moment (isJobComplete). Per estimate, never per project: one
   * job's completion must not touch another (owner decision Dec 17).
   * Optional so older fixtures need no change; absent and null both
   * mean not complete. */
  jobCompletedAt?: string | null;
  jobCompletedBy?: UUID | null;
}

/**
 * ONE normalized scope line, whatever kind of estimate produced it.
 *
 * A standard estimate's scope lives in `estimate_items`. A ROOFING
 * estimate's lives in `estimate_areas` (+ `estimate_area_line_items`)
 * and carries fields a line item has no business holding — defect,
 * location, corrective action, measurements, before/after photos. The
 * two therefore stay in separate tables, deliberately: merging them
 * would either bloat `estimate_items` with roofing columns or mirror
 * the same dollar in two places.
 *
 * What every CONSUMER actually needs, though, is the same short list:
 * what was quoted, and for how much. `getScopeLines` is that list.
 * It exists so no caller outside EstimateService has to know which
 * tables back which estimate type — the branch that InvoiceService,
 * the customer portal, and EstimateDetail each independently got wrong.
 */
export interface ScopeLine {
  /** Stable id of the underlying row. For an area's repair cost this
   * is the AREA's id — that figure is a property of the area itself,
   * not of a separate record. */
  id: UUID;
  category: "material" | "labor" | "travel" | "other";
  name: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  unit?: EstimateLineItemUnit | null;
  /** Always quantity × unitPrice via calculateLineItemTotal, or the
   * persisted figure for an area repair cost. Never recomputed by a
   * caller. */
  total: number;
  /** Which underlying record this came from. Presentational only —
   * financially every source is just scope, summed once. */
  source: "estimate_item" | "area_line_item" | "area_repair_cost";
  /** Roofing only: which roof area this line belongs to, for grouping
   * in the PDF. Null for standard estimates. */
  areaId?: UUID | null;
  areaName?: string | null;
  /** Standard estimates only — the item's project grouping, if any
   * (see EstimateLineItem.groupName). Always null for roofing lines,
   * which already group by areaName instead. */
  groupName?: string | null;
}

/** A standard estimate's scope is its line items. For callers that already
 * loaded the items and don't need getScopeLines to read them again. */
export function lineItemsToScopeLines(items: EstimateLineItem[]): ScopeLine[] {
  return items.map((li) => ({
    id: li.id,
    category: li.category,
    name: li.name,
    description: li.description,
    quantity: li.quantity,
    unitPrice: li.unitPrice,
    unit: li.unit ?? null,
    total: li.total,
    source: "estimate_item" as const,
    areaId: null,
    areaName: null,
    groupName: li.groupName ?? null,
  }));
}

export interface EstimateService {
  /** `includeDeleted` (default false) — same contract as
   * ProjectService/ClientService.getById: pass `true` when this
   * estimate is looked up purely as context for a different,
   * still-active financial record (e.g. a change order or invoice's
   * own detail page showing which estimate it came from). Financial
   * history is permanent. */
  getById(estimateId: UUID, includeDeleted?: boolean): Promise<(Estimate & { lineItems: EstimateLineItem[] }) | null>;

  /** Active `estimate_items` for many estimates in one round trip. Read-only:
   * unlike getById it never self-heals a draft's total. Use it wherever only
   * the line items are needed (e.g. the budget comparison). Estimates with no
   * lines map to []. */
  listLineItemsForEstimates(estimateIds: UUID[]): Promise<Map<UUID, EstimateLineItem[]>>;
  /** `includeDeleted` (default false): callers that resolve a FINANCIAL
   * relationship (e.g. ExpenseService.listForProject finding which
   * estimates an expense's estimate_id might reference) must pass
   * `true` — a soft-deleted estimate is still a valid parent for money
   * already spent against it. Financial history is permanent and must
   * never be dropped just because the estimate record itself was
   * later deleted. UI callers (estimate lists, project detail pages)
   * should leave this false, unchanged from today's behavior. */
  listForProject(projectId: UUID, includeDeleted?: boolean): Promise<Estimate[]>;
  /** Live estimates of several projects in one read, newest first. Empty
   * input returns [] without a query. For list pages that show each row's
   * estimate count. */
  listForProjects(projectIds: UUID[], includeDeleted?: boolean): Promise<Estimate[]>;
  /** The live estimates with these ids, in one read. Ids that are missing
   * or deleted are left out. */
  listByIds(estimateIds: UUID[]): Promise<Estimate[]>;

  /** Company-wide estimate list, for the Estimate List page (search
   * across every project, not just one) — same QueryScope contract as
   * ClientService.list/ProjectService.list. */
  list(scope: QueryScope): Promise<Estimate[]>;

  /** Id and title of every live estimate, for lookups that need only the
   * title (an invoice list's search box). Leaves out line items and the
   * signature image, which `list` carries on every row. */
  listTitles(scope: QueryScope): Promise<Array<{ id: UUID; title: string | null }>>;

  /** One page of company-wide list rows, filtered, sorted and paged on the
   * server. Only the columns those rows show, plus the project and client
   * names, in one request. Leaves out the signature image and other large
   * fields that `list` returns. */
  listSummaries(scope: QueryScope, query?: EstimateSummaryQuery): Promise<EstimateSummaryPage>;
  /** estimates.property_id for each id that has one. Empty when none do,
   * or when the column is not there yet (lists then fall back to the
   * project's property, as before). */
  propertyIdsFor(estimateIds: UUID[]): Promise<Map<UUID, UUID>>;

  /** Number of estimates in each status, for the list's status tabs. Counts
   * only the estimate type given (or all types), not the list's search. */
  countsByStatus(scope: QueryScope, estimateType?: "standard" | "roofing"): Promise<Record<EstimateStatus, number>>;

  create(input: {
    companyId: UUID;
    projectId: UUID;
    clientId: UUID | null;
    /** Only when it differs from the project's property; see Estimate.propertyId. */
    propertyId?: UUID | null;
    title?: string;
    description?: string;
    lineItems: Omit<EstimateLineItem, "id" | "total">[];
    markup: number;
    discount: number;
    taxRate: number;
    depositAmount?: number;
    estimateType?: "standard" | "roofing";
    /** Defaults to "custom" (lib/estimateTerms.ts's
     * DEFAULT_ESTIMATE_TERMS_TEMPLATE) when omitted. */
    termsTemplate?: EstimateTermsTemplateKey;
    /** Which brand profile this estimate presents as. Omitted/null =
     * the company's own default identity (today's behavior). */
    profileId?: UUID | null;
  }): Promise<Estimate>;

  updateLineItems(estimateId: UUID, lineItems: Omit<EstimateLineItem, "id" | "total">[]): Promise<Estimate>;

  /** The document-level fields Create/Edit both need beyond line
   * items — title, terms (markup/discount/taxRate/depositAmount), and
   * which project/client it's attached to. Changing markup/discount/
   * taxRate recalculates the total the same way updateLineItems does
   * (both funnel through recalculateTotal internally) — never a bare
   * column write that leaves `total` stale. */
  update(estimateId: UUID, changes: Partial<{ title: string | null; description: string | null; projectId: UUID; clientId: UUID | null; propertyId: UUID | null; markup: number; discount: number; taxRate: number; depositAmount: number; estimateType: "standard" | "roofing"; termsTemplate: EstimateTermsTemplateKey; profileId: UUID | null }>): Promise<Estimate>;

  /** Recomputes subtotal/total from current line items + markup/
   * discount/tax — the ONE implementation of that formula (replaces
   * contractor-pwa's calculateTotal/calculateRevisedTotal in
   * lib/utils/calculations.ts, moved here since it's an estimate
   * concern, not a floating utility). */
  recalculateTotal(estimateId: UUID): Promise<Estimate>;

  /**
   * THE scope of this estimate, normalized — the single answer to
   * "what was quoted, and for how much", regardless of estimate type.
   *
   * This is the ONLY supported way to read an estimate's scope outside
   * this service. `estimate.lineItems` remains available but is the
   * RAW `estimate_items` rows, which are empty (and meaningless) for a
   * roofing estimate — reading them unconditionally is what produced
   * $0 roofing invoices and a customer portal whose breakdown didn't
   * sum to its own total.
   *
   * INVARIANT: `sum(getScopeLines(id).total)` === the estimate's
   * `subtotal`. recalculateTotal is derived from this same call, so
   * the two cannot drift; a test pins it for both estimate types.
   */
  getScopeLines(estimateId: UUID, knownType?: string | null): Promise<ScopeLine[]>;

  changeStatus(estimateId: UUID, toStatus: EstimateStatus): Promise<ValidationResult & { estimate?: Estimate }>;

  /** Customer-facing signing action — the authenticated-staff
   * equivalent of contractor-pwa's sign_public_estimate RPC. The
   * anonymous/public signing path stays a thin RPC at the DB edge (a
   * visitor with a link, no session, can't call into an app-side
   * service) but everything it does maps to this same method. */
  recordSignature(estimateId: UUID, signature: Estimate["signature"]): Promise<Estimate>;

  /** Total-approval bookkeeping only (totalApproval.ts): merges `patch`
   * into an EXISTING signature. Never sets or clears the signature itself,
   * and never touches its type/value/date. Throws if the estimate is not
   * signed. */
  updateSignatureApproval(
    estimateId: UUID,
    patch: { pendingTotal?: { total: number; requestedAt: string } | null; approvedTotals?: { total: number; at: string }[] }
  ): Promise<Estimate>;

  /** `reason` is validated by ValidationService.validateDeleteReason
   * before anything is written — an empty reason is rejected here, at
   * the service level, regardless of what the calling form already
   * checked. See RELIABILITY.md for why this exists at every layer. */
  softDelete(estimateId: UUID, reason: string): Promise<void>;

  /** Was missing entirely — ProjectService has had restore() since its
   * own soft-delete pass, but EstimateService never got the matching
   * half, making a deleted estimate a dead end with no way back
   * through the UI. Same contract as ProjectService.restore: clears
   * deleted_at/deleted_by/delete_reason, nothing else. */
  restore(estimateId: UUID): Promise<void>;

  /** Hides the estimate from the working lists (sets closed_out_at).
   * Not a delete and not a status change: the estimate keeps its status
   * and its history. Refused for an estimate already turned into an
   * invoice (that one leaves Active on its own). No-op when already
   * closed out. */
  closeOut(estimateId: UUID, reason: CloseOutReason): Promise<Estimate>;

  /** Clears closed_out_at/closed_out_reason. No-op when open. */
  reopen(estimateId: UUID): Promise<Estimate>;

  /** Marks the JOB done (sets job_completed_at). No-op when already
   * complete. Use jobCompletion.completeJob, which also keeps the
   * project status in step. */
  markJobComplete(estimateId: UUID): Promise<Estimate>;

  /** Clears job_completed_at. No-op when not complete. */
  undoJobComplete(estimateId: UUID): Promise<Estimate>;

  /**
   * Server-side-filtered/sorted/paginated read for the Estimates list
   * page — the ONLY estimate read in this codebase that pushes status
   * filtering, search, sorting and pagination down to the query itself
   * rather than fetching a company's full estimate set into memory.
   * `list()` above is unchanged and still used by every other caller
   * that genuinely needs the whole set (dashboard aggregation,
   * payables worklist, etc) — this is additive, not a replacement.
   *
   * `lifecycle` groups estimates the way staff actually think about
   * them, reusing existing fields rather than inventing a new status:
   *   draft     — not sent yet: status "draft" and never emailed
   *   sent      — with the customer, not signed: status "sent"/"viewed",
   *               or a "draft" that has been emailed (until Dec 23 2026
   *               emailing left the status at "draft"). Neither draft nor sent
   *               holds one that has a live invoice: that is invoiced
   *   signed    — estimate.status === "approved" (the customer signed;
   *               "signed" and "invoiced" are deliberately different
   *               buckets — see invoiced below)
   *   invoiced  — estimate.status === "converted_to_invoice", or not
   *               signed but with a live invoice
   *   completed — the estimate's PROJECT is done: project.status ===
   *               "completed". This is a job-level fact, not a
   *               document-level one — completing a project never
   *               rewrites the estimate's own status, so an invoiced
   *               estimate can (and should) still say "converted_to_
   *               invoice" forever. See ProjectService.changeStatus.
   *   archived  — project.status === "archived"
   *   active    — draft + sent + signed together: everything still
   *               being worked (the page's default view)
   *   inactive  — closed out, or quiet (see isQuietEstimate)
   *   all       — no status filter at all
   *
   * draft/sent/signed/invoiced/rejected/active additionally EXCLUDE
   * estimates whose project is archived. A completed job stays in its
   * status tab and the list shows a "Job complete" badge on it.
   *
   * Every other lifecycle leaves closed-out estimates out. all, active,
   * draft and sent leave quiet ones out too, except that searching "all"
   * finds everything.
   */
  listPage(params: {
    companyId: UUID;
    lifecycle: EstimateListLifecycle;
    estimateType?: "all" | "standard" | "roofing";
    /** Matched against estimate_number/title only — the columns that
     * live on `estimates` itself. Client/project name search would
     * need either a database view or an RPC to push down cleanly
     * (PostgREST's `.or()` can't filter across an embedded relation),
     * which is out of scope here; this is a deliberate, documented
     * trade-off versus the old fully-client-side search. */
    search?: string;
    sortKey?: "createdAt" | "updatedAt" | "total" | "estimateNumber";
    sortDir?: "asc" | "desc";
    /** 1-based. */
    page: number;
    pageSize: number;
  }): Promise<{
    rows: (Estimate & EstimateFacts & { projectName: string | null; projectStatus: ProjectStatus | null; clientName: string | null })[];
    total: number;
  }>;

  /** Emailed / invoiced for estimates read some other way than listPage. */
  factsFor(estimateIds: UUID[]): Promise<Map<UUID, EstimateFacts>>;
}

/** The property an estimate is for: its own, else its project's. */
export function estimateJobPropertyId(
  estimate: Pick<Estimate, "propertyId">,
  project: { propertyId: UUID | null } | null | undefined
): UUID | null {
  return estimate.propertyId ?? project?.propertyId ?? null;
}
