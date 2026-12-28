/**
 * Real Supabase-backed EstimateService — implements the EXISTING
 * EstimateService interface (lib/services/estimateService.ts) against
 * the real, live `estimates` + `estimate_items` tables (same shared
 * Supabase project as contractor-pwa — those tables predate this app
 * and are confirmed live via information_schema.columns dumps during
 * this pass). No parallel estimate system, no new tables: `project_id`
 * and `client_id` already exist on the live `estimates` table, so an
 * Estimate can be created against a Project with zero schema changes.
 *
 * Calculation math is NOT reimplemented here — every subtotal/total/
 * line-item/deposit computation delegates to financialCalculations.ts,
 * the same functions the in-memory EstimateService (testing/
 * inMemoryServices.ts) already uses, so both share one formula.
 *
 * Numbering reuses contractor-pwa's exact format (`OSR<year><4-digit
 * sequence>`, see lib/utils/estimateNumber.ts there) rather than
 * inventing a new scheme, but adds retry-on-conflict: the live table
 * has a documented history of a real duplicate estimate_number
 * (STRESS_TEST_REPORT.md / DATABASE_INTEGRITY_AUDIT.md finding #6)
 * caused by that generator's plain count+1 race. Once
 * estimates_company_number_unique (supabase/migrations/
 * 20260730000300_unique_estimate_invoice_numbers.sql) is applied, a
 * collision surfaces as a real 23505 here instead of a silent
 * duplicate — retried a few times with the next candidate number
 * before giving up.
 *
 * Audit logging for create/update is the generic `log_audit_change()`
 * trigger, same as ClientService/ProjectService — `estimates` is
 * already in that trigger's table list. Status transitions
 * additionally call AuditService.recordStatusChange for the semantic
 * "why," matching the interface's own doc comment.
 *
 * ---------------------------------------------------------------
 * `subtotal` / `total` are DERIVED, not user-editable, columns.
 * ---------------------------------------------------------------
 * They are always computed from source data (active estimate_items +
 * markup/discount/taxRate) via calculateSubtotal/calculateDocumentTotal
 * — never accepted as raw input from a caller, never incremented or
 * decremented. "Revised total" (subtotal/total + approved change
 * order revenue) is derived a level further and is NEVER persisted
 * anywhere — see financialCalculations.calculateRevisedEstimateTotal,
 * always computed at display/read time from the estimate's current
 * `total` plus whatever change orders are currently approved.
 *
 * A repo-wide grep audit (2026-07-24) confirmed `writeRecalculatedTotals`
 * below is the ONLY function in this codebase that ever writes
 * `estimates.subtotal` or `estimates.total` (the other write site is
 * this file's own `create()`, which computes the row's INITIAL values
 * the same way, before any row exists to recalculate). No page,
 * component, or other service issues a raw `.update({ subtotal, ... })`
 * / `.update({ total, ... })` against `estimates` — `EstimateService.
 * update()`'s public `changes` parameter type doesn't even include
 * these fields, so TypeScript itself refuses a caller that tries.
 * `update()` additionally asserts this at runtime (see its own
 * comment) in case that type is ever loosened by a future change.
 *
 * If you are about to write `estimates.subtotal` or `estimates.total`
 * anywhere else: don't. Call `recalculateTotal(estimateId)` instead —
 * every financial mutation (line item edits, markup/discount/tax
 * changes, and every ChangeOrderService create/update/approve/reject/
 * delete/restore) already does.
 */
import { lineItemsToScopeLines } from "../estimateService";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CLOSABLE_ESTIMATE_STATUSES, UNANSWERED_ESTIMATE_STATUSES, invoicesPaid, quietCutoff, type EstimateFacts, type Estimate, type EstimateLineItem, type EstimateService, type EstimateSummaryQuery, type EstimateSummaryPage, type ScopeLine, type EstimateListLifecycle, type ProjectEstimate, type CompanyEstimate } from "../estimateService";
import type { UUID, EstimateStatus, ProjectStatus, ValidationResult, QueryScope, CloseOutReason } from "../types";
import type { ValidationService } from "../validationService";
import type { AuditService } from "../auditService";
import type { ProjectService } from "../projectService";
import { calculateLineItemTotal, calculateSubtotal, calculateDocumentTotal, validateDepositAmount, validateDiscount, needsTotalRecalculation } from "../financialCalculations";
import { withDefaultLineItemName } from "../lineItemDefaults";
import { DEFAULT_ESTIMATE_TERMS_TEMPLATE, type EstimateTermsTemplateKey } from "../../estimateTerms";
import { readAll, readAllByIds } from "./readAll";

interface EstimateRow {
  id: string;
  company_id: string;
  project_id: string;
  client_id: string | null;
  /** Absent until migration 20261215120000_estimate_property runs. */
  property_id?: string | null;
  estimate_number: string | null;
  title: string | null;
  description: string | null;
  status: string;
  subtotal: number;
  markup: number;
  discount: number;
  tax_rate: number;
  total: number;
  deposit_amount: number | null;
  signature: Estimate["signature"];
  signed_snapshot?: { captured?: string; signed_at?: string; title?: string | null; total?: number | string; items?: unknown[] } | null;
  created_by: string | null;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
  deleted_by: string | null;
  deleted_at: string | null;
  delete_reason: string | null;
  customer_token: string | null;
  estimate_type: "standard" | "roofing";
  terms_template: string | null;
  profile_id: string | null;
  closed_out_at?: string | null;
  closed_out_reason?: string | null;
  job_completed_at?: string | null;
  job_completed_by?: string | null;
}

/** Max ids per `.in(...)` request — keeps the PostgREST URL well under limits. */
const ID_BATCH_SIZE = 150;

interface EstimateItemRow {
  id: string;
  estimate_id: string;
  category: string;
  name: string;
  description: string | null;
  quantity: number;
  unit_price: number;
  unit: string | null;
  total: number;
  taxable: boolean;
  deleted_at: string | null;
  group_name: string | null;
}

/** The columns of EstimateListRow. */
const LIST_ROW_COLUMNS =
  "id, project_id, client_id, estimate_number, title, status, total, estimate_type, created_at, updated_at, closed_out_at, closed_out_reason, job_completed_at";
/** The columns of CompanyEstimate. */
const COMPANY_COLUMNS = `${LIST_ROW_COLUMNS}, company_id, deleted_at, deleted_by, delete_reason`;
type CompanyEstimateRow = Pick<
  EstimateRow,
  | "id" | "project_id" | "client_id" | "estimate_number" | "title" | "status" | "total" | "estimate_type" | "created_at" | "updated_at"
  | "closed_out_at" | "closed_out_reason" | "job_completed_at" | "company_id" | "deleted_at" | "deleted_by" | "delete_reason"
>;

function rowToCompanyEstimate(row: CompanyEstimateRow): CompanyEstimate {
  return {
    id: row.id,
    companyId: row.company_id,
    projectId: row.project_id,
    clientId: row.client_id,
    estimateNumber: row.estimate_number,
    title: row.title,
    status: row.status as EstimateStatus,
    total: row.total,
    estimateType: row.estimate_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
    deleteReason: row.delete_reason,
    closedOutAt: row.closed_out_at ?? null,
    closedOutReason: (row.closed_out_reason as CloseOutReason | null | undefined) ?? null,
    jobCompletedAt: row.job_completed_at ?? null,
  };
}

function rowToEstimate(row: EstimateRow): Estimate {
  return {
    id: row.id,
    companyId: row.company_id,
    projectId: row.project_id,
    clientId: row.client_id,
    propertyId: row.property_id ?? null,
    estimateNumber: row.estimate_number,
    title: row.title,
    description: row.description,
    status: row.status as EstimateStatus,
    subtotal: row.subtotal,
    markup: row.markup,
    discount: row.discount,
    taxRate: row.tax_rate,
    total: row.total,
    depositAmount: row.deposit_amount ?? 0,
    signature: row.signature,
    signedSnapshot: row.signed_snapshot
      ? {
          captured: row.signed_snapshot.captured === "backfilled" ? "backfilled" : "at_signing",
          signedAt: row.signed_snapshot.signed_at ?? "",
          title: row.signed_snapshot.title ?? null,
          total: Number(row.signed_snapshot.total ?? 0),
          itemCount: Array.isArray(row.signed_snapshot.items) ? row.signed_snapshot.items.length : 0,
        }
      : null,
    customerToken: row.customer_token,
    estimateType: row.estimate_type,
    // Nullish-coalesced rather than trusted verbatim: a row written
    // before this column existed (or a stale REST schema cache mid-
    // deploy) has no value here, and "custom" is this app's own
    // documented default for exactly that case — see the migration's
    // header on why "custom" specifically.
    termsTemplate: (row.terms_template as EstimateTermsTemplateKey | null) ?? "custom",
    profileId: row.profile_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at ?? row.created_at,
    deletedBy: row.deleted_by,
    deletedAt: row.deleted_at,
    deleteReason: row.delete_reason,
    closedOutAt: row.closed_out_at ?? null,
    closedOutReason: (row.closed_out_reason as CloseOutReason | null | undefined) ?? null,
    jobCompletedAt: row.job_completed_at ?? null,
    jobCompletedBy: row.job_completed_by ?? null,
  };
}

function itemRowToLineItem(row: EstimateItemRow): EstimateLineItem {
  return {
    id: row.id,
    category: row.category as EstimateLineItem["category"],
    name: row.name,
    description: row.description,
    quantity: row.quantity,
    unitPrice: row.unit_price,
    unit: (row.unit as EstimateLineItem["unit"]) ?? null,
    total: row.total,
    taxable: row.taxable,
    groupName: row.group_name ?? null,
  };
}

async function generateEstimateNumber(supabase: SupabaseClient, attempt = 0): Promise<string> {
  const year = new Date().getFullYear();
  const { data } = await supabase
    .from("estimates")
    .select("estimate_number")
    .ilike("estimate_number", `OSR${year}%`)
    .order("created_at", { ascending: false });

  let maxNum = 0;
  for (const row of (data ?? []) as { estimate_number: string | null }[]) {
    const match = row.estimate_number?.match(new RegExp(`OSR${year}(\\d+)`));
    if (match) maxNum = Math.max(maxNum, parseInt(match[1], 10));
  }
  const next = maxNum + 1 + attempt;
  return `OSR${year}${next.toString().padStart(4, "0")}`;
}

/** Reads EstimateFacts. Every query using it also filters live_invoices to
 * live ones, the rule of liveInvoicesForEstimate (ensureEstimateInvoice.ts). */
const FACTS_EMBED = "estimate_emails(id), live_invoices:invoices!invoices_estimate_id_fkey(id)";
type FactsRow = { estimate_emails: { id: string }[] | null; live_invoices: { id: string }[] | null };
function rowToFacts(row: FactsRow): EstimateFacts {
  return { emailed: !!row.estimate_emails?.length, invoiced: !!row.live_invoices?.length };
}

export function createSupabaseEstimateService(
  supabase: SupabaseClient,
  validationService: ValidationService,
  auditService: AuditService,
  currentUserId: () => Promise<UUID | null>,
  projectService: ProjectService
): EstimateService {
  /**
   * The ONLY place in this entire codebase allowed to write
   * `estimates.subtotal`/`total` — a grep audit across every service,
   * page, and component confirmed no other call site touches these
   * columns (see estimateService.ts's file-level doc comment for the
   * full audit). Every writer (create()'s initial insert excepted —
   * see its own comment) goes through this function, never a bare
   * `.update({ subtotal, total })` of its own, so there is exactly one
   * code path physically capable of persisting these derived values.
   *
   * Deliberately takes ONLY `estimateId` — not a subtotal/total to
   * write — because accepting caller-supplied numbers is exactly the
   * shape of bug this function exists to make impossible: it always
   * derives both values itself, fresh, from the estimate's own
   * markup/discount/taxRate and its CURRENTLY active line items. There
   * is no parameter here a caller could use to inject an incorrect or
   * incrementally-adjusted total.
   */
  /**
   * Subtotal source for a roofing estimate: the sum of every non-
   * deleted line item across every non-deleted roofing area on this
   * estimate (Estimate Roof V2). Reuses calculateSubtotal — the exact
   * same Layer 0 function estimate_items-based subtotals use — so
   * markup/discount/tax/total/deposit all still flow through
   * calculateDocumentTotal() unchanged below. This function ONLY
   * decides which rows feed the subtotal; it does not reimplement any
   * part of the calculation itself.
   */
  /**
   * A ROOFING estimate's scope, as normalized lines.
   *
   * TWO additive sources, both real and both required:
   *   1. `estimate_area_line_items` — granular per-area lines.
   *   2. each area's own `estimated_repair_cost` (material + labor +
   *      tax, computed by calculateAreaRepairCost and persisted on the
   *      area row) — an area may carry this with no line items at all.
   * An area using only one of the two is unaffected by the other; the
   * unused figure is 0. This composition rule now lives in exactly ONE
   * place. It was previously duplicated inside
   * InvoiceService.createFromEstimate, which had to re-derive it to
   * avoid issuing invoices worth less than the approved estimate.
   */
  async function roofingScopeLines(estimateId: UUID): Promise<ScopeLine[]> {
    const { data: areas, error: areasError } = await supabase
      .from("estimate_areas")
      .select("id, area_name, estimated_repair_cost, sequence_number")
      .eq("estimate_id", estimateId)
      .is("deleted_at", null)
      .order("sequence_number", { ascending: true });
    if (areasError) throw new Error(`Failed to load roofing areas: ${areasError.message}`);

    const areaRows = (areas || []) as Array<{ id: string; area_name: string | null; estimated_repair_cost: number | null; sequence_number: number | null }>;
    if (areaRows.length === 0) return [];
    const areaIds = areaRows.map((a) => a.id);

    const { data: lineItemRows, error: lineItemsError } = await supabase
      .from("estimate_area_line_items")
      .select("*")
      .in("estimate_area_id", areaIds)
      .is("deleted_at", null)
      .order("sequence_number", { ascending: true });
    if (lineItemsError) throw new Error(`Failed to load roofing area line items: ${lineItemsError.message}`);

    const areaById = new Map(areaRows.map((a) => [a.id, a] as const));
    const lines: ScopeLine[] = [];

    for (const row of (lineItemRows || []) as Array<Record<string, unknown>>) {
      const areaId = row.estimate_area_id as string;
      lines.push({
        id: row.id as string,
        category: (row.category as ScopeLine["category"]) ?? "other",
        name: (row.name as string) ?? "",
        description: (row.description as string | null) ?? null,
        quantity: (row.quantity as number) ?? 0,
        unitPrice: (row.unit_price as number) ?? 0,
        unit: (row.unit as ScopeLine["unit"]) ?? null,
        total: (row.total as number) ?? 0,
        source: "area_line_item",
        areaId,
        areaName: areaById.get(areaId)?.area_name ?? null,
      });
    }

    for (const area of areaRows) {
      const repairCost = area.estimated_repair_cost ?? 0;
      if (repairCost === 0) continue;
      lines.push({
        // The AREA's id: this figure is a property of the area itself,
        // not of a separate record.
        id: area.id,
        category: "other",
        name: `${area.area_name ?? "Roof area"} - Estimated Repair Cost`,
        description: "Materials + labor + tax carried from approved estimate",
        quantity: 1,
        unitPrice: repairCost,
        unit: null,
        total: repairCost,
        source: "area_repair_cost",
        areaId: area.id,
        areaName: area.area_name ?? null,
      });
    }

    return lines;
  }

  /** A STANDARD estimate's scope: its `estimate_items` rows, verbatim. */
  async function standardScopeLines(estimateId: UUID): Promise<ScopeLine[]> {
    const { data: itemRows, error } = await supabase
      .from("estimate_items").select("*").eq("estimate_id", estimateId).is("deleted_at", null);
    if (error) throw new Error(`Failed to load estimate line items: ${error.message}`);
    return lineItemsToScopeLines((itemRows as EstimateItemRow[]).map(itemRowToLineItem));
  }

  /** See the interface doc. The ONE place the estimate_type branch for
   * SCOPE lives; every consumer calls this instead of branching.
   *
   * `knownType` is an internal fast path, not part of the public
   * contract: getById and writeRecalculatedTotals have ALREADY loaded
   * the estimate row, so re-reading `estimate_type` here cost a third
   * round-trip on the hottest read in the app — measured at 8 redundant
   * `select=estimate_type` queries on one Estimate Detail load. Callers
   * that don't have the row omit it and the lookup happens as before. */
  async function getScopeLines(estimateId: UUID, knownType?: string | null): Promise<ScopeLine[]> {
    let estimateType = knownType;
    if (estimateType === undefined) {
      const { data: row, error } = await supabase
        .from("estimates").select("estimate_type").eq("id", estimateId).maybeSingle();
      if (error) throw new Error(`Failed to load estimate: ${error.message}`);
      if (!row) return [];
      estimateType = (row as { estimate_type: string | null }).estimate_type;
    }
    return estimateType === "roofing"
      ? roofingScopeLines(estimateId)
      : standardScopeLines(estimateId);
  }

  async function writeRecalculatedTotals(estimateId: UUID): Promise<Estimate> {
    const { data: estimateRow, error } = await supabase.from("estimates").select("*").eq("id", estimateId).single();
    if (error) throw new Error(`Failed to load estimate: ${error.message}`);
    const estimate = rowToEstimate(estimateRow as EstimateRow);

    // The estimate financial engine (calculateDocumentTotal below) does
    // not know or care where the subtotal came from — only WHICH rows
    // feed it differs by estimate_type. Standard estimates: sum of
    // estimate_items (unchanged). Roofing estimates: sum of every roof
    // area's line items (Estimate Roof V2) — estimate_items stays
    // unused/empty for roofing estimates, so this never double-counts.
    // Derived from getScopeLines, NOT from a parallel per-type sum —
    // so "what this estimate is worth" and "what this estimate quotes"
    // are one computation. A test pins sum(scope) === subtotal for both
    // estimate types.
    const subtotal = calculateSubtotal(await getScopeLines(estimateId, estimate.estimateType));
    const { total } = calculateDocumentTotal(subtotal, estimate.markup, estimate.discount, estimate.taxRate);

    const { data, error: updateError } = await supabase.from("estimates").update({ subtotal, total }).eq("id", estimateId).select().single();
    if (updateError) throw new Error(`Failed to write recalculated estimate totals: ${updateError.message}`);
    return rowToEstimate(data as EstimateRow);
  }

  /**
   * Self-healing read: `estimates.subtotal`/`total` are written by
   * this service on every mutation (see recalculateTotal's doc
   * comment), but this DB is also still live-edited by the ORIGINAL
   * contractor-pwa app, which soft-deletes/reinserts estimate_items on
   * save WITHOUT recalculating subtotal/total afterward — found live:
   * estimate 53e7fdf9 had all 6 of its line items soft-deleted by an
   * edit made outside this app, leaving `total`/`subtotal` frozen at
   * $5,800 against zero active items. No write path in THIS app can
   * prevent that (it's an external app editing the same tables), so
   * the fix has to be on the READ side: every getById() recomputes
   * subtotal/total fresh from the CURRENTLY active line items and
   * persists the correction if it differs from what's stored — the
   * estimate is corrected automatically the moment anyone views it,
   * not through a one-off manual data patch. list()/listForProject()
   * still return the stored columns (recomputing for every row in a
   * list would be an N+1 query cost); once any estimate has been
   * viewed once through getById, its stored value is self-corrected
   * for those list views too.
   */
  async function listLineItemsForEstimates(estimateIds: UUID[]): Promise<Map<UUID, EstimateLineItem[]>> {
    const byEstimate = new Map<UUID, EstimateLineItem[]>(estimateIds.map((id) => [id, []]));
    // Chunked so a large company never produces an over-long PostgREST URL.
    // An estimate's items all sit in one chunk, so per-estimate order holds.
    for (let i = 0; i < estimateIds.length; i += ID_BATCH_SIZE) {
      const { data, error } = await supabase
        .from("estimate_items")
        .select("*")
        .in("estimate_id", estimateIds.slice(i, i + ID_BATCH_SIZE))
        .is("deleted_at", null);
      if (error) throw new Error(`Failed to load estimate line items: ${error.message}`);
      for (const row of data as EstimateItemRow[]) {
        byEstimate.get(row.estimate_id as UUID)?.push(itemRowToLineItem(row));
      }
    }
    return byEstimate;
  }

  async function getById(estimateId: UUID, includeDeleted = false): Promise<(Estimate & { lineItems: EstimateLineItem[] }) | null> {
    let estimateQuery = supabase.from("estimates").select("*").eq("id", estimateId);
    if (!includeDeleted) estimateQuery = estimateQuery.is("deleted_at", null);
    const { data: estimateRow, error } = await estimateQuery.maybeSingle();
    if (error) throw new Error(`Failed to load estimate: ${error.message}`);
    if (!estimateRow) return null;

    const { data: itemRows, error: itemsError } = await supabase.from("estimate_items").select("*").eq("estimate_id", estimateId).is("deleted_at", null);
    if (itemsError) throw new Error(`Failed to load estimate line items: ${itemsError.message}`);
    const lineItems = (itemRows as EstimateItemRow[]).map(itemRowToLineItem);

    let estimate = rowToEstimate(estimateRow as EstimateRow);
    // Self-healing comparison basis must match writeRecalculatedTotals'
    // source selection (roofing → area line items, standard →
    // estimate_items) — otherwise every getById() on a roofing estimate
    // would compare its correct, already-persisted subtotal against 0
    // (since `lineItems`/estimate_items are unused for roofing) and
    // force a spurious recalculation on every read.
    const subtotal = calculateSubtotal(estimate.estimateType === "roofing" ? await getScopeLines(estimateId, "roofing") : lineItems);
    const { total } = calculateDocumentTotal(subtotal, estimate.markup, estimate.discount, estimate.taxRate);

    if (needsTotalRecalculation(estimate, { subtotal, total })) {
      // Re-derives via writeRecalculatedTotals rather than writing
      // {subtotal, total} inline here a second time — this file has
      // exactly ONE function that ever issues that update, everywhere.
      estimate = await writeRecalculatedTotals(estimateId);
    }

    return { ...estimate, lineItems };
  }

  async function listForProject(projectId: UUID, includeDeleted = false): Promise<Estimate[]> {
    let query = supabase.from("estimates").select("*").eq("project_id", projectId);
    if (!includeDeleted) query = query.is("deleted_at", null);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw new Error(`Failed to list estimates: ${error.message}`);
    return (data as EstimateRow[]).map(rowToEstimate);
  }

  async function listForProjects(projectIds: UUID[], includeDeleted = false): Promise<ProjectEstimate[]> {
    if (projectIds.length === 0) return [];
    let query = supabase
      .from("estimates")
      .select("id, company_id, project_id, status, total, deleted_at, job_completed_at")
      .in("project_id", projectIds);
    if (!includeDeleted) query = query.is("deleted_at", null);
    const { data, error } = await query.order("created_at", { ascending: false });
    if (error) throw new Error(`Failed to list estimates: ${error.message}`);
    return (data as Pick<EstimateRow, "id" | "company_id" | "project_id" | "status" | "total" | "deleted_at" | "job_completed_at">[]).map((row) => ({
      id: row.id,
      companyId: row.company_id,
      projectId: row.project_id,
      status: row.status as EstimateStatus,
      total: row.total,
      deletedAt: row.deleted_at,
      jobCompletedAt: row.job_completed_at ?? null,
    }));
  }

  async function listByIds(estimateIds: UUID[]): Promise<Estimate[]> {
    if (estimateIds.length === 0) return [];
    const { data, error } = await supabase.from("estimates").select("*").in("id", estimateIds).is("deleted_at", null);
    if (error) throw new Error(`Failed to load estimates: ${error.message}`);
    return (data as EstimateRow[]).map(rowToEstimate);
  }

  async function list(scope: QueryScope & { projectIds?: UUID[] }): Promise<CompanyEstimate[]> {
    const { projectIds } = scope;
    const newestFirst = (ids?: UUID[]) => {
      let query = supabase.from("estimates").select(COMPANY_COLUMNS).eq("company_id", scope.companyId);
      if (ids) query = query.in("project_id", ids);
      if (!scope.includeDeleted) query = query.is("deleted_at", null);
      return query.order("created_at", { ascending: false }).order("id", { ascending: true });
    };
    const rows = projectIds
      ? await readAllByIds<CompanyEstimateRow>(projectIds, newestFirst, "Failed to list estimates")
      : await readAll<CompanyEstimateRow>(newestFirst(), "Failed to list estimates");
    return rows.map(rowToCompanyEstimate);
  }

  async function listDeleted(companyId: UUID): Promise<(CompanyEstimate & { projectName: string | null })[]> {
    const rows = await readAll<CompanyEstimateRow & { project: { name: string } | null }>(
      supabase
        .from("estimates")
        .select(`${COMPANY_COLUMNS}, project:projects!estimates_project_id_fkey(name)`)
        .eq("company_id", companyId)
        .not("deleted_at", "is", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true }),
      "Failed to list deleted estimates"
    );
    return rows.map((row) => ({ ...rowToCompanyEstimate(row), projectName: row.project?.name ?? null }));
  }

  async function listTitles(scope: QueryScope): Promise<Array<{ id: UUID; title: string | null }>> {
    let query = supabase.from("estimates").select("id, title").eq("company_id", scope.companyId);
    if (!scope.includeDeleted) query = query.is("deleted_at", null);
    return readAll(query.order("id", { ascending: true }), "Failed to list estimate titles");
  }

  async function listSummaries(scope: QueryScope, options: EstimateSummaryQuery = {}): Promise<EstimateSummaryPage> {
    const { estimateType, statuses, search, estimateNumber, title, projectName, clientName, sortKey = "createdAt", sortDir = "desc", page = 1, pageSize = 50 } = options;

    // Same escaping as listPage: characters that would change PostgREST's
    // filter syntax are removed from user input before it goes into a filter.
    const clean = (value: string) => value.trim().replace(/[(),*%_]/g, "");

    // Project and client names live on other tables, so a name filter first
    // finds the matching ids and then filters estimates by those ids.
    const idsByName = async (table: "projects" | "clients", term: string): Promise<string[]> => {
      const { data, error } = await supabase
        .from(table)
        .select("id")
        .eq("company_id", scope.companyId)
        .ilike("name", `%${term}%`)
        .limit(500);
      if (error) throw new Error(`Failed to search ${table}: ${error.message}`);
      return (data ?? []).map((row) => (row as { id: string }).id);
    };

    // Explicit columns, so the signature image and other large fields are
    // never downloaded for a list. Project and client names come from the
    // same request.
    let query = supabase
      .from("estimates")
      .select(
        "id, company_id, project_id, client_id, estimate_number, title, status, total, estimate_type, created_at, updated_at, project:projects!estimates_project_id_fkey(name), client:clients(name)",
        { count: "exact" }
      )
      .eq("company_id", scope.companyId);
    if (!scope.includeDeleted) query = query.is("deleted_at", null);
    if (estimateType) query = query.eq("estimate_type", estimateType);
    if (statuses && statuses.length > 0) query = query.in("status", statuses);
    if (estimateNumber && clean(estimateNumber)) query = query.ilike("estimate_number", `%${clean(estimateNumber)}%`);
    if (title && clean(title)) query = query.ilike("title", `%${clean(title)}%`);

    if (projectName && clean(projectName)) {
      const ids = await idsByName("projects", clean(projectName));
      if (ids.length === 0) return { rows: [], total: 0 };
      query = query.in("project_id", ids);
    }
    if (clientName && clean(clientName)) {
      const ids = await idsByName("clients", clean(clientName));
      if (ids.length === 0) return { rows: [], total: 0 };
      query = query.in("client_id", ids);
    }

    if (search && clean(search)) {
      const term = clean(search);
      const [projectIds, clientIds] = await Promise.all([idsByName("projects", term), idsByName("clients", term)]);
      const parts = [`estimate_number.ilike.%${term}%`, `title.ilike.%${term}%`];
      if (projectIds.length) parts.push(`project_id.in.(${projectIds.join(",")})`);
      if (clientIds.length) parts.push(`client_id.in.(${clientIds.join(",")})`);
      query = query.or(parts.join(","));
    }

    const SORT_COLUMN: Record<NonNullable<EstimateSummaryQuery["sortKey"]>, string> = {
      createdAt: "created_at",
      updatedAt: "updated_at",
      total: "total",
      estimateNumber: "estimate_number",
      title: "title",
      status: "status",
    };
    // "id" as the second sort key keeps pages stable when values tie.
    query = query.order(SORT_COLUMN[sortKey], { ascending: sortDir === "asc" }).order("id", { ascending: true });

    const from = (page - 1) * pageSize;
    query = query.range(from, from + pageSize - 1);

    const { data, error, count } = await query;
    if (error) throw new Error(`Failed to list estimates: ${error.message}`);

    type SummaryRow = Pick<
      EstimateRow,
      "id" | "project_id" | "client_id" | "estimate_number" | "title" | "status" | "total" | "estimate_type" | "created_at" | "updated_at"
    > & {
      project: { name: string } | null;
      client: { name: string } | null;
    };
    const rows = ((data ?? []) as unknown as SummaryRow[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      clientId: row.client_id,
      estimateNumber: row.estimate_number,
      title: row.title,
      status: row.status as EstimateStatus,
      total: row.total,
      estimateType: row.estimate_type,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? row.created_at,
      projectName: row.project?.name ?? "",
      clientName: row.client?.name ?? "",
    }));
    return { rows, total: count ?? 0 };
  }

  async function countsByStatus(scope: QueryScope, estimateType?: "standard" | "roofing"): Promise<Record<EstimateStatus, number>> {
    const statuses: EstimateStatus[] = ["draft", "sent", "viewed", "approved", "rejected", "converted_to_invoice"];
    // Each count is a HEAD request, so no rows are downloaded.
    const results = await Promise.all(
      statuses.map((status) => {
        let query = supabase
          .from("estimates")
          .select("id", { count: "exact", head: true })
          .eq("company_id", scope.companyId)
          .eq("status", status);
        if (!scope.includeDeleted) query = query.is("deleted_at", null);
        if (estimateType) query = query.eq("estimate_type", estimateType);
        return query;
      })
    );
    const counts = {} as Record<EstimateStatus, number>;
    results.forEach((result, i) => {
      if (result.error) throw new Error(`Failed to count estimates: ${result.error.message}`);
      counts[statuses[i]] = result.count ?? 0;
    });
    return counts;
  }

  async function create(input: {
    id?: UUID;
    companyId: UUID;
    projectId: UUID;
    clientId: UUID | null;
    propertyId?: UUID | null;
    title?: string;
    description?: string;
    lineItems: Omit<EstimateLineItem, "id" | "total">[];
    markup: number;
    discount: number;
    taxRate: number;
    depositAmount?: number;
    estimateType?: "standard" | "roofing";
    termsTemplate?: EstimateTermsTemplateKey;
    profileId?: UUID | null;
  }): Promise<Estimate> {
    // Project ownership: the project must belong to the caller's own
    // company — mirrors ProjectService's own clientOwnership check.
    // These reads don't depend on each other, so they run together.
    const [project, actorId, firstNumber] = await Promise.all([
      projectService.getById(input.projectId),
      currentUserId(),
      generateEstimateNumber(supabase),
      input.clientId ? assertPropertyOwnership(input.propertyId, input.companyId, input.clientId) : undefined,
    ]);
    if (!project) throw new Error("Project not found.");
    const ownership = validationService.validateCompanyOwnership({ payloadCompanyId: project.companyId, sessionCompanyId: input.companyId });
    if (!ownership.valid) throw new Error(ownership.issues[0]?.message ?? "This project does not belong to your company.");
    if (!input.clientId) await assertPropertyOwnership(input.propertyId, input.companyId, project.clientId);

    // A roofing estimate's scope lives in roof areas, never estimate_items
    // (see getScopeLines / updateLineItems). Standard rows passed in for a
    // roofing estimate are dropped so they can't set its starting total or
    // show up later on its PDF.
    const scopeItems = input.estimateType === "roofing" ? [] : input.lineItems;
    // A row with no description is saved under its category's default name.
    const namedItems = scopeItems.map(withDefaultLineItemName);
    for (const li of namedItems) {
      const check = validationService.validateLineItem(li);
      if (!check.valid) throw new Error(check.issues.map((i) => i.message).join("; "));
    }

    const lineItemsWithTotal = namedItems.map((li) => ({ ...li, total: calculateLineItemTotal(li) }));
    const subtotal = calculateSubtotal(lineItemsWithTotal);
    const { total } = calculateDocumentTotal(subtotal, input.markup, input.discount, input.taxRate);

    const discountCheck = validateDiscount(subtotal, input.markup, input.discount);
    if (!discountCheck.valid) throw new Error(discountCheck.message);

    const depositCheck = validateDepositAmount(input.depositAmount ?? 0, total);
    if (!depositCheck.valid) throw new Error(depositCheck.message);

    let lastError: unknown = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const estimateNumber = attempt === 0 ? firstNumber : await generateEstimateNumber(supabase, attempt);
      const { data, error } = await supabase
        .from("estimates")
        .insert({
          ...(input.id ? { id: input.id } : {}),
          company_id: input.companyId,
          project_id: input.projectId,
          client_id: input.clientId,
          // Only sent when set, so estimates without their own property save
          // the same as before (and before the column exists).
          ...(input.propertyId ? { property_id: input.propertyId } : {}),
          estimate_number: estimateNumber,
          title: input.title ?? null,
          description: input.description ?? null,
          status: "draft",
          subtotal,
          markup: input.markup,
          discount: input.discount,
          tax_rate: input.taxRate,
          total,
          deposit_amount: input.depositAmount ?? 0,
          estimate_type: input.estimateType ?? "standard",
          terms_template: input.termsTemplate ?? DEFAULT_ESTIMATE_TERMS_TEMPLATE,
          profile_id: input.profileId ?? null,
          // Portal capability token, minted at creation so every new
          // estimate is shareable immediately. Without this only rows
          // touched by the backfill migration would have one, and any
          // estimate created afterwards would silently render "no
          // portal link yet" — caught when a token audit came back
          // 20/21 right after the migration.
          customer_token: crypto.randomUUID(),
          created_by: actorId,
        })
        .select()
        .single();

      if (!error) {
        const estimate = rowToEstimate(data as EstimateRow);
        if (lineItemsWithTotal.length > 0) {
          const { error: itemsError } = await supabase.from("estimate_items").insert(
            lineItemsWithTotal.map((li) => ({
              estimate_id: estimate.id,
              // REQUIRED by RLS. `estimate_items` has its own company_id
              // and the insert policy checks it; omitting it fails with
              // "new row violates row-level security policy". This was
              // dropped when the original app's query was ported —
              // invoice_items and change_order_line_items both set it,
              // estimate_items was the one that didn't.
              company_id: input.companyId,
              category: li.category,
              name: li.name,
              description: li.description,
              quantity: li.quantity,
              unit_price: li.unitPrice,
              unit: li.unit ?? null,
              total: li.total,
              taxable: li.taxable,
              group_name: li.groupName ?? null,
            }))
          );
          if (itemsError) throw new Error(`Failed to save estimate line items: ${itemsError.message}`);
        }
        return estimate;
      }

      // 23505 = unique_violation — a numbering race; retry with the next number.
      if (error.code === "23505") {
        lastError = error;
        continue;
      }
      throw new Error(`Failed to create estimate: ${error.message}`);
    }
    throw new Error(`Failed to create estimate after retrying a numbering conflict: ${(lastError as { message?: string })?.message ?? "unknown error"}`);
  }

  async function updateLineItems(estimateId: UUID, rawLineItems: Omit<EstimateLineItem, "id" | "total">[]): Promise<Estimate> {
    // A row with no description is saved under its category's default name.
    const lineItems = rawLineItems.map(withDefaultLineItemName);
    for (const li of lineItems) {
      const check = validationService.validateLineItem(li);
      if (!check.valid) throw new Error(check.issues.map((i) => i.message).join("; "));
    }

    // The parent's company_id — required on every child row by RLS.
    const { data: parent, error: parentError } = await supabase
      .from("estimates").select("company_id, estimate_type").eq("id", estimateId).single();
    if (parentError) throw new Error(`Failed to load estimate: ${parentError.message}`);
    const companyId = (parent as { company_id: string }).company_id;

    // A ROOFING estimate's scope lives in its roof areas; `estimate_items`
    // contributes nothing to its subtotal (see getScopeLines). Writing
    // here would create rows that are invisible to every total — the
    // exact defect that let a user edit a line item from $10 to $9 on a
    // roofing estimate, see it save, and watch the total never move.
    // Refused loudly rather than silently ignored, so a caller that
    // means to edit roofing scope is told where it actually lives.
    if ((parent as { estimate_type: string | null }).estimate_type === "roofing") {
      throw new Error(
        "This is a roofing estimate — its scope lives in roof areas, not line items. Edit it through the roof area editor (RoofingAreaService / EstimateAreaLineItemService)."
      );
    }

    const { error: deleteError } = await supabase.from("estimate_items").delete().eq("estimate_id", estimateId);
    if (deleteError) throw new Error(`Failed to update estimate line items: ${deleteError.message}`);

    const lineItemsWithTotal = lineItems.map((li) => ({ ...li, total: calculateLineItemTotal(li) }));
    if (lineItemsWithTotal.length > 0) {
      const { error: insertError } = await supabase.from("estimate_items").insert(
        lineItemsWithTotal.map((li) => ({
          estimate_id: estimateId,
          company_id: companyId,
          category: li.category,
          name: li.name,
          description: li.description,
          quantity: li.quantity,
          unit_price: li.unitPrice,
          unit: li.unit ?? null,
          total: li.total,
          taxable: li.taxable,
          group_name: li.groupName ?? null,
        }))
      );
      if (insertError) throw new Error(`Failed to save estimate line items: ${insertError.message}`);
    }

    return recalculateTotal(estimateId);
  }

  async function update(
    estimateId: UUID,
    changes: Partial<{ title: string | null; description: string | null; projectId: UUID; clientId: UUID | null; propertyId: UUID | null; markup: number; discount: number; taxRate: number; depositAmount: number; estimateType: "standard" | "roofing"; termsTemplate: EstimateTermsTemplateKey; profileId: UUID | null }>
  ): Promise<Estimate> {
    // Defense-in-depth: `changes`'s type already excludes subtotal/
    // total, so this can only fire if that type is loosened later (an
    // `as any` cast, a copy-paste from another update() signature,
    // etc.) — loudly reject rather than silently letting a derived
    // column be set to whatever a caller computed, which is exactly
    // the class of bug (a manually-maintained total) this whole
    // service exists to prevent. See this file's header comment.
    for (const forbidden of ["subtotal", "total", "revisedTotal"]) {
      if (forbidden in changes) {
        throw new Error(`EstimateService.update() cannot set "${forbidden}" — it is a derived value. Call recalculateTotal() instead.`);
      }
    }

    // An estimate's KIND is immutable once it has scope. Flipping
    // standard <-> roofing silently moves the total between two
    // different tables: a $10,000 standard estimate becomes $0 the
    // instant it is called "roofing" (its estimate_items stop counting
    // and it has no roof areas yet), and the reverse strands real
    // roofing scope. Nothing recalculates the OLD source afterwards, so
    // the damage is invisible until someone reads the total. Cheap to
    // forbid, expensive to detect.
    if (changes.estimateType !== undefined) {
      const { data: currentRow, error } = await supabase
        .from("estimates").select("estimate_type").eq("id", estimateId).single();
      if (error) throw new Error(`Failed to load estimate: ${error.message}`);
      const currentType = (currentRow as { estimate_type: string | null }).estimate_type ?? "standard";
      if (changes.estimateType !== currentType) {
        const existingScope = await getScopeLines(estimateId);
        if (existingScope.length > 0) {
          throw new Error(
            `This estimate already has scope recorded, so its type cannot be changed from "${currentType}" to "${changes.estimateType}". Its total is derived from ${currentType === "roofing" ? "roof areas" : "line items"}; switching would strand that scope. Create a new estimate instead.`
          );
        }
      }
    }

    if (changes.projectId !== undefined) {
      const { data: currentRow, error } = await supabase.from("estimates").select("company_id").eq("id", estimateId).single();
      if (error) throw new Error(`Failed to load estimate: ${error.message}`);
      const project = await projectService.getById(changes.projectId);
      if (!project) throw new Error("Project not found.");
      const ownership = validationService.validateCompanyOwnership({ payloadCompanyId: project.companyId, sessionCompanyId: (currentRow as { company_id: string }).company_id });
      if (!ownership.valid) throw new Error(ownership.issues[0]?.message ?? "This project does not belong to your company.");
    }

    if (changes.propertyId) {
      const { data: currentRow, error } = await supabase.from("estimates").select("company_id, client_id").eq("id", estimateId).single();
      if (error) throw new Error(`Failed to load estimate: ${error.message}`);
      const cur = currentRow as { company_id: string; client_id: string | null };
      await assertPropertyOwnership(changes.propertyId, cur.company_id, changes.clientId !== undefined ? changes.clientId : cur.client_id);
    }

    if (changes.markup !== undefined || changes.discount !== undefined) {
      const { data: currentRow, error } = await supabase
        .from("estimates").select("markup, discount").eq("id", estimateId).single();
      if (error) throw new Error(`Failed to load estimate: ${error.message}`);
      const current = currentRow as { markup: number; discount: number };
      const scope = await getScopeLines(estimateId);
      const subtotal = scope.reduce((sum, line) => sum + line.total, 0);
      const discountCheck = validateDiscount(
        subtotal,
        changes.markup ?? current.markup,
        changes.discount ?? current.discount
      );
      if (!discountCheck.valid) throw new Error(discountCheck.message);
    }

    const payload: Record<string, unknown> = {};
    if (changes.title !== undefined) payload.title = changes.title;
    if (changes.description !== undefined) payload.description = changes.description;
    if (changes.projectId !== undefined) payload.project_id = changes.projectId;
    if (changes.clientId !== undefined) payload.client_id = changes.clientId;
    if (changes.propertyId !== undefined) payload.property_id = changes.propertyId;
    if (changes.markup !== undefined) payload.markup = changes.markup;
    if (changes.discount !== undefined) payload.discount = changes.discount;
    if (changes.taxRate !== undefined) payload.tax_rate = changes.taxRate;
    if (changes.depositAmount !== undefined) payload.deposit_amount = changes.depositAmount;
    if (changes.estimateType !== undefined) payload.estimate_type = changes.estimateType;
    if (changes.termsTemplate !== undefined) payload.terms_template = changes.termsTemplate;
    if (changes.profileId !== undefined) payload.profile_id = changes.profileId;

    if (Object.keys(payload).length > 0) {
      const { error } = await supabase.from("estimates").update(payload).eq("id", estimateId);
      if (error) throw new Error(`Failed to update estimate: ${error.message}`);
    }

    if (changes.markup !== undefined || changes.discount !== undefined || changes.taxRate !== undefined) {
      return recalculateTotal(estimateId);
    }
    const { data, error } = await supabase.from("estimates").select("*").eq("id", estimateId).single();
    if (error) throw new Error(`Failed to load estimate: ${error.message}`);
    return rowToEstimate(data as EstimateRow);
  }

  /**
   * The ONE place `estimates.total` is ever written after creation —
   * a true source-of-truth REBUILD, never incremental math. Rebuilds
   * `subtotal`/`total` from scratch every time: fetches the estimate
   * row only for markup/discount/taxRate (the row's OWN prior `total`
   * is fetched incidentally but never read as an input below — it's
   * discarded, not added to or subtracted from), fetches every
   * CURRENTLY-ACTIVE line item fresh, and recomputes via
   * calculateSubtotal/calculateDocumentTotal. Change orders are never
   * read here and never contribute to this figure — an approved
   * change order's effect is ALWAYS the separate, derived "Revised
   * Total" (financialCalculations.calculateRevisedEstimateTotal =
   * this total + sum of approved change orders), computed at display
   * time by callers, never folded back into this column. Every
   * mutation that can affect this figure (updateLineItems, update()
   * when markup/discount/taxRate change, and every ChangeOrderService
   * mutation — create/update/approve/reject/delete/restore) calls
   * this same function afterward, so there is exactly one recalculation
   * formula and no caller ever increments/decrements a stored total.
   */
  /**
   * Public entry point for "something that can affect this estimate's
   * total just happened" (line items changed, markup/discount/tax
   * changed, a change order was created/approved/rejected/deleted/
   * restored). Thin wrapper over writeRecalculatedTotals — kept as a
   * separate named method because it's part of EstimateService's
   * public interface (every caller outside this file reaches
   * recalculation through here, never through writeRecalculatedTotals
   * directly, which stays private to this module).
   */
  async function recalculateTotal(estimateId: UUID): Promise<Estimate> {
    return writeRecalculatedTotals(estimateId);
  }

  async function changeStatus(estimateId: UUID, toStatus: EstimateStatus): Promise<ValidationResult & { estimate?: Estimate }> {
    const { data: currentRow, error } = await supabase.from("estimates").select("*").eq("id", estimateId).single();
    if (error) throw new Error(`Failed to load estimate: ${error.message}`);
    const current = rowToEstimate(currentRow as EstimateRow);

    const validation = validationService.validateEstimateStatusTransition(current.status, toStatus);
    if (!validation.valid) return validation;

    const { data, error: updateError } = await supabase.from("estimates").update({ status: toStatus }).eq("id", estimateId).select().single();
    if (updateError) throw new Error(`Failed to change estimate status: ${updateError.message}`);
    const estimate = rowToEstimate(data as EstimateRow);

    const actorId = await currentUserId();
    await auditService.recordStatusChange({
      companyId: estimate.companyId,
      entityTable: "estimates",
      entityId: estimate.id,
      fromStatus: current.status,
      toStatus,
      actorUserId: actorId,
    });

    return { valid: true, issues: [], estimate };
  }

  async function recordSignature(estimateId: UUID, signature: Estimate["signature"]): Promise<Estimate> {
    // SETTING a signature (signature is non-null) is atomically guarded
    // by `.is("signature", null)` — the request that actually wins the
    // update is the one whose WHERE clause still matched at write time,
    // not just whichever request happened to read "unsigned" first.
    // Two near-simultaneous sign attempts (a genuine risk this route
    // has: portal/sign/route.ts's own "already signed" check is a
    // separate SELECT before this write, not atomic with it — a
    // second request could pass that check before the first request's
    // write lands) now can't both silently "succeed," one overwriting
    // the other and each unaware the other happened — the loser gets
    // zero rows back and a clear error instead.
    //
    // CLEARING a signature (unsignEstimate, signature: null) has no
    // such guard — that's the legitimate un-sign flow, which by
    // definition runs against a row that currently HAS a signature.
    let query = supabase.from("estimates").update({ signature }).eq("id", estimateId);
    if (signature) query = query.is("signature", null);
    const { data, error } = await query.select().single();
    if (error) {
      // PGRST116 = "no rows returned" from .single() — exactly the
      // shape a lost signature race produces (the row exists, just
      // didn't match `signature IS NULL` anymore).
      if (signature && error.code === "PGRST116") {
        throw new Error("This estimate was already signed — by someone else, or in another tab. Refresh to see the current signature.");
      }
      throw new Error(`Failed to record signature: ${error.message}`);
    }
    return rowToEstimate(data as EstimateRow);
  }

  async function updateSignatureApproval(
    estimateId: UUID,
    patch: { pendingTotal?: { total: number; requestedAt: string } | null; approvedTotals?: { total: number; at: string }[] }
  ): Promise<Estimate> {
    const { data: row, error } = await supabase.from("estimates").select("signature").eq("id", estimateId).single();
    if (error) throw new Error(`Failed to load estimate: ${error.message}`);
    const current = (row as { signature: Estimate["signature"] }).signature;
    if (!current) throw new Error("This estimate is not signed.");
    const next = { ...current, ...patch };
    // Guarded on the signature still being there, so a signature removed in
    // another tab is never brought back by this write.
    const { data, error: updateError } = await supabase
      .from("estimates")
      .update({ signature: next })
      .eq("id", estimateId)
      .not("signature", "is", null)
      .select()
      .single();
    if (updateError) throw new Error(`Failed to update the signature approval: ${updateError.message}`);
    return rowToEstimate(data as EstimateRow);
  }

  /** Delete protection: financial history is permanent, so an estimate
   * that already has real financial activity attached must not be
   * deletable at all — not "deletable but the numbers get weird
   * later." Direct table existence checks (not a second copy of any
   * calculation, and not routed through InvoiceService/
   * ChangeOrderService, which would create a circular constructor
   * dependency — those services already depend on EstimateService).
   * Blocks on ANY non-deleted row, regardless of status: a draft
   * invoice or a pending change order is still real financial
   * activity someone would lose track of. */
  async function assertNoFinancialActivity(estimateId: UUID): Promise<void> {
    const [invoices, changeOrders, expenses] = await Promise.all([
      supabase.from("invoices").select("id").eq("estimate_id", estimateId).is("deleted_at", null).limit(1),
      supabase.from("change_orders").select("id").eq("estimate_id", estimateId).is("deleted_at", null).limit(1),
      supabase.from("estimate_expenses").select("id").eq("estimate_id", estimateId).is("deleted_at", null).limit(1),
    ]);
    if (invoices.error) throw new Error(`Failed to check invoices: ${invoices.error.message}`);
    if (changeOrders.error) throw new Error(`Failed to check change orders: ${changeOrders.error.message}`);
    if (expenses.error) throw new Error(`Failed to check expenses: ${expenses.error.message}`);

    if ((invoices.data?.length ?? 0) > 0) {
      throw new Error("Cannot delete this estimate: it has an active invoice (and possibly payments). Delete the invoice first if it was created in error.");
    }
    if ((changeOrders.data?.length ?? 0) > 0) {
      throw new Error("Cannot delete this estimate: it has an active change order.");
    }
    if ((expenses.data?.length ?? 0) > 0) {
      throw new Error("Cannot delete this estimate: it has recorded expenses attached to it.");
    }
  }

  async function softDelete(estimateId: UUID, reason: string): Promise<void> {
    const validation = validationService.validateDeleteReason(reason);
    if (!validation.valid) throw new Error(validation.issues[0]?.message ?? "A delete reason is required.");
    await assertNoFinancialActivity(estimateId);

    const actorId = await currentUserId();
    const { error } = await supabase
      .from("estimates")
      .update({ deleted_at: new Date().toISOString(), deleted_by: actorId, delete_reason: reason })
      .eq("id", estimateId);

    if (error) throw new Error(`Failed to delete estimate: ${error.message}`);
  }

  async function restore(estimateId: UUID): Promise<void> {
    const { error } = await supabase.from("estimates").update({ deleted_at: null, deleted_by: null, delete_reason: null }).eq("id", estimateId);
    if (error) throw new Error(`Failed to restore estimate: ${error.message}`);
  }

  async function closeOut(estimateId: UUID, reason: CloseOutReason): Promise<Estimate> {
    const current = await getById(estimateId);
    if (!current) throw new Error("Estimate not found.");
    if (current.closedOutAt) return current;
    if (!CLOSABLE_ESTIMATE_STATUSES.includes(current.status)) {
      throw new Error("This estimate has been turned into an invoice; it leaves the active list on its own.");
    }
    const { data, error } = await supabase
      .from("estimates")
      .update({ closed_out_at: new Date().toISOString(), closed_out_reason: reason })
      .eq("id", estimateId)
      .is("closed_out_at", null)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Failed to close out estimate: ${error.message}`);
    return data ? rowToEstimate(data as EstimateRow) : ((await getById(estimateId)) ?? current);
  }

  async function reopen(estimateId: UUID): Promise<Estimate> {
    const { data, error } = await supabase
      .from("estimates")
      .update({ closed_out_at: null, closed_out_reason: null })
      .eq("id", estimateId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Failed to reopen estimate: ${error.message}`);
    if (!data) throw new Error("Estimate not found.");
    return rowToEstimate(data as EstimateRow);
  }

  async function markJobComplete(estimateId: UUID): Promise<Estimate> {
    const current = await getById(estimateId);
    if (!current) throw new Error("Estimate not found.");
    if (current.jobCompletedAt) return current;
    const actorId = await currentUserId();
    const { data, error } = await supabase
      .from("estimates")
      .update({ job_completed_at: new Date().toISOString(), job_completed_by: actorId })
      .eq("id", estimateId)
      .is("job_completed_at", null)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Failed to mark the job complete: ${error.message}`);
    return data ? rowToEstimate(data as EstimateRow) : ((await getById(estimateId)) ?? current);
  }

  async function undoJobComplete(estimateId: UUID): Promise<Estimate> {
    const { data, error } = await supabase
      .from("estimates")
      .update({ job_completed_at: null, job_completed_by: null })
      .eq("id", estimateId)
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Failed to reopen the job: ${error.message}`);
    if (!data) throw new Error("Estimate not found.");
    return rowToEstimate(data as EstimateRow);
  }

  const LIST_PAGE_SORT_COLUMN: Record<string, string> = {
    createdAt: "created_at",
    updatedAt: "updated_at",
    total: "total",
    estimateNumber: "estimate_number",
  };

  /** The estimates in one filter of the list. EstimateService.listPage says
   * what each filter means. The `!estimates_project_id_fkey` hints are needed:
   * projects also points back at estimates (legacy_estimate_id). */
  function listQuery(companyId: UUID, lifecycle: EstimateListLifecycle, estimateType: "all" | "standard" | "roofing", head = false) {
    let query = supabase
      .from("estimates")
      .select(
        `${LIST_ROW_COLUMNS}, project:projects!estimates_project_id_fkey(id, name, status), archived:projects!estimates_project_id_fkey(id), client:clients(id, name), estimate_emails(id), live_invoices:invoices!invoices_estimate_id_fkey(id, total, invoice_payments(amount, deleted_at))`,
        { count: "exact", head }
      )
      .is("live_invoices.deleted_at", null)
      .not("live_invoices.lifecycle_status", "in", "(void,cancelled)")
      .eq("archived.status", "archived")
      .eq("company_id", companyId)
      .is("deleted_at", null);
    if (estimateType !== "all") query = query.eq("estimate_type", estimateType);

    const unanswered = `(${UNANSWERED_ESTIMATE_STATUSES.join(",")})`;
    const cutoff = quietCutoff();
    if (lifecycle === "all") return query;
    if (lifecycle === "inactive") {
      return query.or(`closed_out_at.not.is.null,and(status.in.${unanswered},updated_at.lt.${cutoff},live_invoices.is.null)`);
    }
    if (lifecycle === "done") {
      return query.or(
        `closed_out_at.not.is.null,status.in.(rejected,converted_to_invoice),live_invoices.not.is.null,archived.not.is.null,and(status.in.${unanswered},updated_at.lt.${cutoff})`
      );
    }
    query = query
      .is("closed_out_at", null)
      .is("live_invoices", null)
      .is("archived", null)
      .or(`status.eq.approved,and(status.in.${unanswered},updated_at.gte.${cutoff})`);
    if (lifecycle === "draft") return query.eq("status", "draft").is("estimate_emails", null);
    if (lifecycle === "sent") return query.or("status.in.(sent,viewed),and(status.eq.draft,estimate_emails.not.is.null)");
    if (lifecycle === "signed") return query.eq("status", "approved");
    return query;
  }

  async function listCounts(companyId: UUID, estimateType: "all" | "standard" | "roofing" = "all") {
    const count = async (lifecycle: EstimateListLifecycle) => {
      const { count: n, error } = await listQuery(companyId, lifecycle, estimateType, true);
      if (error) throw new Error(`Failed to count estimates: ${error.message}`);
      return n ?? 0;
    };
    const [draft, sent, signed, done] = await Promise.all([count("draft"), count("sent"), count("signed"), count("done")]);
    return { open: draft + sent + signed, draft, sent, signed, done };
  }

  async function listPage(params: {
    companyId: UUID;
    lifecycle: EstimateListLifecycle;
    estimateType?: "all" | "standard" | "roofing";
    search?: string;
    sortKey?: "createdAt" | "updatedAt" | "total" | "estimateNumber";
    sortDir?: "asc" | "desc";
    page: number;
    pageSize: number;
  }) {
    const { companyId, lifecycle, estimateType = "all", search, sortKey = "createdAt", sortDir = "desc", page, pageSize } = params;

    let query = listQuery(companyId, lifecycle, estimateType);

    // Characters that would change PostgREST's .or() filter are dropped.
    const q = search?.trim().replace(/[(),"\\]/g, "");
    if (q) {
      const named = (table: "clients" | "projects") =>
        supabase.from(table).select("id").eq("company_id", companyId).ilike("name", `%${q}%`).limit(200);
      const [clients, projects] = await Promise.all([named("clients"), named("projects")]);
      const failed = clients.error ?? projects.error;
      if (failed) throw new Error(`Failed to search estimates: ${failed.message}`);
      const ids = (found: { id: string }[] | null) => (found ?? []).map((r) => r.id).join(",");
      query = query.or(
        `estimate_number.ilike.%${q}%,title.ilike.%${q}%,client_id.in.(${ids(clients.data)}),project_id.in.(${ids(projects.data)})`
      );
    }

    // Finished jobs still waiting for an invoice come first.
    if (lifecycle === "signed" && sortKey === "createdAt") {
      query = query.order("job_completed_at", { ascending: false, nullsFirst: false });
    }
    query = query.order(LIST_PAGE_SORT_COLUMN[sortKey] ?? "created_at", { ascending: sortDir === "asc" });

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);

    const { data, error, count } = await query;
    if (error) throw new Error(`Failed to list estimates: ${error.message}`);

    type JoinedRow = Pick<
      EstimateRow,
      | "id" | "project_id" | "client_id" | "estimate_number" | "title" | "status" | "total" | "estimate_type"
      | "created_at" | "updated_at" | "closed_out_at" | "closed_out_reason" | "job_completed_at"
    > & {
      project: { id: string; name: string; status: string } | null;
      client: { id: string; name: string } | null;
      live_invoices: { total: number | string | null; invoice_payments: { amount: number | string; deleted_at: string | null }[] | null }[] | null;
    } & FactsRow;
    const rows = ((data ?? []) as unknown as JoinedRow[]).map((row) => ({
      id: row.id,
      projectId: row.project_id,
      clientId: row.client_id,
      estimateNumber: row.estimate_number,
      title: row.title,
      status: row.status as EstimateStatus,
      total: row.total,
      estimateType: row.estimate_type,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? row.created_at,
      closedOutAt: row.closed_out_at ?? null,
      closedOutReason: (row.closed_out_reason as CloseOutReason | null | undefined) ?? null,
      jobCompletedAt: row.job_completed_at ?? null,
      projectName: row.project?.name ?? null,
      projectStatus: (row.project?.status as ProjectStatus | null) ?? null,
      clientName: row.client?.name ?? null,
      ...rowToFacts(row),
      paid: invoicesPaid(
        (row.live_invoices ?? []).map((i) => ({
          total: Number(i.total ?? 0),
          paid: (i.invoice_payments ?? []).filter((p) => !p.deleted_at).reduce((t, p) => t + Number(p.amount), 0),
        }))
      ),
    }));

    return { rows, total: count ?? 0 };
  }

  async function factsFor(estimateIds: UUID[]): Promise<Map<UUID, EstimateFacts>> {
    if (estimateIds.length === 0) return new Map();
    const { data, error } = await supabase
      .from("estimates")
      .select(`id, ${FACTS_EMBED}`)
      .in("id", estimateIds)
      .is("live_invoices.deleted_at", null)
      .not("live_invoices.lifecycle_status", "in", "(void,cancelled)");
    if (error) throw new Error(`Failed to load estimates: ${error.message}`);
    return new Map((data as unknown as ({ id: UUID } & FactsRow)[]).map((row) => [row.id, rowToFacts(row)]));
  }

  /** See EstimateService.propertyIdsFor. Never throws. */
  async function propertyIdsFor(estimateIds: UUID[]): Promise<Map<UUID, UUID>> {
    const out = new Map<UUID, UUID>();
    if (estimateIds.length === 0) return out;
    const { data, error } = await supabase.from("estimates").select("id, property_id").in("id", estimateIds);
    if (error || !data) return out;
    for (const row of data as { id: string; property_id: string | null }[]) {
      if (row.property_id) out.set(row.id, row.property_id);
    }
    return out;
  }

  /** A property must belong to the same company and, when the estimate
   * has a client, to that client. Same rule as ProjectService. */
  async function assertPropertyOwnership(propertyId: UUID | null | undefined, companyId: UUID, clientId: UUID | null): Promise<void> {
    if (!propertyId) return;
    const { data, error } = await supabase.from("properties").select("company_id, client_id").eq("id", propertyId).is("deleted_at", null).maybeSingle();
    if (error) throw new Error(`Failed to check property: ${error.message}`);
    const row = data as { company_id: string; client_id: string } | null;
    if (!row || row.company_id !== companyId) throw new Error("This property does not belong to your company.");
    if (clientId && row.client_id !== clientId) throw new Error("This property belongs to a different client.");
  }

  return { getById, listForProject, listForProjects, listByIds, list, listDeleted, listTitles, listSummaries, propertyIdsFor, countsByStatus, create, getScopeLines, updateLineItems, update, recalculateTotal, changeStatus, recordSignature, updateSignatureApproval, softDelete, restore, closeOut, reopen, markJobComplete, undoJobComplete, listPage, listCounts, factsFor, listLineItemsForEstimates };
}
