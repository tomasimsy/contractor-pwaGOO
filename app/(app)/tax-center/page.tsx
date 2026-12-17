"use client";

/**
 * Tax Center: the cash-basis income-tax estimate and NC sales tax owed.
 *
 * Owner decisions Dec 17 2026: cash basis; NC sales tax is a liability,
 * never income; the income-tax rate is a setting the CPA controls (no
 * hard-coded 25%). This page computes nothing: every figure is
 * FinancialEngine.getTaxSummary, the same cash rules as the Dashboard
 * and the year-end CPA package. The rate lives in company_tax_settings
 * (admin and accountant can change it).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { RequirePermission } from "@/components/layout/RequirePermission";
import { useServices } from "@/components/providers/ServicesProvider";
import { useAuth } from "@/components/providers/AuthProvider";
import { usePermission } from "@/lib/hooks/usePermission";
import { buttonClass } from "@/components/ui/Button";
import { supabase } from "@/lib/supabase/client";
import { saveIncomeTaxRate } from "@/lib/services/supabase/taxSettings";
import type { TaxSummary } from "@/lib/services";

function money(n: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
}

function Line({ name, value, note, strong, muted }: { name: string; value: string; note?: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-2 ${strong ? "font-semibold" : ""}`}>
      <dt className={muted ? "text-muted-foreground" : "text-foreground"}>
        {name}
        {note && <span className="block text-[11px] font-normal text-muted-foreground">{note}</span>}
      </dt>
      <dd className={`shrink-0 text-right tabular-nums ${muted ? "text-muted-foreground" : "text-foreground"}`}>{value}</dd>
    </div>
  );
}

export default function TaxCenterPage() {
  return (
    <PageContainer>
      <RequirePermission resource="tax_settings">
        <TaxCenterContent />
      </RequirePermission>
    </PageContainer>
  );
}

function TaxCenterContent() {
  const { financialEngine } = useServices();
  const { profile } = useAuth();
  const companyId = profile?.companyId ?? null;
  const canEditRate = usePermission("tax_settings", "update");

  const thisYear = new Date().getFullYear();
  const years = useMemo(() => [thisYear, thisYear - 1, thisYear - 2], [thisYear]);
  const [year, setYear] = useState(thisYear);
  const [summary, setSummary] = useState<TaxSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rateInput, setRateInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    if (!companyId) return;
    setError(null);
    try {
      const s = await financialEngine.getTaxSummary({
        companyId,
        dateRange: { start: new Date(`${year}-01-01T00:00:00`), end: new Date(`${year}-12-31T23:59:59`) },
      });
      setSummary(s);
      setRateInput(s.taxRate > 0 ? String(Math.round(s.taxRate * 10000) / 100) : "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the tax summary.");
    }
  }, [companyId, year, financialEngine]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function handleSaveRate() {
    if (!companyId) return;
    const pct = Number(rateInput);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setError("Enter a rate between 0 and 100.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveIncomeTaxRate(supabase, companyId, pct / 100);
      setSaved(true);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the rate.");
    } finally {
      setSaving(false);
    }
  }

  const cashReceived = summary ? summary.taxableRevenue + summary.salesTaxCollected : 0;

  return (
    <>
      <PageHeader
        title="Tax Center"
        description="Cash-basis income-tax estimate and North Carolina sales tax owed."
        actions={
          <select
            aria-label="Tax year"
            value={year}
            onChange={(e) => { setSaved(false); setYear(Number(e.target.value)); }}
            className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground"
          >
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        }
      />

      {error && <div role="alert" className="mb-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</div>}

      {!summary ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <section>
            <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Income tax, {year}</h2>
            <dl className="divide-y divide-border text-sm">
              <Line name="Cash received from customers" value={money(cashReceived)} />
              <Line name="Less NC sales tax collected" value={money(-summary.salesTaxCollected)} note="Owed to the state, not income" />
              <Line name="Taxable income" value={money(summary.taxableRevenue)} strong />
              <Line name="Less paid expenses and wages" value={money(-summary.deductibleExpenses)} />
              <Line name="Net taxable income" value={money(summary.netTaxableIncome)} strong />
              <Line
                name={summary.taxRate > 0 ? `Estimated income tax at ${Math.round(summary.taxRate * 10000) / 100}%` : "Estimated income tax"}
                value={summary.taxRate > 0 ? money(summary.estimatedTaxLiability) : "Set a rate"}
                note="An estimate for planning. Payroll taxes are not included."
                strong
              />
            </dl>
          </section>

          <aside className="space-y-6">
            <section>
              <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Sales tax owed to NC</h2>
              <p className="text-2xl font-semibold tabular-nums text-foreground">{money(summary.salesTaxCollected)}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Sales tax inside customer payments received in {year}, split from each payment in the same share as its invoice.
              </p>
            </section>

            <section>
              <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Income-tax rate</h2>
              {canEditRate ? (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={100}
                    step="0.1"
                    value={rateInput}
                    onChange={(e) => { setSaved(false); setRateInput(e.target.value); }}
                    placeholder="e.g. 24"
                    aria-label="Income-tax rate in percent"
                    className="h-9 w-24 rounded-lg border border-border bg-card px-3 text-sm tabular-nums text-foreground"
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                  <button type="button" onClick={handleSaveRate} disabled={saving} className={buttonClass("secondary", "h-9")}>
                    {saving ? "Saving…" : saved ? "Saved" : "Save"}
                  </button>
                </div>
              ) : (
                <p className="text-sm text-foreground">{summary.taxRate > 0 ? `${Math.round(summary.taxRate * 10000) / 100}%` : "Not set"}</p>
              )}
              <p className="mt-1 text-xs text-muted-foreground">Set by your CPA. Only admins and the accountant can change it.</p>
            </section>
          </aside>
        </div>
      )}
    </>
  );
}
