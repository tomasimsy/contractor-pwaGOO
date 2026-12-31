"use client";

/**
 * Company-wide expense register.
 *
 * Summary figures come from the SAME calculateExpenseTotals the project
 * panel and FinancialEngine use — the filtered set changes, the formula
 * does not. Recording happens on a project (an expense with no project
 * isn't a project cost), so this page is a register and a drill-down,
 * not a second create surface.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ReceiptText, Search, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListPager, useDebouncedValue } from "@/components/ui/ListPager";
import { useLatestRequest } from "@/lib/hooks/useLatestRequest";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { usePermission } from "@/lib/hooks/usePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { formatPaymentMethod } from "@/components/payments/paymentMethods";
import type { ExpenseTotalsBreakdown } from "@/lib/services/financialCalculations";
import { EXPENSE_TYPES, EXPENSE_TYPE_LABEL, PAID_BY_LABEL, type Expense, type ExpenseType } from "@/lib/services";
import type { Estimate } from "@/lib/services/estimateService";
import type { UUID } from "@/lib/services/types";
import type { ExpenseReceipt } from "@/lib/services/expenseReceiptService";
import { displayDate } from "@/lib/formatDate";
import { receiptLink as storedReceiptLink } from "@/lib/receiptLink";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const PAGE_SIZE = 30;
type SortKey = "newest" | "oldest";

function ExpensesContent() {
  const { expenseService, estimateService, expenseReceiptService } = useServices();
  const { profile } = useAuth();
  const canDelete = usePermission("expense", "delete");

  // One page of the register, as the database filtered and counted it.
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [total, setTotal] = useState(0);
  // Summary figures for every expense matching the search and type.
  const [totals, setTotals] = useState<ExpenseTotalsBreakdown | null>(null);
  const [estimatesById, setEstimatesById] = useState<Record<string, Estimate>>({});
  /** expenseId -> its receipts — same bulk read ProjectExpensesPanel
   * uses, so "does this have a photo" shows up here too. */
  const [receiptsByExpense, setReceiptsByExpense] = useState<Record<string, ExpenseReceipt[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const begin = useLatestRequest();
  const [searchInput, setSearchInput] = useState("");
  const query = useDebouncedValue(searchInput.trim());
  const [typeFilter, setTypeFilter] = useState<ExpenseType | "all">("all");
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [page, setPage] = useState(1);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // A search, type or sort change goes back to page 1.
  const filtersKey = `${query}|${typeFilter}|${sortKey}`;
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    if (page !== 1) setPage(1);
  }

  const companyId = profile?.companyId ?? null;
  const load = useCallback(async () => {
    if (!companyId) return;
    const isCurrent = begin();
    setLoading(true);
    setError(null);
    try {
      const result = await expenseService.listPage(companyId, {
        search: query,
        type: typeFilter,
        sort: sortKey,
        page,
        pageSize: PAGE_SIZE,
      });
      // A page past the end (the register shrank under us) comes back
      // empty: show the first page rather than an empty list.
      if (!isCurrent()) return;
      if (result.rows.length === 0 && page > 1) {
        setPage(1);
        return;
      }
      setExpenses(result.rows);
      setTotal(result.total);

      const estimateIds = [...new Set(result.rows.map((e) => e.estimateId))].filter((id): id is UUID => !!id);
      const [summary, estimates] = await Promise.all([
        expenseService.totalsFor(companyId, { search: query, type: typeFilter }),
        estimateService.listByIds(estimateIds),
      ]);
      if (!isCurrent()) return;
      setTotals(summary);
      setEstimatesById(Object.fromEntries(estimates.map((e) => [e.id, e])));
      // Best-effort — a failed lookup just means no photo indicator
      // shows, never blocks the register from loading.
      expenseReceiptService
        .listForExpenses(result.rows.map((e) => e.id))
        .then((receipts) => {
          if (isCurrent()) setReceiptsByExpense(receipts);
        })
        .catch(() => {
          if (isCurrent()) setReceiptsByExpense({});
        });
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : "Failed to load expenses.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [expenseService, estimateService, expenseReceiptService, companyId, query, typeFilter, sortKey, page, begin]);

  const { ask, dialog } = useConfirmDialog();

  async function handleDelete(expense: Expense) {
    const reason = await ask({ title: "Delete this expense?", confirmLabel: "Delete", destructive: true, reasonLabel: "Why are you deleting this expense?" });
    if (!reason) return;
    setDeletingId(expense.id);
    setError(null);
    try {
      await expenseService.softDelete(expense.id, reason);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete expense.");
    } finally {
      setDeletingId(null);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  /** Type (when the description is the title), vendor and method. */
  const detailLine = (e: Expense) =>
    [e.description ? EXPENSE_TYPE_LABEL[e.expenseType] : null, e.vendor, e.paymentMethod ? formatPaymentMethod(e.paymentMethod) : null]
      .filter(Boolean)
      .join(" · ");

  const jobLink = (e: Expense) => {
    const estimate = e.estimateId ? estimatesById[e.estimateId] : undefined;
    const label = estimate ? [estimate.estimateNumber, estimate.title].filter(Boolean).join(" · ") || "Estimate" : null;
    if (!e.projectId) return <span className="text-xs text-muted-foreground">{label ?? "—"}</span>;
    return (
      <Link href={`/projects/${e.projectId}`} className="tap-area text-xs font-medium text-primary hover:underline">
        {label ?? "Project"}
      </Link>
    );
  };

  const receiptLink = (e: Expense) => {
    const receipt = receiptsByExpense[e.id]?.[0];
    if (!receipt) return <span className="text-xs text-muted-foreground">No receipt</span>;
    return (
      <a href={storedReceiptLink(receipt.receiptFileUrl)} target="_blank" rel="noreferrer" className="tap-area text-xs font-medium text-primary hover:underline">
        View receipt
      </a>
    );
  };

  const statusLine = (e: Expense) => (
    <>
      {e.reimbursable && e.reimbursementStatus === "pending" && (
        <div className="text-xs text-warning">Owed to {PAID_BY_LABEL[e.paidByType].toLowerCase()}</div>
      )}
      {!e.isPaid && <div className="text-xs text-danger">Unpaid</div>}
    </>
  );

  const deleteButton = (e: Expense) => (
    <button
      type="button"
      disabled={deletingId === e.id}
      onClick={() => handleDelete(e)}
      aria-label={`Delete ${money(e.amount)} expense`}
      className="tap-area rounded-md p-1 text-muted-foreground hover:bg-danger/10 hover:text-danger disabled:opacity-50"
    >
      <Trash2 className="size-3.5" />
    </button>
  );

  return (
    <PageContainer>
      <PageHeader title="All expenses" description="Every project cost across the company." />

      {error && <div className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      <dl className="mb-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-4">
        {[
          { label: "Total", value: totals?.total ?? 0 },
          { label: "Company paid", value: totals?.companyPaid ?? 0 },
          { label: "Owed back", value: totals?.outstandingReimbursements ?? 0 },
          { label: "Unpaid bills", value: totals?.unpaid ?? 0 },
        ].map((tile) => (
          <div key={tile.label} className="bg-card px-3 py-2">
            <dt className="text-xs text-muted-foreground">{tile.label}</dt>
            <dd className="text-base font-semibold tabular-nums text-foreground sm:text-lg">{money(tile.value)}</dd>
          </div>
        ))}
      </dl>

      {/* Search + type + sort share ONE row at every width — was three
          full-width stacked rows on mobile (flex-col), each its own
          line, instead of the compact single-row bar the rest of the
          app's list pages already use (e.g. /estimates). */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-input bg-background px-2 max-sm:h-11 max-sm:basis-full">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search…"
            className="min-w-0 w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>
        <select
          value={typeFilter}
          aria-label="Expense type"
          onChange={(e) => setTypeFilter(e.target.value as ExpenseType | "all")}
          className="h-9 shrink-0 max-sm:min-w-0 max-sm:flex-1 rounded-lg border border-input bg-background px-1.5 text-[11px] outline-none focus-visible:border-ring sm:px-3 sm:text-sm"
        >
          <option value="all">All types</option>
          {EXPENSE_TYPES.map((t) => (
            <option key={t} value={t}>{EXPENSE_TYPE_LABEL[t]}</option>
          ))}
        </select>
        <select
          value={sortKey}
          aria-label="Sort expenses"
          onChange={(e) => setSortKey(e.target.value as SortKey)}
          className="h-9 shrink-0 max-sm:min-w-0 max-sm:flex-1 rounded-lg border border-input bg-background px-1.5 text-[11px] outline-none focus-visible:border-ring sm:px-3 sm:text-sm"
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
        </select>
      </div>

      {loading && expenses.length === 0 ? (
        <p className="text-sm text-muted-foreground">Loading expenses…</p>
      ) : total === 0 ? (
        <EmptyState
          icon={ReceiptText}
          title={query || typeFilter !== "all" ? "Nothing matches that filter" : "No expenses yet"}
          description={
            query || typeFilter !== "all"
              ? "Try a different search or type."
              : "Record costs from a project or estimate and they'll appear here."
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          {/* Desktop table */}
          <table className="hidden w-full text-left text-sm md:table">
            <thead className="bg-primary/10 text-[11px] uppercase tracking-wide text-primary [&_th]:px-4 [&_th]:py-2 [&_th]:font-semibold">
              <tr>
                <th>Date</th>
                <th>Expense</th>
                <th>Job</th>
                <th>Receipt</th>
                <th className="text-right">Amount</th>
                {canDelete && <th><span className="sr-only">Delete</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {expenses.map((e) => (
                <tr key={e.id} className="align-top hover:bg-muted/30">
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">{displayDate(e.expenseDate)}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-foreground">{e.description || EXPENSE_TYPE_LABEL[e.expenseType]}</div>
                    <div className="text-xs text-muted-foreground">{detailLine(e)}</div>
                  </td>
                  <td className="px-4 py-2.5">{jobLink(e)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5">{receiptLink(e)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right">
                    <div className="font-semibold tabular-nums text-foreground">{money(e.amount)}</div>
                    {statusLine(e)}
                  </td>
                  {canDelete && <td className="w-10 py-2 pr-3 text-right">{deleteButton(e)}</td>}
                </tr>
              ))}
            </tbody>
          </table>

          {/* Phone rows */}
          <ul className="divide-y divide-border md:hidden">
            {expenses.map((e) => (
              <li key={e.id} className="px-3 py-2.5 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-foreground">{e.description || EXPENSE_TYPE_LABEL[e.expenseType]}</div>
                    <div className="text-xs text-muted-foreground">{[displayDate(e.expenseDate), detailLine(e)].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-semibold tabular-nums text-foreground">{money(e.amount)}</div>
                    {statusLine(e)}
                  </div>
                </div>
                <div className="mt-1 flex items-center justify-between gap-3">
                  <div className="min-w-0 truncate">{jobLink(e)}</div>
                  <div className="flex shrink-0 items-center gap-3">
                    {receiptLink(e)}
                    {canDelete && deleteButton(e)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!loading && total > 0 && <ListPager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />}
      {dialog}
    </PageContainer>
  );
}

export default function ExpensesPage() {
  return (
    <RequirePermission resource="expense">
      <ExpensesContent />
    </RequirePermission>
  );
}
