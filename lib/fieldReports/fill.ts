/**
 * Submit fills the estimate: the agent's one Submit click carries the
 * report into a DRAFT estimate for the office to check before it goes out.
 *
 * - Roof estimates: one $0 roof area per defect not already there (title,
 *   found, corrected), plus a "From field report" area holding the Scope
 *   text and one line per money entry, labor and travel.
 * - Standard estimates: the same lines as line items grouped
 *   "From field report".
 * Submitting again replaces the "From field report" lines, never doubles them.
 * Sent / signed estimates are left alone (a new total would reach the customer
 * before the office looked); the Report summary note still has the numbers.
 *
 * Runs on the server with the service role, after the route checked the
 * caller is on the job: field agents can't write priced tables under RLS.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { catalogItem } from "@/lib/fieldCatalog";
import { parseRates, parseSheet, sheetRates } from "@/lib/fieldShorthand";
import { reportQuoteLines } from "@/lib/quickQuote";
import { createServerAppServices } from "@/lib/services/server";
import { createSupabaseEstimateAreaLineItemService } from "@/lib/services/supabase/estimateAreaLineItemService";
import { createValidationService } from "@/lib/services/validationService";
import { defectAreaRows, type Defect } from "./defectAreas";

export const REPORT_AREA = "From field report";

export type FillResult = { filled: false; reason: "not_draft" | "nothing" } | { filled: true; lines: number; areas: number };

export async function fillEstimateFromReport(admin: SupabaseClient, estimateId: string, companyId: string): Promise<FillResult> {
  const { data: est, error } = await admin
    .from("estimates").select("id, company_id, estimate_type, status").eq("id", estimateId).eq("company_id", companyId).maybeSingle();
  if (error || !est) throw new Error(error?.message ?? "Estimate not found");
  if (est.status !== "draft") return { filled: false, reason: "not_draft" };

  const [sheet, defects, team, crew] = await Promise.all([
    admin.from("field_job_sheets").select("body, rates").eq("estimate_id", estimateId).maybeSingle(),
    admin.from("field_job_defects").select("title, found, corrected").eq("estimate_id", estimateId).is("deleted_at", null).order("created_at"),
    admin.from("estimate_team_members").select("id", { count: "exact", head: true }).eq("estimate_id", estimateId).is("deleted_at", null),
    admin.from("estimate_employees").select("id", { count: "exact", head: true }).eq("estimate_id", estimateId),
  ]);
  // Same default tech count the agent's page uses: everyone on the job.
  const people = Math.max(1, (team.count ?? 0) + (crew.count ?? 0));
  const parsed = parseSheet(sheet.data?.body ?? "", catalogItem);
  const lines = reportQuoteLines(parsed, sheetRates(parsed, parseRates(sheet.data?.rates, people)));
  const scope = parsed.notes.join("\n");
  const services = createServerAppServices(admin);

  if (est.estimate_type !== "roofing") {
    if (!lines.length) return { filled: false, reason: "nothing" };
    const current = await services.estimateService.getById(estimateId);
    const keep = (current?.lineItems ?? []).filter((li) => li.groupName !== REPORT_AREA);
    await services.estimateService.updateLineItems(estimateId, [
      ...keep.map((li) => ({ category: li.category, name: li.name, description: li.description, quantity: li.quantity, unitPrice: li.unitPrice, unit: li.unit ?? null, taxable: li.taxable, groupName: li.groupName ?? null })),
      ...lines.map((l) => ({ ...l, groupName: REPORT_AREA })),
    ]);
    return { filled: true, lines: lines.length, areas: 0 };
  }

  const { data: areas, error: aErr } = await admin
    .from("estimate_areas").select("id, area_name, defect, sequence_number").eq("estimate_id", estimateId).is("deleted_at", null);
  if (aErr) throw new Error(aErr.message);
  const rows = defectAreaRows((defects.data ?? []) as Defect[], areas ?? [], estimateId, companyId);
  if (rows.length) {
    const { error: iErr } = await admin.from("estimate_areas").insert(rows);
    if (iErr) throw new Error(iErr.message);
  }

  let added = 0;
  if (lines.length || scope) {
    const total = Math.round(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) * 100) / 100;
    let areaId = (areas ?? []).find((a) => a.area_name === REPORT_AREA)?.id as string | undefined;
    if (areaId) {
      const { error: uErr } = await admin.from("estimate_areas").update({ scope_items: scope || null, area_total: total }).eq("id", areaId);
      if (uErr) throw new Error(uErr.message);
    } else {
      areaId = crypto.randomUUID();
      const seq = Math.max(0, ...[...(areas ?? []), ...rows].map((a) => Number(a.sequence_number) || 0)) + 1;
      const { error: cErr } = await admin.from("estimate_areas").insert({
        id: areaId, estimate_id: estimateId, company_id: companyId, area_name: REPORT_AREA, sequence_number: seq,
        scope_items: scope || null, area_total: total, quantity: 1,
        material_cost: 0, labor_cost: 0, tax: 0, estimated_repair_cost: 0,
      });
      if (cErr) throw new Error(cErr.message);
      added = 1;
    }
    await createSupabaseEstimateAreaLineItemService(admin, createValidationService()).replaceForArea(
      areaId, companyId, lines.map((l, i) => ({ ...l, areaId: areaId!, companyId, sequenceNumber: i })),
    );
  }
  if (!rows.length && !lines.length && !scope) return { filled: false, reason: "nothing" };
  await services.estimateService.recalculateTotal(estimateId);
  return { filled: true, lines: lines.length, areas: rows.length + added };
}
