"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Receipt, Plus, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { EmptyState } from "@/components/ui/EmptyState";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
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

/** "open" (shown as Unpaid) groups the statuses that still need collecting:
 * sent, viewed, partly paid and overdue. Paid invoices are closed out by the
 * nightly job, so they live behind More with cancelled and void. */
const TABS: { key: TabFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "open", label: "Unpaid" },
  { key: "draft", label: "Drafts" },
];
const MORE_TABS: { key: TabFilter; label: string }[] = [
  { key: "closed_out", label: "Closed out" },
  { key: "paid", label: "Paid" },
  { key: "cancelled", label: "Cancelled" },
  { key: "void", label: "Void" },
];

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
      return { label: "Draft", detail: "Not sent", tone: "muted" };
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

/** Desktop 20 rows, mobile 15 — same rule as the estimates list. */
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

  const [rows, setRows] = useState<InvoiceListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<InvoiceListSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabFilter>("open");
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState(""); // debounced
  const [page, setPage] = useState(1);
  const pageSize = usePageSize();

  // Typing shouldn't query per keystroke; the other controls are discrete clicks.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // A filter, sort or page-size change goes back to page 1.
  const filtersKey = `${tab}|${sortKey}|${search}|${pageSize}`;
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    if (page !== 1) setPage(1);
  }

  const load = useCallback(async () => {
    if (!profile?.companyId) return;
    setLoading(true);
    setError(null);
    try {
      const result = await invoiceService.listPage(
        { companyId: profile.companyId },
        { tab, search, sort: sortKey, page, pageSize, today: businessDateString() },
      );
      // A page past the end (the list shrank under us) comes back empty:
      // show the first page rather than an empty table.
      if (result.rows.length === 0 && page > 1) {
        setPage(1);
        return;
      }
      setRows(result.rows);
      setTotal(result.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoices.");
    } finally {
      setLoading(false);
    }
  }, [invoiceService, profile, tab, search, sortKey, page, pageSize]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const loadSummary = useCallback(async () => {
    if (!profile?.companyId) return;
    try {
      setSummary(await invoiceService.listSummary(profile.companyId, businessDateString()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load invoice totals.");
    }
  }, [invoiceService, profile]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSummary();
  }, [loadSummary]);

  /** Re-reads the page and the totals after a payment is recorded from a row,
   * without blanking the table the way a full load does. */
  const refreshAfterPayment = useCallback(async () => {
    if (!profile?.companyId) return;
    const today = businessDateString();
    try {
      const [result, next] = await Promise.all([
        invoiceService.listPage(
          { companyId: profile.companyId },
          { tab, search, sort: sortKey, page, pageSize, today },
        ),
        invoiceService.listSummary(profile.companyId, today),
      ]);
      setRows(result.rows);
      setTotal(result.total);
      setSummary(next);
    } catch {
      setError("Payment saved, but the list could not refresh.");
    }
  }, [invoiceService, profile, tab, search, sortKey, page, pageSize]);

  /** Receive Payment is only offered where a balance is still owed, and only to users allowed to record payments. */
  const showReceivePayment = (invoice: InvoiceListRow) => canRecordPayment && isOutstandingInvoiceStatus(invoice.status);

  const counts = summary?.counts ?? { all: 0, open: 0, draft: 0, paid: 0, cancelled: 0, void: 0, closed_out: 0 };
  /** Every invoice the company has, closed out or not. */
  const everyCount = counts.all + counts.closed_out;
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
          <div className="flex min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-card text-[13px] [scrollbar-width:none] sm:flex-none">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`flex-1 whitespace-nowrap px-2 py-1.5 first:rounded-l-lg last:rounded-r-lg sm:flex-none sm:px-3 ${
                  tab === t.key ? "bg-primary font-semibold text-primary-foreground" : "text-foreground hover:bg-muted"
                }`}
              >
                {t.label} <span className={tab === t.key ? "opacity-80" : "text-muted-foreground"}>{counts[t.key]}</span>
              </button>
            ))}
          </div>
          <select
            value={moreSelected ? tab : ""}
            onChange={(e) => e.target.value && setTab(e.target.value as TabFilter)}
            aria-label="Other statuses"
            className={`h-[34px] shrink-0 rounded-lg border border-border bg-card px-2 text-[13px] ${moreSelected ? "font-semibold text-primary" : "text-muted-foreground"}`}
          >
            <option value="">More</option>
            {MORE_TABS.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label} ({counts[m.key]})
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
            onChange={(e) => setSortKey(e.target.value as SortKey)}
            aria-label="Sort invoices"
            className="h-[34px] shrink-0 rounded-lg border border-border bg-card px-2 text-[13px] text-foreground"
          >
            <option value="createdAt">Newest</option>
            <option value="dueDate">Due date</option>
            <option value="total">Total (high-low)</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-[13px] text-muted-foreground">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
          <EmptyState
            icon={Receipt}
            title={everyCount === 0 ? "No invoices yet" : "No invoices match your filters"}
            description={
              everyCount === 0
                ? "Create an invoice from an approved estimate."
                : tab === "open"
                  ? `Nothing is unpaid right now. ${counts.all} invoice${counts.all === 1 ? "" : "s"} in total; choose All to see them.`
                  : "Try another filter, or choose All to see every invoice."
            }
          />
        </div>
      ) : (
        <>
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
    <RequirePermission resource="invoice" action="view">
      <InvoicesListContent />
    </RequirePermission>
  );
}
