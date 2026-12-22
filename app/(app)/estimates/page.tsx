"use client";

/**
 * Estimates list — one list for standard and roofing estimates (type is a
 * filter, from ?type=roofing or the select). Tabs are by LIFECYCLE
 * (All/Drafts/Sent/Approved/Invoiced; Declined, Archived and Closed out
 * under More), each tab its own server-side query via
 * EstimateService.listPage. Nothing here fetches a company's full
 * estimate set and filters/paginates in React: status filtering, type
 * filtering, search, sorting and pagination are all pushed to
 * listPage's Supabase query (see that method's doc comment in
 * lib/services/estimateService.ts for exactly what each lifecycle
 * means and why "completed"/"archived" read the estimate's PROJECT
 * status rather than a duplicated flag on the estimate itself).
 */
import { buttonClass } from "@/components/ui/Button";
import { formatMoney } from "@/lib/format";
import { Suspense, useEffect, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FileText, Plus, Search, Trash2, ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import type { EstimateStatus } from "@/lib/services";
import { supabase } from "@/lib/supabase/client";
import { isStaleDraft } from "@/components/estimates/estimateStatus";
import { getEmailStatusesForEstimates, type EstimateEmailStatus } from "@/lib/email/emailTracking";
import { FieldReportsList } from "@/components/estimates/FieldReportsList";
import { EmailStatusChip, EmailStatusLegend } from "@/components/estimates/EmailStatusIndicator";

type SortKey = "createdAt" | "updatedAt" | "total" | "estimateNumber";
type Lifecycle = "draft" | "sent" | "signed" | "invoiced" | "rejected" | "completed" | "archived" | "closed_out" | "all" | "field";

type Row = Awaited<ReturnType<ReturnType<typeof useServices>["estimateService"]["listPage"]>>["rows"][number];

const LIFECYCLE_TABS: { key: Lifecycle; label: string }[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "sent", label: "Sent" },
  { key: "signed", label: "Approved" },
  { key: "invoiced", label: "Invoiced" },
  // Field tickets and what each waits on (submit / send back). No prices.
  { key: "field", label: "Field reports" },
];

/** Less common views, behind the More button. */
const MORE_TABS: { key: Lifecycle; label: string }[] = [
  { key: "rejected", label: "Declined" },
  { key: "archived", label: "Archived" },
  // Unanswered estimates closed by the nightly job, or closed by hand.
  // Every other tab leaves them out.
  { key: "closed_out", label: "Closed out" },
];

const CLOSE_OUT_REASON_LABEL: Record<string, string> = {
  no_response: "no reply",
  manual: "closed by hand",
  paid: "paid",
};

/** What the estimate needs from you next, shown under its status. */
const NEXT_STEP: Partial<Record<EstimateStatus, string>> = {
  draft: "Send to customer",
  sent: "Waiting on customer",
  viewed: "Waiting on customer",
  approved: "Convert to invoice",
};

const STATUS_TONE: Record<EstimateStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  sent: "warning",
  viewed: "warning",
  approved: "success",
  rejected: "danger",
  converted_to_invoice: "success",
};

const STATUS_ROW_BG: Record<EstimateStatus, string> = {
  draft: "hover:bg-muted/40",
  sent: "bg-amber-500/[0.03] hover:bg-amber-500/[0.07]",
  viewed: "bg-amber-500/[0.03] hover:bg-amber-500/[0.07]",
  approved: "bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08]",
  rejected: "bg-rose-500/[0.03] hover:bg-rose-500/[0.07]",
  converted_to_invoice: "bg-emerald-500/[0.06] hover:bg-emerald-500/[0.10]",
};


type EstimateProfit = { netProfit: number; margin: number } | null;

/** Profit and margin for one estimate. undefined = still loading, null = could not load. */
function ProfitCell({ p, onDark = false }: { p: EstimateProfit | undefined; onDark?: boolean }) {
  const muted = onDark ? "text-white/70" : "text-emerald-600/70";
  if (p === undefined) return <span className={muted}>…</span>;
  if (p === null) return <span className={muted}>—</span>;
  const negative = p.netProfit < 0;
  const color = onDark
    ? negative ? "text-rose-200" : "text-white"
    : negative ? "text-rose-700" : "text-emerald-900";
  return (
    <span className={`tabular-nums ${color}`}>
      {formatMoney(p.netProfit)} <span className={`text-[11px] ${muted}`}>({p.margin.toFixed(1)}%)</span>
    </span>
  );
}

/** Desktop 20 rows, mobile 15 — matched to viewport, not a fixed
 * constant, since a phone screen still shouldn't try to match desktop
 * exactly even at a larger page size. */
function usePageSize(): number {
  const [size, setSize] = useState(20);
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 640px)");
    const apply = () => setSize(mql.matches ? 20 : 15);
    apply();
    mql.addEventListener("change", apply);
    return () => mql.removeEventListener("change", apply);
  }, []);
  return size;
}

/** Roofing estimates open in the roofing editor, standard ones in the standard editor. */
function detailHref(estimate: Row) {
  return estimate.estimateType === "roofing" ? `/estimates-roof/${estimate.id}` : `/estimates/${estimate.id}`;
}

function EstimatesListContent() {
  const router = useRouter();
  const { estimateService, financialEngine } = useServices();
  const { profile } = useAuth();

  const [lifecycle, setLifecycle] = useState<Lifecycle>("all");
  const searchParams = useSearchParams();
  const [typeFilter, setTypeFilter] = useState<"all" | "standard" | "roofing">(() => {
    const t = searchParams.get("type");
    return t === "roofing" || t === "standard" ? t : "all";
  });
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [moreOpen]);
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState(""); // debounced
  const [page, setPage] = useState(1);
  const pageSize = usePageSize();

  const [rows, setRows] = useState<Row[]>([]);
  // Profit is shown for roofing estimates only (the roofing view), so
  // standard lists don't make a FinancialEngine call per row.
  const showProfit = typeFilter === "roofing";
  const [profitById, setProfitById] = useState<Record<string, EstimateProfit>>({});
  useEffect(() => {
    if (!showProfit) return;
    const missing = rows.filter((r) => !(r.id in profitById));
    if (missing.length === 0) return;
    let cancelled = false;
    // One batch: company/project-wide reads are shared across rows.
    financialEngine
      .getEstimateFinancialsBatch(missing.map((r) => r.id))
      .then((byId) => {
        const entries = missing.map((r) => {
          const f = byId.get(r.id);
          return [r.id, f ? { netProfit: f.netProfit, margin: f.profitMargin } : null] as const;
        });
        if (!cancelled) setProfitById((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showProfit, rows, financialEngine, profitById]);
  const [total, setTotal] = useState(0);
  const [emailStatusById, setEmailStatusById] = useState<Record<string, EstimateEmailStatus>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Debounce the search box — every other filter/sort/page control
  // fires its own query immediately (they're discrete clicks), but
  // typing shouldn't issue a query per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Any filter/sort/search/page-size change invalidates the current
  // page number — jumping back to 1 avoids landing on a now-nonexistent
  // page (e.g. "page 4" after switching to a tab with only 1 page).
  const filtersKey = `${lifecycle}|${typeFilter}|${sortKey}|${search}|${pageSize}`;
  // State, not a ref, so the comparison can run during render (React
  // Compiler forbids reading refs during render). Setting state while
  // rendering is React's supported pattern for resetting derived state.
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    if (page !== 1) setPage(1);
  }

  const load = useCallback(async () => {
    if (!profile?.companyId || lifecycle === "field") return;
    setLoading(true);
    setError(null);
    try {
      const result = await estimateService.listPage({
        companyId: profile.companyId,
        lifecycle,
        estimateType: typeFilter,
        search: search || undefined,
        sortKey,
        sortDir: "desc",
        page,
        pageSize,
      });
      setRows(result.rows);
      setTotal(result.total);
      // Scoped to just this page's estimate ids — not the company's
      // whole email history (see getEmailStatusesForEstimates's doc
      // comment).
      getEmailStatusesForEstimates(supabase, result.rows.map((r) => r.id)).then(setEmailStatusById);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load estimates.");
    } finally {
      setLoading(false);
    }
  }, [estimateService, profile, lifecycle, typeFilter, sortKey, search, page, pageSize]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);

  // Windowed page numbers (max 5) around the current page, so a company
  // with hundreds of estimates doesn't render hundreds of page buttons.
  const pageNumbers = (() => {
    const span = 5;
    let start = Math.max(1, page - Math.floor(span / 2));
    const end = Math.min(totalPages, start + span - 1);
    start = Math.max(1, end - span + 1);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  })();

  return (
<PageContainer>
  <PageHeader
    title="Estimates"
    description="Every proposal, across every project."
    actions={
      <div className="flex items-center gap-1.5 sm:gap-2">
        <Link href="/estimates/trash" className={buttonClass("secondary")}>
          <Trash2 className="size-3.5" /> <span className="hidden xs:inline">Deleted</span>
        </Link>
        <Link href={typeFilter === "roofing" ? "/estimates-roof/new" : "/estimates/new"} className={buttonClass("primary")}>
          <Plus className="size-4" /> New Estimate
        </Link>
      </div>
    }
  />

  {error && <div className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs sm:text-sm text-rose-700 border border-rose-200">{error}</div>}

  {/* Lifecycle tabs — each one is its own server-side query (see
      listPage's `lifecycle` param), not a client-side re-filter of
      one big fetched set. */}
  <div className="mb-3 flex items-center gap-2">
    <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-lg border border-emerald-200/60 bg-white p-1">
    {LIFECYCLE_TABS.map((tab) => (
      <button
        key={tab.key}
        type="button"
        onClick={() => setLifecycle(tab.key)}
        className={`shrink-0 rounded-md px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors ${
          lifecycle === tab.key
            ? "bg-emerald-600 text-white shadow-sm"
            : "text-emerald-700 hover:bg-emerald-50"
        }`}
      >
        {tab.label}
      </button>
    ))}
    </div>

    <div ref={moreRef} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((open) => !open)}
        className={`flex h-full items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors ${
          MORE_TABS.some((tab) => tab.key === lifecycle)
            ? "border-emerald-600 bg-emerald-600 text-white"
            : "border-emerald-200/60 bg-white text-emerald-700 hover:bg-emerald-50"
        }`}
      >
        {MORE_TABS.find((tab) => tab.key === lifecycle)?.label ?? "More"}
        <ChevronDown className="size-3" />
      </button>
      {moreOpen && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-36 rounded-lg border border-emerald-200 bg-white p-1 shadow-lg">
          {MORE_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="menuitem"
              onClick={() => {
                setLifecycle(tab.key);
                setMoreOpen(false);
              }}
              className={`block w-full rounded-md px-2.5 py-1.5 text-left text-xs font-semibold ${
                lifecycle === tab.key ? "bg-emerald-600 text-white" : "text-emerald-700 hover:bg-emerald-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
    </div>
  </div>

  <div className="mb-3 flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2">
    {/* Search – takes flexible width, shrinks to fit */}
    <div className="relative flex-1 min-w-0 max-sm:basis-full">
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-emerald-600" />
      <input
        type="search"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Search # or title…"
        className="h-7 w-full rounded-lg border border-emerald-200 bg-white pl-6 pr-1.5 text-[10px] sm:text-xs outline-none focus-visible:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-200/50 transition-all"
      />
    </div>

    {lifecycle !== "field" && (<>
    {/* Type filter – flex-1 to share space */}
    <select
      value={typeFilter}
      onChange={(e) => setTypeFilter(e.target.value as "all" | "standard" | "roofing")}
      className="h-7 flex-1 min-w-0 rounded-lg border border-emerald-200 bg-white px-1 text-[10px] sm:text-xs outline-none focus-visible:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-200/50 transition-all text-emerald-900"
    >
      <option value="all">All Types</option>
      <option value="standard">Standard</option>
      <option value="roofing">Roofing</option>
    </select>

    {/* Sort filter */}
    <select
      value={sortKey}
      onChange={(e) => setSortKey(e.target.value as SortKey)}
      className="h-7 flex-1 min-w-0 rounded-lg border border-emerald-200 bg-white px-1 text-[10px] sm:text-xs outline-none focus-visible:border-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-200/50 transition-all text-emerald-900"
    >
      <option value="createdAt">Newest</option>
      <option value="updatedAt">Updated</option>
      <option value="total">Total</option>
      <option value="estimateNumber">#</option>
    </select>
    </>)}
  </div>

  {lifecycle === "field" ? (
    <FieldReportsList search={search} />
  ) : loading ? (
    <div className="py-12 text-center text-xs sm:text-sm text-emerald-600/60">Loading…</div>
  ) : rows.length === 0 ? (
    <EmptyState
      icon={FileText}
      title={total === 0 && !search && lifecycle === "all" ? "No estimates yet" : "No estimates match this view"}
      description={total === 0 && !search && lifecycle === "all" ? "Create your first estimate from a project." : "Try a different tab, search, or type filter."}
    />
  ) : (
    <>
      {/* Key to the email status colors, only when something on this page has one. */}
      {Object.keys(emailStatusById).length > 0 && <EmailStatusLegend className="mb-2" />}
      {/* Desktop & Tablet Table — one page of ~10 rows, no giant
          vertically scrolling list (see usePageSize/pagination below). */}
      <div className="hidden overflow-x-auto rounded-xl border border-emerald-200/60 bg-white sm:block shadow-sm">
        <table className="w-full text-xs sm:text-sm">
          <thead className="bg-gradient-to-r from-emerald-600 to-emerald-700 text-white">
            <tr>
              <th className="px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px]">Estimate #</th>
              <th className="px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px]">Project</th>
              <th className="px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px]">Client</th>
              <th className="px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px]">Type</th>
              <th className="px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px]">Status</th>
              {showProfit && <th className="px-3 py-2.5 text-right font-semibold uppercase tracking-wider text-[11px]">Profit (margin)</th>}
              <th className="px-3 py-2.5 text-right font-semibold uppercase tracking-wider text-[11px]">Total</th>
              <th className="hidden px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px] md:table-cell">Created</th>
              <th className="hidden px-3 py-2.5 text-left font-semibold uppercase tracking-wider text-[11px] md:table-cell">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-emerald-100/60 capitalize">
            {rows.map((estimate) => {
              const emailStatus = emailStatusById[estimate.id];
              return (
              <tr key={estimate.id} className={`transition-colors ${STATUS_ROW_BG[estimate.status] || "hover:bg-emerald-50/80"}`}>
                <td className="px-3 py-2.5 capitalize">
                  <Link
                    href={detailHref(estimate)}
                    className="inline-flex items-center gap-1.5 font-semibold text-emerald-900 hover:text-emerald-700 transition-colors capitalize "
                  >
                    {estimate.title?.trim() || "No Title"}
                  </Link>
                  {(estimate.estimateNumber || estimate.id) && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-600/60">
                      <span>{estimate.estimateNumber ?? estimate.id.slice(0, 8)}</span>
                      {emailStatus && <EmailStatusChip status={emailStatus} />}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2.5 text-emerald-800 font-medium">
                  {estimate.projectName ? (
                    <Link href={`/projects/${estimate.projectId}`} className="hover:text-emerald-950 hover:underline">
                      {estimate.projectName}
                    </Link>
                  ) : "—"}
                </td>
                <td className="px-3 py-2.5 text-emerald-600/80">
                  {estimate.clientName && estimate.clientId ? (
                    <Link href={`/clients/${estimate.clientId}`} className="hover:text-emerald-900 hover:underline">
                      {estimate.clientName}
                    </Link>
                  ) : "—"}
                </td>
                <td className="px-3 py-2.5 text-emerald-600/80 capitalize">
                  {estimate.estimateType === "roofing" ? "Roofing" : "Standard"}
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={STATUS_TONE[estimate.status]}>{estimate.status.replace(/_/g, " ")}</Badge>
                    {isStaleDraft(estimate.status, estimate.createdAt) && !estimate.closedOutAt && (
                      <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white normal-case">
                        Stale
                      </span>
                    )}
                  </div>
                  {estimate.closedOutAt ? (
                    <div className="mt-0.5 text-[11px] text-emerald-600/60 normal-case">
                      Closed {new Date(estimate.closedOutAt).toLocaleDateString()}
                      {estimate.closedOutReason ? ` · ${CLOSE_OUT_REASON_LABEL[estimate.closedOutReason] ?? ""}` : ""}
                    </div>
                  ) : (NEXT_STEP[estimate.status] || !!estimate.jobCompletedAt) && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-emerald-700/80">
                      {NEXT_STEP[estimate.status] && <span>{NEXT_STEP[estimate.status]}</span>}
                      {!!estimate.jobCompletedAt && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">Job complete</span>
                      )}
                    </div>
                  )}
                </td>
                {showProfit && (
                  <td className="px-3 py-2.5 text-right text-xs">
                    <ProfitCell p={profitById[estimate.id]} />
                  </td>
                )}
                <td className="px-3 py-2.5 text-right font-bold text-emerald-700">
                  {formatMoney(estimate.total)}
                </td>
                <td className="hidden px-3 py-2.5 text-xs text-emerald-600/60 md:table-cell">
                  {new Date(estimate.createdAt).toLocaleDateString()}
                </td>
                <td className="hidden px-3 py-2.5 text-xs text-emerald-600/60 md:table-cell">
                  {estimate.closedOutAt
                    ? `Closed ${new Date(estimate.closedOutAt).toLocaleDateString()}`
                    : new Date(estimate.updatedAt).toLocaleDateString()}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards — one page of ~6 cards. */}
      <div className="space-y-3 sm:hidden">
        {rows.map((estimate) => {
          const emailStatus = emailStatusById[estimate.id];
          const status =
            estimate.status === "converted_to_invoice"
              ? { badge: "bg-white/90 text-emerald-700", label: "Invoiced" }
              : estimate.status === "approved"
              ? { badge: "bg-emerald-100 text-emerald-800", label: "Approved" }
              : estimate.status === "sent" || estimate.status === "viewed"
              ? { badge: "bg-amber-100 text-amber-800", label: estimate.status === "viewed" ? "Viewed" : "Sent" }
              : estimate.status === "rejected"
              ? { badge: "bg-rose-100 text-rose-800", label: "Rejected" }
              : { badge: "bg-white/90 text-emerald-700", label: "Draft" };

          return (
            // Not a <Link> — Project/Client below are now their own
            // links, and an <a> cannot legally nest another <a>. A
            // click anywhere else on the card still navigates to the
            // estimate, same as before.
            <div
              key={estimate.id}
              role="link"
              tabIndex={0}
              onClick={() => router.push(detailHref(estimate))}
              onKeyDown={(e) => { if (e.key === "Enter") router.push(detailHref(estimate)); }}
              className={`
                group relative flex flex-col gap-3 cursor-pointer
                rounded-xl
                bg-gradient-to-br from-emerald-600 to-emerald-700
                border border-emerald-500
                px-4 py-3.5
                shadow-sm
                transition-all
                hover:shadow-md hover:scale-[1.01] hover:from-emerald-700 hover:to-emerald-800
              `}
            >
              {/* Top Row: Title and Amount */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="flex items-center gap-1.5 truncate text-sm font-bold text-white capitalize">
                    {estimate.title?.trim() || "Untitled"}
                  </h3>

                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    {estimate.projectName ? (
                      <Link
                        href={`/projects/${estimate.projectId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-xs text-white/80 hover:text-white hover:underline"
                      >
                        {estimate.projectName}
                      </Link>
                    ) : (
                      <span className="text-xs text-white/80">No project</span>
                    )}
                    {estimate.clientName && estimate.clientId && (
                      <>
                        <span className="w-1 h-1 rounded-full bg-white/40" />
                        <Link
                          href={`/clients/${estimate.clientId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="text-xs text-white/80 hover:text-white hover:underline"
                        >
                          {estimate.clientName}
                        </Link>
                      </>
                    )}
                    <span className="w-1 h-1 rounded-full bg-white/40" />
                    <span className="text-[10px] uppercase font-semibold text-white/70">
                      {estimate.estimateType === "roofing" ? "Roofing" : "Standard"}
                    </span>
                  </div>
                </div>

                {/* Amount */}
                <div className="shrink-0 text-right">
                  <div className="text-base font-bold text-white">
                    {formatMoney(estimate.total)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-white/60">
                    #{estimate.estimateNumber ?? estimate.id.slice(0, 6)}
                  </div>
                </div>
              </div>

              {!estimate.closedOutAt && (NEXT_STEP[estimate.status] || !!estimate.jobCompletedAt) && (
                <div className="-mt-1 flex flex-wrap items-center gap-2 text-[11px] text-white/80">
                  {NEXT_STEP[estimate.status] && <span>{NEXT_STEP[estimate.status]}</span>}
                  {!!estimate.jobCompletedAt && (
                    <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold text-white">Job complete</span>
                  )}
                </div>
              )}

              {showProfit && (
                <div className="-mt-1 text-[11px] text-white/80">
                  Profit <ProfitCell p={profitById[estimate.id]} onDark />
                </div>
              )}

              {/* Bottom Row: Date and Status Badge */}
              <div className="flex items-center justify-between border-t border-white/20 pt-2.5">
                <div className="flex items-center gap-2 text-[10px] text-white/70">
                  {new Date(estimate.createdAt).toLocaleDateString()}
                  {emailStatus && <EmailStatusChip status={emailStatus} tone="dark" />}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-white/50">
                    {estimate.closedOutAt
                      ? `Closed ${new Date(estimate.closedOutAt).toLocaleDateString()}`
                      : new Date(estimate.updatedAt).toLocaleDateString()}
                  </span>
                  <span
                    className={`
                      rounded-full
                      px-2.5 py-0.5
                      text-[10px]
                      font-bold
                      uppercase
                      tracking-wide
                      ${status.badge}
                    `}
                  >
                    {status.label}
                  </span>
                  {isStaleDraft(estimate.status, estimate.createdAt) && !estimate.closedOutAt && (
                    <span className="rounded-full bg-rose-500 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                      Stale
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Previous / page numbers / Next — real pagination against the
          server-reported total, not a client-side slice. */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-700/70">
        <span>
          Showing {from}–{to} of {total}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-white px-2 font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 disabled:hover:bg-white"
          >
            <ChevronLeft className="size-3.5" /> Prev
          </button>
          {pageNumbers.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setPage(n)}
              className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 font-semibold ${
                n === page ? "bg-emerald-600 text-white" : "border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50"
              }`}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-white px-2 font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 disabled:hover:bg-white"
          >
            Next <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    </>
  )}
</PageContainer>
  );
}

export default function EstimatesPage() {
  // useSearchParams needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense fallback={null}>
      <RequirePermission resource="estimate" action="view">
        <EstimatesListContent />
      </RequirePermission>
    </Suspense>
  );
}
