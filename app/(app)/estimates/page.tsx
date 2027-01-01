"use client";

/**
 * Estimates list — one list for standard and roofing estimates (type is a
 * filter, from ?type=roofing or the select). It answers "did they say yes?":
 * All open, To send, Waiting, Approved, Done. EstimateService.listPage says
 * what each holds; the database does the filtering, search, sort and paging.
 * Field reports (?tab=field) is a separate view of the same page.
 *
 * The URL holds the whole view (lib/estimateListUrl.ts). A click on a row
 * opens the quick-review drawer over the list; the full page is one click
 * further, or a Ctrl/Cmd-click on the row's title.
 */
import { buttonClass } from "@/components/ui/Button";
import { formatMoney } from "@/lib/format";
import { Suspense, useEffect, useMemo, useRef, useState, useCallback, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileText, Plus, Search, Trash2, ChevronLeft, ChevronRight } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { FilterTabs } from "@/components/ui/FilterTabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { supabase } from "@/lib/supabase/client";
import { inactiveText, needsInvoice, statusNote, statusWord, typeAndAreas } from "@/components/estimates/estimateStatus";
import { EstimateDrawer } from "@/components/estimates/EstimateDrawer";
import { usePageSize } from "@/components/ui/ListPager";
import { forgetKept, keep, readKept } from "@/lib/listCache";
import { DRAWER_SPACE } from "@/components/ui/Drawer";
import {
  estimateHref,
  listHref,
  readListView,
  rememberLeftList,
  takeScrollFor,
  writeListView,
  type EstimateListView,
  type EstimateSort,
  type EstimateTab,
  type EstimateTypeFilter,
} from "@/lib/estimateListUrl";
import { getEmailStatusesForEstimates, type EstimateEmailStatus } from "@/lib/email/emailTracking";
import { FieldReportsList } from "@/components/estimates/FieldReportsList";
import { EmailStatusChip, EmailStatusLegend } from "@/components/estimates/EmailStatusIndicator";
import { displayDate } from "@/lib/formatDate";

type Row = Awaited<ReturnType<ReturnType<typeof useServices>["estimateService"]["listPage"]>>["rows"][number];

const TABS = [
  { key: "open", label: "All open" },
  { key: "draft", label: "To send" },
  { key: "sent", label: "Waiting" },
  { key: "signed", label: "Approved" },
  { key: "done", label: "Done" },
] as const satisfies { key: EstimateTab; label: string }[];

/** One page of the list, as kept for the next visit (lib/listCache.ts). */
interface KeptPage {
  rows: Row[];
  total: number;
  areas?: Map<string, string[]>;
  emails?: Record<string, EstimateEmailStatus>;
}
type Counts = Awaited<ReturnType<ReturnType<typeof useServices>["estimateService"]["listCounts"]>>;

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

/** A finished job that needs nothing more here. One that needs an invoice says that instead. */
const jobDoneTag = (e: Row) => !!e.jobCompletedAt && !e.closedOutAt && !needsInvoice(e);

/** Status word, then what it waits on. Shared by the table and the phone rows. */
function StatusWord({ estimate, emailStatus }: { estimate: Row; emailStatus: EstimateEmailStatus | undefined }) {
  const status = statusWord(estimate);
  return (
    <span className="whitespace-nowrap">
      <span className={`font-semibold ${status.text}`}>{status.label}</span>
      {emailStatus && <EmailStatusChip status={emailStatus} tone="plain" className="ml-2 text-[11px]" />}
    </span>
  );
}

function EstimatesListContent() {
  const { estimateService, financialEngine, roofingAreaService } = useServices();
  const { profile } = useAuth();

  const searchParams = useSearchParams();
  const view = useMemo(() => readListView(new URLSearchParams(searchParams.toString())), [searchParams]);
  const { tab: lifecycle, type: typeFilter, sort: sortKey, q: search, page, open: openId } = view;

  /** Native history: router.push would refetch the page from the server for a UI-only change. */
  const go = useCallback((changes: Partial<EstimateListView>, how: "push" | "replace" = "replace") => {
    const next = { ...readListView(new URLSearchParams(window.location.search)), ...changes };
    const url = listHref(writeListView(next));
    if (how === "push") window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }, []);
  /** A new filter starts at page 1 and closes the drawer: its estimate may not be in the new list. */
  const setFilter = useCallback((changes: Partial<EstimateListView>) => go({ page: 1, open: null, ...changes }), [go]);

  const [searchInput, setSearchInput] = useState(search);
  // The box is typed into faster than the URL follows. When the URL's search
  // changes to something the box did not send (Back, a menu link), show it.
  const [sentSearch, setSentSearch] = useState(search);
  const [prevSearch, setPrevSearch] = useState(search);
  if (prevSearch !== search) {
    setPrevSearch(search);
    if (search !== sentSearch) {
      setSentSearch(search);
      setSearchInput(search);
    }
  }
  const pageSize = usePageSize();

  // What this view shows, as the key its last answer is kept under.
  const keptFor = profile ? `estimates:${profile.userId}:${profile.companyId}` : null;
  const pageKey = keptFor && [keptFor, lifecycle, typeFilter, sortKey, search, page, pageSize].join("|");
  const countsKey = keptFor && `${keptFor}|counts|${typeFilter}`;
  const [atOpen] = useState(() => readKept<KeptPage>(pageKey));

  const [rows, setRows] = useState<Row[]>(atOpen?.rows ?? []);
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
  const [total, setTotal] = useState(atOpen?.total ?? 0);
  const [emailStatusById, setEmailStatusById] = useState<Record<string, EstimateEmailStatus>>(atOpen?.emails ?? {});
  /** Names of the roof areas on this page's roofing estimates. */
  const [areasById, setAreasById] = useState<Map<string, string[]>>(atOpen?.areas ?? new Map());
  const [loading, setLoading] = useState(!atOpen);
  const [error, setError] = useState<string | null>(null);

  // Debounce the search box — every other filter/sort/page control
  // fires its own query immediately (they're discrete clicks), but
  // typing shouldn't issue a query per keystroke.
  useEffect(() => {
    const q = searchInput.trim();
    if (q === search) return;
    const t = setTimeout(() => {
      setSentSearch(q);
      // A new search looks through everything; the filters then narrow it.
      setFilter(q && !search && lifecycle !== "field" ? { q, tab: "open" } : { q });
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, search, lifecycle, setFilter]);

  /** Set when stepping past the end of a page: which row to open once the next page is in. */
  const stepInto = useRef<"first" | "last" | null>(null);
  /** The newest request. A slower, older answer must not replace it. */
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!profile?.companyId || !pageKey || lifecycle === "field") return;
    const request = ++latest.current;
    // Opened before: show that at once, and read it again quietly.
    const before = readKept<KeptPage>(pageKey);
    if (before) {
      setRows(before.rows);
      setTotal(before.total);
      setAreasById(before.areas ?? new Map());
      setEmailStatusById(before.emails ?? {});
    }
    setLoading(!before);
    setError(null);
    try {
      const result = await estimateService.listPage({
        companyId: profile.companyId,
        lifecycle: lifecycle === "open" && search ? "all" : lifecycle,
        estimateType: typeFilter,
        search: search || undefined,
        sortKey,
        sortDir: "desc",
        page,
        pageSize,
      });
      if (request !== latest.current) return;
      setRows(result.rows);
      setTotal(result.total);
      // The names and email marks from last time stand until the new ones are in.
      let now: KeptPage = { ...before, rows: result.rows, total: result.total };
      const add = (more: Partial<KeptPage>) => {
        now = { ...now, ...more };
        keep(pageKey, now);
      };
      add({});
      const edge = stepInto.current;
      stepInto.current = null;
      const target = edge === "last" ? result.rows.at(-1) : result.rows[0];
      if (edge && target) go({ open: target.id });
      // Scoped to just this page's estimate ids — not the company's
      // whole email history (see getEmailStatusesForEstimates's doc
      // comment).
      getEmailStatusesForEstimates(supabase, result.rows.map((r) => r.id)).then((emails) => {
        if (request !== latest.current) return;
        setEmailStatusById(emails);
        add({ emails });
      });
      const roofing = result.rows.filter((r) => r.estimateType === "roofing").map((r) => r.id);
      if (roofing.length > 0) {
        roofingAreaService
          .listNamesForEstimates(roofing)
          .then((areas) => {
            if (request !== latest.current) return;
            setAreasById(areas);
            add({ areas });
          })
          .catch(() => {}); // the row then says only "Roofing"
      }
    } catch (err) {
      if (request !== latest.current) return;
      stepInto.current = null;
      const message = err instanceof Error ? err.message : "Failed to load estimates.";
      // A saved link can point past the last page of a list that has shrunk.
      if (page > 1 && /range not satisfiable/i.test(message)) go({ page: 1 });
      else setError(message);
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [go, estimateService, roofingAreaService, profile, pageKey, lifecycle, typeFilter, sortKey, search, page, pageSize]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const [counts, setCounts] = useState<Counts | null>(() => readKept<Counts>(countsKey) ?? null);
  const loadCounts = useCallback(async () => {
    if (!profile?.companyId || !countsKey) return;
    // Without counts the filters still work, so a failure only hides them.
    const next = await estimateService.listCounts(profile.companyId, typeFilter).catch(() => null);
    setCounts(next);
    if (next) keep(countsKey, next);
  }, [estimateService, profile, typeFilter, countsKey]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCounts();
  }, [loadCounts]);

  /** Re-reads one row after the drawer invoiced or emailed it, without reloading the list. */
  async function refreshRow(id: string, now: Partial<Row>) {
    forgetKept("estimates");
    loadCounts();
    const [e] = await estimateService.listByIds([id]).catch(() => []);
    if (e) setRows((prev) => prev.map((r) => (r.id === id ? { ...r, status: e.status, total: e.total, ...now } : r)));
  }

  // Leaving for an estimate's full page: note where the list was, for the way back.
  const listQuery = writeListView({ ...view, open: null });
  function onLinkClick(e: ReactMouseEvent) {
    const path = (e.target as Element).closest("a")?.pathname ?? "";
    const id = /^\/estimates(?:-roof)?\/([0-9a-f-]{36})/i.exec(path)?.[1];
    if (id) rememberLeftList({ estimateId: id, query: listQuery, scrollY: window.scrollY });
  }
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || rows.length === 0) return;
    restored.current = true;
    const y = takeScrollFor(listQuery);
    if (y) window.scrollTo(0, y);
  }, [rows, listQuery]);

  // The drawer.
  const openIndex = openId ? rows.findIndex((r) => r.id === openId) : -1;
  const pushedOver = useRef<string | null>(null);
  function openDrawer(id: string) {
    if (openId) return go({ open: id });
    pushedOver.current = listQuery;
    go({ open: id }, "push");
  }
  /** Opens the drawer on a plain click; Ctrl/Cmd/Shift-click keeps the link's own behaviour. */
  function onTitleClick(e: ReactMouseEvent, id: string) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openDrawer(id);
  }
  /** The rest of the row. Links inside it do their own thing. */
  function onRowClick(e: ReactMouseEvent, id: string) {
    if (!(e.target as Element).closest("a, button")) openDrawer(id);
  }
  function closeDrawer() {
    stepInto.current = null;
    // Undo the entry that opening added, unless the list has moved on since.
    if (pushedOver.current === listQuery) window.history.back();
    else go({ open: null });
    pushedOver.current = null;
  }
  function step(by: 1 | -1) {
    const next = rows[openIndex + by];
    if (next) return go({ open: next.id });
    stepInto.current = by === 1 ? "first" : "last";
    go({ page: page + by });
  }
  const canPrev = !loading && openIndex >= 0 && (openIndex > 0 || page > 1);
  const canNext = !loading && openIndex >= 0 && (page - 1) * pageSize + openIndex + 1 < total;

  // Keep the open row in view while stepping, and put focus on it after closing.
  const lastOpen = useRef<string | null>(null);
  useEffect(() => {
    if (openId) {
      lastOpen.current = openId;
      document.querySelector(`[data-estimate="${CSS.escape(openId)}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (lastOpen.current) {
      const links = document.querySelectorAll<HTMLElement>(`[data-estimate="${CSS.escape(lastOpen.current)}"] a`);
      [...links].find((a) => a.getClientRects().length > 0)?.focus({ preventScroll: true });
      lastOpen.current = null;
    }
  }, [openId, rows]);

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
<div className={openId ? DRAWER_SPACE : undefined} onClickCapture={onLinkClick}>
<PageContainer>
  <PageHeader
    title="Estimates"
    description="Every proposal, across every project."
    actions={
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          aria-pressed={lifecycle === "field"}
          onClick={() => setFilter({ tab: lifecycle === "field" ? "open" : "field", q: "" })}
          className={buttonClass("secondary")}
        >
          {lifecycle === "field" ? "Back to list" : "Field reports"}
        </button>
        <Link href="/estimates/trash" aria-label="Deleted estimates" className={buttonClass("secondary")}>
          <Trash2 className="size-3.5" /> <span className="hidden xs:inline">Deleted</span>
        </Link>
        <Link href={typeFilter === "roofing" ? "/estimates-roof/new" : "/estimates/new"} className={buttonClass("primary")}>
          <Plus className="size-4" /> New Estimate
        </Link>
      </div>
    }
  />

  {error && <div className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-xs sm:text-sm text-danger">{error}</div>}

  {lifecycle !== "field" && (
    <div className="mb-3 flex">
      <FilterTabs
        label="Filter estimates"
        tabs={TABS.map((t) => (search ? { ...t, label: t.key === "open" ? "Everything" : t.label } : { ...t, count: counts?.[t.key] }))}
        value={lifecycle === "inactive" ? "done" : lifecycle}
        onChange={(tab) => setFilter({ tab })}
      />
    </div>
  )}
  {lifecycle === "inactive" && (
    <p className="mb-3 text-[13px] text-muted-foreground">
      Only the ones with no answer, or closed by hand.{" "}
      <button type="button" onClick={() => setFilter({ tab: "done" })} className="font-semibold text-primary hover:underline max-sm:min-h-11">
        Show all done
      </button>
    </p>
  )}

  <div className="mb-3 flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:gap-2">
    {/* Search – takes flexible width, shrinks to fit */}
    <div className="relative flex-1 min-w-0 max-sm:basis-full">
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Search client, job, # or title"
        aria-label="Search estimates"
        className="h-[34px] w-full rounded-lg border border-border bg-card pl-7 pr-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary/30"
      />
    </div>

    {lifecycle !== "field" && (<>
    {/* Type filter – flex-1 to share space */}
    <select
      value={typeFilter}
      aria-label="Estimate type"
      onChange={(e) => setFilter({ type: e.target.value as EstimateTypeFilter })}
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
      onChange={(e) => setFilter({ sort: e.target.value as EstimateSort })}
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
  ) : loading && rows.length === 0 ? (
    <div className="py-12 text-center text-[13px] text-muted-foreground">Loading…</div>
  ) : rows.length === 0 ? (
    <EmptyState
      icon={FileText}
      title={total === 0 && !search && lifecycle === "open" && !counts?.done ? "No estimates yet" : "No estimates match this view"}
      description={total === 0 && !search && lifecycle === "open" && !counts?.done ? "Create your first estimate from a project." : search ? "Try another search." : "Nothing is waiting here."}
    />
  ) : (
    // While another filter or page loads, the rows already here stay, faded.
    <div aria-busy={loading} className={loading ? "opacity-60 transition-opacity" : undefined}>
      {/* Key to the email status colors, only when something on this page has one. */}
      {Object.keys(emailStatusById).length > 0 && <EmailStatusLegend className="mb-2" />}
      {/* Table: the invoice list's look, so the two lists read the same. Its
          columns follow the space it has, not the screen: beside the open
          drawer the client moves under the title and the rest give way. */}
      <div className="@container hidden sm:block">
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <table className="w-full table-fixed text-left text-[13px]">
          <thead className="bg-primary/10 text-[11px] uppercase tracking-wide text-primary [&_th]:px-3 [&_th]:py-1.5 [&_th]:font-semibold">
            <tr>
              <th>Estimate</th>
              <th className="hidden @4xl:table-cell">Client · job</th>
              <th className="w-[176px]">Status</th>
              <th className="hidden w-[24%] @2xl:table-cell">Type · areas</th>
              <th className="hidden w-[108px] @4xl:table-cell">Updated</th>
              {showProfit && <th className="hidden w-[150px] text-right @2xl:table-cell">Profit (margin)</th>}
              <th className="w-[112px] text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border [&_td]:px-3 [&_td]:py-1.5">
            {rows.map((estimate) => {
              const waiting = statusNote(estimate);
              const areas = typeAndAreas(estimate.estimateType, areasById.get(estimate.id));
              const updated = displayDate(estimate.updatedAt);
              const isOpen = estimate.id === openId;
              return (
                <tr
                  key={estimate.id}
                  data-estimate={estimate.id}
                  aria-current={isOpen || undefined}
                  onClick={(e) => onRowClick(e, estimate.id)}
                  className={`cursor-pointer scroll-mt-16 align-top ${isOpen ? "bg-primary/[0.07]" : "hover:bg-muted/50"}`}
                >
                  <td>
                    <Link
                      href={estimateHref(estimate)}
                      prefetch={false}
                      onClick={(e) => onTitleClick(e, estimate.id)}
                      title={estimate.title ?? undefined}
                      className="block truncate font-semibold capitalize text-foreground hover:text-primary hover:underline"
                    >
                      {estimate.title?.trim() || "No Title"}
                    </Link>
                    <div className="truncate text-[12px] text-muted-foreground">
                      <span className="hidden @4xl:inline">{estimate.estimateNumber ?? estimate.id.slice(0, 8)}</span>
                      <span className="capitalize @4xl:hidden">
                        {[estimate.clientName ?? "No client", estimate.projectName].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                  </td>
                  <td className="hidden capitalize @4xl:table-cell">
                    {estimate.clientName && estimate.clientId ? (
                      <Link href={`/clients/${estimate.clientId}`} className="block truncate text-foreground hover:text-primary hover:underline">
                        {estimate.clientName}
                      </Link>
                    ) : (
                      <span className="normal-case text-muted-foreground">No client</span>
                    )}
                    <div className="truncate text-[12px] text-muted-foreground">
                      {estimate.projectName ? (
                        <Link href={`/projects/${estimate.projectId}`} className="hover:text-foreground hover:underline">
                          {estimate.projectName}
                        </Link>
                      ) : (
                        <span className="normal-case">No project</span>
                      )}
                    </div>
                  </td>
                  <td>
                    <StatusWord estimate={estimate} emailStatus={emailStatusById[estimate.id]} />
                    <div className="text-[12px] text-muted-foreground">
                      <span className={needsInvoice(estimate) ? "font-semibold text-warning" : undefined}>{waiting}</span>
                      {jobDoneTag(estimate) && <span className="font-medium text-success">{waiting && " · "}Job complete</span>}
                    </div>
                  </td>
                  <td className="hidden text-muted-foreground @2xl:table-cell"><div className="truncate" title={areas}>{areas}</div></td>
                  <td className="hidden whitespace-nowrap tabular-nums text-muted-foreground @4xl:table-cell">{updated}</td>
                  {showProfit && (
                    <td className="hidden whitespace-nowrap text-right @2xl:table-cell">
                      <ProfitCell p={profitById[estimate.id]} />
                    </td>
                  )}
                  <td className="text-right font-semibold tabular-nums text-foreground">
                    {formatMoney(estimate.total)}
                    <div className="whitespace-nowrap text-[12px] font-normal text-muted-foreground @4xl:hidden">{updated}</div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>

      {/* Phone rows. */}
      <div className="overflow-hidden rounded-xl border border-border bg-card sm:hidden">
        {rows.map((estimate) => (
          <div
            key={estimate.id}
            data-estimate={estimate.id}
            onClick={(e) => onRowClick(e, estimate.id)}
            className="cursor-pointer border-b border-border px-3 py-2.5 last:border-b-0 active:bg-muted/50"
          >
            <div className="flex items-baseline justify-between gap-3">
              <Link
                href={estimateHref(estimate)}
                prefetch={false}
                onClick={(e) => onTitleClick(e, estimate.id)}
                className="min-w-0 truncate font-semibold capitalize text-foreground"
              >
                {estimate.title?.trim() || "No Title"}
              </Link>
              <span className="shrink-0 font-semibold tabular-nums text-foreground">{formatMoney(estimate.total)}</span>
            </div>
            <div className="truncate text-[12px] capitalize text-muted-foreground">
              {[estimate.clientName ?? "No client", estimate.projectName].filter(Boolean).join(" · ")}
            </div>
            <div className="flex items-baseline gap-2 text-[12px] text-muted-foreground">
              <StatusWord estimate={estimate} emailStatus={emailStatusById[estimate.id]} />
              <span className="min-w-0 flex-1 truncate">
                {needsInvoice(estimate) && <span className="font-semibold text-warning">Job done, needs invoice · </span>}
                {jobDoneTag(estimate) && <span className="font-medium text-success">Job complete · </span>}
                {typeAndAreas(estimate.estimateType, areasById.get(estimate.id))}
              </span>
              <span className="shrink-0 tabular-nums">
                {inactiveText(estimate)?.split(" · ")[0] ?? displayDate(estimate.updatedAt)}
              </span>
            </div>
            {showProfit && (
              <div className="text-[12px] text-muted-foreground">
                Profit <ProfitCell p={profitById[estimate.id]} />
              </div>
            )}
          </div>
        ))}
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
            onClick={() => go({ page: Math.max(1, page - 1), open: null })}
            disabled={page <= 1}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-muted disabled:opacity-40"
          >
            <ChevronLeft className="size-3.5" /> Prev
          </button>
          {pageNumbers.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => go({ page: n, open: null })}
              className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 font-semibold ${
                n === page ? "bg-primary text-primary-foreground" : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {n}
            </button>
          ))}
          <button
            type="button"
            onClick={() => go({ page: Math.min(totalPages, page + 1), open: null })}
            disabled={page >= totalPages}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-muted disabled:opacity-40"
          >
            Next <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  )}
</PageContainer>
{openId && (
  <EstimateDrawer
    estimateId={openId}
    row={rows[openIndex] ?? null}
    position={openIndex >= 0 ? `${from + openIndex} of ${total}` : null}
    onPrev={canPrev ? () => step(-1) : null}
    onNext={canNext ? () => step(1) : null}
    onInvoiced={(id) => refreshRow(id, { invoiced: true })}
    onChanged={async (id) => {
      const facts = (await estimateService.factsFor([id]).catch(() => null))?.get(id);
      await refreshRow(id, { ...facts, closedOutAt: null, closedOutReason: null });
    }}
    onEmailed={(id) => {
      refreshRow(id, { emailed: true, closedOutAt: null, closedOutReason: null });
      getEmailStatusesForEstimates(supabase, [id]).then((got) => setEmailStatusById((prev) => ({ ...prev, ...got }))).catch(() => {});
    }}
    onClose={closeDrawer}
  />
)}
</div>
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
