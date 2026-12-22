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

/** The row's status word: colour carries meaning, no pill (same as the invoice list). */
const STATUS_TEXT: Record<EstimateStatus, string> = {
  draft: "text-muted-foreground",
  sent: "text-warning",
  viewed: "text-warning",
  approved: "text-success",
  rejected: "text-danger",
  converted_to_invoice: "text-success",
};

const STATUS_LABEL: Record<EstimateStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  viewed: "Viewed",
  approved: "Approved",
  rejected: "Rejected",
  converted_to_invoice: "Invoiced",
};

type EstimateProfit = { netProfit: number; margin: number } | null;

/** Profit and margin for one estimate. undefined = still loading, null = could not load. */
function ProfitCell({ p }: { p: EstimateProfit | undefined }) {
  if (p === undefined) return <span className="text-muted-foreground">…</span>;
  if (p === null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={`tabular-nums ${p.netProfit < 0 ? "text-danger" : "text-foreground"}`}>
      {formatMoney(p.netProfit)} <span className="text-[11px] text-muted-foreground">({p.margin.toFixed(1)}%)</span>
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

  {error && <div className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-xs sm:text-sm text-danger">{error}</div>}

  {/* Lifecycle tabs — each one is its own server-side query (see
      listPage's `lifecycle` param), not a client-side re-filter of
      one big fetched set. */}
  <div className="mb-3 flex items-center gap-2">
    <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-lg border border-border bg-card p-1">
    {LIFECYCLE_TABS.map((tab) => (
      <button
        key={tab.key}
        type="button"
        onClick={() => setLifecycle(tab.key)}
        className={`shrink-0 rounded-md px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors ${
          lifecycle === tab.key
            ? "bg-primary text-primary-foreground"
            : "text-foreground hover:bg-muted"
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
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-card text-foreground hover:bg-muted"
        }`}
      >
        {MORE_TABS.find((tab) => tab.key === lifecycle)?.label ?? "More"}
        <ChevronDown className="size-3" />
      </button>
      {moreOpen && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-36 rounded-lg border border-border bg-popover p-1 shadow-lg">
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
                lifecycle === tab.key ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"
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
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Search # or title…"
        aria-label="Search estimates"
        className="h-[34px] w-full rounded-lg border border-border bg-card pl-7 pr-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary/30"
      />
    </div>

    {lifecycle !== "field" && (<>
    {/* Type filter – flex-1 to share space */}
    <select
      value={typeFilter}
      aria-label="Estimate type"
      onChange={(e) => setTypeFilter(e.target.value as "all" | "standard" | "roofing")}
      className="h-[34px] flex-1 min-w-0 rounded-lg border border-border bg-card px-2 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
    >
      <option value="all">All Types</option>
      <option value="standard">Standard</option>
      <option value="roofing">Roofing</option>
    </select>

    {/* Sort filter */}
    <select
      value={sortKey}
      aria-label="Sort estimates"
      onChange={(e) => setSortKey(e.target.value as SortKey)}
      className="h-[34px] flex-1 min-w-0 rounded-lg border border-border bg-card px-2 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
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
    <div className="py-12 text-center text-[13px] text-muted-foreground">Loading…</div>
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
      {/* Desktop table: the invoice list's look, so the two lists read the same. */}
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-card sm:block">
        <table className="w-full text-left text-[13px]">
          <thead className="bg-primary/10 text-[11px] uppercase tracking-wide text-primary [&_th]:px-4 [&_th]:py-2 [&_th]:font-semibold">
            <tr>
              <th>Estimate</th>
              <th>Client · project</th>
              <th>Status</th>
              <th className="hidden md:table-cell">Created</th>
              <th className="hidden md:table-cell">Updated</th>
              {showProfit && <th className="text-right">Profit (margin)</th>}
              <th className="text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((estimate) => {
              const emailStatus = emailStatusById[estimate.id];
              const nextStep = estimate.closedOutAt ? null : NEXT_STEP[estimate.status];
              const stale = isStaleDraft(estimate.status, estimate.createdAt) && !estimate.closedOutAt;
              return (
                <tr key={estimate.id} className="align-top hover:bg-muted/30">
                  <td className="px-4 py-2.5">
                    <Link href={detailHref(estimate)} className="font-semibold capitalize text-foreground hover:text-primary hover:underline">
                      {estimate.title?.trim() || "No Title"}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
                      <span>
                        {estimate.estimateNumber ?? estimate.id.slice(0, 8)} · {estimate.estimateType === "roofing" ? "Roofing" : "Standard"}
                      </span>
                      {emailStatus && <EmailStatusChip status={emailStatus} />}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 capitalize">
                    {estimate.clientName && estimate.clientId ? (
                      <Link href={`/clients/${estimate.clientId}`} className="text-foreground hover:text-primary hover:underline">
                        {estimate.clientName}
                      </Link>
                    ) : (
                      <span className="normal-case text-muted-foreground">No client</span>
                    )}
                    <div className="text-[12px] text-muted-foreground">
                      {estimate.projectName ? (
                        <Link href={`/projects/${estimate.projectId}`} className="hover:text-foreground hover:underline">
                          {estimate.projectName}
                        </Link>
                      ) : (
                        <span className="normal-case">No project</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className={`font-semibold ${STATUS_TEXT[estimate.status]}`}>
                      {STATUS_LABEL[estimate.status]}
                      {stale && <span className="text-danger"> · Stale</span>}
                    </div>
                    {estimate.closedOutAt ? (
                      <div className="text-[12px] text-muted-foreground">
                        Closed {new Date(estimate.closedOutAt).toLocaleDateString()}
                        {estimate.closedOutReason ? ` · ${CLOSE_OUT_REASON_LABEL[estimate.closedOutReason] ?? ""}` : ""}
                      </div>
                    ) : (
                      nextStep && <div className="text-[12px] text-muted-foreground">{nextStep}</div>
                    )}
                    {!estimate.closedOutAt && !!estimate.jobCompletedAt && <div className="text-[12px] font-medium text-success">Job complete</div>}
                  </td>
                  <td className="hidden px-4 py-2.5 tabular-nums text-muted-foreground md:table-cell">{new Date(estimate.createdAt).toLocaleDateString()}</td>
                  <td className="hidden px-4 py-2.5 tabular-nums text-muted-foreground md:table-cell">
                    {estimate.closedOutAt
                      ? `Closed ${new Date(estimate.closedOutAt).toLocaleDateString()}`
                      : new Date(estimate.updatedAt).toLocaleDateString()}
                  </td>
                  {showProfit && (
                    <td className="px-4 py-2.5 text-right">
                      <ProfitCell p={profitById[estimate.id]} />
                    </td>
                  )}
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-foreground">{formatMoney(estimate.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Phone rows. */}
      <div className="overflow-hidden rounded-xl border border-border bg-card sm:hidden">
        {rows.map((estimate) => {
          const emailStatus = emailStatusById[estimate.id];
          const nextStep = estimate.closedOutAt ? null : NEXT_STEP[estimate.status];
          const stale = isStaleDraft(estimate.status, estimate.createdAt) && !estimate.closedOutAt;

          return (
            // Not a <Link>: project and client are links of their own, and an
            // <a> cannot nest another. A tap anywhere else opens the estimate.
            <div
              key={estimate.id}
              role="link"
              tabIndex={0}
              onClick={() => router.push(detailHref(estimate))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.target === e.currentTarget) router.push(detailHref(estimate));
              }}
              className="cursor-pointer border-b border-border px-4 py-3 last:border-b-0 hover:bg-muted/30"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="min-w-0 font-semibold capitalize text-foreground">{estimate.title?.trim() || "Untitled"}</h3>
                <div className="shrink-0 font-semibold tabular-nums text-foreground">{formatMoney(estimate.total)}</div>
              </div>

              <div className="mt-0.5 text-[12px] capitalize text-muted-foreground">
                {estimate.clientName && estimate.clientId && (
                  <>
                    <Link href={`/clients/${estimate.clientId}`} onClick={(e) => e.stopPropagation()} className="hover:text-foreground hover:underline">
                      {estimate.clientName}
                    </Link>
                    {" · "}
                  </>
                )}
                {estimate.projectName ? (
                  <Link href={`/projects/${estimate.projectId}`} onClick={(e) => e.stopPropagation()} className="hover:text-foreground hover:underline">
                    {estimate.projectName}
                  </Link>
                ) : (
                  <span className="normal-case">No project</span>
                )}
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                <div className="min-w-0">
                  <span className={`font-semibold ${STATUS_TEXT[estimate.status]}`}>{STATUS_LABEL[estimate.status]}</span>
                  {stale && <span className="font-semibold text-danger"> · Stale</span>}
                  {nextStep && <span className="ml-1.5">{nextStep}</span>}
                  {!estimate.closedOutAt && !!estimate.jobCompletedAt && <span className="ml-1.5 font-medium text-success">Job complete</span>}
                  {estimate.closedOutAt && <span className="ml-1.5">Closed {new Date(estimate.closedOutAt).toLocaleDateString()}</span>}
                </div>
                {emailStatus && <EmailStatusChip status={emailStatus} />}
              </div>

              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-[12px] text-muted-foreground">
                <span>
                  {estimate.estimateNumber ?? estimate.id.slice(0, 6)} · {estimate.estimateType === "roofing" ? "Roofing" : "Standard"}
                </span>
                <span className="tabular-nums">
                  Created {new Date(estimate.createdAt).toLocaleDateString()}
                  {new Date(estimate.updatedAt).toLocaleDateString() !== new Date(estimate.createdAt).toLocaleDateString() &&
                    ` · updated ${new Date(estimate.updatedAt).toLocaleDateString()}`}
                </span>
              </div>

              {showProfit && (
                <div className="mt-1 text-[12px] text-muted-foreground">
                  Profit <ProfitCell p={profitById[estimate.id]} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Previous / page numbers / Next — real pagination against the
          server-reported total, not a client-side slice. */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
        <span>
          Showing {from}–{to} of {total}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-muted disabled:opacity-40"
          >
            <ChevronLeft className="size-3.5" /> Prev
          </button>
          {pageNumbers.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setPage(n)}
              className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 font-semibold ${
                n === page ? "bg-primary text-primary-foreground" : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-muted disabled:opacity-40"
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
