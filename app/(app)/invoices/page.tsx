"use client";

import { Suspense, useEffect, useMemo, useRef, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Receipt, Plus, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { FilterTabs } from "@/components/ui/FilterTabs";
import { EmptyState } from "@/components/ui/EmptyState";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { usePageSize } from "@/components/ui/ListPager";
import { forgetKept, keep, readKept } from "@/lib/listCache";
import { useAuth } from "@/components/providers/AuthProvider";
import { usePermission } from "@/lib/hooks/usePermission";
import { RecordPaymentButton } from "@/components/payments/RecordPaymentButton";
import { formatMoney, isOutstandingInvoiceStatus } from "@/components/invoices/invoiceStatus";
import { isBilledInvoice } from "@/lib/services/financialEngine";
import { businessDateString } from "@/lib/businessDate";
import type {
  InvoiceListRow,
  InvoiceListSort,
  InvoiceListSummary,
  InvoiceListTab,
} from "@/lib/services/invoiceService";
import { displayDate } from "@/lib/formatDate";

type SortKey = InvoiceListSort;
type TabFilter = InvoiceListTab;

/** "Did they pay?" All open is To send plus Unpaid. A paid invoice stays under Paid. */
const TABS = [
  { key: "active", label: "All open" },
  { key: "draft", label: "To send" },
  { key: "open", label: "Unpaid" },
  { key: "paid", label: "Paid" },
] as const satisfies { key: TabFilter; label: string }[];
const MORE_TABS: { key: TabFilter; label: string }[] = [
  { key: "cancelled", label: "Cancelled" },
  { key: "void", label: "Void" },
];
const SORTS: readonly SortKey[] = ["createdAt", "dueDate", "total"];

/** The address keeps the filter, sort, search and page, so Back and a refresh return to them. */
function readView(params: URLSearchParams) {
  const page = Number(params.get("page"));
  return {
    tab: [...TABS, ...MORE_TABS].find((t) => t.key === params.get("tab"))?.key ?? "active",
    sort: SORTS.find((s) => s === params.get("sort")) ?? "createdAt",
    q: (params.get("q") ?? "").trim(),
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}
type View = ReturnType<typeof readView>;
type KeptPage = { rows: InvoiceListRow[]; total: number };

/** Whole days between a YYYY-MM-DD due date and today, never negative. */
function daysLate(dueDate: string): number {
  const [year, month, day] = dueDate.split("-").map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today - Date.UTC(year, month - 1, day)) / 86_400_000));
}

/** The one status a row shows. Replaces the old separate Status and Payment columns. */
function statusView(invoice: InvoiceListRow): { label: string; detail: string | null; tone: "danger" | "success" | "muted" | "default" } {
  const status = invoice.status;
  if (status === "cancelled") return { label: "Cancelled", detail: null, tone: "muted" };
  if (status === "void") return { label: "Void", detail: null, tone: "muted" };
  if (invoice.total <= 0) return { label: "No charge", detail: null, tone: "muted" };
  switch (status) {
    case "draft":
      return { label: "To send", detail: null, tone: "muted" };
    // Sent and viewed are both unpaid: the customer has the invoice and has not paid it.
    case "sent":
      return { label: "Unpaid", detail: null, tone: "default" };
    case "viewed":
      return { label: "Unpaid", detail: "Viewed by customer", tone: "default" };
    case "partially_paid":
      return { label: "Partially paid", detail: `${formatMoney(invoice.amountPaid)} paid`, tone: "default" };
    case "overdue":
      return {
        label: "Overdue",
        detail: invoice.dueDate ? `${daysLate(invoice.dueDate)} days late` : null,
        tone: "danger",
      };
    case "paid":
      return { label: "Paid", detail: null, tone: "success" };
    default:
      return { label: status, detail: null, tone: "default" };
  }
}

const STATUS_TEXT: Record<"danger" | "success" | "muted" | "default", string> = {
  danger: "text-danger",
  success: "text-success",
  muted: "text-muted-foreground",
  default: "text-foreground",
};

/** What is still owed on an invoice, or null when it owes nothing yet
 * (drafts) or is no longer collectible (paid, cancelled, void). */
function balanceOf(invoice: InvoiceListRow): number | null {
  if (!isBilledInvoice(invoice) || !isOutstandingInvoiceStatus(invoice.status)) return null;
  return invoice.remainingBalance;
}

function InvoicesListContent() {
  const router = useRouter();
  const { invoiceService } = useServices();
  const { profile } = useAuth();
  const canRecordPayment = usePermission("payment", "create");

  const searchParams = useSearchParams();
  const { tab, sort: sortKey, q: search, page } = useMemo(() => readView(new URLSearchParams(searchParams.toString())), [searchParams]);
  /** Native history: router.push would refetch the page from the server. */
  const go = useCallback((changes: Partial<View>) => {
    const next = { ...readView(new URLSearchParams(window.location.search)), ...changes };
    const params = new URLSearchParams();
    if (next.tab !== "active") params.set("tab", next.tab);
    if (next.sort !== "createdAt") params.set("sort", next.sort);
    if (next.q) params.set("q", next.q);
    if (next.page > 1) params.set("page", String(next.page));
    window.history.replaceState(null, "", params.size ? `/invoices?${params}` : "/invoices");
  }, []);
  const setTab = (next: TabFilter) => go({ tab: next, page: 1 });
  const [searchInput, setSearchInput] = useState(search);
  const pageSize = usePageSize();
  /** A search under All open looks through everything, paid included. */
  const listTab: TabFilter = tab === "active" && search ? "all" : tab;

  // What this view shows, as the key its last answer is kept under (lib/listCache.ts).
  const keptFor = profile ? `invoices:${profile.userId}:${profile.companyId}` : null;
  const pageKey = keptFor && [keptFor, listTab, sortKey, search, page, pageSize].join("|");
  const summaryKey = keptFor && `${keptFor}|summary`;
  const [atOpen] = useState(() => readKept<KeptPage>(pageKey));
  const [rows, setRows] = useState<InvoiceListRow[]>(atOpen?.rows ?? []);
  const [total, setTotal] = useState(atOpen?.total ?? 0);
  const [summary, setSummary] = useState<InvoiceListSummary | null>(() => readKept<InvoiceListSummary>(summaryKey) ?? null);
  const [loading, setLoading] = useState(!atOpen);
  const [error, setError] = useState<string | null>(null);

  // Typing shouldn't query per keystroke; the other controls are discrete clicks.
  useEffect(() => {
    const q = searchInput.trim();
    if (q === search) return;
    // A new search starts from everything; the filters then narrow it.
    const t = setTimeout(() => go(q && !search ? { q, tab: "active", page: 1 } : { q, page: 1 }), 300);
    return () => clearTimeout(t);
  }, [searchInput, search, go]);

  /** The newest request. A slower, older answer must not replace it. */
  const latest = useRef(0);
  const load = useCallback(async () => {
    if (!profile?.companyId || !pageKey) return;
    const request = ++latest.current;
    // Opened before: show that at once, and read it again quietly.
    const before = readKept<KeptPage>(pageKey);
    if (before) {
      setRows(before.rows);
      setTotal(before.total);
    }
    setLoading(!before);
    setError(null);
    try {
      const result = await invoiceService.listPage(
        { companyId: profile.companyId },
        { tab: listTab, search, sort: sortKey, page, pageSize, today: businessDateString() },
      );
      // A page past the end (the list shrank under us) comes back empty:
      // show the first page rather than an empty table.
      if (request !== latest.current) return;
      if (result.rows.length === 0 && page > 1) {
        go({ page: 1 });
        return;
      }
      setRows(result.rows);
      setTotal(result.total);
      keep(pageKey, result);
    } catch (err) {
      if (request === latest.current) setError(err instanceof Error ? err.message : "Failed to load invoices.");
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [go, invoiceService, profile, pageKey, listTab, search, sortKey, page, pageSize]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const loadSummary = useCallback(async () => {
    if (!profile?.companyId || !summaryKey) return;
    try {
      const next = await invoiceService.listSummary(profile.companyId, businessDateString());
      setSummary(next);
      keep(summaryKey, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoice totals.");
    }
  }, [invoiceService, profile, summaryKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSummary();
  }, [loadSummary]);

  /** Re-reads the page and the totals after a payment is recorded from a row,
   * without blanking the table the way a full load does. */
  const refreshAfterPayment = useCallback(async () => {
    if (!profile?.companyId) return;
    forgetKept("invoices");
    const today = businessDateString();
    try {
      const [result, next] = await Promise.all([
        invoiceService.listPage(
          { companyId: profile.companyId },
          { tab: listTab, search, sort: sortKey, page, pageSize, today },
        ),
        invoiceService.listSummary(profile.companyId, today),
      ]);
      setRows(result.rows);
      setTotal(result.total);
      setSummary(next);
    } catch {
      setError("Payment saved, but the list could not refresh.");
    }
  }, [invoiceService, profile, listTab, search, sortKey, page, pageSize]);

  /** Receive Payment is only offered where a balance is still owed, and only to users allowed to record payments. */
  const showReceivePayment = (invoice: InvoiceListRow) => canRecordPayment && isOutstandingInvoiceStatus(invoice.status);

  const everyCount = summary?.counts.all ?? 0;
  const moreSelected = MORE_TABS.some((m) => m.key === tab);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  // Windowed page numbers (max 5) around the current page.
  const pageNumbers = (() => {
    const span = 5;
    let start = Math.max(1, page - Math.floor(span / 2));
    const end = Math.min(totalPages, start + span - 1);
    start = Math.max(1, end - span + 1);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  })();

  return (
    <PageContainer>
      <PageHeader howItWorks={HOW_IT_WORKS.invoices}
        title="Invoices"
        description="Bill clients and track what's owed."
        actions={
          <Link
            href="/invoices/new"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="size-4" /> New Invoice
          </Link>
        }
      />

      {error && <div className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      {summary && everyCount > 0 && (
        <div className="mb-5 grid grid-cols-4 border-y border-border">
          <Figure label="Unpaid balance" amount={summary.outstanding.amount} count={summary.outstanding.count} />
          <Figure
            label="Overdue"
            amount={summary.overdue.amount}
            count={summary.overdue.count}
            tone={summary.overdue.count > 0 ? "danger" : undefined}
          />
          <Figure label="Drafts, not sent" amount={summary.drafts.amount} count={summary.drafts.count} />
          <Figure label="Paid in full" amount={summary.paidInFull.amount} count={summary.paidInFull.count} />
        </div>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2 sm:flex-none">
          <FilterTabs
            label="Filter invoices"
            tabs={TABS.map((t) => (search ? { ...t, label: t.key === "active" ? "Everything" : t.label } : { ...t, count: summary?.counts[t.key] }))}
            value={moreSelected ? null : (tab as (typeof TABS)[number]["key"])}
            onChange={setTab}
          />
          <select
            value={moreSelected ? tab : ""}
            onChange={(e) => e.target.value && setTab(e.target.value as TabFilter)}
            aria-label="Other statuses"
            className={`h-11 shrink-0 max-sm:w-[88px] rounded-lg border border-border bg-card px-2 text-[13px] sm:h-[34px] ${moreSelected ? "font-semibold text-primary" : "text-muted-foreground"}`}
          >
            <option value="">More</option>
            {MORE_TABS.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label} ({summary?.counts[m.key] ?? 0})
              </option>
            ))}
          </select>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-initial">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search invoices, clients, projects"
              className="h-[34px] w-full rounded-lg border border-border bg-card pl-8 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <select
            value={sortKey}
            onChange={(e) => go({ sort: e.target.value as SortKey, page: 1 })}
            aria-label="Sort invoices"
            className="h-[34px] shrink-0 rounded-lg border border-border bg-card px-2 text-[13px] text-foreground"
          >
            <option value="createdAt">Newest</option>
            <option value="dueDate">Due date</option>
            <option value="total">Total (high-low)</option>
          </select>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className="py-12 text-center text-[13px] text-muted-foreground">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <EmptyState
            icon={Receipt}
            title={everyCount === 0 ? "No invoices yet" : search ? "No invoices match" : "Nothing here"}
            description={
              everyCount === 0
                ? "Create an invoice from an approved estimate."
                : search
                  ? "Try another search."
                  : tab === "open" || tab === "active"
                    ? "Nothing is waiting to be paid. Paid invoices are under Paid."
                    : "Nothing here right now."
            }
          />
        </div>
      ) : (
        // While another filter or page loads, the rows already here stay, faded.
        <div aria-busy={loading} className={loading ? "opacity-60 transition-opacity" : undefined}>
          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-xl border border-border bg-card sm:block">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-primary/10 text-[11px] uppercase tracking-wide text-primary [&_th]:px-4 [&_th]:py-2 [&_th]:font-semibold">
                <tr>
                  <th>Invoice</th>
                  <th>Client · project</th>
                  <th>Status</th>
                  <th>Due</th>
                  {tab !== "open" && <th className="text-right">Total</th>}
                  <th className="text-right">{tab === "open" ? "Balance due" : "Balance"}</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((invoice) => {
                  const view = statusView(invoice);
                  const balance = balanceOf(invoice);
                  const overdue = invoice.status === "overdue";

                  return (
                    <tr key={invoice.id} className="align-top hover:bg-muted/30">
                      <td className={`px-4 py-2.5 ${overdue ? "shadow-[inset_3px_0_0_0_var(--color-danger)]" : ""}`}>
                        <Link href={`/invoices/${invoice.id}`} className="font-semibold text-foreground hover:text-primary hover:underline">
                          {invoice.invoiceNumber || invoice.id.slice(0, 8)}
                        </Link>
                        <div className="text-[12px] text-muted-foreground">{displayDate(invoice.issueDate)}</div>
                      </td>

                      <td className="px-4 py-2.5">
                        {invoice.clientId && invoice.clientName ? (
                          <Link href={`/clients/${invoice.clientId}`} className="text-foreground hover:text-primary hover:underline">
                            {invoice.clientName}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">No client</span>
                        )}
                        <div className="text-[12px] text-muted-foreground">
                          {invoice.projectId && invoice.projectName ? (
                            <Link href={`/projects/${invoice.projectId}`} className="hover:text-foreground hover:underline">
                              {invoice.projectName}
                            </Link>
                          ) : (
                            "No project"
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-2.5">
                        <div className={`font-semibold ${STATUS_TEXT[view.tone]}`}>{view.label}</div>
                        {view.detail && <div className={`text-[12px] ${view.tone === "danger" ? "text-danger" : "text-muted-foreground"}`}>{view.detail}</div>}
                      </td>

                      <td className={`px-4 py-2.5 tabular-nums ${overdue ? "text-danger" : "text-muted-foreground"}`}>{displayDate(invoice.dueDate)}</td>

                      {tab !== "open" && <td className="px-4 py-2.5 text-right tabular-nums text-foreground">{formatMoney(invoice.total)}</td>}

                      <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${overdue ? "text-danger" : "text-foreground"}`}>
                        {balance !== null && balance > 0 ? (
                          <>
                            {formatMoney(balance)}
                            {tab === "open" && <div className="text-[11px] font-normal text-muted-foreground">of {formatMoney(invoice.total)}</div>}
                          </>
                        ) : (
                          <span className="font-normal text-muted-foreground">—</span>
                        )}
                      </td>

                      <td className="px-4 py-2.5 text-right">
                        {showReceivePayment(invoice) && (
                          <RecordPaymentButton
                            variant="link"
                            invoiceId={invoice.id}
                            companyId={invoice.companyId}
                            invoiceTotal={invoice.total}
                            onRecorded={refreshAfterPayment}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card sm:hidden">
            {rows.map((invoice) => {
              const view = statusView(invoice);
              const balance = balanceOf(invoice);
              const overdue = invoice.status === "overdue";

              return (
                // Not a <Link>: the client and the payment button inside are their own interactive elements.
                <div
                  key={invoice.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => router.push(`/invoices/${invoice.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") router.push(`/invoices/${invoice.id}`);
                  }}
                  className={`cursor-pointer border-b border-border px-4 py-3 last:border-b-0 hover:bg-muted/30 ${overdue ? "shadow-[inset_3px_0_0_0_var(--color-danger)]" : ""}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-foreground">
                        {invoice.clientName ? `${invoice.clientName} · ` : ""}
                        {invoice.invoiceNumber || invoice.id.slice(0, 8)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className={`font-semibold tabular-nums ${overdue ? "text-danger" : "text-foreground"}`}>
                        {balance !== null && balance > 0 ? formatMoney(balance) : formatMoney(invoice.total)}
                      </div>
                      {balance !== null && balance > 0 && <div className="text-[11px] text-muted-foreground">of {formatMoney(invoice.total)}</div>}
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-3 text-[12px]">
                    <div className="min-w-0">
                      <span className={`font-semibold ${STATUS_TEXT[view.tone]}`}>{view.label}</span>
                      {view.detail && <span className={`ml-1.5 ${view.tone === "danger" ? "text-danger" : "text-muted-foreground"}`}>{view.detail}</span>}
                      {invoice.dueDate && view.tone !== "muted" && (
                        <span className="ml-1.5 text-muted-foreground">· due {displayDate(invoice.dueDate)}</span>
                      )}
                    </div>
                    {showReceivePayment(invoice) && (
                      <RecordPaymentButton
                        variant="link"
                        invoiceId={invoice.id}
                        companyId={invoice.companyId}
                        invoiceTotal={invoice.total}
                        onRecorded={refreshAfterPayment}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Previous / page numbers / Next, against the database's total. */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
            <span>
              Showing {from}–{to} of {total}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => go({ page: Math.max(1, page - 1) })}
                disabled={page <= 1}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-muted disabled:opacity-40"
              >
                <ChevronLeft className="size-3.5" /> Prev
              </button>
              {pageNumbers.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => go({ page: n })}
                  className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 font-semibold ${
                    n === page ? "bg-primary text-primary-foreground" : "border border-border bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                onClick={() => go({ page: Math.min(totalPages, page + 1) })}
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
  );
}

function Figure({ label, amount, count, tone }: { label: string; amount: number; count: number; tone?: "danger" }) {
  return (
    <div className="min-w-0 border-l border-border px-1.5 py-3 first:border-l-0 first:pl-0 sm:px-5 sm:py-4 sm:first:pl-0">
      <div className={`text-[11px] leading-tight sm:text-[12px] ${tone === "danger" ? "text-danger" : "text-muted-foreground"}`}>{label}</div>
      <div className={`mt-0.5 whitespace-nowrap text-[13px] font-bold tabular-nums sm:text-2xl ${tone === "danger" ? "text-danger" : "text-foreground"}`}>{formatMoney(amount)}</div>
      <div className="text-[11px] text-muted-foreground sm:text-[12px]">
        {count} {count === 1 ? "invoice" : "invoices"}
      </div>
    </div>
  );
}

export default function InvoicesPage() {
  return (
    // useSearchParams needs a Suspense boundary so the page can still prerender.
    <Suspense fallback={null}>
      <RequirePermission resource="invoice" action="view">
        <InvoicesListContent />
      </RequirePermission>
    </Suspense>
  );
}
