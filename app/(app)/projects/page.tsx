"use client";

import { isRevenueInvoice } from "@/lib/services/financialEngine";
import { formatMoney } from "@/lib/format";
import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FolderKanban, Plus, Search, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { ListPager, usePageSize, useDebouncedValue } from "@/components/ui/ListPager";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import type { Project, ProjectListSort } from "@/lib/services/projectService";
import type { Estimate } from "@/lib/services/estimateService";
import type { Invoice } from "@/lib/services/invoiceService";
import type { ProjectStatus } from "@/lib/services";
import type { UUID } from "@/lib/services/types";
import { isNeverInvoiced } from "@/components/projects/projectStatus";
import { useLatestRequest } from "@/lib/hooks/useLatestRequest";
import { displayDate } from "@/lib/formatDate";

const STATUS_TONE: Record<ProjectStatus, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  active: "success",
  in_progress: "success",
  on_hold: "warning",
  completed: "success",
  cancelled: "danger",
  archived: "neutral",
};

const STATUSES: ProjectStatus[] = ["draft", "active", "in_progress", "on_hold", "completed", "cancelled", "archived"];

function ProjectsListContent() {
  const { projectService, clientService, estimateService, invoiceService, financialEngine } = useServices();
  const { profile } = useAuth();
  const searchParams = useSearchParams();
  const clientIdFilter = searchParams.get("clientId");

  // One page of projects, as the database filtered, sorted and counted it.
  const [projects, setProjects] = useState<Project[]>([]);
  const [total, setTotal] = useState(0);
  const [clientNameById, setClientNameById] = useState<Record<string, string>>({});
  // Estimates and invoices of the projects on this page only.
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  // Net profit for this page's projects. null = failed to load.
  const [profitByProject, setProfitByProject] = useState<Record<string, number | null>>({});
  // True while the estimate, invoice and profit figures for this page load.
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const begin = useLatestRequest();

  const [searchInput, setSearchInput] = useState("");
  const search = useDebouncedValue(searchInput.trim());
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | "all">("all");
  const [sortKey, setSortKey] = useState<ProjectListSort>("createdAt");
  const [page, setPage] = useState(1);
  const pageSize = usePageSize();

  // A filter, sort or page-size change goes back to page 1.
  const filtersKey = `${search}|${statusFilter}|${sortKey}|${clientIdFilter ?? ""}|${pageSize}`;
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
      const [result, clientNames] = await Promise.all([
        projectService.listPage(scope, {
          search,
          status: statusFilter,
          clientId: clientIdFilter as UUID | null,
          sort: sortKey,
          page,
          pageSize,
        }),
        clientService.listNames(scope),
      ]);
      if (!isCurrent()) return;
      // A page past the end (the list shrank under us) comes back empty:
      // show the first page rather than an empty table.
      if (result.rows.length === 0 && page > 1) {
        setPage(1);
        return;
      }
      setTotal(result.total);
      setProjects(result.rows);
      setClientNameById(Object.fromEntries(clientNames.map((c) => [c.id, c.name])));

      const ids = result.rows.map((p) => p.id);
      if (ids.length === 0) {
        setEstimates([]);
        setInvoices([]);
        setProfitByProject({});
        return;
      }
      setDetailsLoading(true);
      const [estimateRows, invoiceRows, financials] = await Promise.all([
        estimateService.listForProjects(ids),
        invoiceService.listForProjects(ids),
        // Best-effort: a failed profit lookup shows "—", it does not block the table.
        financialEngine.getFinancialsForProjects(ids).catch(() => null),
      ]);
      if (!isCurrent()) return;
      setEstimates(estimateRows);
      setInvoices(invoiceRows);
      setProfitByProject(Object.fromEntries(ids.map((id) => [id, financials?.get(id)?.netProfit ?? null])));
      setDetailsLoading(false);
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : "Failed to load projects.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
    // Depends on the whole `profile` object — the React Compiler infers
    // that as the dependency regardless of the narrower `profile?.companyId`
    // written here, so matching it keeps this memoized correctly.
  }, [projectService, clientService, estimateService, invoiceService, financialEngine, profile, search, statusFilter, sortKey, clientIdFilter, page, pageSize, begin]);

  const estimatesByProject = useMemo(() => {
    const map: Record<string, Estimate[]> = {};
    for (const e of estimates) (map[e.projectId] ??= []).push(e);
    return map;
  }, [estimates]);

  const invoicesByProject = useMemo(() => {
    const map: Record<string, Invoice[]> = {};
    for (const i of invoices) (map[i.projectId] ??= []).push(i);
    return map;
  }, [invoices]);

  useEffect(() => {
    // Fetch-on-mount is this effect's entire purpose — synchronizing
    // with the service layer, exactly what effects are for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const hasFilters = search !== "" || statusFilter !== "all" || clientIdFilter !== null;

  return (
    <PageContainer>
      <PageHeader howItWorks={HOW_IT_WORKS.projects}
        title="Projects"
        description="Every job, from kickoff to close-out."
        actions={
          <div className="flex items-center gap-2">
            <Link href="/projects/trash" className="inline-flex items-center gap-1.5 rounded-lg border border-input px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted">
              <Trash2 className="size-3.5" /> Deleted Projects
            </Link>
            <Link href="/projects/new" className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              <Plus className="size-4" /> New Project
            </Link>
          </div>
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
            placeholder="Search projects or clients…"
            className="h-9 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </div>
        <select
          value={statusFilter}
          aria-label="Project status"
          onChange={(e) => setStatusFilter(e.target.value as ProjectStatus | "all")}
          className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <option value="all">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>{s.replace("_", " ")}</option>
          ))}
        </select>
        <select
          value={sortKey}
          aria-label="Sort projects"
          onChange={(e) => setSortKey(e.target.value as ProjectListSort)}
          className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
        >
          <option value="createdAt">Newest first</option>
          <option value="name">Name (A–Z)</option>
          <option value="status">Status</option>
        </select>
      </div>

      {loading && projects.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
      ) : total === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={hasFilters ? "No projects match your filters" : "No projects yet"}
          description={hasFilters ? "Try a different search or status filter." : "Create your first project to start tracking estimates, invoices, and expenses."}
        />
      ) : (
        <>
          {/* Desktop/tablet table */}
          <div className="hidden overflow-x-auto rounded-xl border border-border sm:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Project</th>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Client</th>
                  <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status</th>
                  <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground md:table-cell">Created</th>
                  <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground md:table-cell">Last Updated</th>
                  <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground lg:table-cell">Estimates</th>
                  <th className="hidden px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground lg:table-cell">Invoices</th>
                  <th className="hidden px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground lg:table-cell">Financials</th>
                  <th className="hidden px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground lg:table-cell">Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {projects.map((project) => {
                  const projectEstimates = estimatesByProject[project.id] ?? [];
                  const projectInvoices = invoicesByProject[project.id] ?? [];
                  const invoicedTotal = projectInvoices.filter(isRevenueInvoice).reduce((sum, i) => sum + i.total, 0);
                  const profit = profitByProject[project.id];
                  const pending = detailsLoading ? "…" : null;
                  return (
                  <tr key={project.id} className="hover:bg-muted/40">
                    <td className="px-3 py-2.5">
                      <Link href={`/projects/${project.id}`} className="font-medium text-foreground hover:text-primary">
                        {project.name}
                      </Link>
                      {project.address && <div className="text-xs text-muted-foreground">{project.address}</div>}
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{project.clientId ? clientNameById[project.clientId] ?? "—" : "—"}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={STATUS_TONE[project.status]}>{project.status.replace("_", " ")}</Badge>
                        {!detailsLoading && isNeverInvoiced(project.status, projectInvoices.length) && (
                          <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                            Not Invoiced
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="hidden px-3 py-2.5 text-xs text-muted-foreground md:table-cell whitespace-nowrap">
                      {displayDate(project.createdAt)}
                    </td>
                    <td className="hidden px-3 py-2.5 text-xs text-muted-foreground md:table-cell whitespace-nowrap">
                      {displayDate(project.updatedAt)}
                    </td>
                    <td className="hidden px-3 py-2.5 text-xs text-muted-foreground lg:table-cell">
                      {pending ?? (projectEstimates.length === 0
                        ? "No estimates"
                        : `${projectEstimates.length} estimate${projectEstimates.length === 1 ? "" : "s"}`)}
                    </td>
                    <td className="hidden px-3 py-2.5 text-xs text-muted-foreground lg:table-cell">
                      {pending ?? (projectInvoices.length === 0
                        ? "No invoices"
                        : `${projectInvoices.length} invoice${projectInvoices.length === 1 ? "" : "s"}`)}
                    </td>
                    <td className="hidden px-3 py-2.5 text-right text-xs text-muted-foreground lg:table-cell">
                      {pending ?? formatMoney(invoicedTotal)}
                    </td>
                    <td className={`hidden px-3 py-2.5 text-right text-sm font-semibold tabular-nums lg:table-cell ${profit != null && profit < 0 ? "text-danger" : "text-foreground"}`}>
                      {detailsLoading ? "…" : profit == null ? "—" : formatMoney(profit)}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-2 sm:hidden">
            {projects.map((project) => (
              <Link key={project.id} href={`/projects/${project.id}`} className="block rounded-xl border border-border bg-card p-3 hover:border-primary/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{project.name}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={STATUS_TONE[project.status]}>{project.status.replace("_", " ")}</Badge>
                    {!detailsLoading && isNeverInvoiced(project.status, (invoicesByProject[project.id] ?? []).length) && (
                      <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                        Not Invoiced
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">{project.clientId ? clientNameById[project.clientId] ?? "—" : "No client"}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">Updated {displayDate(project.updatedAt)}</div>
              </Link>
            ))}
          </div>

          <ListPager page={page} pageSize={pageSize} total={total} onPage={setPage} />
        </>
      )}
    </PageContainer>
  );
}

export default function ProjectsPage() {
  return (
    <RequirePermission resource="project" action="view">
      <ProjectsListContent />
    </RequirePermission>
  );
}
