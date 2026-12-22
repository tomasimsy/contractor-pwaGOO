"use client";

/**
 * Quick quote: pick catalog items, set hours and techs, and "Add to estimate"
 * writes the lines straight into the form (roof estimates: the general area;
 * standard estimates: the line items). Nothing saves until the form saves.
 */
import { useEffect, useMemo, useState } from "react";
import { buttonClass } from "@/components/ui/Button";
import { NumberField } from "@/components/ui/NumberField";
import { catalogItem, searchCatalog } from "@/lib/fieldCatalog";
import { DEFAULT_LABOR_RATE, buildQuoteLines, quoteTotals, type QuoteLine, type QuoteMaterial } from "@/lib/quickQuote";

const INPUT =
  "h-11 lg:h-8 w-full rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] px-2 text-[13px] text-[var(--doc-ink)] tabular-nums focus:border-[var(--doc-accent-strong)] focus:outline-none";
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

export function QuickQuotePanel({ techNames, onAdd, disabled }: {
  /** People assigned on this estimate (field agents + crew); prefills the tech count. */
  techNames: string[];
  onAdd: (lines: QuoteLine[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [materials, setMaterials] = useState<QuoteMaterial[]>([]);
  const [techs, setTechs] = useState(Math.max(1, techNames.length));
  const [techsTouched, setTechsTouched] = useState(false);
  const [laborHours, setLaborHours] = useState(0);
  const [travelHours, setTravelHours] = useState(0);
  const [rate, setRate] = useState(DEFAULT_LABOR_RATE);
  const [added, setAdded] = useState<string | null>(null);

  // Follow the assignment until the user sets the count themselves.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!techsTouched) setTechs(Math.max(1, techNames.length));
  }, [techNames.length, techsTouched]);

  const results = useMemo(() => (query.trim() ? searchCatalog(query, 12) : []), [query]);
  const input = { materials, techs, laborHours, travelHours, rate };
  const totals = quoteTotals(input);
  const lines = buildQuoteLines(input);

  const addMaterial = (sku: string) => {
    setMaterials((prev) => (prev.some((m) => m.sku === sku) ? prev.map((m) => (m.sku === sku ? { ...m, quantity: m.quantity + 1 } : m)) : [...prev, { sku, quantity: 1 }]));
    setQuery("");
  };
  const setQty = (sku: string, q: number) => setMaterials((prev) => prev.map((m) => (m.sku === sku ? { ...m, quantity: q } : m)));
  const num = (v: string) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);

  const add = () => {
    if (!lines.length) return;
    onAdd(lines);
    setAdded(`${lines.length} line${lines.length === 1 ? "" : "s"} added, ${money(totals.sell)}.`);
    setMaterials([]);
    setLaborHours(0);
    setTravelHours(0);
  };

  return (
    <div className="border-t border-[var(--doc-line)] pt-3">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full items-center lg:min-h-0 lg:items-baseline justify-between text-left">
        <span className="text-[13px] font-semibold text-[var(--doc-ink)]">Quick quote</span>
        <span className="text-xs text-[var(--doc-muted)]">{open ? "Hide" : "Catalog items, labor and travel"}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="relative">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search catalog by name or SKU" aria-label="Search catalog" className={INPUT} />
            {results.length > 0 && (
              <ul className="absolute z-40 mt-1 max-h-64 w-full overflow-auto rounded-md border border-[var(--doc-line)] bg-[var(--doc-surface)] shadow-sm">
                {results.map((i) => (
                  <li key={i.id}>
                    <button type="button" onClick={() => addMaterial(i.id)} className="grid min-h-11 w-full grid-cols-[3.5rem_1fr_auto] items-center gap-2 px-2 py-1.5 lg:min-h-0 text-left text-[13px] hover:bg-[var(--doc-accent-tint)]">
                      <span className="tabular-nums text-[var(--doc-muted)]">{i.id}</span>
                      <span className="truncate">{i.name}{i.unit && <span className="text-[var(--doc-muted)]"> / {i.unit}</span>}</span>
                      <span className="tabular-nums">{money(i.price)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {materials.length > 0 && (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-[var(--doc-muted)]">
                  <th className="pb-1 font-medium">Item</th><th className="w-16 pb-1 font-medium">Qty</th><th className="hidden pb-1 text-right font-medium sm:table-cell">Cost</th><th className="pb-1 text-right font-medium">Sell</th><th className="w-6" />
                </tr>
              </thead>
              <tbody>
                {materials.map((m) => {
                  const item = catalogItem(m.sku)!;
                  return (
                    <tr key={m.sku} className="border-t border-[var(--doc-line)]">
                      <td className="py-1 pr-2">{item.name}<span className="text-[var(--doc-muted)]"> · {item.id}</span></td>
                      <td className="py-1"><input type="number" min={0} step="any" value={m.quantity} onChange={(e) => setQty(m.sku, num(e.target.value))} aria-label={`Quantity of ${item.name}`} className={INPUT} /></td>
                      <td className="hidden py-1 text-right tabular-nums text-[var(--doc-muted)] sm:table-cell">{item.cost == null ? "—" : money(item.cost * m.quantity)}</td>
                      <td className="py-1 text-right tabular-nums">{money(item.price * m.quantity)}</td>
                      <td className="py-1 text-right"><button type="button" onClick={() => setMaterials((p) => p.filter((x) => x.sku !== m.sku))} aria-label={`Remove ${item.name}`} className="min-h-11 px-2 text-[var(--doc-muted)] hover:text-[var(--doc-danger)] lg:min-h-0 lg:px-1">×</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="text-xs text-[var(--doc-muted)]">Techs
              <input type="number" min={1} value={techs} onChange={(e) => { setTechsTouched(true); setTechs(Math.max(1, Math.round(num(e.target.value)))); }} className={INPUT} />
            </label>
            <label className="text-xs text-[var(--doc-muted)]">Labor hrs each
              <NumberField min={0} step="0.25" value={laborHours} onValueChange={(n) => setLaborHours(Math.max(0, n))} className={INPUT} />
            </label>
            <label className="text-xs text-[var(--doc-muted)]">Travel hrs each
              <NumberField min={0} step="0.25" value={travelHours} onValueChange={(n) => setTravelHours(Math.max(0, n))} className={INPUT} />
            </label>
            <label className="text-xs text-[var(--doc-muted)]">Rate $/hr
              <NumberField min={0} step="1" value={rate} onValueChange={(n) => setRate(Math.max(0, n))} className={INPUT} />
            </label>
          </div>
          <p className="text-xs text-[var(--doc-muted)]">
            {techNames.length ? `From this estimate: ${techNames.join(", ")}` : "No one assigned yet. Pick people under Who and where, or set the count."}
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--doc-line)] pt-2">
            <div className="text-[13px]">
              <span className="font-semibold tabular-nums">{money(totals.sell)}</span>
              <span className="text-[var(--doc-muted)]"> sell · materials cost {money(totals.cost)}</span>
            </div>
            <button type="button" disabled={disabled || !lines.length} onClick={add} className={buttonClass("primary", "h-11 lg:h-8")}>
              Add to estimate
            </button>
          </div>
          {added && <p role="status" className="text-xs text-[var(--doc-muted)]">{added}</p>}
        </div>
      )}
    </div>
  );
}
