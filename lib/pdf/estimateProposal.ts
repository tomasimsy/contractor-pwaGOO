/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase rows are loosely shaped and rendered straight into HTML templates; typing every column here is a separate job. */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatCurrency, formatDate, renderSignature, renderCompanyHeaderBlock, renderCompanyFooterBlock, renderCompanySignatureLine,
  labelValueBlock, statTile, beforeAfterPhotos,
} from "@/lib/pdf/pdfLayout";
import {
  getCompanySettingsByCompanyId, mergeCompanyDefaults, mergeProfileOverrides, getCompanyProfileById,
  type CompanySettings,
} from "@/lib/company";
import { calculateDocumentTotal, sumApprovedChangeOrderRevenue } from "@/lib/services/financialCalculations";
import { formatPropertyAddress } from "@/lib/services/propertyService";
import { escapeHtml } from "@/lib/html";
import { areaQuantity, customerCompany, customerGroupName, isNoteLine, isOtherAddress, photosNotInAreas } from "@/lib/customerView";
import { portalLogoUrl, portalPhotoUrl } from "@/lib/portalImages";
import { isFilledAreaLineItem } from "@/lib/services/areaLineItemDisplay";
import { roofAreaSubtotal, isPricedArea, showsAreaSubtotals } from "@/lib/services/areaSubtotals";
import {
  getEstimateTermsTemplate, overrideForTemplateKey, renderTermsBodyHtml, DEFAULT_ESTIMATE_TERMS_TEMPLATE,
  SHOW_TERMS_ON_CUSTOMER_PROPOSAL,
  type EstimateTermsTemplateKey,
} from "@/lib/estimateTerms";

/**
 * Estimate proposal HTML — the ONE template both the browser "Save as
 * PDF" route (app/api/estimates/[id]/pdf/route.ts) and the "Email
 * Customer" send flow (lib/email/sendEstimateEmail.ts) render through.
 * Extracted from what used to be the entire PDF route so a customer
 * can never receive an emailed PDF that looks different from what
 * staff see when they preview it — one data loader, one template, two
 * consumers.
 *
 * loadEstimateProposalData does every query/calculation exactly as the
 * original route did (nothing recomputed differently); renderProposalHtml
 * is a pure function over that data — no I/O, no Supabase.
 */

/** The property the estimate is for, as one line: the estimate's own
 * property (estimates.property_id), else its job's. Null when neither has
 * one, or when the caller cannot read properties (e.g. the customer
 * portal's anonymous link), in which case the PDF simply omits the line. */
async function loadJobPropertyAddress(
  supabase: SupabaseClient,
  projectId: string | null | undefined,
  estimatePropertyId?: string | null
): Promise<string | null> {
  let propertyId = estimatePropertyId ?? null;
  if (!propertyId) {
    if (!projectId) return null;
    const { data: project } = await supabase.from("projects").select("*").eq("id", projectId).maybeSingle();
    propertyId = (project as { property_id?: string | null } | null)?.property_id ?? null;
  }
  if (!propertyId) return null;
  const { data: property } = await supabase
    .from("properties")
    .select("nickname, street, city, state, zip")
    .eq("id", propertyId)
    .maybeSingle();
  return property ? formatPropertyAddress(property as { nickname: string | null; street: string | null; city: string | null; state: string | null; zip: string | null }) : null;
}

async function loadJobProjectName(supabase: SupabaseClient, projectId: string | null | undefined): Promise<string | null> {
  if (!projectId) return null;
  const { data: project } = await supabase.from("projects").select("name").eq("id", projectId).maybeSingle();
  return (project as { name?: string | null } | null)?.name ?? null;
}

/** Labor / Material / Travel rows under one roof area. Pass only the rows
 * that should show (see isFilledAreaLineItem). Empty string when there are
 * none, so an area without filled rows renders exactly as it did before. */
function areaLineItemsTableHtml(rows: Array<Record<string, any>>): string {
  if (rows.length === 0) return "";
  const categoryLabel = (c?: string | null) => (c ? c.charAt(0).toUpperCase() + c.slice(1) : "");
  const cell = "padding:4px 6px; border-bottom:1px solid #eef0f2; font-size:11px; color:#374151;";
  const head = "text-align:left; font-size:10px; color:#6b7280; text-transform:uppercase; padding:4px 6px; border-bottom:1px solid #d1d5db;";
  const body = rows
    .map(
      (li) => `
        <tr>
          <td style="${cell}">${escapeHtml(categoryLabel(li.category))}</td>
          <td style="${cell}">${escapeHtml(li.name)}</td>
          <td style="${cell}">${escapeHtml(li.quantity || 0)} ${escapeHtml(li.unit || "")}</td>
          <td style="${cell}">${formatCurrency(li.unit_price || 0)}</td>
          <td style="${cell} text-align:right; font-weight:600;">${formatCurrency(li.total || 0)}</td>
        </tr>`
    )
    .join("");
  return `
    <table style="width:100%; border-collapse:collapse; margin-top:12px;">
      <thead>
        <tr>
          <th style="${head}">Type</th>
          <th style="${head}">Item</th>
          <th style="${head}">Qty</th>
          <th style="${head}">Unit Price</th>
          <th style="${head} text-align:right;">Total</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>`;
}

/** Under the signature: a total changed after signing is either waiting for
 * the customer's approval or was approved by them (lib/services/totalApproval.ts).
 * Nothing for an estimate whose total never changed. */
function renderTotalApprovalNote(estimate: Record<string, any>): string {
  const sig = estimate.signature;
  if (!sig || typeof sig !== "object") return "";
  const total = Number(estimate.total ?? 0);
  const pending = sig.pendingTotal;
  const note = (text: string) => `<p style="margin-top:6px; font-size:10.5px; color:#6b7280;">${escapeHtml(text)}</p>`;
  if (pending && typeof pending.total === "number" && Math.round(pending.total * 100) === Math.round(total * 100)) {
    return note(`New total ${formatCurrency(total)} is waiting for the customer's approval.`);
  }
  const approvals = Array.isArray(sig.approvedTotals) ? sig.approvedTotals : [];
  const last = approvals[approvals.length - 1];
  if (last && typeof last.total === "number" && Math.round(last.total * 100) === Math.round(total * 100)) {
    return note(`New total ${formatCurrency(total)} approved by the customer on ${formatDate(last.at)}.`);
  }
  return "";
}

export interface EstimateProposalData {
  estimate: Record<string, any>;
  client: Record<string, any> | null;
  /** Job site address line (see loadJobPropertyAddress). Null = not shown. */
  propertyAddress: string | null;
  projectName: string | null;
  estimateItems: Array<Record<string, any>>;
  company: Awaited<ReturnType<typeof getCompanySettingsByCompanyId>>;
  roofingAreas: Array<Record<string, any>>;
  roofingAreaPhotos: Array<Record<string, any>>;
  /** Every roof area's line items (blank rows filtered at render time). */
  roofingAreaLineItems: Array<Record<string, any>>;
  estimatePhotosByType: { before: Array<Record<string, any>>; after: Array<Record<string, any>> };
  photoUrl: (storagePath: string) => string;
  /** Same origin photoUrl is built from — kept here too so
   * renderCompanyHeaderBlock can turn company.logo_url (a relative
   * /api/... route) into something Puppeteer can actually load. */
  origin: string;
  subtotal: number;
  taxAmount: number;
  markupAmount: number;
  discountAmount: number;
  approvedChangeOrderTotal: number;
  total: number;
  contractTotal: number;
  depositAmount: number;
  totalMaterialCost: number;
  totalLaborCost: number;
}

/** `origin` is needed to build absolute photo URLs — the caller
 * supplies it (request.nextUrl.origin in a route, an explicit app URL
 * env var when there's no request, e.g. the email-send path). */
export async function loadEstimateProposalData(
  supabase: SupabaseClient,
  id: string,
  // forEmail: the PDF is printed on the server with no login, so pictures go
  // through the customer link even though staff read the data.
  options: { customerToken?: string | null; origin: string; forEmail?: boolean }
): Promise<EstimateProposalData | null> {
  // customerToken -> anon client with NO session, so every plain table
  // select below (RLS is company-scoped, and an anon client has no
  // company context) would return nothing. get_portal_estimate_pdf_data
  // is a SECURITY DEFINER function — same precedent as
  // get_customer_portal/get_portal_estimate_photos — that does this
  // exact bundle of reads server-side, gated on the token matching the
  // estimate's own customer_token, and returns it as one JSON payload.
  let estimate: any;
  let client: any;
  let estimateItems: any[];
  let rawRoofingAreas: any[];
  let rawRoofingAreaPhotos: any[];
  // Every area's line item rows (all categories). Blank rows are filtered
  // out when drawn, not here, so the total above still counts exactly what
  // the estimate counts.
  let rawAreaLineItems: any[] = [];
  let rawEstimatePhotos: any[];
  let changeOrders: any[];
  // Customer link only: the job site address from the portal bundle. The
  // anonymous client cannot read properties itself. Undefined when the
  // bundle predates 20261218100000 (then the line is omitted, as before).
  let bundlePropertyAddress: string | null | undefined;
  let company: CompanySettings;

  if (options.customerToken) {
    const { data: bundle } = await supabase.rpc("get_portal_estimate_pdf_data", { p_token: options.customerToken });
    if (!bundle) return null;
    estimate = bundle.estimate;
    client = bundle.client;
    estimateItems = bundle.items || [];
    rawRoofingAreas = bundle.roofing_areas || [];
    rawRoofingAreaPhotos = bundle.roofing_area_photos || [];
    rawAreaLineItems = bundle.roofing_area_line_items || [];
    rawEstimatePhotos = bundle.estimate_photos || [];
    changeOrders = bundle.change_orders || [];
    bundlePropertyAddress = bundle.property_address;

    const baseSettings = mergeCompanyDefaults({
      ...(bundle.company_settings as Partial<CompanySettings> | null),
      company_name: bundle.company_name || (bundle.company_settings as { company_name?: string } | null)?.company_name,
    });
    const profile = estimate.profile_id ? await getCompanyProfileById(supabase, estimate.profile_id) : null;
    company = mergeProfileOverrides(baseSettings, profile);
  } else {
    const { data: estimateRow } = await supabase.from("estimates").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
    if (!estimateRow) return null;
    estimate = estimateRow;

    const { data: clientRow } = await supabase.from("clients").select("*").eq("id", estimate.client_id).single();
    client = clientRow;
    const { data: items } = await supabase.from("estimate_items").select("*").eq("estimate_id", id).is("deleted_at", null);
    estimateItems = items || [];

    // profile_id (null on most estimates) overlays that estimate's own
    // brand — see lib/company.ts's getCompanySettingsByCompanyId. This
    // is the ONE data loader both the PDF route and the "Email Customer"
    // send flow go through, so both stay in sync automatically.
    company = await getCompanySettingsByCompanyId(supabase, estimate.company_id, estimate.profile_id);

    rawRoofingAreas = [];
    rawRoofingAreaPhotos = [];
    if (estimate.estimate_type === "roofing") {
      const { data: areas } = await supabase
        .from("estimate_areas")
        .select("*")
        .eq("estimate_id", id)
        .is("deleted_at", null)
        .order("sequence_number", { ascending: true });
      rawRoofingAreas = areas || [];

      if (rawRoofingAreas.length > 0) {
        const areaIds = rawRoofingAreas.map((a) => a.id);
        const { data: photos } = await supabase
          .from("estimate_area_photos")
          .select("*")
          .in("estimate_area_id", areaIds)
          .is("deleted_at", null)
          .order("display_order", { ascending: true });
        rawRoofingAreaPhotos = photos || [];
        // Area line items feed the roofing subtotal (same rule as
        // roofingScopeLines in estimateService).
        const { data: areaLines } = await supabase
          .from("estimate_area_line_items")
          .select("*")
          .in("estimate_area_id", areaIds)
          .is("deleted_at", null);
        rawAreaLineItems = areaLines || [];
      }
    }

    const { data: estimatePhotos } = await supabase
      .from("estimate_photos")
      .select("*")
      .eq("estimate_id", id)
      .is("deleted_at", null)
      .order("display_order", { ascending: true });
    rawEstimatePhotos = estimatePhotos || [];

    const { data: cos } = await supabase
      .from("change_orders")
      .select("total_amount, tax, status")
      .eq("estimate_id", id)
      .eq("company_id", estimate.company_id)
      .is("deleted_at", null);
    changeOrders = cos || [];
  }

  // A roofing estimate's scope is its roof areas. Standard line items left
  // on one (typed under Standard before switching to Roofing) are not in its
  // subtotal below, so they must not be listed on its PDF either.
  if (estimate.estimate_type === "roofing") estimateItems = [];

  const roofingAreas = rawRoofingAreas;
  const roofingAreaPhotos = rawRoofingAreaPhotos;

  const imageToken: string | null = options.customerToken || (options.forEmail ? estimate.customer_token : null) || null;
  const photoUrl = (storagePath: string) =>
    imageToken
      ? portalPhotoUrl(imageToken, storagePath, options.origin)
      : `${options.origin}/api/estimate-photos/download?path=${encodeURIComponent(storagePath)}`;
  company = customerCompany(company);
  if (imageToken) company.logo_url = portalLogoUrl(imageToken, company.logo_url, options.origin);

  // Rows arrive in no set order; show them in the order they were entered.
  const byEntry = (a: Record<string, any>, b: Record<string, any>) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
  estimateItems = [...estimateItems].sort(byEntry);
  rawAreaLineItems = [...rawAreaLineItems].sort((a, b) => (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0));

  const roofingAreaLineItems = rawAreaLineItems;

  const loosePhotos = photosNotInAreas(rawEstimatePhotos, rawRoofingAreaPhotos);
  const estimatePhotosByType = {
    before: loosePhotos.filter((p) => p.photo_type === "before"),
    after: loosePhotos.filter((p) => p.photo_type === "after"),
  };

  // Roofing: roof-area line items + each area's estimated repair cost (the
  // two additive sources estimateService uses). Standard: estimate items.
  // Summed from the loaded rows on both paths: the portal bundle carries
  // area line items too (20261204100000_portal_pdf_area_line_items.sql),
  // so the portal-downloaded PDF prices areas the same as the office PDF.
  const roofAreaLineTotal = rawAreaLineItems.reduce((s: number, l: { total?: number | null }) => s + (Number(l.total) || 0), 0);
  const areaRepairTotal = rawRoofingAreas.reduce((s, a) => s + (Number(a.estimated_repair_cost) || 0), 0);
  const subtotal = estimate.estimate_type === "roofing"
    ? roofAreaLineTotal + areaRepairTotal
    : estimateItems.reduce((sum: number, i: { total?: number }) => sum + (i.total || 0), 0);
  const markupAmount = estimate.markup || 0;
  const discountAmount = estimate.discount || 0;
  // Tax is charged on (subtotal + markup - discount), the same base the
  // stored estimate total uses (calculateDocumentTotal), so the rows add up.
  const taxAmount = calculateDocumentTotal(subtotal, markupAmount, discountAmount, estimate.tax_rate || 0).tax;
  const approvedChangeOrderTotal = sumApprovedChangeOrderRevenue(
    (changeOrders || []).map((co: { total_amount?: number; tax?: number; status?: string }) => ({
      status: co.status ?? "",
      totalAmount: co.total_amount ?? 0,
      tax: co.tax ?? 0,
    }))
  );
  const total = estimate.total || 0;
  // Contract total = estimate total + approved change orders. Same figure
  // the detail page's "revised total" and the customer portal show.
  const contractTotal = total + approvedChangeOrderTotal;
  // The deposit staff set on the estimate, as the estimate page and the
  // portal show it. None set = no deposit line (no invented default %).
  const depositAmount = Number(estimate.deposit_amount) || 0;

  const totalMaterialCost = roofingAreas.reduce((sum, a) => sum + (Number(a.material_cost) || 0), 0);
  const totalLaborCost = roofingAreas.reduce((sum, a) => sum + (Number(a.labor_cost) || 0), 0);

  const propertyAddress = options.customerToken
    ? (bundlePropertyAddress ?? null)
    : await loadJobPropertyAddress(
        supabase,
        estimate.project_id,
        (estimate as { property_id?: string | null }).property_id
      );
  const projectName = await loadJobProjectName(supabase, estimate.project_id);

  // Company profit is spread PROPORTIONALLY across every cost the customer
  // sees — materials, labor and each line item — instead of being shown as
  // a separate "Markup" line. Every price (and each area's material/labor
  // cost) is scaled up by the same markup factor, the "Markup" row is
  // dropped (markupAmount -> 0), and the subtotal shown is the marked-up
  // amount. The proposal keeps its usual Material/Labor breakdown, but
  // those figures already include the profit, so the customer has no way to
  // tell the 60% is in there. The numbers still reconcile to the same
  // stored total (tax and total are unchanged, since taxedBase = subtotal +
  // markup - discount either way).
  const priceFactor = subtotal > 0 ? (subtotal + markupAmount) / subtotal : 1;
  const scale = (n: unknown) => (Number(n) || 0) * priceFactor;
  const pricedEstimateItems = estimateItems.map((i) => ({ ...i, unit_price: scale(i.unit_price), total: scale(i.total) }));
  const pricedRoofingAreas = roofingAreas.map((a) => ({
    ...a,
    material_cost: scale(a.material_cost),
    labor_cost: scale(a.labor_cost),
    estimated_repair_cost: scale(a.estimated_repair_cost),
  }));
  const pricedRoofingAreaLineItems = roofingAreaLineItems.map((l) => ({ ...l, unit_price: scale(l.unit_price), total: scale(l.total) }));
  const displaySubtotal = subtotal + markupAmount;
  const displayMaterialCost = scale(totalMaterialCost);
  const displayLaborCost = scale(totalLaborCost);

  return {
    estimate,
    client,
    propertyAddress,
    projectName,
    estimateItems: pricedEstimateItems,
    company,
    roofingAreas: pricedRoofingAreas,
    roofingAreaPhotos,
    roofingAreaLineItems: pricedRoofingAreaLineItems,
    estimatePhotosByType,
    photoUrl,
    origin: options.origin,
    subtotal: displaySubtotal,
    taxAmount,
    markupAmount: 0,
    discountAmount,
    approvedChangeOrderTotal,
    total,
    contractTotal,
    depositAmount,
    totalMaterialCost: displayMaterialCost,
    totalLaborCost: displayLaborCost,
  };
}

/** Pure — no I/O. Same template every existing estimate PDF has
 * rendered; only moved here so it has a second caller (the emailed
 * PDF) without a second copy of ~1500 lines of markup. */
export function renderEstimateProposalHtml(
  data: EstimateProposalData,
  // editableCopy: the signed "editable PDF copy" page only. It shows one plain
  // Total per area, a payment placeholder, and no company footer. The PDF and
  // the portal never pass it, so they keep the full breakdown.
  options: { editableCopy?: boolean } = {}
): { docTitle: string; bodyHtml: string } {
  const {
    estimate, client, propertyAddress, projectName, estimateItems, company, roofingAreas, roofingAreaPhotos, roofingAreaLineItems, estimatePhotosByType, photoUrl, origin,
    subtotal, taxAmount, markupAmount, discountAmount, approvedChangeOrderTotal, total, depositAmount,
  } = data;
  const contractTotal = data.contractTotal ?? total + approvedChangeOrderTotal;

  const docTitle = `Contractor Proposal ${estimate.estimate_number || estimate.id.slice(0, 8)}`;

  // Same template EstimateDetail and the customer portal resolve
  // through — the built-in default for this estimate's terms_template
  // key, or the company's own override (Settings → Company →
  // Terms & Conditions). See getEstimateTermsTemplate's doc comment.
  const termsKey = (estimate.terms_template as EstimateTermsTemplateKey) ?? DEFAULT_ESTIMATE_TERMS_TEMPLATE;
  const termsTemplate = getEstimateTermsTemplate(termsKey, overrideForTemplateKey(company, termsKey));

  const proposalNumber = escapeHtml(estimate.estimate_number || estimate.id.slice(0, 8));
  const issuedDate = formatDate(estimate.created_at);

  // Standard estimates: compact two-column header. Company and the proposal
  // line on the left, one "Prepared For" block on the right. Roofing keeps
  // the original header below.
  const headerHtml = estimate.estimate_type === "roofing"
    ? `
    <!-- Minimal Header -->
    <div class="header" style="border-bottom: 1px solid #e5e7eb; padding-bottom: 16px; margin-bottom: 24px;">
      <div>${renderCompanyHeaderBlock(company, origin)}</div>
      <div style="text-align: right;">
        <div style="font-size: 15px; font-weight: 700; color: #111827; letter-spacing: 0.05em;">PROPOSAL</div>
        <div style="font-size: 12px; font-weight: 600; color: #4b5563; margin-top: 2px;">
          #${proposalNumber}
        </div>
        ${estimate.title ? `<div style="font-size: 11px; color: #6b7280; margin-top: 2px;">${escapeHtml(estimate.title)}</div>` : ""}
        <div style="font-size: 10px; color: #9ca3af; margin-top: 4px;">Issued ${issuedDate}</div>
      </div>
    </div>`
    : `
    <!-- Compact Header (Standard) -->
    <div class="header" style="display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; border-bottom: 1px solid #e5e7eb; padding-bottom: 16px; margin-bottom: 24px;">
      <div style="min-width: 0;">
        ${renderCompanyHeaderBlock(company, origin)}
        <div style="margin-top: 8px; font-size: 11px; color: #4b5563;">
          <span style="font-weight: 700; color: #111827;">PROPOSAL #${proposalNumber}</span>${estimate.title ? ` · ${escapeHtml(estimate.title)}` : ""} · Issued ${issuedDate}
        </div>
      </div>
      ${client?.name || client?.phone || propertyAddress ? `
      <div style="max-width: 260px; text-align: right; font-size: 11.5px; color: #374151;">
        <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: #9ca3af; letter-spacing: 0.05em; margin-bottom: 4px;">Prepared For</div>
        <div style="font-weight: 700; color: #111827; font-size: 12.5px;">${escapeHtml(client?.name)}</div>
        <div>${escapeHtml(client?.phone)}</div>
        <div style="white-space: pre-line;">${escapeHtml(propertyAddress)}</div>
      </div>` : ""}
    </div>`;

  // Roofing only: standard estimates name the client in the header.
  const showClientBlock = estimate.estimate_type === "roofing" &&
    !!(client?.name || client?.phone || client?.email || client?.address || projectName || propertyAddress);

  const bodyHtml = `${headerHtml}

    <!-- Client & Project Details. Standard: the client block is in the header, so only Project Scope shows. -->
    ${showClientBlock || estimate.description?.trim() ? `
    <div style="display: flex; gap: 24px; margin-bottom: 24px; font-size: 11.5px; color: #374151;">
      ${showClientBlock ? `
      <div style="flex: 1;">
        <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: #9ca3af; letter-spacing: 0.05em; margin-bottom: 4px;">Prepared For</div>
        <div style="font-weight: 700; color: #111827; font-size: 12.5px; margin-bottom: 2px;">${escapeHtml(client?.name)}</div>
        <div>${escapeHtml(client?.phone)}</div>
        <div>${escapeHtml(client?.email)}</div>
        <div>${escapeHtml(client?.address)}</div>
        ${projectName ? `<div style="margin-top: 6px;"><span style="font-weight: 600; color: #111827;">Project:</span> ${escapeHtml(projectName)}</div>` : ""}
        ${propertyAddress && isOtherAddress(propertyAddress, client?.address) ? `<div style="margin-top: 6px;"><span style="font-weight: 600; color: #111827;">Property:</span> ${escapeHtml(propertyAddress)}</div>` : ""}
      </div>` : ""}
      ${estimate.description?.trim() ? `
      <div style="flex: 1;">
        <div style="font-size: 10px; font-weight: 700; text-transform: uppercase; color: #9ca3af; letter-spacing: 0.05em; margin-bottom: 4px;">Project Scope</div>
        <div style="line-height: 1.5; color: #4b5563; white-space: pre-wrap;">${escapeHtml(estimate.description.trim())}</div>
      </div>` : ""}
    </div>` : ""}

    <!-- No summary bar up here: the contract total, deposit and payment
         terms each appear once, in the Summary section near the end,
         so the customer isn't reading the same figures repeatedly. -->

    ${
      estimatePhotosByType.before.length > 0 || estimatePhotosByType.after.length > 0
        ? `
          <div class="section">
            <div class="section-title">Before &amp; After</div>
            ${beforeAfterPhotos(estimatePhotosByType.before, estimatePhotosByType.after, photoUrl)}
          </div>
        `
        : ""
    }

    <!-- Roofing Areas -->
    ${
      estimate.estimate_type === "roofing" && roofingAreas.length > 0
        ? `
          <div class="section">
            <div style="break-after: avoid; font-size: 14px; font-weight: 800; color: #111827; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 16px; border-bottom: 2px solid #111827; padding-bottom: 6px;">
              Deficiency
            </div>
            ${(() => {
              // Each area's subtotal (repair cost + its line items, already
              // carrying the markup factor), shown only when more than one
              // area is priced.
              const areaSubtotals = roofingAreas.map((a) =>
                roofAreaSubtotal(a.estimated_repair_cost, roofingAreaLineItems.filter((li) => li.estimate_area_id === a.id))
              );
              const showSubtotals = !options.editableCopy && showsAreaSubtotals(areaSubtotals);
              return roofingAreas
              .map((area, idx) => {
                const areaSubtotal = areaSubtotals[idx];
                const areaPhotos = roofingAreaPhotos.filter((p) => p.estimate_area_id === area.id);
                const beforePhotos = areaPhotos.filter((p) => p.photo_type === "before");
                const afterPhotos = areaPhotos.filter((p) => p.photo_type === "after");
                const quantity = areaQuantity(area.quantity, area.quantity_unit);
                const hasText = !!(quantity || area.measurements || area.location || area.scope_items || area.defect || area.corrective_action || area.materials_included || area.notes);
                const bgColors = ["#fcfcfc", "#f7f9fa", "#f5f7f8"];
                const cardBg = bgColors[idx % bgColors.length];
                return `
                  <div style="background-color:${cardBg}; border:1px solid #e5e7eb; border-radius:8px; padding:20px; margin-bottom:28px; page-break-inside:avoid;">
                    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #e5e7eb; padding-bottom:12px; margin-bottom:16px;">
                      <div style="font-size:13.5px; font-weight:800; color:#111827; letter-spacing:0.02em;">
                        ${idx + 1}${!hasText && customerGroupName(area.area_name) ? `. ${escapeHtml(area.area_name)}` : ""}
                      </div>
                    </div>
                    <div style="display:flex; gap:20px; align-items:flex-start; margin-bottom:16px;">
                      ${areaPhotos.length > 0 && hasText ? `<div style="width:46%; flex-shrink:0;">${beforeAfterPhotos(beforePhotos, afterPhotos, photoUrl, { tileWidth: 132, tileHeight: 96, stacked: true })}</div>` : ""}
                      ${areaPhotos.length > 0 && !hasText ? beforeAfterPhotos(beforePhotos, afterPhotos, photoUrl) : ""}
                      <div style="${areaPhotos.length > 0 && !hasText ? "display:none;" : ""} flex:1; min-width:0; font-size:11.5px; color:#374151; line-height:1.5;">
                        ${quantity ? `<div style="margin-bottom:6px;"><strong style="color:#1f2937;">Quantity:</strong> ${escapeHtml(quantity)}</div>` : ""}
                        ${area.measurements ? `<div style="margin-bottom:6px;"><strong style="color:#1f2937;">Measurements:</strong> ${escapeHtml(area.measurements)}</div>` : ""}
                        ${area.location ? `<div style="margin-bottom:6px;"><strong style="color:#1f2937;">Location:</strong> ${escapeHtml(area.location)}</div>` : ""}
                        ${
                          [
                            area.scope_items ? { label: "Scope", value: area.scope_items } : null,
                            area.defect ? { label: "Defect", value: area.defect } : null,
                            area.corrective_action ? { label: "Corrective Action", value: area.corrective_action } : null,
                            area.materials_included ? { label: "Materials Included", value: area.materials_included } : null,
                            area.notes ? { label: "Notes", value: area.notes } : null,
                          ]
                            .filter((f): f is { label: string; value: string } => f !== null)
                            .map(
                              (f) => `
                                <div style="margin-top:10px;">
                                  <div style="font-weight:700; color:#111827; margin-bottom:3px;">${escapeHtml(f.label)}</div>
                                  <div style="font-size:11px;">${renderTermsBodyHtml(f.value)}</div>
                                </div>
                              `
                            )
                            .join("")
                        }
                      </div>
                    </div>
                    ${(() => {
                      // A $0 figure adds nothing for the customer, so its tile is
                      // left out; the whole row goes when all three are zero.
                      if (options.editableCopy) {
                        const total = Number(area.estimated_repair_cost) || 0;
                        if (Math.abs(total) <= 0.005) return "";
                        return `
                    <div style="display:flex; justify-content:flex-end; align-items:baseline; gap:10px; border-top:1px solid #e5e7eb; padding-top:12px; margin-top:4px;">
                      <span style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:#374151;">Total</span>
                      <span style="font-size:12px; font-weight:800; color:#111827;">${formatCurrency(total)}</span>
                    </div>`;
                      }
                      const tiles = [
                        { label: "Material", value: area.material_cost || 0, dark: false },
                        { label: "Labor", value: area.labor_cost || 0, dark: false },
                        { label: "Estimated Repair", value: area.estimated_repair_cost || 0, dark: true },
                      ].filter((t) => Math.abs(t.value) > 0.005);
                      if (tiles.length === 0) return "";
                      return `
                    <div style="display:flex; gap:10px; border-top:1px solid #e5e7eb; padding-top:12px; margin-top:4px;">
                      ${tiles.map((t) => statTile(t.label, formatCurrency(t.value), t.dark)).join("")}
                    </div>`;
                    })()}
                    ${areaLineItemsTableHtml(roofingAreaLineItems.filter((li) => li.estimate_area_id === area.id && isFilledAreaLineItem(li)))}
                    ${
                      showSubtotals && isPricedArea(areaSubtotal)
                        ? `
                    <div style="display:flex; justify-content:flex-end; align-items:baseline; gap:12px; border-top:1px solid #d1d5db; padding-top:10px; margin-top:12px;">
                      <span style="font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em; color:#374151; white-space:nowrap;">Area ${idx + 1} Subtotal</span>
                      <span style="font-size:13px; font-weight:800; color:#111827; min-width:90px; text-align:right;">${formatCurrency(areaSubtotal)}</span>
                    </div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("");
            })()}
          </div>
        `
        : ""
    }

    <!-- Standard Line Items — grouped into projects when the estimate
         uses them (item.group_name), otherwise one flat table exactly
         as every estimate rendered before grouping existed. Every
         pre-existing estimate_items row has no group_name, so it falls
         straight into the ungrouped branch below with no visual change.
         A project's total is the sum of just that group's own items'
         total field — the same field the overall subtotal already
         sums, never a separately computed number. -->
    ${
      estimateItems.length > 0
        ? `
          <div class="section">
            <div class="section-title">Additional Items</div>
            ${(() => {
              type Item = { name?: string; description?: string; category?: string | null; quantity?: number; unit?: string | null; unit_price?: number; total?: number; group_name?: string | null };
              const categoryLabel = (c?: string | null) => (c ? c.charAt(0).toUpperCase() + c.slice(1) : "");
              const hasDescriptions = (estimateItems as Item[]).some((i) => i.description?.trim() && !isNoteLine(i));
              const itemRow = (item: Item) => isNoteLine(item) ? `
                <tr>
                  <td colspan="${hasDescriptions ? 6 : 5}"><strong>${escapeHtml(item.name)}</strong>${item.description?.trim() ? `<div style="white-space: pre-line; color: #4b5563;">${escapeHtml(item.description.trim())}</div>` : ""}</td>
                </tr>
              ` : `
                <tr>
                  <td>${escapeHtml(categoryLabel(item.category))}</td>
                  <td>${escapeHtml(item.name)}</td>
                  ${hasDescriptions ? `<td>${escapeHtml(item.description)}</td>` : ""}
                  <td>${escapeHtml(item.quantity || 0)} ${escapeHtml(item.unit)}</td>
                  <td>${formatCurrency(item.unit_price || 0)}</td>
                  <td><strong>${formatCurrency(item.total || 0)}</strong></td>
                </tr>
              `;
              const tableOpen = `
                <table>
                  <thead>
                    <tr>
                      <th style="width:12%">Category</th>
                      <th style="width:${hasDescriptions ? 20 : 50}%">Item</th>
                      ${hasDescriptions ? `<th style="width:30%">Description</th>` : ""}
                      <th style="width:10%">Qty</th>
                      <th style="width:14%">Unit Price</th>
                      <th style="width:14%">Total</th>
                    </tr>
                  </thead>
                  <tbody>
              `;
              const tableClose = `</tbody></table>`;

              const ungrouped = (estimateItems as Item[]).filter((i) => !customerGroupName(i.group_name));
              const groupOrder: string[] = [];
              for (const i of estimateItems as Item[]) {
                const name = customerGroupName(i.group_name);
                if (name && !groupOrder.includes(name)) groupOrder.push(name);
              }

              const ungroupedHtml = ungrouped.length > 0 ? `${tableOpen}${ungrouped.map(itemRow).join("")}${tableClose}` : "";

              const groupsHtml = groupOrder
                .map((groupName) => {
                  const groupItems = (estimateItems as Item[]).filter((i) => i.group_name === groupName);
                  const groupTotal = groupItems.reduce((sum, i) => sum + (i.total || 0), 0);
                  return `
                    <div style="margin-top:${ungroupedHtml || groupName !== groupOrder[0] ? "14px" : "0"};">
                      <div style="font-size:11.5px; font-weight:700; color:#111827; margin-bottom:4px;">${escapeHtml(groupName)}</div>
                      ${tableOpen}${groupItems.map(itemRow).join("")}${tableClose}
                      <div style="display:flex; justify-content:flex-end; gap:8px; padding:5px 3px 0; font-size:10.5px; font-weight:700; color:#111827;">
                        <span style="color:#6b7280; font-weight:600;">Project Total</span>
                        <span>${formatCurrency(groupTotal)}</span>
                      </div>
                    </div>
                  `;
                })
                .join("");

              return `${ungroupedHtml}${groupsHtml}`;
            })()}
          </div>
        `
        : ""
    }

    <!-- Financial Summary -->
    <div class="section">
      <div class="section-title">Summary</div>
      <div class="summary-box">
        ${
          // Subtotal only earns a row when something sits between it and
          // the total; otherwise it is the same number printed twice.
          markupAmount || discountAmount || taxAmount || approvedChangeOrderTotal
            ? `<div class="summary-row muted"><span>Subtotal</span><span>${formatCurrency(subtotal)}</span></div>`
            : ""
        }
        ${markupAmount ? `<div class="summary-row muted"><span>Markup</span><span>${formatCurrency(markupAmount)}</span></div>` : ""}
        ${discountAmount ? `<div class="summary-row muted"><span>Discount</span><span>-${formatCurrency(discountAmount)}</span></div>` : ""}
        ${taxAmount ? `<div class="summary-row muted"><span>Tax (${escapeHtml(estimate.tax_rate)}%)</span><span>${formatCurrency(taxAmount)}</span></div>` : ""}
        ${approvedChangeOrderTotal ? `<div class="summary-row muted"><span>Approved Change Orders</span><span>${formatCurrency(approvedChangeOrderTotal)}</span></div>` : ""}
        ${
          estimate.estimate_type === "roofing"
            ? (options.editableCopy ? "" : `<div class="summary-row muted"><span>Payment Terms</span><span>Due within 30 days</span></div>`)
            : depositAmount > 0
              ? `<div class="summary-row"><span>Deposit due at signing</span><span>${formatCurrency(depositAmount)}</span></div>`
              : ""
        }
        <div class="summary-row balance"><span>Total</span><span>${formatCurrency(contractTotal)}</span></div>
      </div>
    </div>

    <!-- Payment — company.payment_instructions is the ONE editable
         source for this (Settings -> Company -> Payment Instructions).
         Previously this was two sections: a hardcoded "Payment
         Options" block with one specific company's real Zelle email
         baked into the shared template (so every company's PDF showed
         SOMEONE ELSE's payment email), plus a separate "Payment
         Instructions" box reading the real per-company field. Merged
         into one section; the check-payable-to line below uses this
         company's own name/address, which was already correct data,
         not the hardcoded part. -->
    <div class="section">
      <div class="section-title">Payment</div>
      <div style="break-inside: avoid; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 16px; font-size: 11px; line-height: 1.6; color: #374151;">
        ${
          options.editableCopy
            ? `<div style="color:#6b7280; font-style:italic;">[Payment details]</div>`
            : `${
                company.payment_instructions
                  ? `<div style="white-space:pre-wrap;">${escapeHtml(company.payment_instructions)}</div>`
                  : ""
              }
        ${company.company_name || company.company_address ? `
        <div style="${company.payment_instructions ? "border-top: 1px solid #e5e7eb; margin-top: 12px; padding-top: 12px;" : ""} font-size: 10px; color: #6b7280;">
          ${company.company_name ? `Make checks payable to: <strong style="color: #111827;">${escapeHtml(company.company_name)}</strong><br>` : ""}
          ${company.company_address ? `Mailing address: <span style="color: #111827;">${escapeHtml(company.company_address)}</span>` : ""}
        </div>` : ""}`
        }
      </div>
    </div>

    <!-- Terms & Conditions — the SAME template (built-in default or the
         company's own override) EstimateDetail and the customer portal
         show, resolved via getEstimateTermsTemplate/overrideForTemplateKey
         and rendered with the one shared parser (renderTermsBodyHtml).
         This used to be a hardcoded copy of the old default text
         (Material Price Notice / Workmanship Warranty / Terms and
         Conditions) that never read the template system at all — a
         company's own customization, or a template edit, showed
         everywhere BUT this PDF. -->

    ${
      SHOW_TERMS_ON_CUSTOMER_PROPOSAL
        ? `
    <div class="section" style="page-break-inside:avoid;">
      <div class="section-title">${escapeHtml(termsTemplate.label)}</div>
      <div style="font-size:10.5px; line-height:1.65; color:#374151;">
        ${renderTermsBodyHtml(termsTemplate.body)}
      </div>
    </div>`
        : ""
    }

    <!-- Signature -->
    <div class="section" style="margin-top:30px;">
      <div class="section-title">Customer Acceptance &amp; Signature</div>
      <div class="signature-box">${renderSignature(estimate.signature)}</div>
      ${renderTotalApprovalNote(estimate)}
      ${renderCompanySignatureLine(company)}
    </div>

    ${options.editableCopy ? "" : renderCompanyFooterBlock(company)}
  `;

  return { docTitle, bodyHtml };
}
