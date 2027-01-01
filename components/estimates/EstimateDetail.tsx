"use client";

/**
 * Estimate detail content — shared by both /estimates/[id] (V1) and
 * /estimates-roof/[id] (V2) routes. Extracted so Estimate Roof V2 does
 * not duplicate this ~400-line page: both routes render the exact same
 * component against the exact same `estimates` row (an estimate is just
 * an estimate — V2 only differs in which per-area editor its Edit link
 * points to and, when estimate_type is "roofing", an added Roof Areas
 * summary section).
 *
 * Nothing here recomputes a total independently — estimate.total/
 * subtotal come straight from EstimateService, revised total from the
 * shared calculateRevisedEstimateTotal() (in EstimateTotals).
 */
import { useEffect, useState, useCallback, useRef, type ReactNode } from "react";
import { formatMoney } from "@/lib/format";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { ArrowLeft, Check, ChevronRight, Copy, ExternalLink } from "lucide-react";
import { CLOSABLE_ESTIMATE_STATUSES, isQuietEstimate, lineItemsToScopeLines } from "@/lib/services/estimateService";
import { EmailCustomerModal } from "@/components/estimates/EmailCustomerModal";
import { estimateMessages } from "@/lib/email/estimateMessage";
import { EmailHistoryPanel } from "@/components/estimates/EmailHistoryPanel";
import {
  listEmailsForEstimate,
  getBestEmailStatus,
  EMAIL_STATUS_DOT_LABEL,
  type EstimateEmailRecord,
} from "@/lib/email/emailTracking";
import { markEstimateSent } from "@/lib/services/estimateWorkflow";
import { STATUS_LABEL, STATUS_TEXT, isUnsignedInvoiced, shownStatus } from "@/components/estimates/estimateStatus";
import { supabase } from "@/lib/supabase/client";
import { shareReads } from "@/lib/supabase/dedupeFetch";
import { resolvePortalOrigin, DEFAULT_ORIGIN } from "@/lib/portalDomain";
import { getCompanyProfileById } from "@/lib/company";
import { EstimateScopeLines } from "@/components/estimates/EstimateScopeLines";
import { EstimateTotals } from "@/components/estimates/EstimateTotals";
import { leftListFor, listHref } from "@/lib/estimateListUrl";
import { EstimateNotesPanel } from "@/components/estimates/EstimateNotesPanel";
import { useAuth } from "@/components/providers/AuthProvider";
import { PageContainer } from "@/components/ui/PageContainer";
import { EmptyState } from "@/components/ui/EmptyState";
import { SkeletonLines } from "@/components/ui/Skeleton";
import { UnderlineTabs } from "@/components/ui/UnderlineTabs";
import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu";
import { useBeside } from "@/components/ui/Drawer";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { buttonClass } from "@/components/ui/Button";
import { CompletedBanner, DOC_BUTTON, DOC_BUTTON_TEAL } from "@/components/ui/DocKit";
import { useServices } from "@/components/providers/ServicesProvider";
import { SignaturePad } from "@/components/estimates/SignaturePad";
import { SharePortalPanel, normalizePhone, buildSmsHref } from "@/components/portal/SharePortalPanel";
import {
  ProjectExpensesPanel,
  type ProjectExpensesPanelRef,
} from "@/components/expenses/ProjectExpensesPanel";
import { liveInvoicesForEstimate } from "@/lib/services/ensureEstimateInvoice";
import { estimateNextStep, owedInvoices, type NextStep } from "@/lib/services/estimateNextStep";
import { isTotalPendingApproval } from "@/lib/services/totalApproval";
import { EstimateInvoicePrompt, type EstimateInvoicePromptRef } from "@/components/estimates/EstimateInvoicePrompt";
import { InvoicePaymentsPanel, type InvoicePaymentsPanelRef } from "@/components/payments/InvoicePaymentsPanel";
import { EstimateProfitSummaryCard } from "@/components/shared/EstimateProfitSummaryCard";
import { NEUTRAL_BTN_SM, TAG_PILL } from "@/components/estimates/cardTheme";
import { RoofAreaSummaryCard, ROOF_AREA_ROW_GRID } from "@/components/estimates/RoofAreaSummaryCard";
import { SubAgentTabsPanel, type SubAgentTabsPanelRef } from "@/components/estimates/SubAgentTabsPanel";
import { FieldStatusLine, tapTime } from "@/components/estimates/FieldStatusLine";
import { FIELD_STATUS_LABEL } from "@/lib/fieldJob";
import { readEstimateGlance, type EstimateGlance } from "@/lib/estimateGlance";
import { usePermission } from "@/lib/hooks/usePermission";
import type { CompanySettings } from "@/lib/services/companyService";
import { completeJob, reopenJob } from "@/lib/services/jobCompletion";
import { latestTapsForEstimate, type FieldStatusTap } from "@/lib/fieldStatusReads";
import { isJobComplete, calculateChangeOrderRevenue, calculateSubtotal, calculateLineItemTotal, calculateRevisedEstimateTotal } from "@/lib/services/financialCalculations";
import type { Estimate, EstimateLineItem } from "@/lib/services/estimateService";
import type { Project } from "@/lib/services/projectService";
import { formatPropertyAddress, type Property } from "@/lib/services/propertyService";
import { laborBreakdownByEmployee, type LaborLine } from "@/lib/services/laborBreakdown";
import type { Client } from "@/lib/services/clientService";
import type { ChangeOrder } from "@/lib/services/changeOrderService";
import type { Invoice } from "@/lib/services/invoiceService";
import type { CustomerPayment } from "@/lib/services/paymentService";
import type { RoofingArea } from "@/lib/services/roofingAreaService";
import type { EstimatePhoto } from "@/lib/services/estimatePhotoService";
import { ROOFING_LINE_ITEMS_ENABLED } from "@/lib/featureFlags";
import type { EstimateAreaLineItem } from "@/lib/services/estimateAreaLineItemService";
import type { AuditLogEntry, ChangeOrderStatus, EstimateFinancials } from "@/lib/services";
import type { ScopeLine } from "@/lib/services/estimateService";
import { HowItWorksModal } from "@/components/ui/HowItWorks";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { displayDate, displayDateTime } from "@/lib/formatDate";

const CHANGE_ORDER_STATUS_TONE: Record<ChangeOrderStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  pending: "warning",
  approved: "success",
  rejected: "danger",
  invoiced: "success",
};

/** Everything beside the estimate itself. Beside the page from 1280px, tabs
 * next to "Estimate" below that. */
const PANELS = [
  { key: "customer", label: "Customer" },
  { key: "crew", label: "Crew" },
  { key: "money", label: "Money" },
  { key: "notes", label: "Notes" },
] as const;
type PanelKey = (typeof PANELS)[number]["key"];
const PAGE_TABS = [{ key: "estimate", label: "Estimate" }, ...PANELS] as const;

const MONEY_TABS = [
  { key: "invoice", label: "Invoice & payments" },
  { key: "expenses", label: "Expenses" },
  { key: "jobcost", label: "Job cost" },
] as const;

const STEP_LABEL: Record<NextStep, string> = {
  "confirm-complete": "Confirm complete",
  email: "Email customer",
  "create-invoice": "Create invoice",
  "send-invoice": "Send invoice",
  "record-payment": "Record payment",
  "mark-complete": "Mark complete",
};

const SECTION_HEADING = "text-[15px] font-semibold text-[var(--doc-ink)]";
const PANEL_HEADING = "text-sm font-semibold text-[var(--doc-ink)]";
const TEXT_BUTTON = "inline-flex min-h-11 shrink-0 items-center text-[13px] font-medium hover:underline lg:min-h-7";

/** The heading of a part of the estimate that can be hidden. */
function SectionHead({ title, count, open, onToggle, children }: { title: string; count: number; open: boolean; onToggle: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-5">
      <h2 className={`min-w-0 flex-1 ${SECTION_HEADING}`}>
        {title} <span className="font-normal text-[var(--doc-muted)]">{count}</span>
      </h2>
      <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${title.toLowerCase()}`} className={`${TEXT_BUTTON} text-[var(--doc-muted)]`}>
        {open ? "Hide" : "Show"}
      </button>
      {children}
    </div>
  );
}

export function EstimateDetail({ estimateId, editBasePath = "/estimates" }: { estimateId: string; editBasePath?: string }) {
  const router = useRouter();
  const { estimateService, projectService, clientService, propertyService, changeOrderService, auditService, financialEngine, roofingAreaService, estimatePhotoService, estimateAreaLineItemService, invoiceService, paymentService, estimateWorkflow, companyService, expenseService, timeEntryService, employeeService } = useServices();
  const { profile, user } = useAuth();
  const canEditExpenses = usePermission("expense", "create");
  const canEditPayments = usePermission("payment", "create");

  // The page, its panels and the profit figures read many of the same tables.
  // First effect on the page, so it is on before any of them starts reading.
  useEffect(() => shareReads(), [estimateId]);

  const [isLineItemsOpen, setIsLineItemsOpen] = useState(true);
  const [changeOrdersOpen, setChangeOrdersOpen] = useState(true);
  const beside = useBeside();
  /** The panel the person picked, null once they close it. Until they pick,
   * Customer is open beside the page; a narrow screen shows the estimate. */
  const [picked, setPicked] = useState<PanelKey | null>();
  const panel = picked === undefined && beside ? "customer" : (picked ?? null);
  // A panel loads its data the first time it is opened, then stays mounted
  // (hidden) so its refs keep working and nothing half-typed is lost.
  const [opened, setOpened] = useState<Partial<Record<PanelKey, true>>>({});
  function showPanel(key: PanelKey | null | undefined) {
    setPicked(key);
    setOpened((prev) => ({ ...prev, ...(panel && { [panel]: true }), ...(key && { [key]: true }) }));
    // Kept in the address so Back from an invoice returns to the same panel.
    const url = new URL(window.location.href);
    if (key) url.searchParams.set("panel", key);
    else url.searchParams.delete("panel");
    window.history.replaceState(null, "", url);
  }
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("panel");
    const found = PANELS.find((p) => p.key === asked);
    if (!found) return;
    // One-time read of the address, which the server render can't see.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPicked(found.key);
    setOpened({ [found.key]: true });
  }, []);
  const sidePanelRef = useRef<HTMLElement>(null);
  /** Folds the side panel into its four lines, or opens it from one of them.
   * The button just used is gone afterwards, so focus moves along. */
  function foldPanel(key: PanelKey | null) {
    const from = panel;
    flushSync(() => showPanel(key));
    sidePanelRef.current?.querySelector<HTMLElement>(key ? '[role="tab"][aria-selected="true"]' : `[data-row="${from}"]`)?.focus({ preventScroll: true });
  }
  /** Which part of the Money panel is showing. */
  const [moneyTab, setMoneyTab] = useState<(typeof MONEY_TABS)[number]["key"]>("invoice");
  // The Expenses and Job cost tabs load their figures the first time they are opened.
  const [openedTabs, setOpenedTabs] = useState({ expenses: false, jobcost: false });
  const jobCostOpened = openedTabs.jobcost;
  function showMoneyTab(tab: typeof moneyTab) {
    setMoneyTab(tab);
    if (tab !== "invoice") setOpenedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  }
  /** Opens Money on one tab, mounted and visible when this returns, so a
   * dialog that lives in it can be opened next. */
  function openMoney(tab: typeof moneyTab) {
    flushSync(() => {
      showPanel("money");
      showMoneyTab(tab);
    });
  }

  const expensesPanelRef = useRef<ProjectExpensesPanelRef>(null);
  const invoicePromptRef = useRef<EstimateInvoicePromptRef>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const [showGuide, setShowGuide] = useState(false);
  // Crew and note counts for the status lines, which only show beside the
  // page. Read again when a panel closes, in case something changed in it.
  const [glance, setGlance] = useState<EstimateGlance | null>(null);
  const showGlance = beside && panel === null;
  useEffect(() => {
    if (!showGlance) return;
    let cancelled = false;
    readEstimateGlance(supabase, estimateId).then((g) => { if (!cancelled && g) setGlance(g); });
    return () => { cancelled = true; };
  }, [showGlance, estimateId]);
  const paymentsPanelRef = useRef<InvoicePaymentsPanelRef>(null);
  const subAgentTabsRef = useRef<SubAgentTabsPanelRef>(null);
  const [estimate, setEstimate] = useState<(Estimate & { lineItems: EstimateLineItem[] }) | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [property, setProperty] = useState<Property | null>(null);
  const [client, setClient] = useState<Client | null>(null);
  const [changeOrders, setChangeOrders] = useState<ChangeOrder[]>([]);
  const [activity, setActivity] = useState<AuditLogEntry[]>([]);
  const [financials, setFinancials] = useState<EstimateFinancials | null>(null);
  const [laborLines, setLaborLines] = useState<LaborLine[]>([]);
  const [roofingAreas, setRoofingAreas] = useState<RoofingArea[]>([]);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailHistoryRefreshKey, setEmailHistoryRefreshKey] = useState(0);
  /** Furthest-along status across every email sent for this estimate —
   * drives the color-coded dot on the header's Email button. Null
   * means nothing sent yet (no dot). See getBestEmailStatus. */
  const [emails, setEmails] = useState<EstimateEmailRecord[]>([]);
  const emailStatus = getBestEmailStatus(emails);
  /** For resolving this company's own override of the estimate's
   * Terms & Conditions template (lib/estimateTerms.ts). Null until
   * loaded; the Terms section falls back to the built-in default in
   * the meantime (getEstimateTermsTemplate handles a missing override
   * the same way either way). */
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  /** This estimate's resolved customer-facing domain (its profile's
   * portal_domain, read live from the database — see
   * lib/portalDomain.ts) — defaults to DEFAULT_ORIGIN until loaded, so
   * a share action taken before this resolves still gets a safe,
   * correct-shape link rather than an empty string. */
  const [portalOrigin, setPortalOrigin] = useState(DEFAULT_ORIGIN);
  /** This estimate's resolved profile's "Email Customer" default
   * message override, if any — see lib/company.ts's CompanyProfile.
   * Null until loaded or when the profile has none set. */
  const [emailMessageTemplate, setEmailMessageTemplate] = useState<string | null>(null);
  /** The estimate's scope, normalized by EstimateService — items for a
   * standard estimate, roof-area scope for a roofing one. Rendering
   * `estimate.lineItems` directly showed a roofing estimate's dead
   * estimate_items rows: a "$9" line under a $24 total. */
  const [scopeLines, setScopeLines] = useState<ScopeLine[]>([]);
  const [areaLineItems, setAreaLineItems] = useState<Record<string, EstimateAreaLineItem[]>>({});
  const [estimatePhotos, setEstimatePhotos] = useState<{ before: EstimatePhoto[]; after: EstimatePhoto[] }>({ before: [], after: [] });

  // Every photo on the estimate: estimate-level photos plus each roof area's
  // photos, each with the area it came from. Photos are served by the same
  // download route the editors use.
  const photoUrl = (storagePath: string) => `/api/estimate-photos/download?path=${encodeURIComponent(storagePath)}`;
  const photoItems = [
    ...estimatePhotos.before.map((p) => ({ key: p.id, photoType: "before" as const, url: photoUrl(p.storagePath), label: "Estimate" })),
    ...estimatePhotos.after.map((p) => ({ key: p.id, photoType: "after" as const, url: photoUrl(p.storagePath), label: "Estimate" })),
    ...roofingAreas.flatMap((area) => [
      ...(area.beforePhotos ?? []).map((p) => ({ key: p.id, photoType: "before" as const, url: photoUrl(p.storagePath), label: area.areaName })),
      ...(area.afterPhotos ?? []).map((p) => ({ key: p.id, photoType: "after" as const, url: photoUrl(p.storagePath), label: area.areaName })),
    ]),
  ];
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [paymentsByInvoice, setPaymentsByInvoice] = useState<Record<string, CustomerPayment[]>>({});
  const [paidTotalByInvoice, setPaidTotalByInvoice] = useState<Record<string, number>>({});
  /** True only until the ESTIMATE itself resolves — the header, status
   * and totals need nothing else. Previously one `loading` flag covered
   * the whole load() chain, so the page rendered "Loading estimate
   * details..." until audit logs, photos, invoices and payments had ALL
   * returned: measured at 5,223ms, when the estimate itself was in hand
   * at 1,479ms. Nearly 4 seconds of blank page waiting for panels the
   * header does not depend on. */
  const [loading, setLoading] = useState(true);
  /** True until the secondary panels' data has arrived. Drives
   * skeletons, never a full-page block. */
  const [panelsLoading, setPanelsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Left by EstimateForm after saving a signed estimate: what happened to
  // its invoice (updated, needs re-sending, or left alone because paid).
  useEffect(() => {
    try {
      const key = `estimate-notice:${estimateId}`;
      const saved = sessionStorage.getItem(key);
      if (saved) {
        sessionStorage.removeItem(key);
        // One-time read of a note left by the previous page.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setNotice(saved);
      }
    } catch { /* storage blocked: no note */ }
  }, [estimateId]);
  const [showSignatureModal, setShowSignatureModal] = useState(false);
  // "Editable PDF copy" share link (app/estimate-copy/[token]): minted on
  // demand, never stored. The recipient edits text in their own browser
  // and saves a PDF; nothing is written back to this estimate.
  const [copyLinkState, setCopyLinkState] = useState<"idle" | "working" | "copied" | "error">("idle");
  const [copyLinkUrl, setCopyLinkUrl] = useState<string | null>(null);
  /** "Mark Project Complete" — confirm-then-call-changeStatus, same
   * shape as the Archive action on the Project detail page. Never
   * fires automatically from a signature or invoice event; the whole
   * point is that completion is a separate, deliberate, human call
   * about the JOB, not a side effect of estimate paperwork. */
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [completeBusy, setCompleteBusy] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  /** "Undo Complete" — the reverse of Mark Complete, for a job marked
   * done by mistake or reopened for more work. Same confirm-then-call-
   * changeStatus shape, its own state so the two confirmations never
   * fight over one busy/error pair. */
  const [showUndoConfirm, setShowUndoConfirm] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  /** Latest field status tap (On the way / Started / Done): a Done tap
   * is what the office confirms with Mark job complete. */
  const [fieldTap, setFieldTap] = useState<FieldStatusTap | null>(null);
  useEffect(() => {
    let cancelled = false;
    latestTapsForEstimate(supabase, estimateId, 1).then(([t]) => { if (!cancelled) setFieldTap(t ?? null); });
    return () => { cancelled = true; };
  }, [estimateId]);
  /** Signature-specific feedback, rendered INSIDE the signature card.
   * The page-level `error` banner sits at the very top of a long page:
   * refusing to remove a signature put its explanation ~2,600px above
   * the user's viewport, so clicking "Remove signature" looked like it
   * silently did nothing. Measured live, not guessed. */
  const [signatureNotice, setSignatureNotice] = useState<{ tone: "error" | "success"; message: string } | null>(null);
  const [signatureBusy, setSignatureBusy] = useState(false);

  /** Delete confirmation — replaces window.prompt, which some browsers
   * (e.g. inside an embedded/PWA webview) refuse to render at all
   * ("prompt() is not supported"), silently breaking the button. Also
   * lets softDelete's "cannot delete: has an invoice/change order/
   * expenses" refusal show inline in the modal instead of only as a
   * page-level banner far from the button the user just pressed. */
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [hasExpenses, setHasExpenses] = useState(false);
  const [profitLoading, setProfitLoading] = useState(true);
  const loadProfit = useCallback(async () => {
    try {
      setFinancials(await financialEngine.getEstimateFinancials(estimateId));
    } catch {
      setFinancials(null);
    } finally {
      setProfitLoading(false);
    }
  }, [financialEngine, estimateId]);

  // Who the labor cost is for: approved hours on this estimate, with names
  // (former employees included, so their hours keep a name).
  const companyId = estimate?.companyId;
  const completed = estimate ? isJobComplete(estimate) : false;
  const loadLabor = useCallback(async () => {
    if (!companyId) return;
    try {
      const [entries, people, jobPays] = await Promise.all([
        timeEntryService.listToCostEstimates(companyId, [estimateId]),
        employeeService.list({ companyId, includeDeleted: true }),
        employeeService.listJobPays(companyId, [estimateId]),
      ]);
      setLaborLines(
        laborBreakdownByEmployee({
          entries,
          nameById: new Map(people.map((p) => [p.id, p.name])),
          estimateIds: new Set([estimateId]),
          jobPays,
          completedEstimateIds: completed ? new Set([estimateId]) : new Set(),
        })
      );
    } catch {
      setLaborLines([]);
    }
  }, [timeEntryService, employeeService, estimateId, companyId, completed]);

  // Only the Job cost tab shows these, so nothing is read until it is opened.
  // Two loads, so the profit figures are not fetched again once the estimate
  // itself arrives. After a change on the page, both are re-read.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (jobCostOpened) loadProfit();
  }, [jobCostOpened, loadProfit]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (jobCostOpened) loadLabor();
  }, [jobCostOpened, loadLabor]);
  const loadFinancials = useCallback(async () => {
    if (jobCostOpened) await Promise.all([loadProfit(), loadLabor()]);
  }, [jobCostOpened, loadProfit, loadLabor]);

  useEffect(() => {
    let cancelled = false;
    listEmailsForEstimate(supabase, estimateId).then((rows) => {
      if (!cancelled) setEmails(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [estimateId, emailHistoryRefreshKey]);

  // Called again after a save. What is on screen stays until the new figures
  // arrive: blanking the page would close the panel the person is working in.
  const load = useCallback(async () => {
    setError(null);
    try {
      const e = await estimateService.getById(estimateId);
      setEstimate(e);
      // Header/totals can paint NOW. Everything below streams in.
      setLoading(false);

      if (e) {
        // PARALLEL. These six reads have no dependency on one another,
        // but were awaited one after the next: page latency was their
        // SUM (~300-700ms each) instead of their max. Nothing about
        // the data changed — only the scheduling.
        //
        // includeDeleted: true on project/client — this estimate's own
        // context must never disappear just because either was later
        // deleted; financial history is permanent.
        const [p, c, cos, scope, history, projectInvoices, companySettingsResult, estimateExpenses, estimatePhotoResult] = await Promise.all([
          projectService.getById(e.projectId, true),
          e.clientId ? clientService.getById(e.clientId, true) : Promise.resolve(null),
          changeOrderService.listForEstimate(e.id),
          e.estimateType === "roofing" ? estimateService.getScopeLines(e.id, e.estimateType) : lineItemsToScopeLines(e.lineItems),
          auditService.getHistory(e.companyId, "estimates", e.id),
          invoiceService.listForProject(e.projectId),
          // profileId so this matches the SAME identity the PDF/email
          // send will actually use — not just the company's bare
          // default — see the "Email Customer" modal below.
          companyService.getByCompanyId(e.companyId, e.profileId),
          expenseService.listForEstimate(e.id),
          // Photos are additive: if they fail to load, the rest of the page still shows.
          estimatePhotoService.getForEstimate(e.id).catch(() => ({ before: [], after: [] })),
        ]);
        setEstimatePhotos(estimatePhotoResult);
        setActivity(history);
        setScopeLines(scope);
        setHasExpenses(estimateExpenses.length > 0);
        // Roof areas and each area's line items feed the per-area cards.
        // Additive: if they fail to load, the rest of the page still shows.
        if (e.estimateType === "roofing") {
          const areas = await roofingAreaService.listForEstimate(e.id, true).catch(() => [] as RoofingArea[]);
          setRoofingAreas(areas);
          const itemsByArea = await Promise.all(
            areas.map((a) => estimateAreaLineItemService.listForArea(a.id).catch(() => [] as EstimateAreaLineItem[]))
          );
          setAreaLineItems(Object.fromEntries(areas.map((a, i) => [a.id, itemsByArea[i]])));
        }
        setProject(p);
        // The resolved company identity (real company name, email, footer,
        // Business-Profile overrides) — read, but previously never stored, so
        // the "Email Customer" modal fell back to the "Your Company"
        // placeholder and a blank from-address instead of real data.
        setCompanySettings(companySettingsResult);
        // Properties are additive: a failed lookup just hides the property line.
        // The estimate's own property wins; older estimates use the project's.
        const jobPropertyId = e.propertyId ?? p?.propertyId ?? null;
        if (jobPropertyId) {
          propertyService.getById(jobPropertyId, true).then(setProperty).catch(() => setProperty(null));
        } else {
          setProperty(null);
        }
        if (c) setClient(c);
        setChangeOrders(cos);
        const estimateInvoices = projectInvoices.filter((inv) => inv.estimateId === e.id);
        setInvoices(estimateInvoices);
        // Both per-invoice reads in ONE parallel pass rather than two
        // sequential ones. totalPaid still comes from
        // PaymentService.getSummaryForInvoice — the same call
        // FinancialEngine uses — never from reducing the raw payments
        // array, so this can't silently disagree with the Dashboard.
        // Summaries in ONE batched call rather than two round-trips per
        // invoice; the per-invoice payment LISTS are still needed
        // individually because the panel renders each payment row.
        // BOTH batched: one query for every invoice's payment rows, one
        // for every summary — instead of two per invoice in a loop.
        const [perInvoicePayments, summaries] = await Promise.all([
          paymentService.listForInvoices(estimateInvoices.map((inv) => inv.id)),
          paymentService.getSummariesForInvoices(estimateInvoices.map((inv) => ({ id: inv.id, total: inv.total }))),
        ]);
        setPaymentsByInvoice(perInvoicePayments);
        // totalPaid still comes from PaymentService's own summary — the
        // same figure FinancialEngine uses — never from reducing the
        // raw payments array, so this can't silently disagree.
        setPaidTotalByInvoice(
          Object.fromEntries(estimateInvoices.map((inv) => [inv.id, summaries[inv.id]?.totalPaid ?? 0]))
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load estimate.");
    } finally {
      // `loading` was already released above once the estimate arrived;
      // clearing it here too covers the error path, where it never was.
      setLoading(false);
      setPanelsLoading(false);
    }
  }, [estimateService, projectService, clientService, changeOrderService, auditService, roofingAreaService, estimatePhotoService, estimateAreaLineItemService, invoiceService, paymentService, estimateId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    resolvePortalOrigin(supabase, estimate?.profileId ?? null).then((origin) => {
      if (!cancelled) setPortalOrigin(origin);
    });
    return () => {
      cancelled = true;
    };
  }, [estimate?.profileId]);

  useEffect(() => {
    let cancelled = false;
    getCompanyProfileById(supabase, estimate?.profileId ?? null).then((profile) => {
      if (!cancelled) setEmailMessageTemplate(profile?.emailMessageTemplate ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [estimate?.profileId]);

  function openDeleteConfirm() {
    setDeleteReason("");
    setDeleteError(null);
    setShowDeleteConfirm(true);
  }

  // Sending the draft invoice: emails the customer its link and marks it
  // Sent, which locks it. Change orders approved after this need their own invoice.
  const canSendInvoice = usePermission("invoice", "update");
  const canCreateInvoice = usePermission("invoice", "create");
  const draftInvoice = invoices.find((i) => i.lifecycleStatus === "draft") ?? null;
  /** Kept after sending, when it is no longer the draft, so the dialog can say it went out. */
  const [invoiceToSend, setInvoiceToSend] = useState<Invoice | null>(null);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);

  function handleInvoiceCreated(inv: Invoice, existed: boolean) {
    // Made by someone else since this page loaded: it may have payments too.
    if (existed) return void load();
    setInvoices((prev) => [inv, ...prev]);
    setEstimate((prev) => (prev ? { ...prev, status: "converted_to_invoice", closedOutAt: null, closedOutReason: null } : prev));
    void loadFinancials();
  }

  /** For an estimate texted or handed over: the app can't see that happen. */
  async function handleMarkSent() {
    if (!estimate) return;
    setError(null);
    setNotice(null);
    try {
      const updated = await markEstimateSent(estimateService, estimate.id);
      setEstimate((prev) => (prev ? { ...prev, status: updated.status, updatedAt: updated.updatedAt, closedOutAt: null, closedOutReason: null } : prev));
      setNotice("Marked as sent. It is now under Waiting for signature.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update the estimate.");
    }
  }

  /** Close out moves an estimate nobody is working any more to Done;
   * Reopen brings it back, and one that only went quiet too. Status and
   * history are untouched. */
  async function handleCloseOut() {
    if (!estimate) return;
    setError(null);
    setNotice(null);
    try {
      const updated = inactive
        ? await estimateService.reopen(estimate.id)
        : await estimateService.closeOut(estimate.id, "manual");
      setEstimate((prev) => (prev ? { ...prev, closedOutAt: updated.closedOutAt, closedOutReason: updated.closedOutReason, updatedAt: updated.updatedAt } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update the estimate.");
    }
  }

  async function handleDelete() {
    if (!estimate) return;
    if (!deleteReason.trim()) {
      setDeleteError("A reason is required.");
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await estimateService.softDelete(estimate.id, deleteReason.trim());
      router.push(editBasePath);
    } catch (err) {
      // softDelete refuses (and throws) when this estimate has an
      // invoice, change order, or expenses attached — surfaced here,
      // inline in the modal, rather than the page-level banner.
      setDeleteError(err instanceof Error ? err.message : "Failed to delete estimate.");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleSignature(signature: NonNullable<Estimate["signature"]>): Promise<{ ok: boolean; message?: string }> {
    if (!estimate) return { ok: false, message: "Estimate not loaded." };
    setError(null);
    setNotice(null);
    try {
      const result = estimate.signature
        ? await estimateWorkflow.resignEstimate(estimate.id, signature)
        : await estimateWorkflow.signEstimate(estimate.id, signature);
      if (!result.ok || !result.estimate) {
        const message = result.message ?? "Failed to save signature.";
        // The old signature is already gone, so show the page as it is now.
        if (result.estimate) await load();
        setError(message);
        return { ok: false, message };
      }
      if (result.message) setNotice(result.message);
      setEstimate({ ...estimate, ...result.estimate });
      await load();
      await loadFinancials();
      setShowSignatureModal(false);
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save signature.";
      setError(message);
      return { ok: false, message };
    }
  }

  async function handleRemoveSignature() {
    if (!estimate) return;
    setError(null);
    setNotice(null);
    setSignatureNotice(null);
    setSignatureBusy(true);
    try {
      const result = await estimateWorkflow.unsignEstimate(estimate.id);
      if (!result.ok) {
        // Reported in the signature card, not the page-level banner —
        // a refusal here is almost always the payment guard, and the
        // user needs to read WHY next to the button they just pressed.
        setSignatureNotice({ tone: "error", message: result.message ?? "Failed to remove signature." });
        return;
      }
      if (result.estimate) setEstimate({ ...estimate, ...result.estimate });
      await load();
      await loadFinancials();
      // The card stays OPEN on success, showing the confirmation and
      // the now-empty signature pad ready to re-sign. Closing it looked
      // identical to nothing having happened.
      setSignatureNotice({ tone: "success", message: "Signature removed. This estimate is back to draft and can be signed again." });
    } catch (err) {
      setSignatureNotice({ tone: "error", message: err instanceof Error ? err.message : "Failed to remove signature." });
    } finally {
      setSignatureBusy(false);
    }
  }

  /** Job completion (owner decision Dec 17 2026): the field taps Done,
   * the office confirms here. Pay is earned from that moment and the
   * invoice follows separately, so there is no "invoice paid" gate.
   * Stored on THIS estimate only; the project follows once every job in
   * it is complete (lib/services/jobCompletion.ts). */
  const jobDone = isJobComplete(estimate);
  const shown = estimate && { ...estimate, emailed: emailStatus !== null, invoiced: liveInvoicesForEstimate(invoices, estimate.id).length > 0 };
  const inactive = !!shown && (!!shown.closedOutAt || (!panelsLoading && isQuietEstimate(shown)));
  const status = shown ? shownStatus(shown) : "draft";
  const canMarkComplete = !!estimate && !jobDone && (status === "approved" || status === "converted_to_invoice");
  const fieldSaysDone = fieldTap?.status === "done";

  async function handleMarkProjectComplete() {
    if (!estimate) return;
    setCompleteBusy(true);
    setCompleteError(null);
    try {
      const result = await completeJob({ estimateService, projectService }, estimate.id);
      setEstimate({ ...estimate, ...result.estimate });
      const refreshed = await projectService.getById(estimate.projectId, true);
      if (refreshed) setProject(refreshed);
      setShowCompleteConfirm(false);
    } catch (err) {
      setCompleteError(err instanceof Error ? err.message : "Could not mark this job complete.");
    } finally {
      setCompleteBusy(false);
    }
  }

  async function handleUndoComplete() {
    if (!estimate) return;
    setUndoBusy(true);
    setUndoError(null);
    try {
      const result = await reopenJob({ estimateService, projectService }, estimate.id);
      setEstimate({ ...estimate, ...result.estimate });
      const refreshed = await projectService.getById(estimate.projectId, true);
      if (refreshed) setProject(refreshed);
      setShowUndoConfirm(false);
    } catch (err) {
      setUndoError(err instanceof Error ? err.message : "Could not reopen this job.");
    } finally {
      setUndoBusy(false);
    }
  }

  // window.open is called synchronously (before any `await`) so the
  // browser still credits it to the click that triggered this handler
  // — calling it after an await loses that "real click" signal and
  // gets silently popup-blocked. The tab starts blank, then we point
  // it at the real URL once the access token is fetched.
  //
  // Absolute + bearer token (not the relative/cookie link this used to
  // be): the estimate's own brand can live on a different domain than
  // whatever domain staff happen to be browsing admin from (portalOrigin,
  // resolved from the estimate's company_profiles.portal_domain, same
  // as the portal/share links below) — a cookie is scoped to the domain
  // that set it, so a relative link silently opened the WRONG brand's
  // PDF whenever those two domains differed. The route's existing
  // `token` bearer-auth mode (see app/api/estimates/[id]/pdf/route.ts)
  // authenticates the same as the cookie does, just cross-domain-safe.
  async function handleDownloadPdf() {
    if (!estimate) return;
    // Same-origin request: the staff session cookie authenticates it. No login token in the URL.
    window.open(`/api/estimates/${estimate.id}/pdf`, "_blank");
  }

  if (loading) return <PageContainer><div className="py-16 text-center text-sm font-medium text-muted-foreground animate-pulse">Loading estimate details…</div></PageContainer>;
  if (error && !estimate) return <PageContainer><div className="rounded-xl bg-danger/10 p-4 text-sm font-medium text-danger">{error}</div></PageContainer>;
  if (!estimate) return <PageContainer><EmptyState title="Estimate not found" description="It may have been deleted or the link is incorrect." /></PageContainer>;

  // Mirrors EstimateService.softDelete's own assertNoFinancialActivity
  // check — disables the Delete button (with a tooltip explaining why)
  // instead of letting the user click it and only then see a refusal.
  const deleteBlockedReason =
    invoices.length > 0
      ? "It has an invoice, and possibly payments. Delete the invoice first."
      : changeOrders.length > 0
      ? "It has a change order. Delete the change order first."
      : hasExpenses
      ? "It has recorded expenses. Delete or move them first."
      : null;

  const paymentBlockedReason = !canEditPayments
    ? "Your account can't record payments."
    : invoices.length === 0
    ? "Payments go on an invoice, and this estimate has none yet. Create it under Money."
    : null;

  const editHref = `${editBasePath}/${estimate.id}/edit`;
  const newChangeOrderHref = `/change-orders/new?projectId=${estimate.projectId}&estimateId=${estimate.id}`;
  const number = estimate.estimateNumber ?? estimate.id.slice(0, 8);
  const statusText = shown && isUnsignedInvoiced(shown) ? "Invoiced, not signed" : STATUS_LABEL[status] === "Waiting" ? "Waiting for signature" : STATUS_LABEL[status];
  const revisedTotal = calculateRevisedEstimateTotal(estimate.total, changeOrders);
  const portalUrl = estimate.customerToken ? `${portalOrigin}/portal/${estimate.id}?token=${encodeURIComponent(estimate.customerToken)}` : null;

  const liveInvoices = liveInvoicesForEstimate(invoices, estimate.id);
  const owing = owedInvoices(invoices, paidTotalByInvoice, estimate.id);
  const balanceOwed = owing.reduce((sum, { owed }) => sum + owed, 0);
  /** Where a new payment goes: the oldest invoice still owed on. */
  const payInvoiceId = (owing[0]?.invoice ?? liveInvoices[0] ?? invoices[0])?.id;

  const nextStep = panelsLoading
    ? null
    : estimateNextStep({
        estimate,
        invoices,
        paidByInvoice: paidTotalByInvoice,
        canMarkComplete,
        fieldSaysDone,
        can: { createInvoice: canCreateInvoice, sendInvoice: canSendInvoice, recordPayment: canEditPayments },
      });

  function askComplete() {
    setCompleteError(null);
    setShowCompleteConfirm(true);
  }
  function sendInvoice() {
    setInvoiceToSend(draftInvoice);
    setInvoiceModalOpen(true);
  }
  function recordPayment() {
    openMoney("invoice");
    paymentsPanelRef.current?.openNewPayment();
  }
  const doStep: Record<NextStep, () => void> = {
    "confirm-complete": askComplete,
    "mark-complete": askComplete,
    email: () => setEmailModalOpen(true),
    "create-invoice": () => {
      openMoney("invoice");
      invoicePromptRef.current?.create();
    },
    "send-invoice": sendInvoice,
    "record-payment": recordPayment,
  };

  // Same sms: link as the customer panel: it opens the staff member's own
  // messaging app with the customer's number and the link filled in.
  const smsPhone = normalizePhone(client?.phone);
  const greeting = client?.name ? `Hi ${client.name.split(" ")[0]}, ` : "Hi, ";
  const from = companySettings?.company_name ? ` from ${companySettings.company_name}` : "";
  const textCustomer: MenuAction =
    portalUrl && smsPhone
      ? { label: "Text customer", href: buildSmsHref(smsPhone, `${greeting}here's your estimate${from}. You can review, approve, and download it here: ${portalUrl}`) }
      : {
          label: "Text customer",
          disabled: true,
          note: panelsLoading ? undefined : portalUrl ? "No phone number on file. Add one on the client page." : "No customer link yet. Open Edit and save to create one.",
        };

  const addActions: MenuAction[] = [
    {
      label: "Expense",
      onSelect: () => {
        openMoney("expenses");
        expensesPanelRef.current?.openNewExpense();
      },
    },
    { label: "Payment", onSelect: recordPayment, disabled: panelsLoading || !!paymentBlockedReason, note: panelsLoading ? undefined : paymentBlockedReason },
    { label: "Change order", href: newChangeOrderHref },
    { label: "Photos", href: editHref, note: "Added on the edit page" },
    {
      label: "Note",
      onSelect: () => {
        flushSync(() => showPanel("notes"));
        notesRef.current?.querySelector("textarea")?.focus();
      },
    },
  ];
  const moreActions: MenuAction[] = [
    { label: "Email customer", onSelect: () => setEmailModalOpen(true), note: emailStatus ? `Last email: ${EMAIL_STATUS_DOT_LABEL[emailStatus].toLowerCase()}` : undefined },
    textCustomer,
    { label: "Download PDF", onSelect: handleDownloadPdf },
    ...(canMarkComplete ? [{ label: STEP_LABEL[fieldSaysDone ? "confirm-complete" : "mark-complete"], onSelect: askComplete, divider: true, note: fieldSaysDone ? "The field tapped Done" : undefined }] : []),
    ...(jobDone ? [{ label: "Undo complete", onSelect: () => { setUndoError(null); setShowUndoConfirm(true); }, divider: true, note: "Reopens this job" }] : []),
    ...(inactive || CLOSABLE_ESTIMATE_STATUSES.includes(estimate.status)
      ? [{ label: inactive ? "Reopen" : "Close out", onSelect: handleCloseOut, divider: !canMarkComplete && !jobDone, note: inactive ? "Puts it back in the main list" : "Moves it to Done. Nothing is deleted." }]
      : []),
    { label: "Delete", onSelect: openDeleteConfirm, danger: true, divider: true, disabled: panelsLoading || !!deleteBlockedReason, note: panelsLoading ? undefined : deleteBlockedReason },
    { label: "How this page works", onSelect: () => setShowGuide(true), divider: true },
  ];

  const signedOn = estimate.signature ? displayDate(estimate.signature.date) : null;
  const statusRows: { key: PanelKey; value: string; note?: string | null }[] = [
    {
      key: "customer",
      value: isTotalPendingApproval(estimate) ? "New total not approved" : signedOn ? `Signed ${signedOn}` : status === "draft" ? "Not sent" : status === "rejected" ? "Declined" : status === "sent" || status === "viewed" ? "Waiting for signature" : "Not signed",
      note: emailStatus ? `Last email: ${EMAIL_STATUS_DOT_LABEL[emailStatus].toLowerCase()}` : "No email sent",
    },
    {
      key: "crew",
      value: !glance ? "Crew" : glance.people === 0 ? "Nobody assigned" : `${glance.people} ${glance.people === 1 ? "person" : "people"}`,
      note: fieldTap ? `${FIELD_STATUS_LABEL[fieldTap.status]} ${tapTime(fieldTap.createdAt)}` : null,
    },
    {
      key: "money",
      value: liveInvoices.length === 0 ? "No invoice" : balanceOwed > 0 ? `${formatMoney(balanceOwed)} owed` : "Paid",
      note: liveInvoices.map((i) => i.invoiceNumber).join(", ") + (draftInvoice ? ", not sent" : ""),
    },
    {
      key: "notes",
      value: !glance ? "Notes" : glance.notes === 0 ? "No notes" : `${glance.notes} ${glance.notes === 1 ? "note" : "notes"}`,
      note: glance?.lastNoteAt ? `Last ${displayDate(glance.lastNoteAt)}` : null,
    },
  ];

  const panelId = (key: string) => `estimate-panel-${key}`;
  const BAR_BUTTON = "max-lg:h-11 max-sm:text-sm max-[359px]:px-2";
  const DIALOG_BUTTON = "max-lg:h-11 max-lg:px-4";
  return (
    <PageContainer className="font-[family-name:var(--font-doc-body)] sm:py-0">
      {/* One bar that stays in view: which estimate, where it stands, what to
          do. On phones the buttons sit at the bottom, above the app's menu.
          Raised above everything while one of its menus is open. */}
      <div className="sticky top-14 z-30 -mx-4 -mt-2 border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-4 has-[[aria-modal=true]]:z-50 sm:-mx-6 sm:-mt-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex h-11 items-center gap-3 sm:h-13">
          <Link
            href={editBasePath}
            aria-label="Back to estimates"
            onClick={(e) => {
              // Opened from the list: go back to it as it was, filters and all.
              const left = leftListFor(estimateId);
              if (!left || e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              router.push(listHref(left.query));
            }}
            className="inline-flex shrink-0 items-center gap-1.5 text-[13px] text-[var(--doc-muted)] hover:text-[var(--doc-ink)] max-sm:-ml-3 max-sm:-mr-3 max-sm:size-11 max-sm:justify-center"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            <span className="max-sm:hidden">Estimates</span>
          </Link>
          <div className="flex min-w-0 flex-1 items-baseline gap-x-3 text-sm">
            <span className="shrink-0 font-semibold text-[var(--doc-ink)]">{number}</span>
            <span className={`truncate font-medium ${STATUS_TEXT[status]} ${jobDone ? "max-sm:hidden" : ""}`}>{statusText}</span>
            {jobDone && <span className="truncate font-medium text-success">Job complete</span>}
            {project?.status === "archived" && <span className="shrink-0 text-[var(--doc-muted)]">Archived</span>}
          </div>
          <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--doc-ink)] sm:hidden">{formatMoney(revisedTotal)}</span>
          <div className={`flex shrink-0 gap-2 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[calc(3rem+env(safe-area-inset-bottom))] max-sm:border-t max-sm:border-[var(--doc-line)] max-sm:bg-[var(--doc-surface)] max-sm:px-4 max-sm:py-2 max-[359px]:gap-1.5 ${nextStep ? "" : "max-sm:*:flex-1"}`}>
            <Link href={editHref} className={buttonClass("secondary", BAR_BUTTON)}>Edit</Link>
            <ActionMenu label="Add" title="Add to this job" actions={addActions} className={BAR_BUTTON} />
            <ActionMenu label="More" title="More" actions={moreActions} className={BAR_BUTTON} />
            {nextStep && (
              <button type="button" onClick={doStep[nextStep]} className={buttonClass("primary", `${BAR_BUTTON} max-sm:flex-1`)}>
                {STEP_LABEL[nextStep]}
              </button>
            )}
          </div>
        </div>
        <UnderlineTabs
          label="Estimate page"
          tabs={PAGE_TABS}
          value={panel ?? "estimate"}
          onChange={(key) => {
            showPanel(key === "estimate" ? undefined : key);
            window.scrollTo({ top: 0 });
          }}
          panelId={panelId}
          className="-mb-px border-b-0 max-sm:justify-between sm:gap-6 xl:hidden"
        />
      </div>

      <div className="space-y-3 pt-4 empty:hidden sm:pt-5">
        {error && <div role="alert" className="rounded-lg bg-danger/10 px-4 py-3 text-sm text-danger">{error}</div>}
        {notice && <div role="status" className="rounded-lg bg-[var(--doc-notice)] px-4 py-3 text-sm font-medium text-[var(--doc-notice-text)]">{notice}</div>}
        {estimate.closedOutAt && (
          <div className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">
            Closed out {displayDate(estimate.closedOutAt)}
            {estimate.closedOutReason === "no_response" ? ", no reply to the last-chance email" : ""}. It is under
            Done on the Estimates list. Reopens on its own if the customer signs.
          </div>
        )}
      </div>

      <div className={`pb-16 pt-4 sm:pb-0 sm:pt-6 xl:grid xl:items-start xl:gap-x-10 ${panel ? "xl:grid-cols-[minmax(0,1fr)_380px]" : "xl:grid-cols-[minmax(0,1fr)_230px]"}`}>
        {/* The estimate itself, laid out like the document the customer gets. */}
        <article id={panelId("estimate")} aria-label="Estimate" className={`min-w-0 max-w-[860px] text-[var(--doc-ink)] [&_:is(a,button)]:scroll-mt-32 max-sm:[&_:is(a,button)]:scroll-mb-32 ${panel ? "max-xl:hidden" : ""}`}>
          <header>
            <div className="flex items-start justify-between gap-6">
              <h1 className="min-w-0 text-balance break-words text-xl font-semibold leading-tight tracking-tight first-letter:uppercase sm:text-2xl">
                {estimate.title || "Untitled estimate"}
              </h1>
              <div className="shrink-0 text-right max-sm:hidden">
                <div className="text-xs text-[var(--doc-muted)]">{revisedTotal !== estimate.total ? "Total with change orders" : "Total"}</div>
                <div className="text-2xl font-semibold leading-tight tracking-tight tabular-nums">{formatMoney(revisedTotal)}</div>
              </div>
            </div>
            <div className="mt-2 space-y-0.5 text-[13px] leading-relaxed text-[var(--doc-muted)]">
              <p className="break-words">
                {client ? (
                  <Link href={`/clients/${client.id}`} className="font-semibold text-[var(--doc-ink)] hover:underline max-lg:py-2">{client.name}</Link>
                ) : (
                  "No client"
                )}
                {client?.phone && <> · <a href={`tel:${client.phone}`} className="whitespace-nowrap underline underline-offset-2 max-lg:py-2">{client.phone}</a></>}
                {(property || client?.address) && <> · {property ? formatPropertyAddress(property) : client?.address?.replace(/\s*\n\s*/g, ", ")}</>}
              </p>
              <p className="break-words">
                {project ? (
                  <>Project <Link href={`/projects/${project.id}`} className="font-medium text-[var(--doc-ink)] underline underline-offset-2 max-lg:py-2">{project.name}</Link></>
                ) : (
                  "No project"
                )}
                {" · "}<span className="capitalize">{estimate.estimateType || "standard"}</span> estimate · {displayDate(estimate.createdAt)}
              </p>
            </div>
            {jobDone && estimate.jobCompletedAt && (
              <div className="mt-4">
                <CompletedBanner text={`Job complete on ${displayDate(estimate.jobCompletedAt)}. Pay for this job is earned. Use More, Undo complete to reopen it.`} />
              </div>
            )}
            {estimate.description && <p className="mt-4 max-w-[70ch] whitespace-pre-wrap break-words text-sm leading-relaxed">{estimate.description}</p>}
          </header>

          {/* Roof areas: one table, each row opens to its detail */}
          {estimate.estimateType === "roofing" && roofingAreas.length > 0 && (
            <section className="mt-6 border-t border-[var(--doc-line)] pt-4">
              <h2 className={`mb-2 ${SECTION_HEADING}`}>
                Roof areas <span className="font-normal text-[var(--doc-muted)]">{roofingAreas.length}</span>
              </h2>
              <div>
                <div className={`${ROOF_AREA_ROW_GRID} px-3 py-2 text-xs font-medium text-[var(--doc-muted)]`}>
                  <span>No.</span>
                  <span>Description</span>
                  <span className="hidden text-right sm:block">Qty</span>
                  <span className="text-right">Amount</span>
                  <span aria-hidden="true" />
                </div>
                {roofingAreas.map((area, idx) => {
                  const items = areaLineItems[area.id] ?? [];
                  const areaSubtotal = calculateSubtotal(items.map((li) => ({ total: calculateLineItemTotal(li) })));
                  return <RoofAreaSummaryCard key={area.id} area={area} index={idx} areaSubtotal={areaSubtotal} items={items} />;
                })}
              </div>
            </section>
          )}

          {(estimate.estimateType !== "roofing" || ROOFING_LINE_ITEMS_ENABLED) && (
            <section className="mt-6 border-t border-[var(--doc-line)] pt-4">
              <SectionHead title="Line items" count={scopeLines.length} open={isLineItemsOpen} onToggle={() => setIsLineItemsOpen((v) => !v)} />
              {isLineItemsOpen &&
                (panelsLoading && scopeLines.length === 0 ? (
                  <SkeletonLines rows={3} className="py-2" />
                ) : scopeLines.length === 0 ? (
                  <p className="py-2 text-[13px] text-[var(--doc-muted)]">No line items. Edit this estimate to add some.</p>
                ) : (
                  <EstimateScopeLines lines={scopeLines} />
                ))}
            </section>
          )}

          <section className="mt-6 border-t border-[var(--doc-line)] pt-4">
            <SectionHead title="Change orders" count={changeOrders.length} open={changeOrdersOpen} onToggle={() => setChangeOrdersOpen((v) => !v)}>
              <Link href={newChangeOrderHref} className={`${TEXT_BUTTON} text-[var(--doc-accent-strong)]`}>New change order</Link>
            </SectionHead>
            {changeOrdersOpen &&
              (panelsLoading && changeOrders.length === 0 ? (
                <SkeletonLines rows={2} className="py-1" />
              ) : changeOrders.length === 0 ? (
                <p className="py-1 text-[13px] text-[var(--doc-muted)]">No change orders yet.</p>
              ) : (
                <ul className="divide-y divide-[var(--doc-line)]">
                  {changeOrders.map((co) => (
                    <li key={co.id}>
                      <Link href={`/change-orders/${co.id}`} className="flex min-h-11 items-center justify-between gap-3 py-2 text-[13px] transition-colors hover:bg-[var(--doc-tint)]">
                        <span className="min-w-0 break-words">
                          <span className="font-semibold">{co.title}</span> <span className="text-[var(--doc-muted)]">{co.changeOrderNumber}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <Badge tone={CHANGE_ORDER_STATUS_TONE[co.status]} className="capitalize">{co.status}</Badge>
                          <span className="font-semibold tabular-nums">{formatMoney(calculateChangeOrderRevenue(co.totalAmount, co.tax))}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ))}
          </section>

          {/* Totals sit below change orders, the last item of the contract. */}
          <div className="mt-4 border-t-2 border-[var(--doc-ink)] pt-1">
            <EstimateTotals estimate={estimate} changeOrders={changeOrders} />
          </div>

          <section className="mt-6 border-t border-[var(--doc-line)] pt-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className={SECTION_HEADING}>Photos <span className="font-normal text-[var(--doc-muted)]">{photoItems.length}</span></h2>
              <Link href={editHref} className={`${TEXT_BUTTON} text-[var(--doc-accent-strong)]`}>Add photos</Link>
            </div>
            {photoItems.length === 0 ? (
              <p className="py-1 text-[13px] text-[var(--doc-muted)]">No photos attached.</p>
            ) : (
              <div className="mt-2 space-y-4">
                {(["before", "after"] as const).map((type) => {
                  const items = photoItems.filter((item) => item.photoType === type);
                  if (items.length === 0) return null;
                  return (
                    <div key={type}>
                      <h3 className="mb-1.5 text-xs font-medium text-[var(--doc-muted)]">{type === "before" ? "Before" : "After"} {items.length}</h3>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                        {items.map((item) => (
                          <a key={item.key} href={item.url} target="_blank" rel="noreferrer" className="block min-w-0" title={`${item.label}, ${type}`}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={item.url}
                              alt={`${type} photo, ${item.label}`}
                              loading="lazy"
                              className="aspect-square w-full rounded-md border border-[var(--doc-line)] object-cover text-xs text-[var(--doc-muted)]"
                            />
                            <span className="mt-1 block truncate text-xs text-[var(--doc-muted)]">{item.label}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </article>

        {/* Beside the page: four lines that say where the job stands, or the one
            panel that is open. A sticky box hides its dialogs behind the bar
            above it, hence the raise while one is open. */}
        <aside
          ref={sidePanelRef}
          aria-label="Customer, crew, money and notes"
          className={`min-w-0 has-[[aria-modal=true]]:z-50 xl:sticky xl:top-[calc(3.5rem+3.25rem+1.5rem)] ${panel ? "xl:max-h-[calc(100dvh-8.25rem)] xl:overflow-y-auto xl:overscroll-contain xl:border-l xl:border-[var(--doc-line)] xl:pl-6 xl:pr-1" : "max-xl:hidden"}`}
        >
          <ul className={`border-t border-[var(--doc-line)] max-xl:hidden ${panel ? "hidden" : ""}`}>
            {statusRows.map((row) => (
              <li key={row.key} className="border-b border-[var(--doc-line)]">
                <button type="button" data-row={row.key} onClick={() => foldPanel(row.key)} className="group block w-full py-3 text-left">
                  <span className="flex items-center justify-between text-xs text-[var(--doc-muted)]">
                    {PANELS.find((p) => p.key === row.key)?.label}
                    <ChevronRight aria-hidden="true" className="size-4 group-hover:text-[var(--doc-ink)]" />
                  </span>
                  {panelsLoading ? (
                    <SkeletonLines rows={2} className="pt-1.5" />
                  ) : (
                    <>
                      <span className="block text-sm font-semibold tabular-nums text-[var(--doc-ink)] group-hover:underline">{row.value}</span>
                      {row.note && <span className="block truncate text-xs text-[var(--doc-muted)]">{row.note}</span>}
                    </>
                  )}
                </button>
              </li>
            ))}
          </ul>

          <div className={`sticky top-0 z-10 flex items-center gap-4 border-b border-[var(--doc-line)] bg-[color-mix(in_oklab,var(--muted)_40%,var(--background))] max-xl:hidden ${panel ? "" : "hidden"}`}>
            <UnderlineTabs label="Job details" tabs={PANELS} value={panel ?? "customer"} onChange={showPanel} panelId={panelId} className="-mb-px flex-1 border-b-0" />
            <button type="button" onClick={() => foldPanel(null)} className={`${TEXT_BUTTON} text-[var(--doc-accent-strong)]`}>Close</button>
          </div>

          {(opened.customer || panel === "customer") && (
            <div id={panelId("customer")} role="tabpanel" aria-label="Customer" className={`divide-y divide-[var(--doc-line)] *:py-4 *:first:pt-0 xl:*:first:pt-4 ${panel === "customer" ? "" : "hidden"}`}>
              <section>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className={`break-words ${PANEL_HEADING}`}>{client?.name ?? "No client attached"}</h2>
                    <p className="text-xs text-[var(--doc-muted)]">{signedOn ? `Signed ${signedOn}` : "Not signed"}</p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={showSignatureModal}
                    onClick={() => {
                      // Picked from here on, so turning a tablet mid-signature keeps the pad.
                      showPanel("customer");
                      setSignatureNotice(null);
                      setShowSignatureModal(!showSignatureModal);
                    }}
                    className={NEUTRAL_BTN_SM}
                  >
                    {showSignatureModal ? "Close" : estimate.signature ? "Manage signature" : "Sign here"}
                  </button>
                </div>
                {showSignatureModal && (
                  <div className="mt-3">
                    {signatureNotice && (
                      <div
                        role="status"
                        className={`mb-2 rounded border px-2 py-1 text-xs ${
                          signatureNotice.tone === "error"
                            ? "border-[var(--doc-danger)]/30 bg-[var(--doc-danger-tint)] text-[var(--doc-danger)]"
                            : "border-[var(--doc-line)] bg-[var(--doc-tint)] text-[var(--doc-muted)]"
                        }`}
                      >
                        {signatureNotice.message}
                      </div>
                    )}
                    <div className={signatureBusy ? "pointer-events-none opacity-60" : ""}>
                      <SignaturePad
                        existingSignature={estimate.signature}
                        onSave={handleSignature}
                        onRemove={handleRemoveSignature}
                        resignBlockedReason={
                          Object.values(paidTotalByInvoice).some((paid) => paid > 0)
                            ? "A payment is recorded on this estimate's invoice, so the signature can't be replaced. Void or refund the payment first."
                            : null
                        }
                        resignNote="Saving replaces the current signature. An unpaid invoice is archived and a new one is made from this estimate."
                      />
                    </div>
                  </div>
                )}
              </section>

              <section>
                <h2 className={`mb-2 ${PANEL_HEADING}`}>Customer link</h2>
                {portalUrl ? (
                  <SharePortalPanel
                    portalUrl={portalUrl}
                    clientName={client?.name ?? null}
                    clientPhone={client?.phone ?? null}
                    clientEmail={client?.email ?? null}
                    documentLabel="estimate"
                    onEmail={() => setEmailModalOpen(true)}
                  />
                ) : (
                  <p className="text-xs text-[var(--doc-muted)]">No customer link yet. Open Edit and save to create one.</p>
                )}
                {/* A text or a paper copy: the app can't see it arrive. */}
                {status === "draft" && !panelsLoading && (
                  <div className="mt-3 flex items-center justify-between gap-2 text-xs text-[var(--doc-muted)]">
                    <span>Texted it or handed it over?</span>
                    <button type="button" onClick={handleMarkSent} className={NEUTRAL_BTN_SM}>Mark as sent</button>
                  </div>
                )}
              </section>

              {/* Editable PDF copy: a separate link from the portal. Whoever
                  opens it can change any text and save their own PDF; it can't
                  sign or approve, and edits never reach this estimate. */}
              <section>
                <div className="flex items-center justify-between gap-2">
                  <h2 className={PANEL_HEADING}>Editable PDF copy</h2>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      disabled={copyLinkState === "working"}
                      onClick={async () => {
                        setCopyLinkState("working");
                        try {
                          const res = await fetch(`/api/estimates/${estimate.id}/editable-link`, { method: "POST" });
                          const body = await res.json();
                          if (!res.ok || !body.path) throw new Error(body.error || "failed");
                          const url = `${portalOrigin}${body.path}`;
                          setCopyLinkUrl(url);
                          try { await navigator.clipboard.writeText(url); } catch { /* link still shown below */ }
                          setCopyLinkState("copied");
                          window.setTimeout(() => setCopyLinkState((s) => (s === "copied" ? "idle" : s)), 2500);
                        } catch {
                          setCopyLinkState("error");
                        }
                      }}
                      className={NEUTRAL_BTN_SM}
                    >
                      {copyLinkState === "copied" ? <Check className="size-2.5" /> : <Copy className="size-2.5" />}
                      <span>{copyLinkState === "working" ? "Creating…" : copyLinkState === "copied" ? "Copied" : "Copy link"}</span>
                    </button>
                    {copyLinkUrl && (
                      <a href={copyLinkUrl} target="_blank" rel="noreferrer" className={NEUTRAL_BTN_SM}>
                        <ExternalLink className="size-2.5" /> Open
                      </a>
                    )}
                  </div>
                </div>
                <p className="mt-1.5 text-xs leading-snug text-[var(--doc-muted)]">
                  {copyLinkState === "error"
                    ? <span className="text-[var(--doc-danger)]">Couldn&apos;t create the link. Try again.</span>
                    : "Anyone with this link can change names, phone, email or any text and save their own PDF. Can't sign. Your estimate stays as is. Expires in 30 days."}
                </p>
              </section>

              <section>
                <h2 className={`mb-2 ${PANEL_HEADING}`}>Emails sent</h2>
                <EmailHistoryPanel key={emailHistoryRefreshKey} estimateId={estimate.id} />
              </section>
            </div>
          )}

          {opened.crew && (
            <div id={panelId("crew")} role="tabpanel" aria-label="Crew" className={`xl:pt-4 ${panel === "crew" ? "" : "hidden"}`}>
              <FieldStatusLine tap={fieldTap} />
              {estimate.projectId && (
                <SubAgentTabsPanel
                  ref={subAgentTabsRef}
                  companyId={estimate.companyId}
                  projectId={estimate.projectId}
                  // So a payment recorded here is tagged with THIS job and
                  // shows up in its expenses, like every other cost on it.
                  estimateId={estimate.id}
                  onChanged={async () => {
                    await loadFinancials();
                    await expensesPanelRef.current?.refresh();
                  }}
                />
              )}
            </div>
          )}

          {opened.money && (
            <div id={panelId("money")} role="tabpanel" aria-label="Money" className={`[&_ul]:max-h-none max-xl:-mt-3 xl:pt-1 ${panel === "money" ? "" : "hidden"}`}>
              <UnderlineTabs label="Money" tabs={MONEY_TABS} value={moneyTab} onChange={showMoneyTab} panelId={(key) => `estimate-money-${key}`} className="mb-4" />

              <div id="estimate-money-invoice" role="tabpanel" aria-label="Invoice and payments" className={moneyTab === "invoice" ? "" : "hidden"}>
                {liveInvoices.length > 0 && (
                  <div className="mb-3">
                    <div className="text-xs text-[var(--doc-muted)]">Balance owed</div>
                    <div className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--doc-ink)]">{formatMoney(balanceOwed)}</div>
                  </div>
                )}
                {canSendInvoice && draftInvoice && (
                  <button type="button" onClick={sendInvoice} title="Email this invoice to the customer" className={buttonClass("primary", "mb-3 w-full max-lg:h-11")}>
                    Send invoice {draftInvoice.invoiceNumber}
                  </button>
                )}
                {panelsLoading && invoices.length === 0 ? (
                  <SkeletonLines rows={2} className="py-1" />
                ) : (
                  <EstimateInvoicePrompt ref={invoicePromptRef} estimate={estimate} invoices={invoices} onCreated={handleInvoiceCreated} />
                )}
                {invoices.length > 0 && (
                  <div className="space-y-3">
                    <ul className="divide-y divide-[var(--doc-line)] border-y border-[var(--doc-line)]">
                      {invoices.map((inv) => (
                        <li key={inv.id}>
                          <Link href={`/invoices/${inv.id}`} className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm transition-colors hover:bg-[var(--doc-tint)]">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="truncate font-medium text-[var(--doc-ink)]">{inv.invoiceNumber}</span>
                              <span className={`${TAG_PILL} capitalize`}>{inv.status.replace(/_/g, " ")}</span>
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-[var(--doc-ink)]">{formatMoney(inv.total)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {invoices.map((inv) => (
                      <InvoicePaymentsPanel
                        key={inv.id}
                        ref={inv.id === payInvoiceId ? paymentsPanelRef : undefined}
                        invoiceId={inv.id}
                        companyId={estimate.companyId}
                        invoiceTotal={inv.total}
                        totalPaid={paidTotalByInvoice[inv.id] ?? 0}
                        payments={paymentsByInvoice[inv.id] ?? []}
                        canEdit={canEditPayments}
                        compact
                        onChanged={async () => {
                          await load();
                          await loadFinancials();
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>

              <div id="estimate-money-expenses" role="tabpanel" aria-label="Expenses" className={moneyTab === "expenses" ? "" : "hidden"}>
                {estimate.projectId && openedTabs.expenses && (
                  <ProjectExpensesPanel
                    ref={expensesPanelRef}
                    companyId={estimate.companyId}
                    projectId={estimate.projectId}
                    estimateId={estimate.id}
                    canEdit={canEditExpenses}
                    compact
                    onChanged={async () => {
                      // An expense recorded/edited/deleted/marked reimbursed
                      // here can change an agent's reimbursement balance
                      // (paidByType: "agent"): refresh the Agent panel too.
                      await Promise.all([
                        loadFinancials(),
                        expenseService.listForEstimate(estimate.id).then((rows) => setHasExpenses(rows.length > 0)).catch(() => {}),
                      ]);
                      await subAgentTabsRef.current?.refreshAgents();
                    }}
                  />
                )}
              </div>

              <div id="estimate-money-jobcost" role="tabpanel" aria-label="Job cost" className={moneyTab === "jobcost" ? "" : "hidden"}>
                {jobCostOpened && profitLoading && !financials ? (
                  <SkeletonLines rows={4} className="py-1" />
                ) : (
                  <EstimateProfitSummaryCard financials={financials} laborLines={laborLines} />
                )}
              </div>
            </div>
          )}

          {opened.notes && (
            <div id={panelId("notes")} ref={notesRef} role="tabpanel" aria-label="Notes" className={`xl:pt-4 ${panel === "notes" ? "" : "hidden"}`}>
              <EstimateNotesPanel
                companyId={estimate.companyId}
                estimateId={estimate.id}
                currentUserId={profile?.userId ?? null}
                currentUserLabel={profile?.fullName || user?.email || null}
              />
              <details className="group mt-6 border-t border-[var(--doc-line)] pt-2">
                <summary className={`flex min-h-11 cursor-pointer list-none items-center justify-between ${PANEL_HEADING}`}>
                  <span>Activity <span className="font-normal text-[var(--doc-muted)]">{activity.length}</span></span>
                  <span className="text-[13px] font-medium text-[var(--doc-muted)]"><span className="group-open:hidden">Show</span><span className="hidden group-open:inline">Hide</span></span>
                </summary>
                {panelsLoading && activity.length === 0 ? (
                  <SkeletonLines rows={3} />
                ) : activity.length === 0 ? (
                  <p className="text-xs text-[var(--doc-muted)]">No recent activity.</p>
                ) : (
                  <ol className="divide-y divide-[var(--doc-line)] text-[13px]">
                    {activity.map((entry) => (
                      <li key={entry.id} className="flex items-baseline justify-between gap-3 py-2">
                        <span className="font-medium text-[var(--doc-ink)] first-letter:uppercase">{entry.action.replace(/_/g, " ")}</span>
                        <span className="shrink-0 text-xs text-[var(--doc-muted)]">{displayDateTime(entry.occurredAt)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </details>
            </div>
          )}
        </aside>
      </div>

      <EmailCustomerModal
        open={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        onSent={() => {
          setEmailHistoryRefreshKey((k) => k + 1);
          // The send already did this on the server (send-email route).
          setEstimate((prev) => (prev ? { ...prev, status: prev.status === "draft" ? "sent" : prev.status, updatedAt: new Date().toISOString(), closedOutAt: null, closedOutReason: null } : prev));
        }}
        estimateId={estimate.id}
        clientName={client?.name ?? ""}
        clientEmail={client?.email ?? null}
        companyName={companySettings?.company_name ?? "Your Company"}
        fromEmail={companySettings?.company_email ?? null}
        hasPortalLink={!!estimate.customerToken}
        messages={
          !emailModalOpen || panelsLoading
            ? null
            : estimateMessages({
                estimate,
                invoiced: liveInvoices.length > 0,
                clientName: client?.name ?? null,
                companyName: companySettings?.company_name ?? "Your Company",
                address: property ? formatPropertyAddress(property) : client?.address ?? null,
                lines: scopeLines,
                areas: roofingAreas,
                changeOrders,
                emails,
                template: emailMessageTemplate,
              })
        }
      />

      {invoiceToSend && (
        <EmailCustomerModal
          open={invoiceModalOpen}
          onClose={() => setInvoiceModalOpen(false)}
          onSent={() => {
            setEmailHistoryRefreshKey((k) => k + 1);
            // Not load(): it blanks the page, and this dialog with it.
            void invoiceService.getById(invoiceToSend.id).then((sent) => {
              if (sent) setInvoices((prev) => prev.map((i) => (i.id === sent.id ? sent : i)));
            }).catch(() => {});
          }}
          estimateId={estimate.id}
          clientName={client?.name ?? ""}
          clientEmail={client?.email ?? null}
          companyName={companySettings?.company_name ?? "Your Company"}
          fromEmail={companySettings?.company_email ?? null}
          hasPortalLink={!!invoiceToSend.customerToken}
          invoice={{
            id: invoiceToSend.id,
            number: invoiceToSend.invoiceNumber,
            total: formatMoney(invoiceToSend.total),
            due: invoiceToSend.dueDate ? displayDate(invoiceToSend.dueDate) : null,
          }}
        />
      )}

      <Modal open={showCompleteConfirm} onClose={() => { if (!completeBusy) setShowCompleteConfirm(false); }} title="Mark this job complete?">
        <div className="space-y-3 text-sm">
          <p className="text-foreground">
            {fieldSaysDone && fieldTap
              ? <>The field tapped <span className="font-semibold">Done</span> on {new Date(fieldTap.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. </>
              : <>The field hasn&apos;t tapped Done on this job yet. </>}
            Completing <span className="font-semibold">{estimate?.estimateNumber ?? "this job"}</span> makes its job pay
            and field agent amounts due on Payroll. Other jobs in {project?.name ?? "the project"} are not changed, and
            the invoice is not affected.
          </p>
          {completeError && (
            <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{completeError}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowCompleteConfirm(false)}
              disabled={completeBusy}
              className={`${DOC_BUTTON} ${DIALOG_BUTTON}`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleMarkProjectComplete}
              disabled={completeBusy}
              className={`${DOC_BUTTON_TEAL} ${DIALOG_BUTTON}`}
            >
              {completeBusy ? "Marking Complete…" : "Mark Complete"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showUndoConfirm} onClose={() => { if (!undoBusy) setShowUndoConfirm(false); }} title="Reopen this job?">
        <div className="space-y-3 text-sm">
          <p className="text-foreground">
            This reopens <span className="font-semibold">{estimate?.estimateNumber ?? "this job"}</span>. Its job pay and
            field agent amounts stop being due on Payroll until it is completed again. Use this if the job was marked
            complete by mistake or needs more work.
          </p>
          {undoError && (
            <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{undoError}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowUndoConfirm(false)}
              disabled={undoBusy}
              className={`${DOC_BUTTON} ${DIALOG_BUTTON}`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUndoComplete}
              disabled={undoBusy}
              className={`${DOC_BUTTON_TEAL} ${DIALOG_BUTTON}`}
            >
              {undoBusy ? "Undoing…" : "Undo Complete"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showDeleteConfirm} onClose={() => { if (!deleteBusy) setShowDeleteConfirm(false); }} title="Delete this estimate?">
        <div className="space-y-3 text-sm">
          <p className="text-foreground">
            Deleting <span className="font-semibold">{estimate.estimateNumber ?? estimate.id.slice(0, 8)}</span> is a soft
            delete — it disappears from lists but can be restored later. This is blocked if it already has an invoice,
            change order, or recorded expenses attached; delete those first if you really need to remove it.
          </p>
          <label className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Reason (required)
            <textarea
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              rows={2}
              autoFocus
              className="mt-1 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm font-normal normal-case text-foreground focus:border-primary focus:outline-none"
              placeholder="e.g. duplicate, created in error…"
            />
          </label>
          {deleteError && (
            <div role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">{deleteError}</div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(false)}
              disabled={deleteBusy}
              className={`${DOC_BUTTON} ${DIALOG_BUTTON}`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteBusy || !deleteReason.trim()}
              className="h-11 rounded-lg bg-danger px-4 text-[13px] lg:h-[34px] lg:px-3 font-semibold text-danger-foreground hover:bg-danger/90 disabled:opacity-50"
            >
              {deleteBusy ? "Deleting…" : "Delete Estimate"}
            </button>
          </div>
        </div>
      </Modal>
      {showGuide && <HowItWorksModal guide={HOW_IT_WORKS.estimateDetail} onClose={() => setShowGuide(false)} />}
    </PageContainer>
  );
}
