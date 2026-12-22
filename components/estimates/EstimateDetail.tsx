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
 * shared calculateRevisedEstimateTotal(), same as before extraction.
 */
import { useEffect, useState, useCallback, useRef, Fragment, type ReactNode } from "react";
import { formatMoney } from "@/lib/format";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown,
  Pencil, Trash2, GitPullRequest, Receipt, Wallet,
  FolderOpen, Camera, History, User, Download, Share2, Home, CheckCircle2, Mail, MessageSquare, RotateCcw, Copy, Check, ExternalLink,
  Archive, ArchiveRestore,
} from "lucide-react";
import { CLOSABLE_ESTIMATE_STATUSES, lineItemsToScopeLines } from "@/lib/services/estimateService";
import { agreedTotal, approvedTotalsOf, isTotalPendingApproval } from "@/lib/services/totalApproval";
import { EmailCustomerModal } from "@/components/estimates/EmailCustomerModal";
import { EmailHistoryPanel } from "@/components/estimates/EmailHistoryPanel";
import {
  listEmailsForEstimate,
  getBestEmailStatus,
  EMAIL_STATUS_DOT_LABEL,
  type EstimateEmailStatus,
} from "@/lib/email/emailTracking";
import { EmailStatusChip } from "@/components/estimates/EmailStatusIndicator";
import { supabase } from "@/lib/supabase/client";
import { shareReads } from "@/lib/supabase/dedupeFetch";
import { resolvePortalOrigin, DEFAULT_ORIGIN } from "@/lib/portalDomain";
import { getCompanyProfileById } from "@/lib/company";
import { EstimateNotesPanel } from "@/components/estimates/EstimateNotesPanel";
import { useAuth } from "@/components/providers/AuthProvider";
import { PageContainer } from "@/components/ui/PageContainer";
import { EmptyState } from "@/components/ui/EmptyState";
import { SkeletonLines } from "@/components/ui/Skeleton";
import { Badge } from "@/components/ui/Badge";
import { Modal } from "@/components/ui/Modal";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { buttonClass } from "@/components/ui/Button";
import { DocPill, CompletedBanner, DOC_BUTTON, DOC_BUTTON_PRIMARY, DOC_BUTTON_TEAL, DOC_BUTTON_DANGER } from "@/components/ui/DocKit";
import { useServices } from "@/components/providers/ServicesProvider";
import { SignaturePad } from "@/components/estimates/SignaturePad";
import { SharePortalPanel, normalizePhone, buildSmsHref } from "@/components/portal/SharePortalPanel";
import {
  ProjectExpensesPanel,
  type ProjectExpensesPanelRef,
} from "@/components/expenses/ProjectExpensesPanel";
import { InvoicePaymentsPanel, type InvoicePaymentsPanelRef } from "@/components/payments/InvoicePaymentsPanel";
import { EstimateProfitSummaryCard } from "@/components/shared/EstimateProfitSummaryCard";
import { CARD, EMPTY, NEUTRAL_BTN_SM, PRIMARY_BTN, SM_BTN_BASE, SM_PRIMARY, TAB_ACTIVE, TAB_BASE, TAB_IDLE, TAG_PILL } from "@/components/estimates/cardTheme";
import { RoofAreaSummaryCard, ROOF_AREA_ROW_GRID } from "@/components/estimates/RoofAreaSummaryCard";
import { SubAgentTabsPanel, type SubAgentTabsPanelRef } from "@/components/estimates/SubAgentTabsPanel";
import { FieldStatusLine } from "@/components/estimates/FieldStatusLine";
import { usePermission } from "@/lib/hooks/usePermission";
import type { CompanySettings } from "@/lib/services/companyService";
import { completeJob, reopenJob } from "@/lib/services/jobCompletion";
import { latestTapsForEstimate, type FieldStatusTap } from "@/lib/fieldStatusReads";
import { isJobComplete, sumApprovedChangeOrderRevenue, calculateRevisedEstimateTotal, calculateDocumentTotal, calculateChangeOrderRevenue, calculateSubtotal, calculateLineItemTotal } from "@/lib/services/financialCalculations";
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
import type { AuditLogEntry, EstimateStatus, ChangeOrderStatus, EstimateFinancials } from "@/lib/services";
import type { ScopeLine } from "@/lib/services/estimateService";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { displayDate, displayDateTime } from "@/lib/formatDate";

const STATUS_TONE: Record<EstimateStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  sent: "warning",
  viewed: "warning",
  approved: "success",
  rejected: "danger",
  converted_to_invoice: "success",
};

const CHANGE_ORDER_STATUS_TONE: Record<ChangeOrderStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  pending: "warning",
  approved: "success",
  rejected: "danger",
  invoiced: "success",
};


/** Heading of a section that opens and closes: the whole line is the button. */
function SectionToggle({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex min-h-11 w-full items-center gap-2 text-left text-xs font-bold uppercase tracking-wider text-[var(--doc-ink)] lg:min-h-7"
    >
      <span className="flex min-w-0 items-center gap-2">{children}</span>
      <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-[var(--doc-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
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
const [activeTab, setActiveTab] = useState<'customer' | 'email'>('customer');
  /** Which panel of the Money card is showing. Panels stay mounted (hidden, not unmounted) so their refs keep working. */
  const [moneyTab, setMoneyTab] = useState<'invoice' | 'expenses' | 'jobcost'>('invoice');
  // Customer card: collapsed by default on phones; always open on desktop (lg+).
  // Open by default: on phones the card starts expanded (lg: always shows it).
  const [customerOpen, setCustomerOpen] = useState(true);

  const expensesPanelRef = useRef<ProjectExpensesPanelRef>(null);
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
  const [emailStatus, setEmailStatus] = useState<EstimateEmailStatus | null>(null);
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
  const { ask: askConfirm, dialog: confirmDialog } = useConfirmDialog();
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [hasExpenses, setHasExpenses] = useState(false);
  /** Why a dimmed toolbar button can't be used, shown when it is tapped:
   * a hover hint can't be read on a phone. */
  const [blocked, setBlocked] = useState<{ title: string; message: string } | null>(null);

  const loadProfit = useCallback(async () => {
    try {
      setFinancials(await financialEngine.getEstimateFinancials(estimateId));
    } catch {
      setFinancials(null);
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
        timeEntryService.listForCompany({ companyId }),
        employeeService.list({ companyId, includeDeleted: true }),
        employeeService.listJobPays(companyId),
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

  // Two loads, so the profit figures are not fetched again once the estimate
  // itself arrives. After a change on the page, both are re-read.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadProfit();
  }, [loadProfit]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadLabor();
  }, [loadLabor]);
  const loadFinancials = useCallback(async () => {
    await Promise.all([loadProfit(), loadLabor()]);
  }, [loadProfit, loadLabor]);

  useEffect(() => {
    let cancelled = false;
    listEmailsForEstimate(supabase, estimateId).then((rows) => {
      if (!cancelled) setEmailStatus(getBestEmailStatus(rows));
    });
    return () => {
      cancelled = true;
    };
  }, [estimateId, emailHistoryRefreshKey]);

  const load = useCallback(async () => {
    setLoading(true);
    setPanelsLoading(true);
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

  // Sending a signed estimate's draft invoice: marks it Sent, which locks it.
  // Change orders approved after this need their own invoice.
  const canSendInvoice = usePermission("invoice", "update");
  const draftInvoice = invoices.find((i) => i.lifecycleStatus === "draft") ?? null;
  async function handleSendDraftInvoice(inv: Invoice) {
    const confirmed = await askConfirm({
      title: `Send invoice ${inv.invoiceNumber}?`,
      message: `Send invoice ${inv.invoiceNumber} for ${formatMoney(inv.total)}? It will be locked. Change orders approved after this need a new invoice.`,
      confirmLabel: "Send invoice",
    });
    if (confirmed === null) return;
    setError(null);
    setNotice(null);
    try {
      const result = await invoiceService.changeStatus(inv.id, "sent");
      if (!result.valid || !result.invoice) {
        setError(result.issues?.[0]?.message ?? "The invoice could not be sent.");
        return;
      }
      const sent = result.invoice;
      setInvoices((prev) => prev.map((i) => (i.id === inv.id ? sent : i)));
      setNotice(`Invoice ${inv.invoiceNumber} sent and locked.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The invoice could not be sent.");
    }
  }

  /** Close out hides an estimate nobody is working any more from the
   * Active list; Reopen brings it back. Status and history are untouched. */
  async function handleCloseOut() {
    if (!estimate) return;
    setError(null);
    setNotice(null);
    try {
      const updated = estimate.closedOutAt
        ? await estimateService.reopen(estimate.id)
        : await estimateService.closeOut(estimate.id, "manual");
      setEstimate((prev) => (prev ? { ...prev, closedOutAt: updated.closedOutAt, closedOutReason: updated.closedOutReason } : prev));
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
  const canMarkComplete = !!estimate && !jobDone && (estimate.status === "approved" || estimate.status === "converted_to_invoice");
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

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const hasApprovedChangeOrders = changeOrders.some((c) => c.status === "approved");
  const approvedChangeOrderRevenue = sumApprovedChangeOrderRevenue(changeOrders);
  const revisedTotal = calculateRevisedEstimateTotal(estimate.total, changeOrders);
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
    ? "Payments go on an invoice, and this estimate has none yet. Signing the estimate creates it."
    : null;

  // Project grouping (the estimate form's "+ Add Project") — same
  // derivation the customer portal and PDF use: named groups first (in
  // first-appearance order), then any ungrouped lines flat exactly as
  // this page always rendered them. Every pre-existing scope line has
  // no groupName and falls straight into ungroupedScopeLines.
  const scopeGroupOrder: string[] = [];
  for (const line of scopeLines) {
    if (line.groupName && !scopeGroupOrder.includes(line.groupName)) scopeGroupOrder.push(line.groupName);
  }
  const scopeGroups = scopeGroupOrder.map((name) => {
    const lines = scopeLines.filter((l) => l.groupName === name);
    return { name, lines, subtotal: calculateSubtotal(lines.map((l) => ({ total: l.total }))) };
  });
  const ungroupedScopeLines = scopeGroupOrder.length > 0 ? scopeLines.filter((l) => !l.groupName) : scopeLines;

  // Totals for the Line Items block. Shown on their own for roofing estimates
  // while the line item list is turned off (see lib/featureFlags.ts).
  const totalPending = isTotalPendingApproval(estimate);
  const agreed = agreedTotal(estimate);
  const approvals = approvedTotalsOf(estimate.signature);
  const lastApproval = approvals.length > 0 ? approvals[approvals.length - 1] : null;
  const totalsBlock = (
        <div className="mt-3 ml-auto w-full max-w-[300px] space-y-1.5 text-[13px] tabular-nums">
          {(estimate.markup !== 0 || estimate.discount !== 0 || estimate.taxRate !== 0) && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Subtotal</span>
              <span>{formatMoney(estimate.subtotal)}</span>
            </div>
          )}
          {estimate.markup !== 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Profit</span>
              <span className="text-[var(--doc-ink)]">{formatMoney(estimate.markup)}</span>
            </div>
          )}
          {estimate.discount !== 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Discount</span>
              <span className="text-[var(--doc-ink)]">-{formatMoney(estimate.discount)}</span>
            </div>
          )}
          {estimate.taxRate !== 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]">
              <span>Tax ({estimate.taxRate}%)</span>
              <span>{formatMoney(calculateDocumentTotal(estimate.subtotal, estimate.markup, estimate.discount, estimate.taxRate).tax)}</span>
            </div>
          )}
          <div className="flex justify-between bg-[var(--doc-ink)] px-2.5 py-2 font-semibold text-sm text-[var(--doc-surface)]">
            <span>Total</span>
            <span>{formatMoney(estimate.total)}</span>
          </div>
          {/* Signed estimates stay editable and keep their signature. A
              changed total waits for the customer's one-tap approval
              (totalApproval.ts); the invoice follows once they approve. */}
          {estimate.signature && totalPending && (
            <div className="flex justify-between border-l-2 border-[var(--doc-notice-line)] bg-[var(--doc-notice)] px-2 py-1 text-[var(--doc-notice-text)]" title="Send the customer their estimate link. They approve the new total with one tap; the invoice updates then.">
              <span>Awaiting customer approval</span>
              {agreed !== null && <span>was {formatMoney(agreed)}</span>}
            </div>
          )}
          {estimate.signature && !totalPending && estimate.signedSnapshot && Math.abs(estimate.signedSnapshot.total - estimate.total) >= 0.005 && (
            <div className="flex justify-between text-[var(--doc-muted)]" title="The customer signed this total. The estimate was edited after signing; the signature stays.">
              <span>
                Signed total{" "}
                <span className="text-[var(--doc-hint)]">
                  · {lastApproval && Math.abs(lastApproval.total - estimate.total) < 0.005
                    ? `new total approved ${displayDate(lastApproval.at)}`
                    : "edited since"}
                </span>
              </span>
              <span>{formatMoney(estimate.signedSnapshot.total)}</span>
            </div>
          )}
          {estimate.depositAmount > 0 && (
            <div className="flex justify-between text-[var(--doc-ink)]  pt-1">
              <span>Requested deposit</span>
              <span className="text-[var(--doc-ink)]">{formatMoney(estimate.depositAmount)}</span>
            </div>
          )}
          {hasApprovedChangeOrders && (
            <>
              <div className="flex justify-between text-[var(--doc-ink)]  pt-1">
                <span>Approved change orders</span>
                <span className="text-[var(--doc-ink)]">{formatMoney(approvedChangeOrderRevenue)}</span>
              </div>
              <div className="flex justify-between border-t border-[var(--doc-line)]  pt-2 font-bold text-[var(--doc-muted)]  text-sm">
                <span>Revised total</span>
                <span className="text-[var(--doc-ink)]">{formatMoney(revisedTotal)}</span>
              </div>
            </>
          )}
        </div>
  );

  // Icon-only buttons in the phone toolbar.
  const ICON_BUTTON = "max-sm:h-11 max-sm:w-10 max-sm:shrink-0 max-sm:px-0";
  const DIALOG_BUTTON = "max-lg:h-11 max-lg:px-4";
  const BAR_BUTTON = "max-sm:h-auto max-sm:flex-col max-sm:justify-center max-sm:gap-0.5 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:px-0 max-sm:py-1.5 max-sm:text-xs max-sm:shadow-none";
  return (
    <PageContainer className="font-[family-name:var(--font-doc-body)] pb-4 sm:px-0 sm:py-0 sm:pb-0 lg:px-0">
      {/* Top Toolbar / Header — wraps to a second row on narrow screens
          instead of squeezing six icon buttons into one, which is what
 "quick-access buttons aligned cleanly" actually requires on a
          phone; `justify-between` alone only worked down to tablet
          width. */}
<div className="sticky top-14 z-30 -mx-4 mb-3 flex flex-nowrap items-center justify-between gap-1 border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-4 py-1 sm:static sm:mx-0 sm:mb-4 sm:flex-wrap sm:gap-3 sm:rounded-2xl sm:border sm:px-4 sm:py-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link href={editBasePath} aria-label="Back to estimates" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--doc-muted)] hover:text-[var(--doc-ink)] max-sm:-ml-3 max-sm:size-11 max-sm:justify-center max-sm:text-lg">
            ← <span className="hidden sm:inline">Estimates</span>
          </Link>
          <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-[var(--doc-line)] sm:block" />
          <div className="hidden truncate font-[family-name:var(--font-doc-display)] text-lg font-semibold tracking-tight text-[var(--doc-ink)] capitalize sm:block sm:text-lg">{client?.name ? <span className="hidden sm:inline">{`${client.name} - `}</span> : null}{estimate.title || "Untitled Estimate"}</div>
          <Badge tone={STATUS_TONE[estimate.status]} className={`min-w-0 sm:shrink-0 ${jobDone ? "max-sm:hidden" : ""}`}><span className="truncate">{estimate.status === "converted_to_invoice" ? "Signed & Converted to Invoice" : estimate.status.replace(/_/g, " ")}</span></Badge>
          <span className="shrink-0 text-sm font-semibold text-[var(--doc-ink)] sm:hidden">{formatMoney(estimate.total)}</span>
          {/* Project lifecycle status — a separate fact from the
              estimate status badge above (see EstimateService.listPage's
              doc comment: signed/invoiced describe the DOCUMENT,
              completed/archived describe the JOB). Only shown once the
              project has actually reached one of those two, so it
              doesn't duplicate/clutter the common draft/active states. */}
          {jobDone && <DocPill tone="done" className="shrink-0"><span className="sm:hidden">✓ Complete</span><span className="hidden sm:inline">✓ Job complete</span></DocPill>}
          {project?.status === "archived" && <DocPill tone="neutral" className="shrink-0">Archived</DocPill>}
          <span className="hidden md:inline text-xs text-muted-foreground truncate capitalize">· {project?.name} {estimate.estimateNumber ?? estimate.id.slice(0, 8)}</span>
        </div>
        <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-1.5">
          <div className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-40 grid grid-cols-5 gap-1 border-t border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 py-1.5 shadow-[0_-2px_10px_rgba(0,0,0,0.06)] sm:static sm:z-auto sm:flex sm:items-center sm:gap-1.5 sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
          <button
            type="button"
            onClick={() => {
              // The panel lives in the Expenses tab; show it so the dialog is visible.
              setMoneyTab("expenses");
              expensesPanelRef.current?.openNewExpense();
            }}
            className={`${DOC_BUTTON} ${BAR_BUTTON}`}
            title="Expense"
          >
            <Receipt className="size-3.5" />
            <span className="sm:inline">Expense</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (paymentBlockedReason) {
                setBlocked({ title: "No payment can be recorded yet", message: paymentBlockedReason });
                return;
              }
              // The panel lives in the Invoice tab; show it so the dialog is visible.
              setMoneyTab("invoice");
              paymentsPanelRef.current?.openNewPayment();
            }}
            disabled={panelsLoading}
            aria-disabled={paymentBlockedReason ? true : undefined}
            title={paymentBlockedReason ?? "Payment"}
            className={`${DOC_BUTTON} ${BAR_BUTTON} aria-disabled:opacity-50`}
          >
            <Wallet className="size-3.5" />
            <span className="sm:inline">Payment</span>
          </button>
          <button
            type="button"
            onClick={() => setEmailModalOpen(true)}
            className={`relative ${DOC_BUTTON} ${BAR_BUTTON}`}
            title={
              emailStatus
                ? `Email Customer — last send ${EMAIL_STATUS_DOT_LABEL[emailStatus]}`
                : "Email Customer"
            }
          >
            <Mail className="size-3.5" />
            <span className="sm:inline">Email</span>
            {/* The last send's status, as a word next to its colored dot: always
                visible (the hover text above alone can't be seen on a phone). */}
            {emailStatus && <EmailStatusChip status={emailStatus} className="max-sm:bg-transparent max-sm:px-0 max-sm:ring-0 max-sm:py-0 max-sm:text-[11px]" />}
          </button>
          {/* Same sms: URI approach as SharePortalPanel (see its header
              comment for why: no SMS provider/credentials needed, opens
              the staff member's own messaging app with the customer's
              number and the portal link pre-filled, they hit send). Not
              a duplicate implementation — normalizePhone/buildSmsHref
              are imported from that same component. */}
          {(() => {
            const smsPhone = normalizePhone(client?.phone ?? null);
            if (!estimate.customerToken || !smsPhone) {
              const reason = !estimate.customerToken
                ? "This estimate has no customer link yet. Open Edit and save it to create one."
                : "This client has no phone number on file. Add one on the client page.";
              return (
                <button
                  type="button"
                  onClick={() => setBlocked({ title: "This estimate can't be texted yet", message: reason })}
                  disabled={panelsLoading}
                  aria-disabled="true"
                  className={`${DOC_BUTTON} ${BAR_BUTTON} aria-disabled:opacity-50`}
                  title={reason}
                >
                  <MessageSquare className="size-3.5" />
                  <span className="sm:inline">SMS</span>
                </button>
              );
            }
            // Brand-resolved, not window.location.origin — see
            // lib/portalDomain.ts's header. `origin` is only the
            // fallback for a null/unrecognized profile.
            const portalUrl = `${portalOrigin}/portal/${estimate.id}?token=${encodeURIComponent(estimate.customerToken)}`;
            const greeting = client?.name ? `Hi ${client.name.split(" ")[0]}, ` : "Hi, ";
            const from = companySettings?.company_name ? ` from ${companySettings.company_name}` : "";
            const smsBody = `${greeting}here's your estimate${from}. You can review, approve, and download it here: ${portalUrl}`;
            return (
              <a
                href={buildSmsHref(smsPhone, smsBody)}
                className={`${DOC_BUTTON} ${BAR_BUTTON}`}
                title="Text the estimate link to the customer"
              >
                <MessageSquare className="size-3.5" />
                <span className="sm:inline">SMS</span>
              </a>
            );
          })()}
                    <Link href={`${editBasePath}/${estimate.id}/edit`} className={`${DOC_BUTTON} ${BAR_BUTTON}`} title="Edit">
            <Pencil className="size-3.5" />
            <span className="sm:inline">Edit</span>
          </Link>
          </div>
          <button
            type="button"
            onClick={handleDownloadPdf}
             
            className={`${DOC_BUTTON} ${ICON_BUTTON}`}
            aria-label="PDF"
            title="PDF"
          >
            <Download className="size-3.5" />
            <span className="hidden sm:inline">PDF</span>
          </button>
          {/* Only the ONE legal direct transition (see
              ValidationService's PROJECT_TRANSITIONS: in_progress ->
              completed) shows this button — a project in draft/active/
              on_hold has to move through in_progress first (normally
              automatic now — see signEstimate's advanceProjectTowardInProgress).
              Sits with Edit/Delete since it's a page-level action on the
              job, not something scoped to one card. */}
          {canMarkComplete && (
            <button
              type="button"
              onClick={() => { setCompleteError(null); setShowCompleteConfirm(true); }}
              className={`${fieldSaysDone ? DOC_BUTTON_TEAL : DOC_BUTTON} ${ICON_BUTTON}`}
              aria-label={fieldSaysDone ? "Confirm complete" : "Mark complete"}
              title={fieldSaysDone ? "The field tapped Done. Confirm the job is complete." : "Mark this job complete"}
            >
              <CheckCircle2 className="size-3.5" />
              <span className="hidden sm:inline">{fieldSaysDone ? "Confirm complete" : "Mark complete"}</span>
            </button>
          )}

          {/* Undo Complete — the one reverse transition off "completed"
              besides archiving (see PROJECT_TRANSITIONS), for a job
              marked done by mistake or reopened for more work. No
              payment gate here — going BACK to in_progress is always
              safe regardless of invoice status. */}
          {jobDone && (
            <button
              type="button"
              onClick={() => { setUndoError(null); setShowUndoConfirm(true); }}
              className={`${DOC_BUTTON} ${ICON_BUTTON}`}
              aria-label="Undo complete"
            title="Undo complete: reopen this job"
            >
              <RotateCcw className="size-3.5" />
              <span className="hidden sm:inline">Undo Complete</span>
            </button>
          )}

          {(estimate.closedOutAt || CLOSABLE_ESTIMATE_STATUSES.includes(estimate.status)) && (
            <button
              type="button"
              onClick={handleCloseOut}
              className={`${DOC_BUTTON} ${ICON_BUTTON}`}
              aria-label={estimate.closedOutAt ? "Reopen" : "Close out"}
              title={
                estimate.closedOutAt
                  ? "Reopen — put this estimate back in the Active list"
                  : "Close out — hide this estimate from the Active list. Nothing is deleted."
              }
            >
              {estimate.closedOutAt ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}
              <span className="hidden sm:inline">{estimate.closedOutAt ? "Reopen" : "Close out"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => (deleteBlockedReason ? setBlocked({ title: "This estimate can't be deleted", message: deleteBlockedReason }) : openDeleteConfirm())}
            disabled={panelsLoading}
            aria-disabled={deleteBlockedReason ? true : undefined}
            className={`${DOC_BUTTON_DANGER} ${ICON_BUTTON} aria-disabled:opacity-50`}
            aria-label="Delete"
            title={deleteBlockedReason ?? "Delete this estimate (requires a reason)"}
          >
            <Trash2 className="size-3.5" />
            <span className="hidden sm:inline">Delete</span>
          </button>
        </div>
      </div>

      <HowItWorks guide={HOW_IT_WORKS.estimateDetail} className="-mt-1 mb-3 sm:-mt-2" />

      {error && <div className="mb-4 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">{error}</div>}
      {notice && <div className="mb-4 rounded-xl bg-[var(--doc-notice)] px-4 py-3 text-sm font-medium text-[var(--doc-notice-text)]">{notice}</div>}
      {estimate.closedOutAt && (
        <div className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">
          Closed out {displayDate(estimate.closedOutAt)}
          {estimate.closedOutReason === "no_response" ? ", no reply to the last-chance email" : ""}. Hidden from Active
          (see Estimates › Closed out). Reopens on its own if the customer signs.
        </div>
      )}

      {/* Main Grid Content — flattened (no left/right wrapper divs) so
          every top-level section can carry its own `order` + explicit
 `lg:col-start`. On mobile (no lg: prefix) `order` alone
          controls stacking, since grid-cols-1 has one column anyway.
          On lg:+ each section's `lg:col-start`/`lg:col-span` pins it to
          the left (1-8) or right (9-12) column regardless of order, and
 `lg:order` restores each column's original top-to-bottom
          sequence — the standard "explicit column, ordered row"
          CSS Grid technique. Only the Job Costing card has a mobile
          order different from its desktop one (pushed to the very end
          on mobile, since it's reference detail rather than a daily
          action) — the Estimate/Project Details card stays FIRST at
          every width; it's the main point of this page and must never
          require scrolling past Invoices/Expenses to reach. Everything
          else keeps the same relative order at every width. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-6 lg:gap-y-8">
          <div className="contents lg:flex lg:flex-col lg:gap-6 lg:col-start-1 lg:row-start-1 lg:self-start">
          {/* Consolidated Section Card: Project Info, Line Items, and Change Orders */}
<section className="order-first lg:order-1 lg:col-start-1 space-y-4 rounded-xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-3 text-[var(--doc-ink)] shadow-md sm:space-y-6 sm:rounded-2xl sm:p-6 sm:shadow-sm">
            
            {/* Quick Info Bar / Project Details — Compact mobile layout with clear hierarchy */}
            <div className="sm:-mx-6 sm:-mt-6 sm:rounded-t-2xl border-b border-[var(--doc-line)] bg-[var(--doc-surface)] px-0 py-2 sm:px-6 sm:py-4">
  {/* Title row: estimate title on the left, number and date on the right */}
  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[var(--doc-line)] pb-3">
    <div className="flex min-w-0 flex-wrap items-center gap-2.5">
      <h1 className="min-w-0 font-[family-name:var(--font-doc-display)] text-base font-semibold leading-tight text-[var(--doc-ink)] sm:text-xl sm:text-[22px] break-words capitalize">
        {estimate.title || "Untitled Estimate"}
      </h1>
      <DocPill tone="neutral" className="capitalize">{estimate.estimateType || "Standard"}</DocPill>
    </div>
    <div className="text-[11px] text-[var(--doc-muted)] sm:text-xs">
      {estimate.estimateNumber ?? estimate.id.slice(0, 8)} · {displayDate(estimate.createdAt)}
    </div>
  </div>

  {jobDone && estimate.jobCompletedAt && (
    <div className="mt-3">
      <CompletedBanner text={`Job complete on ${new Date(estimate.jobCompletedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. Pay for this job is earned. Use Undo complete to reopen it.`} />
    </div>
  )}

{/* Project + Client */}
<div className="mt-3 min-w-0">

{/* Info grid: client, estimate, project and type in four boxes, as in
    the estimate design. Same values and links as the old text lines. */}
<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px]">
  <div className="flex flex-wrap items-baseline gap-x-2">
    <span className="text-[var(--doc-muted)]">Client</span>
    {client ? (
      <Link href={`/clients/${client.id}`} className="font-semibold text-[var(--doc-ink)] hover:underline">
        {client.name}
      </Link>
    ) : (
      <span className="text-[var(--doc-muted)]">No client</span>
    )}
    {client?.phone && (
      <a href={`tel:${client.phone}`} className="text-[var(--doc-muted)] hover:underline">
        {client.phone}
      </a>
    )}
  </div>
  <div className="flex flex-wrap items-baseline gap-x-2">
    <span className="text-[var(--doc-muted)]">Project</span>
    {project ? (
      <Link href={`/projects/${project.id}`} className="font-semibold text-[var(--doc-ink)] hover:underline">
        {project.name}
      </Link>
    ) : (
      <span className="text-[var(--doc-muted)]">No project</span>
    )}
  </div>
</div>
{(client?.address || property) && (
  <div className="mt-0.5 text-xs text-[var(--doc-muted)]">
    {property ? `Property: ${formatPropertyAddress(property)}` : client?.address?.replace(/\s*\n\s*/g, ", ")}
  </div>
)}


</div>

 

  {/* Compact description */}
{estimate.description && (
  <div className="mt-2 border-t border-[var(--doc-line)] pt-2">
    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--doc-muted)]">
      Description
    </div>

    <div className="mt-0.5 whitespace-pre-wrap text-xs leading-relaxed text-[var(--doc-ink)]  break-words">
      {estimate.description}
    </div>
  </div>
)}
</div>

            {/* Roof Areas (If applicable): one table, each row expands to its detail */}
            {estimate.estimateType === "roofing" && roofingAreas.length > 0 && (
              <div>
                <div className="mb-2 flex items-baseline justify-between">
                  <h2 className="font-[family-name:var(--font-doc-display)] text-base font-semibold text-[var(--doc-ink)]">
                    Roof areas <span className="ml-1 font-sans text-xs font-normal text-[var(--doc-hint)]">{roofingAreas.length}</span>
                  </h2>
                </div>
                <div className="overflow-hidden rounded-xl border border-[var(--doc-line)]">
                  <div className={`${ROOF_AREA_ROW_GRID} bg-[var(--doc-tint)] px-3 py-2 text-xs font-semibold uppercase tracking-wider text-[var(--doc-muted)]`}>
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
              </div>
            )}

            {/* Line Items & Totals — was a card nested inside another
                card (an outer "scope & pricing group" wrapper around
                this AND Change Orders, each with their own background/
                border/padding on top of that) — reported as visually
                heavy and wasting space. Flattened to a plain divided
                section, matching how Roof Areas above it already just
                uses a top border, not its own box. */}
  {(estimate.estimateType !== "roofing" || ROOFING_LINE_ITEMS_ENABLED) && (
  <div className="pt-2 border-t border-[var(--doc-line)]">
  {/* Header with toggle */}
  <h2>
    <SectionToggle open={isLineItemsOpen} onToggle={() => setIsLineItemsOpen((v) => !v)}>
      Line Items <span className="font-normal text-[var(--doc-muted)]">({scopeLines.length})</span>
    </SectionToggle>
  </h2>

  {/* Collapsible content */}
  {isLineItemsOpen && (
  <div className="mt-2">
    {panelsLoading && scopeLines.length === 0 ? (
      <SkeletonLines rows={3} className="py-2" />
    ) : scopeLines.length === 0 ? (
      <EmptyState title="No line items" description="Edit this estimate to add items." />
    ) : (
      <>
        {/* ---------- MOBILE: one row per line item ----------
            Five columns squeezed into a phone left the Item column so
            narrow that names broke mid-word ("Area 1Corner area -
            Estimated Repair Cost" stacked one word per line), and the
            description was capped at an arbitrary `max-w-[180px]`.
            Below `sm` each line gets the full width instead: name and
            description on their own lines, then qty/unit/price on one
            line with the total right-aligned. Read-only either way —
            same values, same formatting, same palette. */}
        <div className="divide-y divide-[var(--doc-line)] rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)]    sm:hidden">
          {scopeGroups.map((group) => (
            <div key={group.name}>
              <div className="flex items-center justify-between bg-[var(--doc-tint)]  px-2.5 py-1.5">
                <span className="text-xs font-bold text-[var(--doc-ink)]">{group.name}</span>
                <span className="text-xs font-semibold text-[var(--doc-ink)]">{formatMoney(group.subtotal)}</span>
              </div>
              {group.lines.map((item) => (
                <div key={item.id} className="px-2.5 py-2 pl-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                      {item.description && (
                        <div className="mt-0.5 text-xs text-[var(--doc-muted)]">
                          {item.description}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 text-right text-xs font-semibold text-[var(--doc-ink)]">
                      {formatMoney(item.total)}
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-[var(--doc-ink)]">
                    {item.quantity}
                    {item.unit ? ` ${item.unit}` : ""} × {formatMoney(item.unitPrice)}
                  </div>
                </div>
              ))}
            </div>
          ))}
          {ungroupedScopeLines.map((item) => (
            <div key={item.id} className="px-2.5 py-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                  {item.description && (
                    <div className="mt-0.5 text-xs text-[var(--doc-muted)]">
                      {item.description}
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right text-xs font-semibold text-[var(--doc-ink)]">
                  {formatMoney(item.total)}
                </div>
              </div>
              <div className="mt-1 text-xs text-[var(--doc-ink)]">
                {item.quantity}
                {item.unit ? ` ${item.unit}` : ""} × {formatMoney(item.unitPrice)}
              </div>
            </div>
          ))}
        </div>

        <div className="hidden overflow-x-auto rounded-lg border border-[var(--doc-line)]  bg-[var(--doc-surface)]  sm:block">
          <table className="w-full text-xs text-[var(--doc-ink)]">
            <thead className="bg-[var(--doc-tint)]  text-[var(--doc-ink)]  border-b border-[var(--doc-line)]">
              <tr>
                <th className="px-2 py-1.5 text-left font-semibold uppercase tracking-wider">Item</th>
                <th className="px-2 py-1.5 text-center font-semibold uppercase tracking-wider">Qty</th>
                <th className="px-2 py-1.5 text-center font-semibold uppercase tracking-wider">Unit</th>
                <th className="px-2 py-1.5 text-right font-semibold uppercase tracking-wider">Price</th>
                <th className="px-2 py-1.5 text-right font-semibold uppercase tracking-wider">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--doc-line)]">
              {scopeGroups.map((group) => (
                <Fragment key={group.name}>
                  <tr className="bg-[var(--doc-tint)]">
                    <td colSpan={4} className="px-2 py-1.5 text-xs font-bold text-[var(--doc-ink)]">{group.name}</td>
                    <td className="px-2 py-1.5 text-right text-xs font-semibold text-[var(--doc-ink)]">{formatMoney(group.subtotal)}</td>
                  </tr>
                  {group.lines.map((item) => (
                    <tr key={item.id} className="hover:bg-[var(--doc-tint)]  transition-colors">
                      <td className="px-2 py-1.5 pl-4">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                        {item.description && (
                          <div
                            className="max-w-[180px] truncate text-xs text-[var(--doc-muted)]"
                            title={item.description}
                          >
                            {item.description}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.quantity}</td>
                      <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.unit ?? ""}</td>
                      <td className="px-2 py-1.5 text-right text-[var(--doc-ink)]">{formatMoney(item.unitPrice)}</td>
                      <td className="px-2 py-1.5 text-right font-semibold text-[var(--doc-ink)]">{formatMoney(item.total)}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {ungroupedScopeLines.map((item) => (
                <tr key={item.id} className="hover:bg-[var(--doc-tint)]  transition-colors">
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                    {item.description && (
                      <div
                        className="max-w-[180px] truncate text-xs text-[var(--doc-muted)]"
                        title={item.description}
                      >
                        {item.description}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.quantity}</td>
                  <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.unit ?? ""}</td>
                  <td className="px-2 py-1.5 text-right text-[var(--doc-ink)]">{formatMoney(item.unitPrice)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-[var(--doc-ink)]">{formatMoney(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

      </>
    )}
  </div>
  )}
</div>
  )}

            {/* Change Orders — same flattened treatment as Line Items above. */}
<div className="pt-2 sm:border-t border-[var(--doc-line)]">
  {/* Header – always visible, clickable toggle */}
  <div className="flex items-center gap-3">
    <h2 className="min-w-0 flex-1">
      <SectionToggle open={changeOrdersOpen} onToggle={() => setChangeOrdersOpen((v) => !v)}>
        <GitPullRequest className="size-4 text-[var(--doc-muted)]" />
        Change Orders ({changeOrders.length})
      </SectionToggle>
    </h2>
    <Link
      href={`/change-orders/new?projectId=${estimate.projectId}&estimateId=${estimate.id}`}
      className="inline-flex min-h-11 shrink-0 items-center text-xs font-semibold text-[var(--doc-accent-strong)] hover:underline lg:min-h-7"
    >
      + New change order
    </Link>
  </div>

  {/* Collapsible content – the list or empty state */}
  {changeOrdersOpen && (
  <div className="mt-2">
    {panelsLoading && changeOrders.length === 0 ? (
      <SkeletonLines rows={2} className="py-1" />
    ) : changeOrders.length === 0 ? (
      <p className="text-xs text-[var(--doc-muted)]  italic py-1">No change orders recorded yet.</p>
    ) : (
      <ul className="divide-y divide-[var(--doc-line)]  rounded-lg border border-[var(--doc-line)]  bg-[var(--doc-surface)]  px-3">
        {changeOrders.map((co) => (
          <li key={co.id} className="flex items-center gap-2">
            <Link
              href={`/change-orders/${co.id}`}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 py-2.5 hover:text-[var(--doc-muted)]  transition-colors"
            >
              <div>
                <div className="text-xs font-semibold text-[var(--doc-ink)]">
                  {co.changeOrderNumber} - {co.title}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-[var(--doc-ink)]">
                  {formatMoney(calculateChangeOrderRevenue(co.totalAmount, co.tax))}
                </span>
                <Badge tone={CHANGE_ORDER_STATUS_TONE[co.status]}>{co.status}</Badge>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    )}
  </div>
  )}
</div>

          {/* Totals sit below Change Orders, the last item of the contract. */}
          {totalsBlock}
          </section>
          {/* Photos: secondary, compact */}
            <section className="order-3 lg:col-start-1 rounded-2xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="font-[family-name:var(--font-doc-display)] text-[15px] font-semibold text-[var(--doc-ink)]">Photos</h2>
                <Link href={`${editBasePath}/${estimate.id}/edit`} className={buttonClass("secondary", "h-11 px-2.5 text-xs lg:h-7")}>
                  Add photos
                </Link>
              </div>
              {photoItems.length === 0 ? (
                <p className="text-xs text-[var(--doc-hint)]">No attached photos.</p>
              ) : (
                <div className="space-y-3">
                  {(["before", "after"] as const).map((type) => {
                    const items = photoItems.filter((item) => item.photoType === type);
                    if (items.length === 0) return null;
                    return (
                      <div key={type}>
                        <div className="mb-1.5 text-xs font-medium text-[var(--doc-muted)]">
                          {type === "before" ? "Before" : "After"} <span className="text-[var(--doc-hint)]">{items.length}</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                          {items.map((item) => (
                            <a key={item.key} href={item.url} target="_blank" rel="noreferrer" className="block min-w-0" title={`${item.label}, ${type}`}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={item.url}
                                alt={`${type} photo, ${item.label}`}
                                loading="lazy"
                                className="aspect-square w-full rounded-lg border border-[var(--doc-line)] object-cover"
                              />
                              <span className="mt-1 block truncate text-xs text-[var(--doc-hint)]">{item.label}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>



          {/* Side-by-Side Compact Cards for Invoices/Payments and Expenses — secondary, compact */}
          


          {/* Right column (desktop): one sticky stack in the order of the new
              estimate view: customer, subs/agents, invoices and expenses, job
              costing, notes, activity. Same panels as before, grouped. */}
          <aside aria-label="Customer, crew and costs" className="order-2 lg:col-start-2 lg:sticky lg:top-6 lg:self-start flex flex-col gap-4">
<hr className="border-t-2 border-[var(--doc-line)] lg:hidden" />
<section className="max-lg:order-1 rounded-2xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-4 shadow-sm">
    <button type="button" onClick={() => setCustomerOpen((v) => !v)} aria-expanded={customerOpen}
      className="flex min-h-11 w-full items-center justify-between gap-3 lg:hidden">
      <span className="flex min-w-0 items-center gap-1.5">
        <Share2 className="size-3 shrink-0 text-[var(--doc-muted)]" />
        <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-[var(--doc-ink)]">Customer</span>
        {client?.name && <span className="truncate text-xs font-medium text-[var(--doc-ink)]">· {client.name}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className={`text-xs font-medium ${estimate.signature ? "text-[var(--doc-accent-strong)]" : "text-[var(--doc-hint)]"}`}>
          {estimate.signature ? "Signed" : "Unsigned"}
        </span>
        <ChevronDown aria-hidden="true" className={`size-4 text-[var(--doc-muted)] transition-transform ${customerOpen ? "rotate-180" : ""}`} />
      </span>
    </button>
    <div className={`${customerOpen ? "" : "hidden"} lg:block`}>
    {/* Tab Navigation */}
    <div className="flex gap-1 border-b border-[var(--doc-line)] pb-1.5">
      <button
        type="button"
        onClick={() => setActiveTab('customer')}
        className={`${TAB_BASE} flex-1 ${activeTab === 'customer' ? TAB_ACTIVE : TAB_IDLE}`}
      >
        <span className="flex items-center justify-center gap-1">
          <Share2 className="size-3" /> Customer
        </span>
      </button>
      <button
        type="button"
        onClick={() => setActiveTab('email')}
        className={`${TAB_BASE} flex-1 ${activeTab === 'email' ? TAB_ACTIVE : TAB_IDLE}`}
      >
        <span className="flex items-center justify-center gap-1">
          <Mail className="size-3" /> Email History
        </span>
      </button>
    </div>

    {/* Tab Content */}
    <div className="pt-2">
      {/* Tab 1: Customer Portal + Signature */}
      {activeTab === 'customer' && (
        <div className="space-y-2">
          {/* Header with Send Email button */}
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1 text-xs font-semibold text-[var(--doc-ink)]">
              <Share2 className="size-3 text-[var(--doc-muted)]" /> Share Portal
            </h2>
            <button
              type="button"
              onClick={() => setEmailModalOpen(true)}
              className={`hidden sm:inline-flex ${SM_BTN_BASE} ${SM_PRIMARY}`}
            >
              <Mail className="size-3" /> Send Email
            </button>
          </div>

          {estimate.customerToken ? (
            <SharePortalPanel
              portalUrl={`${portalOrigin}/portal/${estimate.id}?token=${encodeURIComponent(estimate.customerToken)}`}
              clientName={client?.name ?? null}
              clientPhone={client?.phone ?? null}
              clientEmail={client?.email ?? null}
              documentLabel="estimate"
              phoneCompact
            />
          ) : (
            <p className="text-xs text-[var(--doc-muted)] italic">
              No portal link yet — re-save or migrate tokens to enable client view.
            </p>
          )}

          {/* Editable PDF copy: a separate link from the portal. Whoever
              opens it can change any text and save their own PDF; it can't
              sign or approve, and edits never reach this estimate. */}
          <div className="border-t border-[var(--doc-line)] pt-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--doc-ink)]">Editable PDF copy</h3>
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
            <p className="mt-1 text-[11px] leading-snug text-[var(--doc-muted)]">
              {copyLinkState === "error"
                ? <span className="text-[var(--doc-danger)]">Couldn&apos;t create the link. Try again.</span>
                : "Anyone with this link can change names, phone, email or any text and save their own PDF. Can't sign. Your estimate stays as is. Expires in 30 days."}
            </p>
          </div>

          {/* Client + signature — full name always visible */}
          <div className="flex items-center justify-between gap-2 rounded bg-[var(--doc-tint)] px-2 py-1.5">
            <div className="min-w-0 flex-1">
              {client ? (
                <div className="text-xs font-medium text-[var(--doc-ink)] whitespace-nowrap">
                  {client.name}
                </div>
              ) : (
                <div className="text-xs text-[var(--doc-muted)] italic">No client attached</div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <CheckCircle2 className={`size-3.5 ${estimate.signature ? "text-[var(--doc-muted)]" : "text-[var(--doc-hint)]"}`} />
              <span className={`text-xs font-medium ${estimate.signature ? "text-[var(--doc-muted)]" : "text-[var(--doc-hint)]"}`}>
                {estimate.signature ? "Signed" : "Unsigned"}
              </span>
              <button
                type="button"
                onClick={() => { setSignatureNotice(null); setShowSignatureModal(!showSignatureModal); }}
                className={NEUTRAL_BTN_SM}
              >
                {showSignatureModal ? "Close" : "Manage"}
              </button>
            </div>
          </div>

          {/* Signature modal */}
          {showSignatureModal && (
            <div className="border-t border-[var(--doc-line)] pt-2">
              {signatureNotice && (
                <div
                  role="status"
                  className={`mb-1.5 rounded px-2 py-1 text-xs ${
                    signatureNotice.tone === "error"
                      ? "bg-[var(--doc-danger-tint)] text-[var(--doc-danger)] border border-[var(--doc-danger)]/30"
                      : "bg-[var(--doc-tint)] text-[var(--doc-muted)] border border-[var(--doc-line)]"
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
        </div>
      )}

      {/* Tab 2: Email History */}
      {activeTab === 'email' && (
        <div>
          <h3 className="flex items-center gap-1 text-xs font-semibold text-[var(--doc-ink)] mb-2">
            <Mail className="size-3 text-[var(--doc-muted)]" /> Email History
          </h3>
          <div className="max-h-56 overflow-y-auto pr-1">
            <EmailHistoryPanel key={emailHistoryRefreshKey} estimateId={estimate.id} />
          </div>
        </div>
      )}
    </div>
    </div>
  </section>

<div className="max-lg:order-1">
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

{/* Billing & costs card: no header. Invoices & payments, expenses and job cost as tabs. */}
<div className={`max-lg:order-2 ${CARD}`}>
            <div role="tablist" aria-label="Billing and costs" className="mb-3 grid grid-cols-3 gap-1.5">
              {([
                ["invoice", "Invoice & payments"],
                ["expenses", "Expenses"],
                ["jobcost", "Job cost"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={moneyTab === key}
                  onClick={() => setMoneyTab(key)}
                  className={`flex min-h-11 items-center justify-center rounded-md border px-2 py-1 text-center text-xs leading-tight transition-colors lg:min-h-[34px] ${
                    moneyTab === key ? TAB_ACTIVE : TAB_IDLE
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className={moneyTab === "invoice" ? "" : "hidden"}>
            {/* Invoice & Payments Feed Card */}
            <section className="flex flex-col justify-between">
              <div>
                {canSendInvoice && draftInvoice && (
                  <button
                    type="button"
                    onClick={() => handleSendDraftInvoice(draftInvoice)}
                    title="Mark this invoice Sent and lock it"
                    className={`mb-3 ${PRIMARY_BTN}`}
                  >
                    Send invoice {draftInvoice.invoiceNumber}
                  </button>
                )}
                {panelsLoading && invoices.length === 0 ? (
                  <SkeletonLines rows={2} className="py-1" />
                ) : invoices.length === 0 ? (
                  <p className={EMPTY}>
                    {estimate.status === "approved" || estimate.status === "converted_to_invoice"
                      ? estimate.total > 0
                        ? "Signed, but no invoice exists yet. Create one from this estimate."
                        : "Signed. This estimate totals $0, so there is nothing to invoice yet."
                      : "Signing this estimate will automatically generate an invoice."}
                  </p>
                ) : (
                  <div className="space-y-3">
                    <ul className="divide-y divide-[var(--doc-line)] overflow-hidden rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)]">
                      {invoices.map((inv) => (
                        <li key={inv.id}>
                          <Link href={`/invoices/${inv.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-[var(--doc-notice)]">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate font-medium text-[var(--doc-ink)]">{inv.invoiceNumber}</span>
                              <span className={`${TAG_PILL} capitalize`}>
                                {inv.status.replace(/_/g, " ")}
                              </span>
                            </div>
                            <span className="shrink-0 font-semibold tabular-nums text-[var(--doc-ink)]">{formatMoney(inv.total)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {invoices.map((inv, idx) => (
                      <InvoicePaymentsPanel
                        key={inv.id}
                        ref={idx === 0 ? paymentsPanelRef : undefined}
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
            </section>

            </div>

            <div className={moneyTab === "expenses" ? "" : "hidden"}>
            {/* Expenses Card */}
            <section className="flex flex-col justify-between">
              <div>
                {estimate.projectId && (
                  <ProjectExpensesPanel
                    ref={expensesPanelRef}
                    companyId={estimate.companyId}
                    projectId={estimate.projectId}
                    estimateId={estimate.id}
                    canEdit={canEditExpenses}
                    compact
                    onChanged={async () => {
                      // An expense recorded/edited/deleted/marked
                      // reimbursed here can change an agent's
                      // reimbursement balance (paidByType: "agent") —
                      // refresh the Agent panel immediately, not just
                      // this page's own financial summary.
                      await Promise.all([
                        loadFinancials(),
                        expenseService.listForEstimate(estimate.id).then((rows) => setHasExpenses(rows.length > 0)).catch(() => {}),
                      ]);
                      await subAgentTabsRef.current?.refreshAgents();
                    }}
                  />
                )}
              </div>
            </section>
            </div>

            <div className={moneyTab === "jobcost" ? "" : "hidden"}>
              <EstimateProfitSummaryCard financials={financials} laborLines={laborLines} />
            </div>
          </div>

<div className="max-lg:order-4">
            <EstimateNotesPanel
              companyId={estimate.companyId}
              estimateId={estimate.id}
              currentUserId={profile?.userId ?? null}
              currentUserLabel={profile?.fullName || user?.email || null}
            />
          </div>

<details className="max-lg:order-5 group rounded-2xl border border-[var(--doc-line)] bg-[var(--doc-surface)] p-5 shadow-sm">
            <summary className="-my-3 flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <span className="flex items-center gap-2">
                <History className="size-4 text-[var(--doc-accent-strong)]" /> Activity Timeline
                {activity.length > 0 && (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-semibold normal-case text-foreground">{activity.length}</span>
                )}
              </span>
              <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-180">▾</span>
            </summary>
            <div className="mt-3">
              {panelsLoading && activity.length === 0 ? (
                <SkeletonLines rows={3} />
              ) : activity.length === 0 ? (
                <p className="text-xs text-muted-foreground italic">No recent activity.</p>
              ) : (
                <div className="max-h-80 overflow-y-auto pr-1">
                  <ol className="space-y-3 border-l-2 border-border/80 pl-3.5">
                    {activity.map((entry) => (
                      <li key={entry.id} className="relative">
                        <span className="absolute -left-[19px] top-1 size-2.5 rounded-full bg-[var(--doc-accent)] ring-4 ring-card" />
                        <div className="text-xs font-semibold capitalize text-foreground">
                          {entry.action.replace(/_/g, " ")}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {displayDateTime(entry.occurredAt)}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          </details>
          </aside>


             
          

          {/* Right Sidebar (Sub/Agent, Portal, Client & Signature, Activity Timeline) */}
          {/* Kept at the top of the sidebar (not the bottom of the left
              column) so assigning/paying a subcontractor or agent never
              requires scrolling past Roof Areas/Line Items/Financial
              Summary first — same panels, just tabbed instead of
              stacked (see SubAgentTabsPanel). */}
          {/* Subcontractor/agent payments are their own domain models,
              but they DO appear in the unified Costs list above (via
              FinancialEngine.getEstimateCostEntries) — so refresh that
              list too, not just the profit figures, whenever one is
              recorded. */}
          

          {/* Combined card — Customer Portal + Client Details &
              Signature merged into one flat block (no sub-headers/tabs)
              per request: the previous tabbed version still spent a
              full header + divider on each of two closely related
              things. Email History moved to a collapsed <details> at
              the bottom — present, but not taking space by default. */}



          

          
      </div>

      <EmailCustomerModal
        open={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        onSent={() => setEmailHistoryRefreshKey((k) => k + 1)}
        estimateId={estimate.id}
        estimateNumber={estimate.estimateNumber ?? estimate.id.slice(0, 8)}
        clientName={client?.name ?? ""}
        clientEmail={client?.email ?? null}
        companyName={companySettings?.company_name ?? "Your Company"}
        fromEmail={companySettings?.company_email ?? null}
        hasPortalLink={!!estimate.customerToken}
        messageTemplate={emailMessageTemplate}
      />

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
      <Modal open={blocked !== null} onClose={() => setBlocked(null)} title={blocked?.title}>
        <p className="text-sm text-foreground">{blocked?.message}</p>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={() => setBlocked(null)} className={`${DOC_BUTTON} ${DIALOG_BUTTON}`}>OK</button>
        </div>
      </Modal>
      {confirmDialog}
    </PageContainer>
  );
}