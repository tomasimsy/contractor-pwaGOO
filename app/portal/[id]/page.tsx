import { businessDateString } from "@/lib/businessDate";
import { formatMoney } from "@/lib/format";
import Link from "next/link";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase/env";
import { mergeCompanyDefaults, mergeProfileOverrides, parseCompanyProfileRow } from "@/lib/company";
import { getEstimateTermsTemplate, SHOW_TERMS_ON_CUSTOMER_PROPOSAL } from "@/lib/estimateTerms";
import { isFilledAreaLineItem } from "@/lib/services/areaLineItemDisplay";
import { roofAreaSubtotal, isPricedArea, showsAreaSubtotals } from "@/lib/services/areaSubtotals";
import { TermsBody } from "@/components/shared/TermsBody";
import { SignEstimateForm } from "@/components/portal/SignEstimateForm";
import { displayDate } from "@/lib/formatDate";
import { areaQuantity, customerCompany, customerGroupName, isNoteLine, isOtherAddress, joinFilled, photosNotInAreas } from "@/lib/customerView";
import { portalPhotoUrl } from "@/lib/portalImages";
import { ChangeOrderApprovalCard, type PortalChangeOrder } from "@/components/portal/ChangeOrderApprovalCard";
import { TotalApprovalCard } from "@/components/portal/TotalApprovalCard";
import {
  calculateSubtotal,
  calculateDocumentTotal,
  calculateInvoiceTotal,
  calculateRemainingBalance,
  sumApprovedChangeOrderRevenue,
  calculateRevisedEstimateTotal,
  deriveInvoiceStatus,
} from "@/lib/services/financialCalculations";

type PortalPayload = {
  estimate?: {
    id: string; estimate_number: string | null; title: string | null; description: string | null;
    status: string | null; subtotal: number | null; markup: number | null; discount: number | null;
    tax_rate: number | null; total: number | null; deposit_amount: number | null;
    signature: { type?: string; value?: string; date?: string; pendingTotal?: { total?: number } | null; approvedTotals?: { total?: number }[] } | null; created_at: string;
  } | null;
  line_items?: { id: string; category?: string | null; name?: string; description?: string; quantity?: number; unit_price?: number; total?: number; group_name?: string | null }[];
  change_orders?: { change_order_number?: string; title?: string; description?: string; total_amount?: number; tax?: number; approved_at?: string }[];
  invoices?: {
    id: string; invoice_number: string | null; status: string | null; issue_date: string | null; due_date: string | null;
    subtotal: number | null; tax: number | null; total: number | null; customer_token: string | null;
    payments?: { amount?: number; payment_date?: string; method?: string }[];
  }[];
  client?: { name?: string; email?: string; phone?: string; address?: string } | null;
  company?: Record<string, string | null> | null;
  /** Job site address (the estimate's property), null when none. */
  property_address?: string | null;
};

type PortalPhoto = { id: string; photo_type: "before" | "after"; storage_path: string; display_order: number };
type PortalAreaPhoto = PortalPhoto & { area_id: string; area_name: string };
type PortalPhotosPayload = { estimate_photos: PortalPhoto[]; area_photos: PortalAreaPhoto[] };
type PortalAreaLineItem = { id: string; category: string | null; name: string; quantity: number; unit_price: number; unit: string | null; total: number };
type PortalArea = {
  id: string; area_name: string | null; sequence_number: number; estimated_repair_cost: number | null;
  measurements: string | null; quantity: number | null; quantity_unit: string | null;
  defect: string | null; location: string | null; corrective_action: string | null;
  materials_included: string | null; scope_items: string | null;
  material_cost: number | null; labor_cost: number | null; tax: number | null;
  line_items: PortalAreaLineItem[];
};

const PHOTO_TYPE_LABEL: Record<PortalPhoto["photo_type"], string> = { before: "Before", after: "After" };

// One money format with the PDF and the office pages (lib/format.ts).
const money = formatMoney;

export default async function CustomerPortalPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { id } = await params;
  const { token: queryToken } = await searchParams;
  // Preferred form is /portal/<estimateId>?token=<token>. Links sent
  // before that fix used /portal/<token>, so the path segment is accepted
  // as the token when no ?token= is present. The RPC matches only real
  // tokens, so an estimate id in the path returns nothing.
  const token = queryToken ?? id;
  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  const { data } = token ? await supabase.rpc("get_customer_portal", { p_token: token }) : { data: null };
  const payload = data as PortalPayload | null;
  const estimate = payload?.estimate;

  // Everything else on the page, asked for at once.
  const read = (fn: string, wanted = true) =>
    token && estimate && wanted ? supabase.rpc(fn, { p_token: token }) : Promise.resolve({ data: null });
  const [
    { data: allChangeOrdersData }, { data: termsData }, { data: photosData }, { data: profileIdData },
    { data: portalItemsData }, { data: portalAreasData }, { data: pdfData },
  ] = await Promise.all([
    read("get_portal_change_orders"),
    read("get_estimate_terms_template", SHOW_TERMS_ON_CUSTOMER_PROPOSAL),
    read("get_portal_estimate_photos"),
    read("get_portal_estimate_profile_id"),
    read("get_portal_estimate_items"),
    read("get_portal_estimate_areas"),
    read("get_portal_estimate_pdf_data"),
  ]);
  const photoUrl = (storagePath: string) => portalPhotoUrl(token, storagePath);
  // get_customer_portal stopped returning markup, discount and tax rate
  // (20261202090000). Without them the prices shown did not add up to the
  // total, so they come from the PDF's own data. Used here on the server
  // only; the page shows finished prices, never the markup.
  const full = pdfData as {
    estimate?: { estimate_type?: string | null; markup?: number | null; discount?: number | null; tax_rate?: number | null };
    company_name?: string | null;
  } | null;
  const allChangeOrders = (allChangeOrdersData as PortalChangeOrder[] | null) ?? [];

  const termsPayload = termsData as { key: string | null; override: string | null } | null;

  // Parity with the PDF (lib/pdf/estimateProposal.ts), which already
  // shows a customer these same photos — the portal page previously
  // showed none of them.
  const photosPayload = (photosData as PortalPhotosPayload | null) ?? { estimate_photos: [], area_photos: [] };
  const loosePhotos = photosNotInAreas(photosPayload.estimate_photos, photosPayload.area_photos);
  const beforePhotos = loosePhotos.filter((p) => p.photo_type === "before");
  const afterPhotos = loosePhotos.filter((p) => p.photo_type === "after");
  const areaPhotoGroups = Object.values(
    photosPayload.area_photos.reduce<Record<string, { areaName: string; photos: PortalAreaPhoto[] }>>((acc, p) => {
      (acc[p.area_id] ??= { areaName: p.area_name, photos: [] }).photos.push(p);
      return acc;
    }, {})
  );
  // Keyed by area id (not name — two areas can share a name) so each
  // Roofing Areas card below can pull just its own before/after
  // photos, same source as the generic areaPhotoGroups above.
  const areaPhotosById = photosPayload.area_photos.reduce<Record<string, { before: PortalAreaPhoto[]; after: PortalAreaPhoto[] }>>((acc, p) => {
    const bucket = (acc[p.area_id] ??= { before: [], after: [] });
    bucket[p.photo_type].push(p);
    return acc;
  }, {});

  // Which brand this estimate presents as — get_customer_portal can't
  // safely be rewritten to return profile_id itself (same "lives
  // outside this repo's tracked migrations" reasoning as
  // get_portal_change_orders), so a one-column read plus the profile
  // row itself, both via the same SECURITY DEFINER pattern.
  const { data: profileData } = profileIdData
    ? await supabase.rpc("get_company_profile", { p_profile_id: profileIdData })
    : { data: null };
  const profile = parseCompanyProfileRow(profileData as Record<string, unknown> | null);

  // Superset of get_customer_portal's line_items (adds group_name, the
  // estimate form/PDF's project grouping) — see get_portal_estimate_items's
  // own comment for why this is a second, narrowly-scoped function
  // rather than a rewrite of get_customer_portal. Falls back to
  // payload.line_items (still correct, just ungrouped) if this
  // migration hasn't run yet or the estimate has no items.
  const portalItems = portalItemsData as PortalPayload["line_items"] | null;

  // Rows left over from before an estimate changed type are not in its
  // total, so they are not shown (same as the PDF).
  const isStandard = full?.estimate?.estimate_type === "standard";
  const isRoofing = full?.estimate?.estimate_type === "roofing";

  // A roofing estimate's scope lives in estimate_areas, not
  // estimate_items (which get_customer_portal's line_items is always
  // empty for on this estimate type) — see get_portal_estimate_areas's
  // own comment for why this is a second function, not a rewrite of
  // get_customer_portal. Empty array for a standard estimate.
  // line_items defaults to [] per area — get_portal_estimate_areas only
  // started returning it once its own migration ran; normalizing here
  // means this page never breaks on a deploy where the DB migration
  // and the code land at slightly different times.
  const portalAreas = (isStandard ? [] : (portalAreasData as PortalArea[] | null) ?? []).map((a) => ({ ...a, line_items: a.line_items ?? [] }));

  if (!estimate) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center bg-gray-50">
        <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
            <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h1 className="text-lg font-semibold text-gray-900">This link isn&apos;t available</h1>
          <p className="mt-2 text-sm text-gray-600">
            It may have expired or been removed. Please contact us for an updated link.
          </p>
        </div>
      </main>
    );
  }

  const company = customerCompany(mergeProfileOverrides(
    mergeCompanyDefaults({ ...payload?.company, company_name: full?.company_name || payload?.company?.company_name || undefined }),
    profile,
  ));
  const pricing = {
    markup: estimate.markup ?? full?.estimate?.markup ?? 0,
    discount: estimate.discount ?? full?.estimate?.discount ?? 0,
    tax_rate: estimate.tax_rate ?? full?.estimate?.tax_rate ?? 0,
  };
  const client = payload?.client ?? null;
  const rawLineItems = isRoofing ? [] : portalItems && portalItems.length > 0 ? portalItems : (payload?.line_items ?? []);
  const changeOrders = payload?.change_orders ?? [];
  const invoices = payload?.invoices ?? [];
  const today = businessDateString();

  const itemsSubtotal = calculateSubtotal(rawLineItems.map((i) => ({ total: i.total ?? 0 })));
  const rawSubtotal = estimate.subtotal ?? itemsSubtotal;
  const markupAmount = pricing.markup;
  const { total: computedTotal } = calculateDocumentTotal(
    rawSubtotal, markupAmount, pricing.discount, pricing.tax_rate
  );
  // Same pricing as the estimate PDF (loadEstimateProposalData): profit is
  // spread across every price the customer sees by one factor, and the
  // Subtotal shown already includes it, so the portal, the emailed PDF and
  // the downloaded PDF show the same figures. Roofing scales from its
  // areas' own sum, standard from the items' subtotal, as the PDF does.
  const rawRoofSubtotal = portalAreas.reduce((sum, a) => sum + roofAreaSubtotal(a.estimated_repair_cost, a.line_items), 0);
  const priceBase = portalAreas.length > 0 ? rawRoofSubtotal : rawSubtotal;
  const priceFactor = priceBase > 0 ? (priceBase + markupAmount) / priceBase : 1;
  const scale = (n: number | null | undefined) => (Number(n) || 0) * priceFactor;
  const lineItems = rawLineItems.map((i) => ({ ...i, unit_price: scale(i.unit_price), total: scale(i.total) }));
  const pricedAreas = portalAreas.map((a) => ({
    ...a,
    material_cost: scale(a.material_cost),
    labor_cost: scale(a.labor_cost),
    estimated_repair_cost: scale(a.estimated_repair_cost),
    line_items: a.line_items.map((li) => ({ ...li, unit_price: scale(li.unit_price), total: scale(li.total) })),
  }));
  // Shown subtotal = priced items/areas, markup included (the PDF's displaySubtotal).
  const storedSubtotal = priceBase + markupAmount;
  const estimateTotal = estimate.total ?? computedTotal;

  const coShape = changeOrders.map((co) => ({
    status: "approved" as const, totalAmount: co.total_amount ?? 0, tax: co.tax ?? 0,
  }));
  const approvedChangeOrderRevenue = sumApprovedChangeOrderRevenue(coShape);
  const contractTotal = calculateRevisedEstimateTotal(estimateTotal, coShape);

  const isSigned = !!estimate.signature?.value;
  // A total changed after signing waits for the customer's one tap
  // (lib/services/totalApproval.ts). Only while the pending amount is still
  // the estimate's current total.
  const pendingNewTotal = isSigned && typeof estimate.signature?.pendingTotal?.total === "number" &&
    Math.round(estimate.signature.pendingTotal.total * 100) === Math.round(estimateTotal * 100)
    ? estimateTotal : null;
  const priorApprovals = (estimate.signature?.approvedTotals ?? []).filter((a) => typeof a?.total === "number");
  const agreedBefore = priorApprovals.length > 0 ? (priorApprovals[priorApprovals.length - 1].total as number) : null;

  const CATEGORY_LABELS: { key: string; label: string }[] = [
    { key: "material", label: "Materials" },
    { key: "labor", label: "Labor" },
    { key: "travel", label: "Travel" },
    { key: "other", label: "Other" },
  ];

  const hasCategories = lineItems.some((i) => !!i.category);

  const scopeGroups = !hasCategories ? [] : CATEGORY_LABELS.map(({ key, label }) => {
    const items = lineItems.filter((i) => (i.category ?? "other") === key);
    return { label, items, subtotal: calculateSubtotal(items.map((i) => ({ total: i.total ?? 0 }))) };
  }).filter((g) => g.items.length > 0);

  // Project grouping (estimate form's "+ Add Project") takes priority
  // over category grouping when present — it's the more specific,
  // customer-meaningful label. Items with no group_name (every
  // estimate created before grouping existed, or any ungrouped item
  // on a newer one) still render flat below the named projects,
  // exactly as this page always rendered them.
  const projectOrder: string[] = [];
  for (const i of lineItems) {
    const name = customerGroupName(i.group_name);
    if (name && !projectOrder.includes(name)) projectOrder.push(name);
  }
  const hasProjectGroups = projectOrder.length > 0;
  const projectGroups = projectOrder.map((name) => {
    const items = lineItems.filter((i) => i.group_name === name);
    return { name, items, subtotal: calculateSubtotal(items.map((i) => ({ total: i.total ?? 0 }))) };
  });
  const ungroupedItems = hasProjectGroups ? lineItems.filter((i) => !customerGroupName(i.group_name)) : [];

  const approvedChangeOrderItems = changeOrders.map((co, i) => ({
    id: `${co.change_order_number ?? "co"}-${i}`,
    name: co.change_order_number ? `${co.change_order_number} — ${co.title ?? "Change order"}` : (co.title ?? "Change order"),
    description: co.description ?? null,
    total: (co.total_amount ?? 0) + (co.tax ?? 0),
  }));

  const lineItemsTotal = calculateSubtotal(lineItems.map((i) => ({ total: i.total ?? 0 })));
  const lineItemsAreAuthoritative =
    lineItems.length > 0 && Math.abs(lineItemsTotal - storedSubtotal) <= 0.005;

  // Summary rows: the PDF's own (Subtotal, Discount, Tax, Approved Change
  // Orders, Total), same figures and the same formula for tax.
  const discountAmount = pricing.discount;
  const taxAmount = calculateDocumentTotal(priceBase, markupAmount, discountAmount, pricing.tax_rate).tax;
  const hasAdjustments = Math.abs(discountAmount) > 0.005 || Math.abs(taxAmount) > 0.005 || Math.abs(approvedChangeOrderRevenue) > 0.005;

  // Roofing estimate: areas ARE the scope (estimate_items is always
  // empty for these), so they take priority over the generic "Quoted
  // work as specified" lumped-total fallback below — same parity fix
  // as the PDF's own "Detailed Areas & Scope of Work" section.
  const hasAreas = portalAreas.length > 0;
  // One subtotal per roof area (repair cost + its line items), shown only
  // when more than one area is priced — same rule as the estimate PDF.
  const areaSubtotals = pricedAreas.map((a) => roofAreaSubtotal(a.estimated_repair_cost, a.line_items));
  const showAreaSubtotals = showsAreaSubtotals(areaSubtotals);
  // Area photos show inside their area; this section holds the rest.
  const hasAnyPhotos = beforePhotos.length > 0 || afterPhotos.length > 0 || (!hasAreas && areaPhotoGroups.length > 0);
  const showPreparedFor = !!(client?.name || client?.phone || payload?.property_address);
  const showClient = hasAreas && !!(showPreparedFor || client?.email || client?.address);
  const showScope = !!(estimate.title?.trim() || estimate.description?.trim());

  const scopeItemCount = hasAreas
    ? portalAreas.length + approvedChangeOrderItems.length
    : (lineItemsAreAuthoritative ? lineItems.length : Math.abs(storedSubtotal) > 0.005 ? 1 : 0) + approvedChangeOrderItems.length;

  const flatScopeItems = !hasAreas && lineItemsAreAuthoritative && !hasCategories && !hasProjectGroups ? lineItems : [];

  // Matches lib/pdf/pdfLayout.ts's .section-title exactly (border-bottom
  // rule, uppercase, same tracking) — one shared class string so every
  // section header here looks like a heading IN the same document
  // instead of a card title, which is what made this page read as a
  // different, unrelated piece of software from the PDF it's supposed
  // to mirror.
  const sectionTitle = "text-[11px] font-bold uppercase tracking-wider text-[#1f2429] border-b border-[#e2e5e8] pb-1 mb-2";
  const rowLabel = "text-[10px] font-bold uppercase tracking-wider text-gray-500";

  // One line item, laid out like the estimate page's table: item (with
  // its category and description), qty, unit, price, total.
  const lineRow = (item: { id: string; name?: string; category?: string | null; description?: string; quantity?: number; unit?: string | null; unit_price?: number; total?: number }) => (
    <tr key={item.id} className="align-top">
      <td className="px-2 py-1.5" colSpan={isNoteLine(item) ? 5 : undefined}>
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#1f2429]">
          {item.name}
          {item.category && !isNoteLine(item) && <span className="rounded-full bg-[#EEF0EC] px-1.5 py-px text-[10px] font-medium capitalize text-[#5B6675]">{item.category}</span>}
        </div>
        {item.description && <div className="whitespace-pre-line text-[10.5px] text-[#5B6675]">{item.description}</div>}
      </td>
      {!isNoteLine(item) && <>
      <td className="px-2 py-1.5 text-center text-[#1f2429]">{item.quantity ?? 0}</td>
      <td className="hidden px-2 py-1.5 text-center text-[#1f2429] sm:table-cell">{item.unit}</td>
      <td className="hidden px-2 py-1.5 text-right text-[#1f2429] sm:table-cell">{money(item.unit_price ?? 0)}</td>
      <td className="px-2 py-1.5 text-right font-semibold whitespace-nowrap text-[#1f2429]">{money(item.total ?? 0)}</td>
      </>}
    </tr>
  );

  return (
    // #eef0f2 page backdrop + a single bordered white "document" —
    // the exact two-tone the PDF route itself renders in a browser
    // (PDF_STYLES' body/.document), so the portal and the PDF now look
    // like the same document instead of a phone-app UI next to a
    // printed page.
    <div className={`theme-light min-h-screen bg-[#eef0f2] text-foreground ${isSigned ? "pb-16" : "pb-32 lg:pb-16"}`}>
      {!isSigned && (
        <div className="bg-amber-500 px-4 py-3 text-center text-xs font-bold uppercase tracking-wider text-amber-950">
          Your approval is needed
        </div>
      )}

      <main className="mx-auto max-w-xl [overflow-wrap:anywhere] px-2.5 py-4 sm:max-w-2xl sm:px-6 sm:py-8 lg:max-w-6xl">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-6">
        <div className="bg-white p-4 sm:border sm:border-[#e2e5e8] sm:p-8 sm:shadow-sm lg:p-12">

          {/* Standard estimates (no roof areas): same compact header as the
              PDF. Company and the proposal line on the left, one Prepared
              For block on the right. */}
          {!hasAreas && (
            <div className="mb-4 flex flex-col gap-2 border-b-2 border-[#1f2429] pb-3 sm:mb-5 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:pb-4">
              <div className="min-w-0">
                <h1 className="text-lg font-bold tracking-tight text-[#1f2429]">{company.company_name}</h1>
                {company.dba && <p className="mt-0.5 text-[10.5px] text-gray-500">dba {company.dba}</p>}
                <p className="mt-0.5 text-[10.5px] leading-relaxed text-gray-500">
                  {joinFilled([company.company_phone, company.company_email])}
                </p>
                <p className="mt-2 text-[11px] text-gray-500">
                  <span className="font-bold uppercase tracking-wide text-[#1f2429]">Proposal #{estimate.estimate_number ?? estimate.id.slice(0, 8)}</span>
                  {estimate.title ? ` · ${estimate.title}` : ""} · Issued {new Date(estimate.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}
                </p>
              </div>
              {showPreparedFor && (
              <div className="max-w-[260px] shrink-0 text-left text-[11.5px] text-gray-700 sm:text-right">
                <p className={sectionTitle}>Prepared For</p>
                <p className="mb-0.5 text-[12.5px] font-bold text-[#1f2429]">{client?.name}</p>
                {client?.phone && <p>{client.phone}</p>}
                {payload?.property_address && <p className="whitespace-pre-line">{payload.property_address}</p>}
              </div>
              )}
            </div>
          )}

          {/* HEADER — stacked on phones (company, then the Proposal
              block, left-aligned); side by side from sm up, same shape
              as the PDF's .header. Roofing estimates (with areas) only. */}
          {hasAreas && (
          <div className="flex flex-col gap-2 border-b-2 border-[#1f2429] pb-3 mb-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:pb-4 sm:mb-5">
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-[#1f2429]">{company.company_name}</h1>
              {company.dba && <p className="mt-0.5 text-[10.5px] text-gray-500">dba {company.dba}</p>}
              <p className="mt-0.5 text-[10.5px] text-gray-500 leading-relaxed">
                {joinFilled([company.company_phone, company.company_email])}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-lg font-bold uppercase tracking-wide text-[#1f2429]">Proposal</p>
              <p className="mt-0.5 text-[10.5px] text-gray-500">#{estimate.estimate_number ?? estimate.id.slice(0, 8)}</p>
              <p className="text-[10.5px] text-gray-500">
                Issued {new Date(estimate.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}
              </p>
            </div>
          </div>
          )}

          {/* STATUS — approval state and its trail. No big contract-total
              number up here: the total, deposit and payment terms each
              appear once, in the summary below the scope and prices, so
              the customer reads the work before the price. */}
          <div className="mb-4 border-b border-[#eef0f2] pb-4 sm:mb-5 sm:pb-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-gray-600">
              <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                isSigned && pendingNewTotal === null ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"
              }`}>
                {pendingNewTotal !== null ? "New total awaiting approval" : isSigned ? "Approved" : "Awaiting approval"}
              </span>
            </div>
            {/* Status trail — same dot-and-label rhythm as the
                reference: issued, then approved (or still pending). */}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-500">
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                Issued {new Date(estimate.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
              {isSigned ? (
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                  Approved{estimate.signature?.date ? ` ${new Date(estimate.signature.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
                </span>
              ) : (
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
                  Approval pending
                </span>
              )}
            </div>
          </div>

          {/* THE CONTRACT: customer, scope, items and price, in one flow — no nested box */}
          <div className="mb-4 sm:mb-5">
          {/* PREPARED FOR / PROJECT SCOPE — the PDF's own two-column
              info-grid: fixed-width label, value beside it. */}
          {(showClient || showScope) && (
          <div className="mb-4 flex flex-col gap-4 rounded-md bg-[#f7f8f9] p-3 text-[12px] text-gray-700 sm:mb-5 sm:flex-row sm:gap-6 sm:p-4">
            {/* Standard estimates show Prepared For in the header above. */}
            {showClient && (
            <div className="min-w-0 flex-1">
              <p className={sectionTitle}>Prepared For</p>
              {client?.name && <p className="text-[12.5px] font-bold text-[#1f2429] mb-0.5">{client.name}</p>}
              {client?.phone && <p>{client.phone}</p>}
              {client?.email && <p>{client.email}</p>}
              {client?.address && <p>{client.address}</p>}
              {payload?.property_address && isOtherAddress(payload.property_address, client?.address) && (
                <p className="mt-1.5"><span className="font-semibold text-[#1f2429]">Property:</span> {payload.property_address}</p>
              )}
            </div>
            )}
            {showScope && (
            <div className="min-w-0 flex-1">
              <p className={sectionTitle}>Project Scope</p>
              {estimate.title && <p className="text-[12.5px] font-bold text-[#1f2429] mb-0.5 capitalize">{estimate.title}</p>}
              {estimate.description?.trim() && (
                <p className="whitespace-pre-wrap leading-relaxed text-gray-600">{estimate.description.trim()}</p>
              )}
            </div>
            )}
          </div>
          )}

          {/* ROOFING AREAS — a roofing estimate's real detail (defect,
              location, corrective action, materials, before/after
              photos, per-area line items) doesn't fit the compact
              Scope Items list above, so it gets its own section per
              area, matching the PDF's own "Detailed Areas & Scope of
              Work" cards — plain bordered box, no dark header bar.
              Nothing here for a standard estimate — hasAreas is only
              ever true for a roofing one. */}
          {hasAreas && (
            <div className="mb-6">
              <p className={sectionTitle}>Deficiency</p>
              <div className="space-y-2">
                {pricedAreas.map((area, idx) => {
                  const photos = areaPhotosById[area.id] ?? { before: [], after: [] };
                  // Quantity/Location/Measurements are short facts — one
                  // line each, not boxed grid cells. The narrative
                  // fields (scope → defect → corrective action →
                  // materials) are full-width instead, each through
                  // TermsBody so a "* " bullet list (like Corrective
                  // Action's step-by-step) renders as a real <ul>, not
                  // literal asterisks in a wall of text.
                  const quantity = areaQuantity(area.quantity, area.quantity_unit);
                  const quickFacts: { label: string; value: string }[] = [
                    quantity ? { label: "Quantity", value: quantity } : null,
                    area.location ? { label: "Location", value: area.location } : null,
                    area.measurements ? { label: "Measurements", value: area.measurements } : null,
                  ].filter((r): r is { label: string; value: string } => !!r?.value.trim());
                  const narrativeFields: { label: string; value: string }[] = [
                    area.scope_items ? { label: "Scope", value: area.scope_items } : null,
                    area.defect ? { label: "Defect", value: area.defect } : null,
                    area.corrective_action ? { label: "Corrective Action", value: area.corrective_action } : null,
                    area.materials_included ? { label: "Materials Included", value: area.materials_included } : null,
                  ].filter((r): r is { label: string; value: string } => !!r?.value.trim());

                  const hasDetail = quickFacts.length > 0 || narrativeFields.length > 0;
                  // The name shows only when nothing else says what the area is.
                  const areaName = hasDetail ? null : customerGroupName(area.area_name);

                  return (
                    // Areas open by default so the scope is readable at a
                    // glance; each can still be collapsed to a single row.
                    <details key={area.id} open className="group rounded-md bg-[#f7f8f9] px-3 py-2 open:pb-3">
                      <summary className="tap-area flex cursor-pointer list-none items-center justify-between gap-3 py-1 text-[13px]">
                        <span className="min-w-0 truncate font-bold text-[#1f2429]">{idx + 1}{areaName ? `. ${areaName}` : ""}</span>
                        <span aria-hidden className="shrink-0 text-gray-400 transition-transform group-open:rotate-180">▾</span>
                      </summary>
                      <div className="mt-2.5">

                      {hasDetail && (
                        <div className="text-[12px] space-y-3">
                          {quickFacts.map((row) => (
                            <p key={row.label} className="text-gray-700">
                              <span className="font-bold text-[#1f2429]">{row.label}:</span> {row.value}
                            </p>
                          ))}
                          {narrativeFields.map((row) => (
                            <div key={row.label}>
                              <p className="font-bold text-[#1f2429] mb-0.5">{row.label}</p>
                              <TermsBody className="leading-relaxed text-gray-700" body={row.value} />
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Cost breakdown — same 4 figures the PDF shows
                          per area (statTile row in estimateProposal.ts),
                          so a customer sees material/labor/tax without
                          needing to open the attached PDF. */}
                      {/* Each figure is hidden when it's $0 — a zero
                          material/labor/repair number adds nothing for
                          the customer. The row itself disappears when
                          all three are zero. */}
                      {(() => {
                        const costFigures = [
                          { key: "material", label: "Material", value: area.material_cost ?? 0 },
                          { key: "labor", label: "Labor", value: area.labor_cost ?? 0 },
                          { key: "repair", label: "Estimated Repair", value: area.estimated_repair_cost ?? 0 },
                        ].filter((t) => Math.abs(t.value) > 0.005);
                        if (costFigures.length === 0) return null;
                        return (
                          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 border-t border-[#eef0f2] pt-3">
                            {costFigures.map((t) => (
                              <div key={t.key}>
                                <p className="text-[9px] font-bold uppercase tracking-wide text-gray-500">{t.label}</p>
                                <p className={`text-[13px] font-bold ${t.key === "repair" ? "text-[#1f2429]" : "text-gray-800"}`}>{money(t.value)}</p>
                              </div>
                            ))}
                          </div>
                        );
                      })()}


                      {/* Labor / Material / Travel rows — same columns as the estimate PDF's area table. Blank rows (no name, $0) are left out. */}
                      {(() => {
                        const rows = area.line_items.filter(isFilledAreaLineItem);
                        if (rows.length === 0) return null;
                        return (
                          <div className="mt-3 overflow-x-auto">
                            {/* Phones drop Type and Unit Price (the
                                line total and qty carry the number) so
                                the table fits without sideways scroll. */}
                            <table className="w-full text-[11px]">
                              <thead className="text-[10px] uppercase tracking-wide text-gray-500">
                                <tr>
                                  <th className="hidden py-1.5 text-left font-semibold sm:table-cell">Type</th>
                                  <th className="py-1.5 text-left font-semibold">Item</th>
                                  <th className="py-1.5 text-left font-semibold">Qty</th>
                                  <th className="hidden py-1.5 text-left font-semibold sm:table-cell">Unit Price</th>
                                  <th className="py-1.5 text-right font-semibold">Total</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#eef0f2] text-gray-700">
                                {rows.map((li) => (
                                  <tr key={li.id}>
                                    <td className="hidden py-1.5 capitalize sm:table-cell">{li.category}</td>
                                    <td className="py-1.5 pr-2 break-words">
                                      {li.name}
                                      {li.category && <span className="block text-[10px] capitalize text-gray-500 sm:hidden">{li.category}</span>}
                                    </td>
                                    <td className="py-1.5 whitespace-nowrap">{li.quantity}{li.unit ? ` ${li.unit}` : ""}</td>
                                    <td className="hidden py-1.5 sm:table-cell">{money(li.unit_price ?? 0)}</td>
                                    <td className="py-1.5 pl-2 text-right font-bold whitespace-nowrap text-[#1f2429]">{money(li.total ?? 0)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        );
                      })()}

                      {showAreaSubtotals && isPricedArea(areaSubtotals[idx]) && (
                        <div className="mt-3 flex items-baseline justify-end gap-3 border-t border-[#dfe2e5] pt-2.5">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-gray-600">Area {idx + 1} subtotal</span>
                          <span className="min-w-[88px] text-right text-[13px] font-bold text-[#1f2429]">{money(areaSubtotals[idx])}</span>
                        </div>
                      )}

                      {(photos.before.length > 0 || photos.after.length > 0) && (
                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {photos.before.length > 0 && (
                            <div>
                              <p className={`${rowLabel} border-none pb-0 mb-1.5`}>Before</p>
                              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
                                {photos.before.map((photo) => (
                                  <a key={photo.id} href={photoUrl(photo.storage_path)} target="_blank" rel="noopener noreferrer">
                                    <img
                                      src={photoUrl(photo.storage_path)}
                                      alt={`Before photo — ${area.area_name ?? ""}`}
                                      className="h-16 w-full rounded-sm border border-[#e2e5e8] object-cover"
                                    />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                          {photos.after.length > 0 && (
                            <div>
                              <p className={`${rowLabel} border-none pb-0 mb-1.5`}>After</p>
                              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-6">
                                {photos.after.map((photo) => (
                                  <a key={photo.id} href={photoUrl(photo.storage_path)} target="_blank" rel="noopener noreferrer">
                                    <img
                                      src={photoUrl(photo.storage_path)}
                                      alt={`After photo — ${area.area_name ?? ""}`}
                                      className="h-16 w-full rounded-sm border border-[#e2e5e8] object-cover"
                                    />
                                  </a>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      </div>
                    </details>
                  );
                })}
              </div>
            </div>
          )}

          {/* SCOPE ITEMS — moved down next to the rest of the totals,
              not on the cover page — plain rows with a hairline bottom
              border, same as a PDF table row (td { border-bottom: 1px
              solid #eef0f2 }), no colored pills/accent rails. */}
          {/* LINE ITEMS — the estimate page's columns (item, qty, unit, price, total), then any approved change orders. Roofing estimates show their areas above instead. */}
          {!hasAreas && scopeItemCount > 0 && (
            <div className="mb-6 overflow-x-auto">
              <p className={sectionTitle}>Line Items</p>
              <table className="w-full text-[11.5px] text-[#1f2429]">
                <thead className="bg-[#F8F9F7] border-b border-[#E2E5E0]">
                  <tr className="text-[10px] font-bold uppercase tracking-wider text-gray-600">
                    <th className="px-2 py-1.5 text-left">Item</th>
                    <th className="px-2 py-1.5 text-center">Qty</th>
                    <th className="hidden px-2 py-1.5 text-center sm:table-cell">Unit</th>
                    <th className="hidden px-2 py-1.5 text-right sm:table-cell">Price</th>
                    <th className="px-2 py-1.5 text-right">Total</th>
                  </tr>
                </thead>
                {!lineItemsAreAuthoritative && Math.abs(storedSubtotal) > 0.005 && (
                  <tbody className="divide-y divide-[#E2E5E0]">
                    <tr>
                      <td colSpan={2} className="px-2 py-1.5">Quoted work as specified</td>
                      <td colSpan={2} className="hidden sm:table-cell" />
                      <td className="px-2 py-1.5 text-right font-medium">{money(storedSubtotal)}</td>
                    </tr>
                  </tbody>
                )}
                {lineItemsAreAuthoritative && hasProjectGroups && projectGroups.map((group) => (
                  <tbody key={group.name} className="divide-y divide-[#E2E5E0] border-t border-[#E2E5E0]">
                    <tr className="bg-[#F8F9F7]">
                      <td colSpan={2} className="px-2 py-1.5 text-[11px] font-bold">{group.name}</td>
                      <td colSpan={2} className="hidden sm:table-cell" />
                      <td className="px-2 py-1.5 text-right text-[11px] font-semibold">{money(group.subtotal)}</td>
                    </tr>
                    {group.items.map(lineRow)}
                  </tbody>
                ))}
                {lineItemsAreAuthoritative && (
                  <tbody className="divide-y divide-[#E2E5E0]">
                    {(hasProjectGroups ? ungroupedItems : lineItems).map(lineRow)}
                  </tbody>
                )}
                {approvedChangeOrderItems.length > 0 && (
                  <tbody className="divide-y divide-[#E2E5E0] border-t border-[#E2E5E0]">
                    {approvedChangeOrderItems.map((item) => (
                      <tr key={item.id} className="align-top">
                        <td className="px-2 py-1.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#1f2429]">
                            {item.name}
                            <span className="rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-amber-800">Change order</span>
                          </div>
                          {item.description && <div className="text-[10.5px] text-[#5B6675]">{item.description}</div>}
                        </td>
                        <td className="px-2 py-1.5 text-center text-[#1f2429]">1</td>
                        <td className="hidden px-2 py-1.5 text-center text-[#1f2429] sm:table-cell" />
                        <td className="hidden px-2 py-1.5 text-right text-[#1f2429] sm:table-cell">{money(item.total)}</td>
                        <td className="px-2 py-1.5 text-right font-semibold text-[#1f2429]">{money(item.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                )}
              </table>
            </div>
          )}

          {/* FINANCIAL SUMMARY — matches the PDF's .summary-box: light
              gray box, muted rows, a ruled total, and (when there's a
              balance) a dark full-width bar at the bottom — the ONE
              place on this page that still gets a dark background,
              same as the PDF. */}
              <hr className="border-t border-[#97999d] mb-6" />

          <div className="mb-4 rounded-md bg-[#f7f8f9] px-3 py-3 text-[12px] sm:mb-5 sm:text-[11px]">
            {hasAdjustments && (
              <div className="flex justify-between py-1 text-gray-600">
                <span>Subtotal</span>
                <span className="font-medium text-[#1f2429]">{money(storedSubtotal)}</span>
              </div>
            )}
            {Math.abs(discountAmount) > 0.005 && (
              <div className="flex justify-between py-1 text-gray-600">
                <span>Discount</span>
                <span className="font-medium text-[#1f2429]">-{money(discountAmount)}</span>
              </div>
            )}
            {Math.abs(taxAmount) > 0.005 && (
              <div className="flex justify-between py-1 text-gray-600">
                <span>Tax ({pricing.tax_rate}%)</span>
                <span className="font-medium text-[#1f2429]">{money(taxAmount)}</span>
              </div>
            )}
            {Math.abs(approvedChangeOrderRevenue) > 0.005 && (
              <div className="flex justify-between py-1 text-gray-600">
                <span>Approved Change Orders</span>
                <span className="font-medium text-[#1f2429]">{money(approvedChangeOrderRevenue)}</span>
              </div>
            )}
            {hasAreas && (
              <div className="flex justify-between py-1 text-gray-600">
                <span>Payment Terms</span>
                <span className="font-medium text-[#1f2429]">Due within 30 days</span>
              </div>
            )}
            {!hasAreas && !!estimate.deposit_amount && (
              <div className="flex justify-between py-1 text-gray-600">
                <span>Deposit due at signing</span>
                <span className="font-medium text-[#1f2429]">{money(estimate.deposit_amount)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-[#dfe2e5] mt-1.5 pt-2.5 first:mt-0 first:border-t-0 first:pt-0 text-[13px] font-bold text-[#1f2429]">
              <span>Total</span>
              <span>{money(contractTotal)}</span>
            </div>
            {(() => {
              const totalPaid = invoices.reduce((sum, inv) => {
                const pays = inv.payments ?? [];
                return sum + pays.reduce((s, p) => s + (p.amount ?? 0), 0);
              }, 0);
              const totalBalance = Math.max(0, contractTotal - totalPaid);
              const isPaidInFull = totalBalance === 0;
              // Before any payment the balance is just the total again;
              // only show it once money has actually come in.
              if (totalPaid <= 0) return null;

              return (
                <div className={`flex justify-between items-center mt-3 rounded-md px-4 py-3 text-[14px] font-bold sm:text-[13px] ${
                  isPaidInFull ? "bg-emerald-700 text-white" : "bg-[#16794f] text-white"
                }`}>
                  <span>Balance Due</span>
                  <span>{money(totalBalance)}</span>
                </div>
              );
            })()}
          </div>

          </div>

          {/* PHOTOS — same photos the PDF already shows */}
          {hasAnyPhotos && (
            <div className="mb-6">
              <p className={sectionTitle}>Photos</p>
              {(beforePhotos.length > 0 || afterPhotos.length > 0) && (
                <div className="space-y-2">
                  {beforePhotos.length > 0 && (
                    <div>
                      <p className={`${rowLabel} border-none pb-0 mb-1.5`}>Before</p>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                        {beforePhotos.map((photo) => (
                          <a key={photo.id} href={photoUrl(photo.storage_path)} target="_blank" rel="noopener noreferrer">
                            <img
                              src={photoUrl(photo.storage_path)}
                              alt="Before photo"
                              className="h-24 w-full rounded-sm border border-[#e2e5e8] object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                  {afterPhotos.length > 0 && (
                    <div>
                      <p className={`${rowLabel} border-none pb-0 mb-1.5`}>After</p>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                        {afterPhotos.map((photo) => (
                          <a key={photo.id} href={photoUrl(photo.storage_path)} target="_blank" rel="noopener noreferrer">
                            <img
                              src={photoUrl(photo.storage_path)}
                              alt="After photo"
                              className="h-24 w-full rounded-sm border border-[#e2e5e8] object-cover"
                            />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {!hasAreas && areaPhotoGroups.map((group) => (
                <div key={group.areaName} className="border-t border-[#eef0f2] pt-3 mt-3">
                  <p className="mb-1.5 text-[11px] font-semibold text-gray-700">{group.areaName}</p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                    {group.photos.map((photo) => (
                      <a key={photo.id} href={photoUrl(photo.storage_path)} target="_blank" rel="noopener noreferrer" className="relative">
                        <img
                          src={photoUrl(photo.storage_path)}
                          alt={`${PHOTO_TYPE_LABEL[photo.photo_type]} photo — ${group.areaName}`}
                          className="h-24 w-full rounded-sm border border-[#e2e5e8] object-cover"
                        />
                        <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                          {PHOTO_TYPE_LABEL[photo.photo_type]}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* CHANGE ORDERS */}
          {allChangeOrders.length > 0 && (
            <div className="mb-6">
              <p className={sectionTitle}>Change Orders</p>
              <div>
                {allChangeOrders.map((co) => (
                  <ChangeOrderApprovalCard key={co.id} token={token ?? ""} changeOrder={co} />
                ))}
              </div>
            </div>
          )}

          {/* INVOICES */}
          {invoices.length > 0 && (
            <div className="mb-6">
              <p className={sectionTitle}>Invoices</p>
              <div className="space-y-2">
                {invoices.map((inv) => {
                  const pays = inv.payments ?? [];
                  const paid = pays.reduce((s, p) => s + (p.amount ?? 0), 0);
                  const invTotal = inv.total ?? calculateInvoiceTotal(inv.subtotal ?? 0, inv.tax ?? 0);
                  const balance = calculateRemainingBalance(invTotal, paid);
                  const status = deriveInvoiceStatus({
                    lifecycleStatus: "sent",
                    total: invTotal,
                    amountPaid: paid,
                    dueDate: inv.due_date,
                    today,
                  });
                  const isPaidInFull = status === "paid";

                  return (
                    <div key={inv.id} className="space-y-2 border-b border-[#eef0f2] pb-3 text-[11px] last:border-b-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 truncate">
                          <span className="font-mono font-bold text-[#1f2429]">
                            #{inv.invoice_number ?? inv.id.slice(0, 8)}
                          </span>
                          {inv.due_date && <span className="text-gray-500 truncate">Due: {displayDate(inv.due_date)}</span>}
                        </div>
                        <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                          isPaidInFull ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                        }`}>
                          {status.replace(/_/g, " ")}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-1 sm:grid-cols-3 sm:gap-2">
                        <div className="flex justify-between text-gray-500">
                          <span>Total:</span>
                          <span className="font-medium text-[#1f2429]">{money(invTotal)}</span>
                        </div>
                        <div className="flex justify-between text-gray-500">
                          <span>Paid:</span>
                          <span className="font-medium text-emerald-700">-{money(paid)}</span>
                        </div>
                        <div className="flex justify-between font-bold text-[#1f2429]">
                          <span>Balance:</span>
                          <span className="text-gray-700">{money(balance)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* PAYMENT INSTRUCTIONS */}
          {company.payment_instructions && (
            <div className="mb-6">
              <p className={sectionTitle}>Payment Instructions</p>
              <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-gray-600">
                {company.payment_instructions}
              </p>
            </div>
          )}

          {/* TERMS & CONDITIONS — collapsible for readability (this is
              a page, not paper), but the summary row uses the exact
              same section-title styling as everything else instead of
              a distinct "card header" look. */}
          {SHOW_TERMS_ON_CUSTOMER_PROPOSAL && (() => {
            const terms = getEstimateTermsTemplate(termsPayload?.key ?? null, termsPayload?.override ?? null);
            return (
              <details className="group mb-6">
                <summary className={`tap-area ${sectionTitle} cursor-pointer list-none flex items-center justify-between`}>
                  <span>Terms &amp; Conditions</span>
                  <span aria-hidden className="text-gray-400 transition-transform group-open:rotate-180">▾</span>
                </summary>
                <div className="text-[11px] space-y-3">
                  <TermsBody className="leading-relaxed text-gray-600" body={terms.body} />
                  {company.terms_conditions && (
                    <div className="border-t border-[#eef0f2] pt-3">
                      <p className="whitespace-pre-wrap leading-relaxed text-gray-600">{company.terms_conditions}</p>
                    </div>
                  )}
                </div>
              </details>
            );
          })()}

          {/* DOWNLOAD PDF — at the end of the document, once the customer
              has read everything. A RELATIVE href stays on the brand
              domain this page was served from; customerToken (not a staff
              session cookie) authorizes it, same as the PDF route's
              customer-token case. */}
          <div className="mt-6 flex justify-stretch sm:justify-end">
            <Link
              href={`/api/estimates/${estimate.id}/pdf?customerToken=${encodeURIComponent(token ?? "")}`}
              target="_blank"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#e2e5e8] px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 sm:flex-none sm:rounded-md sm:py-1.5 sm:text-xs"
            >
              Download PDF
            </Link>
          </div>

        </div>

        {/* SIGNATURE / APPROVAL — a sticky panel beside the document on desktop.
            On phones, while unsigned, it pins to the bottom of the screen so
            the Sign & Approve button is always reachable; once signed it
            drops back into the flow as a plain status block. */}
        <aside className={`mt-6 lg:sticky lg:top-6 lg:mt-0 lg:inset-auto lg:bottom-auto lg:z-auto ${
          isSigned && pendingNewTotal === null ? "" : "fixed inset-x-0 bottom-0 z-30 border-t border-[#e2e5e8] bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] lg:static lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
        }`}>
          {/* SIGNATURE / APPROVAL — matches the PDF's .signature-box:
              a plain bordered box, centered content. Green border only
              once actually signed, same accent this page already used. */}
          {pendingNewTotal !== null && (
            <div className="mb-2">
              <p className={`${sectionTitle} hidden lg:block`}>Approve New Total</p>
              <div className="lg:rounded-md lg:border lg:border-amber-300 lg:bg-amber-50 lg:p-4">
                <TotalApprovalCard token={token ?? ""} newTotal={pendingNewTotal} agreedTotal={agreedBefore} />
              </div>
            </div>
          )}
          <div className={`mb-2 ${pendingNewTotal !== null ? "hidden lg:block" : ""}`}>
            <p className={`${sectionTitle} ${isSigned ? "" : "hidden lg:block"}`}>{isSigned ? "Approval Status" : "Authorize Estimate"}</p>
            <div className={`text-center ${isSigned ? "rounded-md border p-5 border-emerald-300 bg-emerald-50" : "lg:rounded-md lg:border lg:border-[#e2e5e8] lg:p-5"}`}>
              <SignEstimateForm
                token={token ?? ""}
                signedValue={estimate.signature?.value ?? null}
                signedDate={estimate.signature?.date ?? null}
              />
            </div>
          </div>

        </aside>
      </div>

      {/* FOOTER — same shape as the PDF's .footer */}
          <footer className="mt-10 pt-4 border-t border-[#e2e5e8] text-center text-[10px] text-gray-400 space-y-0.5">
            <p className="font-medium text-gray-600">{joinFilled([company.company_name, company.company_phone])}</p>
            {company.footer_message && <p>{company.footer_message}</p>}
          </footer>
      </main>
    </div>
  );
}