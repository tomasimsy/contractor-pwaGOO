"use client";

/**
 * The complete job-costing view for ONE estimate, rendered from an
 * EstimateFinancials object FinancialEngine.getEstimateFinancials()
 * produced. Same discipline as ProfitSummaryCard (the project-level
 * sibling this mirrors): every figure here is a field the engine
 * already computed — this component never adds, subtracts, or
 * re-derives anything itself, so it cannot disagree with any other
 * page showing the same estimate's numbers.
 *
 * Money earned (estimate total, change orders, revised contract) →
 * money received (payments, remaining balance) → money spent (expenses,
 * subcontractor/agent costs, total job cost) → actual profit/loss.
 */
import type { EstimateFinancials } from "@/lib/services";
import type { LaborLine } from "@/lib/services/laborBreakdown";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

const SECTION_LABEL = "mb-1 text-xs font-semibold uppercase tracking-[0.06em] text-[var(--doc-muted)]";

function Row({ label, value, tone, strong }: { label: string; value: number; tone?: "good" | "bad"; strong?: boolean }) {
  const toneClass = tone === "good" ? "text-[var(--doc-accent-strong)]" : tone === "bad" ? "text-[var(--doc-danger)]" : "text-[var(--doc-ink)]";
  return (
    <div className={`flex items-center justify-between gap-3 py-1 text-sm ${strong ? "font-semibold" : ""}`}>
      <span className="min-w-0 truncate text-[var(--doc-muted)]">{label}</span>
      <span className={`shrink-0 tabular-nums ${toneClass}`}>{money(value)}</span>
    </div>
  );
}

/** Labor cost split by person, shown under the Labor line. */
export function LaborByPerson({ lines }: { lines: LaborLine[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="mb-1 space-y-1 pl-3 text-xs text-[var(--doc-muted)]">
      {lines.map((l) => (
        <li key={l.employeeId} className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            {l.name} · <span className="tabular-nums">{l.hours.toFixed(2)}</span> h
            {l.jobPay > 0 && (
              <span className="block text-xs">
                Job pay <span className="tabular-nums">{money(l.jobPay)}</span> · {l.jobPayEarned ? "earned" : "counts when complete"}
              </span>
            )}
          </span>
          <span className="shrink-0 tabular-nums">{money(l.total)}</span>
        </li>
      ))}
    </ul>
  );
}

export function EstimateProfitSummaryCard({ financials, laborLines = [] }: { financials: EstimateFinancials | null; laborLines?: LaborLine[] }) {
  if (!financials) return null;
  const f = financials;
  const isProfit = f.netProfit >= 0;

  return (
    <section>
      <p className="mb-3 text-xs text-[var(--doc-muted)]">
        Scoped to this estimate only. Once it is invoiced, profit uses the same basis as the project page (invoices,
        then cash), with sales tax left out.
      </p>

      <div className="divide-y divide-[var(--doc-line)]">
        <div className="pb-3">
          <div className={SECTION_LABEL}>Revenue &amp; earnings</div>
          <Row label="Estimate total" value={f.estimateTotal} />
          <Row label="Approved change orders" value={f.approvedChangeOrderTotal} />
          <Row label="Revised contract total" value={f.revisedTotal} strong />
          {f.revenueBasis === "billed" && Math.abs(f.revenueExTax + f.salesTax - f.revisedTotal) > 0.005 && (
            <Row label="Billed (invoices + unbilled change orders)" value={f.revenueExTax + f.salesTax} />
          )}
          {f.salesTax > 0 && <Row label="Less sales tax (owed to NC)" value={-f.salesTax} />}
          <Row label={f.revenueBasis === "billed" ? "Revenue for profit" : "Revenue for profit (projected, not invoiced yet)"} value={f.revenueExTax} strong />
        </div>

        <div className="py-3">
          <div className={SECTION_LABEL}>Customer collections</div>
          <Row label="Customer payments received" value={f.amountPaid} />
          <Row label="Remaining customer balance" value={f.remainingBalance} tone={f.remainingBalance > 0 ? "bad" : undefined} />
        </div>

        <div className="py-3">
          <div className={SECTION_LABEL}>Costs &amp; expenses</div>
          <Row label="Subcontractor costs" value={f.subcontractorCosts} />
          <Row label="Agent commissions" value={f.agentCommissionCosts} />
          <Row label="Labor (approved time)" value={f.laborCost} />
          <LaborByPerson lines={laborLines} />
          <Row label="Total expenses" value={f.totalExpenses} />
          <Row label="Total job cost" value={f.totalExpenses} strong />
        </div>

        <div className="pt-3">
          <div className={SECTION_LABEL}>Profitability</div>
          <Row label="Gross profit" value={f.grossProfit} tone={f.grossProfit >= 0 ? "good" : "bad"} strong />
          <Row label="Net profit" value={f.netProfit} tone={isProfit ? "good" : "bad"} strong />
          <div className="flex items-center justify-between gap-3 py-1 text-sm">
            <span className="text-[var(--doc-muted)]">Profit margin</span>
            <span className={`tabular-nums font-semibold ${isProfit ? "text-[var(--doc-accent-strong)]" : "text-[var(--doc-danger)]"}`}>{f.profitMargin.toFixed(1)}%</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-[var(--doc-line)] bg-[var(--doc-tint)] px-3 py-2 text-sm">
            <span className="text-[var(--doc-muted)]">Status</span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                isProfit ? "border-[var(--doc-accent)]/30 bg-[var(--doc-accent-tint)] text-[var(--doc-accent-strong)]" : "border-[var(--doc-danger)]/30 bg-[var(--doc-danger-tint)] text-[var(--doc-danger)]"
              }`}
            >
              {isProfit ? "Profit" : "Loss"}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
