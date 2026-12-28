"use client";

/**
 * /expense-v2
 *
 * Expense-focused entry point.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Home } from "lucide-react";

import { PageContainer } from "@/components/ui/PageContainer";
import { EmptyState } from "@/components/ui/EmptyState";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { ExpenseFormV2, type ExpenseFormSubmitInput } from "@/components/expenses/ExpenseFormV2";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { calculateExpenseTotals, isJobComplete as isJobCompleteRule } from "@/lib/services/financialCalculations";

import type {
  ExpenseCreateInput,
  PaidByType,
} from "@/lib/services/expenseService";
import type { PayeeBalance } from "@/lib/services/types";
import type { Project } from "@/lib/services/projectService";
import type { CompanyEstimate } from "@/lib/services/estimateService";
import { PageHeader } from "@/components/ui/PageHeader";
import { HOW_IT_WORKS } from "@/lib/howItWorks";

const money = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });

const ENTRY_CHOICES = [
  {
    id: "company_paid" as const,
    shortLabel: "Company Paid",
    paidByType: "company" as PaidByType,
    reimbursable: false,
  },
  {
    id: "i_paid" as const,
    shortLabel: "Pay by Me",
    paidByType: "employee" as PaidByType,
    reimbursable: true,
  },
];

type ChoiceId = (typeof ENTRY_CHOICES)[number]["id"];

function ExpenseV2Content() {
  const {
    expenseService,
    expenseReceiptService,
    projectService,
    estimateService,
    financialEngine,
  } = useServices();

  const { profile } = useAuth();

  const companyId = profile?.companyId ?? null;
  const userId = profile?.userId ?? null;

  const [estimateExpenseTotals, setEstimateExpenseTotals] = useState<
    Record<string, number>
  >({});

  const [choice, setChoice] = useState<ChoiceId | null>(null);
  const [estimateId, setEstimateId] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [estimates, setEstimates] = useState<CompanyEstimate[]>([]);

  const [owedToMe, setOwedToMe] = useState(0);

  const [subBalances, setSubBalances] = useState<PayeeBalance[]>([]);
  const [agentBalances, setAgentBalances] = useState<PayeeBalance[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  /** `silent`: skip the `loading` flip. Used for the refresh that runs
   * right after recording an expense — the initial page mount SHOULD
   * show the loading skeleton, but re-running the same full reload
   * after every submit must not blank the whole list back to
   * placeholders (that's what read as a "freeze": the toast says
   * saved, then everything you were just looking at disappears for a
   * few seconds while unrelated company-wide data re-fetches). */
  const load = useCallback(async (silent = false) => {
    if (!companyId) return;

    if (!silent) setLoading(true);
    setError(null);

    try {
      const scope = { companyId };

      // ONE company-wide expense fetch — was previously N (one
      // `listForEstimate` call per estimate, run in parallel but still
      // N round trips) every single time this ran, including after
      // every submit. Same call `/expenses` already uses.
      const [projectList, estimateList, allExpenses, mine, subs, agents] = await Promise.all([
        projectService.list(scope),
        estimateService.list(scope),
        expenseService.listForCompany(companyId),

        userId
          ? expenseService.listPendingReimbursements(companyId, userId)
          : Promise.resolve([]),

        financialEngine.getPayeeBalances(
          scope,
          "subcontractor"
        ),

        financialEngine.getPayeeBalances(
          scope,
          "agent"
        ),
      ]);

      const totalsByEstimate: Record<string, number> = {};
      for (const expense of allExpenses) {
        if (!expense.estimateId) continue;
        totalsByEstimate[expense.estimateId] = (totalsByEstimate[expense.estimateId] ?? 0) + expense.amount;
      }

      setProjects(projectList);
      setEstimates(estimateList);
      setEstimateExpenseTotals(totalsByEstimate);

      setOwedToMe(
        calculateExpenseTotals(mine).outstandingReimbursements
      );

      setSubBalances(
        subs.filter((b) => b.outstanding > 0)
      );

      setAgentBalances(
        agents.filter((b) => b.outstanding > 0)
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load expense data."
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, [
    companyId,
    userId,
    projectService,
    estimateService,
    expenseService,
    financialEngine,
  ]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const projectsById = useMemo(
    () =>
      Object.fromEntries(
        projects.map((p) => [p.id, p])
      ),
    [projects]
  );

  const selectedEstimate = useMemo(
    () =>
      estimates.find((e) => e.id === estimateId) ?? null,
    [estimates, estimateId]
  );

  const projectId = selectedEstimate?.projectId ?? "";

  const estimateLabel = useCallback(
    (e: CompanyEstimate) =>
      e.title ||
      e.estimateNumber ||
      e.id.slice(0, 8),
    []
  );

  // "Active" vs "Completed" here checks the job's PROJECT status, not
  // the estimate's own status — completion is a fact about the
  // project, not the paperwork (see EstimateService.listPage's doc
  // comment for the same rule applied on the Estimates list's
  // lifecycle tabs).
  const [jobFilter, setJobFilter] = useState<"active" | "completed" | "all">("active");
  // The one job-complete rule (financialCalculations.isJobComplete), per estimate.
  const isJobComplete = useCallback((e: CompanyEstimate) => isJobCompleteRule(e), []);

  const recentJobs = useMemo(
    () =>
      estimates
        // This page tracks expenses/receipts against a real bill — an
        // estimate that hasn't been signed into an invoice yet has
        // nothing to reconcile expenses against.
        .filter((e) => e.status === "converted_to_invoice")
        .filter((e) => {
          if (jobFilter === "active") return !isJobComplete(e);
          if (jobFilter === "completed") return isJobComplete(e);
          return true;
        })
        // Newest ESTIMATE first — createdAt, not the last-edited
        // updatedAt this used before.
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 10),
    [estimates, jobFilter, isJobComplete]
  );

  const selectedChoice =
    ENTRY_CHOICES.find(
      (c) => c.id === choice
    ) ?? null;

  async function handleSubmit(
    input: ExpenseFormSubmitInput
  ): Promise<boolean> {
    if (!companyId) return false;

    // Client-only receipt fields — never part of ExpenseCreateInput/the
    // expense row itself. Stripped here so `expense` below is a real,
    // known ExpenseCreateInput passed to expenseService.create.
    const { receiptFile, receiptVendor, receiptAmount, receiptDate, ...expenseInput } = input;

    try {
      const expense = await expenseService.create({
        ...expenseInput,
        companyId,
        projectId: projectId || null,
        estimateId:
          estimateId ||
          expenseInput.estimateId ||
          null,
      });

      setDialogOpen(false);
      setChoice(null);

      // Receipt photo is attached AFTER the expense exists (needs its
      // real id for the storage path + the expense_receipts FK) — see
      // app/api/expense-receipts/upload/route.ts and
      // ExpenseReceiptService. A failure here must never make the
      // whole submission look like it failed: the expense itself is
      // already saved by this point, same partial-success discipline
      // signEstimate's invoice-creation catch block uses.
      //
      // The success message is set AFTER this block (not before it, as
      // it used to be) and names the receipt specifically — previously
      // it said "Expense recorded successfully" the instant the modal
      // closed, before the upload had even started, with no later
      // confirmation either way. That silence read as "did the photo
      // actually save?" even on a fully successful upload.
      if (receiptFile) {
        try {
          const formData = new FormData();
          formData.append("file", receiptFile);
          formData.append("expenseId", expense.id);
          // A dropped mobile connection otherwise hangs this fetch
          // indefinitely — the expense itself is already saved by this
          // point, but the "saved" toast (and the receipt) would never
          // resolve either way. Bound it so a bad connection surfaces
          // as a clear failure instead of an indefinite wait.
          const uploadController = new AbortController();
          const uploadTimeout = setTimeout(() => uploadController.abort(), 30_000);
          let res: Response;
          try {
            res = await fetch("/api/expense-receipts/upload", {
              method: "POST",
              body: formData,
              signal: uploadController.signal,
            });
          } finally {
            clearTimeout(uploadTimeout);
          }
          // A rejection before the route handler even runs (e.g. a
          // request-body-size limit) comes back as plain text/HTML, not
          // JSON — blindly calling res.json() on that produced a
          // cryptic "Unexpected token 'R'..." (the body literally
          // starting with "Request Entity Too Large"). Check the
          // content-type first so that case gets a readable message
          // instead of a JSON.parse crash.
          const isJson = res.headers.get("content-type")?.includes("application/json");
          const body = isJson ? await res.json() : null;
          if (!res.ok) {
            throw new Error(body?.error || `Upload rejected (HTTP ${res.status} ${res.statusText || ""}).`.trim());
          }
          if (!body) throw new Error("Upload succeeded but the server response wasn't understood.");

          await expenseReceiptService.create({
            expenseId: expense.id,
            companyId,
            receiptFileUrl: body.url,
            receiptDate: receiptDate ?? null,
            receiptAmount: receiptAmount ?? null,
            receiptVendor: receiptVendor ?? null,
            uploadedBy: profile?.userId ?? null,
          });
          setSavedNote("Expense and receipt photo saved successfully.");
        } catch (receiptErr) {
          const message =
            receiptErr instanceof Error
              ? receiptErr.name === "AbortError"
                ? "upload timed out — check your connection and try attaching it again"
                : receiptErr.message
              : "unknown error";
          setSavedNote(`Expense recorded, but the receipt photo failed to attach: ${message}`);
        }
      } else {
        setSavedNote("Expense recorded successfully.");
      }

      // Silent — the modal already closed and the toast already shows;
      // the list should just quietly update with fresh numbers, not
      // blank back to loading skeletons for a full company-wide reload.
      await load(true);

      return true;
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to save expense."
      );

      return false;
    }
  }

  if (!companyId) return null;

  const payeeGroups = [
    { rows: subBalances, label: "Subcontractors", href: "/subcontractors" },
    { rows: agentBalances, label: "Agents", href: "/agents" },
  ].filter((g) => g.rows.length > 0);

  return (
    <PageContainer>
      <PageHeader
        title="Job Expenses"
        description="Record costs and receipts on signed jobs."
        howItWorks={HOW_IT_WORKS.expenses}
        actions={
          <div className="text-sm text-muted-foreground sm:text-right">
            Company owes you{" "}
            <span className={`font-semibold tabular-nums sm:block sm:text-lg ${owedToMe > 0 ? "text-warning" : "text-foreground"}`}>{money(owedToMe)}</span>
          </div>
        }
      />

      {error && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
          <span>{error}</span>
          <button type="button" onClick={() => load()} className="tap-area font-medium underline">
            Retry
          </button>
        </div>
      )}

      {savedNote && (
        <div role="status" className="mb-4 rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
          {savedNote}
        </div>
      )}

      <section className="mb-8">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">Jobs</h2>
          <div className="flex gap-1">
            {(["active", "completed", "all"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setJobFilter(f)}
                aria-pressed={jobFilter === f}
                className={`h-8 rounded-md px-3 text-xs font-medium capitalize transition-colors max-sm:h-11 ${
                  jobFilter === f ? "bg-primary text-primary-foreground" : "border border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>
        ) : recentJobs.length === 0 ? (
          <EmptyState
            icon={Home}
            title={jobFilter === "completed" ? "No completed jobs yet" : "No signed jobs yet"}
            description={
              jobFilter === "completed"
                ? "Jobs show up here once their project is marked complete or archived."
                : "A job shows up here once its estimate is signed and turned into an invoice."
            }
          />
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {recentJobs.map((e) => {
              const project = e.projectId ? projectsById[e.projectId] : undefined;
              return (
                <li key={e.id} className="flex flex-col gap-2 px-3 py-2.5 hover:bg-muted/30 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-3 sm:items-center">
                    <div className="min-w-0">
                      <Link href={`/estimates/${e.id}`} className="tap-area block truncate text-sm font-semibold text-foreground hover:text-primary hover:underline">
                        {estimateLabel(e)}
                      </Link>
                      <div className="truncate text-xs text-muted-foreground">{project?.name ?? "General project"}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-sm font-semibold tabular-nums text-foreground">{money(estimateExpenseTotals[e.id] ?? 0)}</div>
                      <div className="text-xs text-muted-foreground">spent so far</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:flex">
                    {ENTRY_CHOICES.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        aria-label={`${c.shortLabel}: record an expense on ${estimateLabel(e)}`}
                        onClick={() => {
                          setEstimateId(e.id);
                          setChoice(c.id);
                          setSavedNote(null);
                          setDialogOpen(true);
                        }}
                        className="h-11 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-primary hover:text-primary sm:h-8"
                      >
                        {c.shortLabel}
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-foreground">Still owed to subcontractors and agents</h2>
        {loading ? (
          <div className="py-6 text-center text-sm text-muted-foreground">Loading…</div>
        ) : payeeGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">Everyone is paid up.</p>
        ) : (
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
            {payeeGroups.map(({ rows, label, href }) => (
              <div key={label}>
                <div className="flex items-baseline justify-between border-b border-border pb-1.5">
                  <h3 className="text-xs font-semibold text-muted-foreground">{label}</h3>
                  <Link href={href} className="tap-area text-xs font-medium text-primary hover:underline">
                    View all
                  </Link>
                </div>
                <ul className="divide-y divide-border">
                  {rows.map((b) => (
                    <li key={b.payeeId} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                      <span className="min-w-0 truncate font-medium text-foreground">{b.payeeName}</span>
                      <span className="shrink-0 text-right">
                        <span className="font-semibold tabular-nums text-warning">{money(b.outstanding)} due</span>
                        <span className="block text-xs tabular-nums text-muted-foreground">
                          {money(b.paid)} of {money(b.contracted)} paid
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {dialogOpen && selectedChoice && (
        <ExpenseFormV2
          companyId={companyId}
          projectId={projectId || null}
          estimateId={estimateId || null}
          initialPaidByType={selectedChoice.paidByType}
          initialReimbursable={selectedChoice.reimbursable}
          initialPaidById={
            selectedChoice.id === "i_paid" ? userId : null
          }
          initialPaidByLabel={
            selectedChoice.id === "i_paid"
              ? profile?.fullName || "you"
              : null
          }
          onClose={() => setDialogOpen(false)}
          onSubmit={handleSubmit}
          onChanged={load}
        />
      )}
    </PageContainer>
  );
}

export default function ExpenseV2Page() {
  return (
    <RequirePermission resource="expense" action="create">
      <ExpenseV2Content />
    </RequirePermission>
  );
}
