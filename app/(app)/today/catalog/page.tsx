"use client";

/**
 * Catalog lookup for field agents: the bundled materials list with sell
 * price and actual cost per unit. View only. No job totals, invoices or
 * payments. Crew (employee) never see prices, so they get a short note.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/providers/AuthProvider";
import { CATALOG, searchCatalog } from "@/lib/fieldCatalog";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export default function CatalogPage() {
  const { profile } = useAuth();
  const [query, setQuery] = useState("");
  const items = useMemo(() => (query.trim() ? searchCatalog(query, CATALOG.length) : CATALOG), [query]);

  if (profile && profile.role === "employee") {
    return (
      <div className="mx-auto max-w-xl text-[var(--doc-ink)]">
        <p className="text-sm text-[var(--doc-muted)]">The catalog is for field agents and the office.</p>
        <Link href="/today" className="mt-2 inline-block text-[13px] font-semibold text-[var(--doc-accent-strong)]">Back to Today</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl text-[var(--doc-ink)]">
      <Link href="/today" className="tap-area text-[13px] font-semibold text-[var(--doc-accent-strong)]">‹ Today</Link>
      <div className="mb-3 mt-1 flex items-end justify-between gap-3">
        <h1 className="text-[24px] font-bold leading-none tracking-[-0.02em]">Catalog</h1>
        <span className="text-xs text-[var(--doc-muted)] tabular-nums">{items.length} of {CATALOG.length}</span>
      </div>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search name, SKU or category"
        aria-label="Search catalog"
        className="mb-3 h-11 w-full rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3 text-[15px] focus:border-[var(--doc-accent-strong)] focus:outline-none"
      />
      <div className="grid grid-cols-[1fr_auto_auto] gap-x-4 border-b border-[var(--doc-line)] pb-1 text-[11px] uppercase tracking-wide text-[var(--doc-muted)]">
        <span>Item</span><span className="w-20 text-right">Sell</span><span className="w-16 text-right">Cost</span>
      </div>
      <ul>
        {items.map((i) => (
          <li key={`${i.id}-${i.unit}`} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-4 border-b border-[var(--doc-line)] py-2">
            <div className="min-w-0">
              <div className="text-[14px] leading-snug">{i.name}</div>
              <div className="text-[11px] text-[var(--doc-muted)]">
                <span className="tabular-nums">{i.id}</span> · {i.category}{i.unit ? ` · per ${i.unit.replace(/\.$/, "").toLowerCase()}` : ""}
              </div>
            </div>
            <span className="w-20 text-right text-[14px] font-semibold tabular-nums">{money(i.price)}</span>
            <span className="w-16 text-right text-[13px] tabular-nums text-[var(--doc-muted)]">{i.cost == null ? "—" : money(i.cost)}</span>
          </li>
        ))}
      </ul>
      {items.length === 0 && <p className="py-6 text-center text-sm text-[var(--doc-muted)]">Nothing matches “{query}”.</p>}
      <p className="mt-3 text-[11px] text-[var(--doc-muted)]">Prices per unit. Works without signal.</p>
    </div>
  );
}
