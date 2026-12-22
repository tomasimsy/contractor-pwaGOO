"use client";

import { useEffect, useState, useCallback } from "react";
import { formatMoney } from "@/lib/format";
import Link from "next/link";
import { GitPullRequest, Plus, Search } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { ListPager, usePageSize, useDebouncedValue } from "@/components/ui/ListPager";
import { useLatestRequest } from "@/lib/hooks/useLatestRequest";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { calculateChangeOrderRevenue } from "@/lib/services/financialCalculations";
import type { ChangeOrder, ChangeOrderListSort, ChangeOrderListStatus } from "@/lib/services/changeOrderService";
import type { Estimate } from "@/lib/services/estimateService";
import type { ChangeOrderStatus } from "@/lib/services";
import { displayDate } from "@/lib/formatDate";

const STATUS_TONE: Record<ChangeOrderStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  pending: "warning",
  approved: "success",
  rejected: "danger",
  invoiced: "success",
};


function ChangeOrdersListContent() {
  const { changeOrderService, projectService, estimateService } = useServices();
  const { profile } = useAuth();

  // One page of change orders, as the database filtered, sorted and counted it.
  const [changeOrders, setChangeOrders] = useState<ChangeOrder[]>([]);
  const [total, setTotal] = useState(0);
  // Names for this page's rows only.
  const [projectNameById, setProjectNameById] = useState<Record<string, string>>({});
  const [estimatesById, setEstimatesById] = useState<Record<string, Estimate>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const begin = useLatestRequest();

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [statusFilter, setStatusFilter] = useState<ChangeOrderListStatus>("all");
  const [sortKey, setSortKey] = useState<ChangeOrderListSort>("createdAt");
  const [page, setPage] = useState(1);
  const pageSize = usePageSize();

  // A filter, sort or page-size change goes back to page 1.
  const filtersKey = `${search}|${statusFilter}|${sortKey}|${pageSize}`;
  const [prevFiltersKey, setPrevFiltersKey] = useState(filtersKey);
  if (prevFiltersKey !== filtersKey) {
    setPrevFiltersKey(filtersKey);
    if (page !== 1) setPage(1);
  }

  const load = useCallback(async () => {
    if (!profile?.companyId) return;
    const isCurrent = begin();
    setLoading(true);
    setError(null);
    try {
      const scope = { companyId: profile.companyId };
      const [result, projectNames] = await Promise.all([
        changeOrderService.listPage(scope, { search, status: statusFilter, sort: sortKey, page, pageSize }),
        projectService.listNames(scope),
      ]);
      if (!isCurrent()) return;
      // A page past the end (the list shrank under us) comes back empty:
      // show the first page rather than an empty table.
      if (result.rows.length === 0 && page > 1) {
        setPage(1);
        return;
      }
      setChangeOrders(result.rows);
      setTotal(result.total);
      setProjectNameById(Object.fromEntries(projectNames.map((p) => [p.id, p.name])));
      const estimateIds = [...new Set(result.rows.map((c) => c.estimateId))];
      const estimates = await estimateService.listByIds(estimateIds);
      if (!isCurrent()) return;
      setEstimatesById(Object.fromEntries(estimates.map((e) => [e.id, e])));
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : "Failed to load change orders.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [changeOrderService, projectService, estimateService, profile, search, statusFilter, sortKey, page, pageSize, begin]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const hasFilters = search !== "" || statusFilter !== "all";

  return (
    <PageContainer>
      <PageHeader howItWorks={HOW_IT_WORKS.changeOrders}
        title="Change Orders"
        description="Review and approve scope changes against estimates."
        actions={
          <Link href="/change-orders/new" className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            <Plus className="size-4" /> New Change Order
          </Link>
        }
      />

      {error && <div className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px] max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search CO #, title, project, estimate…"
            className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </div>
        <select
          value={statusFilter}
          aria-label="Change order status"
          onChange={(e) => setStatusFilter(e.target.value as ChangeOrderListStatus)}
          className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <option value="all">All statuses</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
        </select>
        <select
          value={sortKey}
          aria-label="Sort change orders"
          onChange={(e) => setSortKey(e.target.value as ChangeOrderListSort)}
          className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <option value="createdAt">Newest first</option>
          <option value="updatedAt">Recently updated</option>
          <option value="totalAmount">Amount (high–low)</option>
        </select>
      </div>

      {loading && changeOrders.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
      ) : total === 0 ? (
        <EmptyState
          icon={GitPullRequest}
          title={hasFilters ? "No change orders match your filters" : "No change orders yet"}
          description={hasFilters ? "Try a different search or status filter." : "Create the first change order against an estimate."}
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">CO #</th>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Estimate</th>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status</th>
                  <th className="px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Amount</th>
                  <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground md:table-cell">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {changeOrders.map((co) => (
                  <tr key={co.id} className="hover:bg-muted/40">
                    <td className="px-3 py-2.5">
                      <Link href={`/change-orders/${co.id}`} className="font-medium text-foreground hover:text-primary">
                        {co.changeOrderNumber}
                      </Link>
                      <div className="text-xs text-muted-foreground">{co.title}</div>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{estimatesById[co.estimateId]?.title ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={STATUS_TONE[co.status]}>{co.status}</Badge>
                        {co.status === "pending" && (
                          <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                            Needs Approval
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium text-foreground">{formatMoney(calculateChangeOrderRevenue(co.totalAmount, co.tax))}</td>
                    <td className="hidden px-3 py-2.5 text-xs text-muted-foreground md:table-cell">{displayDate(co.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 sm:hidden">
            {changeOrders.map((co) => (
              <Link key={co.id} href={`/change-orders/${co.id}`} className="block rounded-xl border border-border bg-card p-3 hover:border-primary/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{co.changeOrderNumber}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={STATUS_TONE[co.status]}>{co.status}</Badge>
                    {co.status === "pending" && (
                      <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                        Needs Approval
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">{projectNameById[co.projectId] ?? "—"} · {estimatesById[co.estimateId]?.estimateNumber ?? "—"}</div>
                <div className="mt-1 text-sm font-semibold text-foreground">{formatMoney(calculateChangeOrderRevenue(co.totalAmount, co.tax))}</div>
              </Link>
            ))}
          </div>

          <ListPager page={page} pageSize={pageSize} total={total} onPage={setPage} />
        </>
      )}
    </PageContainer>
  );
}

export default function ChangeOrdersPage() {
  return (
    <RequirePermission resource="estimate" action="view">
      <ChangeOrdersListContent />
    </RequirePermission>
  );
}
