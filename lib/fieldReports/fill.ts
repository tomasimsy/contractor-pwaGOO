/**
 * Submit fills the estimate: the agent's one Submit click carries the
 * report into a DRAFT estimate for the office to check before it goes out.
 *
 * - Roof estimates: one $0 roof area per defect not already there (title,
 *   found, corrected), plus a "From field report" area holding the Scope
 *   text and one line per money entry, labor and travel. Each defect's
 *   photos are filed under its area.
 * - Standard estimates: the same lines as line items grouped
 *   "From field report", after one $0 line for the Scope text and one per
 *   defect (found, corrected or recommended repair).
 * Submitting again replaces the "From field report" lines, never doubles them,
 * and updates the defect wording the office has not changed (defectAreas.ts).
 * Defects the agent removed come off at once and on Submit (removeDeletedDefects),
 * until the customer has signed.
 * Otherwise sent / signed estimates are left alone (a new total would reach the customer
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
import { defectActionLabel } from "@/lib/fieldTicket";
import { REPORT_AREA, defectAreaRows, defectText, planAreaPhotos, planAreaUpdates, planRemovedDefects, planReportNotes, reportNotes, titleOf, type AreaText, type Defect, type OnEstimate, type ReportNote, type Written } from "./defectAreas";

export type FillResult = { filled: false; reason: "not_draft" | "nothing" } | { filled: true; lines: number; areas: number };

export async function fillEstimateFromReport(admin: SupabaseClient, estimateId: string, companyId: string): Promise<FillResult> {
  const { data: est, error } = await admin
    .from("estimates").select("id, company_id, estimate_type, field_ticket_type, status").eq("id", estimateId).eq("company_id", companyId).maybeSingle();
  if (error || !est) throw new Error(error?.message ?? "Estimate not found");
  if (est.status !== "draft") return { filled: false, reason: "not_draft" };

  const [sheet, defects, team, crew] = await Promise.all([
    admin.from("field_job_sheets").select("body, rates").eq("estimate_id", estimateId).maybeSingle(),
    admin.from("field_job_defects").select("id, title, found, corrected").eq("estimate_id", estimateId).is("deleted_at", null).order("created_at"),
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
    const notes = reportNotes((defects.data ?? []) as Defect[], scope, defectActionLabel(est.field_ticket_type));
    if (!lines.length && !notes.length) return { filled: false, reason: "nothing" };
    const [current, written] = await Promise.all([services.estimateService.getById(estimateId), lastNotes(admin, companyId, estimateId)]);
    const { kept: keep, fresh, record } = planReportNotes(notes, current?.lineItems ?? [], written);
    await services.estimateService.updateLineItems(estimateId, [
      ...keep.map((li) => ({ category: li.category, name: li.name, description: li.description, quantity: li.quantity, unitPrice: li.unitPrice, unit: li.unit ?? null, taxable: li.taxable, groupName: li.groupName ?? null })),
      ...fresh.map((n) => ({ category: "other" as const, name: n.name, description: n.description, quantity: 1, unitPrice: 0, unit: null, taxable: false, groupName: REPORT_AREA })),
      ...lines.map((l) => ({ ...l, groupName: REPORT_AREA })),
    ]);
    const { error: rErr } = await admin.from("audit_logs").insert({
      company_id: companyId, action: "update", entity_table: "estimate_items", entity_id: estimateId, new_values: { source: SOURCE, notes: record },
    });
    if (rErr) console.error("field report wording record failed", rErr);
    return { filled: true, lines: lines.length + fresh.length, areas: 0 };
  }

  const { data: allAreas, error: aErr } = await admin
    .from("estimate_areas").select("id, area_name, defect, location, corrective_action, sequence_number, updated_by, area_total, deleted_at").eq("estimate_id", estimateId);
  if (aErr) throw new Error(aErr.message);
  const areas = (allAreas ?? []).filter((a) => !a.deleted_at);
  const defectAreas = ((allAreas ?? []) as AreaText[]).filter((a) => a.area_name !== REPORT_AREA);
  const { updates, fresh, matched } = planAreaUpdates((defects.data ?? []) as Defect[], defectAreas, await lastWritten(admin, companyId, defectAreas.map((a) => a.id)));
  const rows = defectAreaRows(fresh, areas, estimateId, companyId);
  if (rows.length) {
    const { error: iErr } = await admin.from("estimate_areas").insert(rows);
    if (iErr) throw new Error(iErr.message);
  }
  const changed = await Promise.all(updates.map((u) => admin.from("estimate_areas").update(u.changes).eq("id", u.areaId)));
  const uFail = changed.find((c) => c.error)?.error;
  if (uFail) throw new Error(uFail.message);
  await recordWritten(admin, companyId, [
    ...updates.map((u) => ({ action: "update", areaId: u.areaId, written: u.written })),
    ...rows.map((r) => ({
      action: "create",
      areaId: r.id,
      written: { defect_id: fresh.find((d) => defectText(d) === r.defect)?.id ?? "", area_name: r.area_name, defect: r.defect, corrective_action: r.corrective_action },
    })),
  ]);
  await fileDefectPhotos(admin, estimateId, companyId, [
    ...matched,
    ...rows.map((r) => ({ areaId: r.id, defectId: fresh.find((d) => defectText(d) === r.defect)?.id ?? "" })),
  ]);

  let added = 0;
  if (lines.length || scope) {
    const total = Math.round(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) * 100) / 100;
    let areaId = areas.find((a) => a.area_name === REPORT_AREA)?.id as string | undefined;
    if (areaId) {
      const { error: uErr } = await admin.from("estimate_areas").update({ scope_items: scope || null, area_total: total }).eq("id", areaId);
      if (uErr) throw new Error(uErr.message);
    } else {
      areaId = crypto.randomUUID();
      const seq = Math.max(0, ...[...areas, ...rows].map((a) => Number(a.sequence_number) || 0)) + 1;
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
  if (!rows.length && !updates.length && !lines.length && !scope) return { filled: false, reason: "nothing" };
  await services.estimateService.recalculateTotal(estimateId);
  return { filled: true, lines: lines.length, areas: rows.length + added };
}

/**
 * Takes defects the agent removed off the estimate. Only $0 text goes, so the
 * total can't change and a sent estimate is safe too. Once signed, or once the
 * office priced it, it stays: `left` names those for the office.
 */
export async function removeDeletedDefects(admin: SupabaseClient, estimateId: string, companyId: string): Promise<{ left: Defect[] }> {
  const [{ data: est, error }, { data: all, error: dErr }] = await Promise.all([
    admin.from("estimates").select("estimate_type, field_ticket_type, status, signature").eq("id", estimateId).eq("company_id", companyId).maybeSingle(),
    admin.from("field_job_defects").select("id, title, found, corrected, deleted_at").eq("estimate_id", estimateId),
  ]);
  if (error || dErr || !est) throw new Error((error ?? dErr)?.message ?? "Estimate not found");
  const removed = (all ?? []).filter((d) => d.deleted_at) as Defect[];
  const live = (all ?? []).filter((d) => !d.deleted_at) as Defect[];
  if (!removed.length) return { left: [] };

  const roof = est.estimate_type === "roofing";
  let items: OnEstimate[];
  if (roof) {
    const { data, error: aErr } = await admin.from("estimate_areas").select("id, area_name, defect, area_total").eq("estimate_id", estimateId).is("deleted_at", null);
    if (aErr) throw new Error(aErr.message);
    const areas = (data ?? []).filter((a) => a.area_name !== REPORT_AREA);
    const written = await lastWritten(admin, companyId, areas.map((a) => a.id));
    items = areas.map((a) => ({ id: a.id, priced: !!Number(a.area_total), title: titleOf(a.defect), text: a.defect, defectId: written.get(a.id)?.defect_id || null }));
  } else {
    const [{ data, error: lErr }, notes] = await Promise.all([
      admin.from("estimate_items").select("id, name, description, unit_price").eq("estimate_id", estimateId).is("deleted_at", null),
      lastNotes(admin, companyId, estimateId),
    ]);
    if (lErr) throw new Error(lErr.message);
    items = (data ?? []).map((l) => ({
      id: l.id, priced: !!Number(l.unit_price), title: l.name, text: l.description,
      defectId: notes.find((n) => n.name === l.name && n.description === l.description)?.id ?? notes.find((n) => n.name === l.name || (!!n.description && n.description === l.description))?.id ?? null,
    }));
  }
  // Areas made before Found moved under Defect hold the name alone.
  const textsOf = (d: Defect) => (roof ? [defectText(d), d.title] : reportNotes([d], "", defectActionLabel(est.field_ticket_type)).map((n) => n.description));
  const { off, left } = planRemovedDefects(removed, live, items, textsOf);
  if (est.signature || !["draft", "sent", "viewed"].includes(est.status)) {
    return { left: [...left, ...planRemovedDefects(removed, live, items.filter((i) => off.includes(i.id)).map((i) => ({ ...i, priced: true })), textsOf).left] };
  }
  if (off.length) {
    const { error: rErr } = await admin.from(roof ? "estimate_areas" : "estimate_items").update({ deleted_at: new Date().toISOString() }).in("id", off);
    if (rErr) throw new Error(rErr.message);
  }
  return { left };
}

/** Files each defect's photos under its roof area, where the portal and PDF show them. */
async function fileDefectPhotos(admin: SupabaseClient, estimateId: string, companyId: string, pairs: Array<{ areaId: string; defectId: string }>) {
  const areaOf = new Map(pairs.filter((p) => p.defectId).map((p) => [p.defectId, p.areaId]));
  if (!areaOf.size) return;
  const [photos, filed] = await Promise.all([
    admin.from("estimate_photos").select("defect_id, storage_path, photo_type, display_order")
      .eq("estimate_id", estimateId).in("defect_id", [...areaOf.keys()]).is("deleted_at", null).order("display_order"),
    // Removed ones too, so a photo the office took off an area stays off.
    admin.from("estimate_area_photos").select("id, estimate_area_id, storage_path, photo_type").in("estimate_area_id", [...areaOf.values()]),
  ]);
  if (photos.error || filed.error) throw new Error((photos.error ?? filed.error)!.message);
  const plan = planAreaPhotos(photos.data ?? [], areaOf, filed.data ?? []);
  const done = await Promise.all([
    ...(plan.add.length ? [admin.from("estimate_area_photos").insert(plan.add.map((p) => ({ ...p, company_id: companyId })))] : []),
    ...plan.retag.map((p) => admin.from("estimate_area_photos").update({ photo_type: p.photo_type }).eq("id", p.id)),
  ]);
  const failed = done.find((d) => d.error)?.error;
  if (failed) throw new Error(failed.message);
}

const SOURCE = "field_report";

/** What Submit last wrote into each area, newest entry first. A failed read stops the fill: guessing could overwrite the office's text. */
async function lastWritten(admin: SupabaseClient, companyId: string, areaIds: string[]): Promise<Map<string, Written>> {
  const out = new Map<string, Written>();
  if (!areaIds.length) return out;
  const { data, error } = await admin
    .from("audit_logs").select("entity_id, new_values")
    .eq("company_id", companyId).eq("entity_table", "estimate_areas").in("entity_id", areaIds)
    .eq("new_values->>source", SOURCE).order("occurred_at", { ascending: false });
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Array<{ entity_id: string; new_values: Written }>) {
    if (!out.has(row.entity_id)) out.set(row.entity_id, row.new_values);
  }
  return out;
}

/** The text lines Submit last wrote on a standard estimate. */
async function lastNotes(admin: SupabaseClient, companyId: string, estimateId: string): Promise<ReportNote[]> {
  const { data, error } = await admin
    .from("audit_logs").select("new_values")
    .eq("company_id", companyId).eq("entity_table", "estimate_items").eq("entity_id", estimateId)
    .eq("new_values->>source", SOURCE).order("occurred_at", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0]?.new_values as { notes?: ReportNote[] } | undefined)?.notes ?? [];
}

async function recordWritten(admin: SupabaseClient, companyId: string, entries: Array<{ action: string; areaId: string; written: Written }>) {
  if (!entries.length) return;
  const { error } = await admin.from("audit_logs").insert(entries.map((e) => ({
    company_id: companyId, action: e.action, entity_table: "estimate_areas", entity_id: e.areaId, new_values: { source: SOURCE, ...e.written },
  })));
  // The wording is saved. Without this record the next Submit is only more careful.
  if (error) console.error("field report wording record failed", error);
}
