/**
 * The estimate's line items, read-only: rows on a phone, a table above that.
 * Shared by the estimate page and the quick-review drawer, which is narrow at
 * every screen size and so always asks for the rows (`compact`).
 */
import { Fragment } from "react";
import { formatMoney } from "@/lib/format";
import { calculateSubtotal } from "@/lib/services/financialCalculations";
import type { ScopeLine } from "@/lib/services/estimateService";

export function EstimateScopeLines({ lines: scopeLines, compact = false }: { lines: ScopeLine[]; compact?: boolean }) {
  // Project grouping (the estimate form's "+ Add Project") — same
  // derivation the customer portal and PDF use: named groups first (in
  // first-appearance order), then any ungrouped lines flat exactly as
  // this page always rendered them. Every pre-existing scope line has
  // no groupName and falls straight into ungroupedScopeLines.
  const scopeGroupOrder: string[] = [];
  for (const line of scopeLines) {
    if (line.groupName && !scopeGroupOrder.includes(line.groupName)) scopeGroupOrder.push(line.groupName);
  }
  const scopeGroups = scopeGroupOrder.map((name) => {
    const lines = scopeLines.filter((l) => l.groupName === name);
    return { name, lines, subtotal: calculateSubtotal(lines.map((l) => ({ total: l.total }))) };
  });
  const ungroupedScopeLines = scopeGroupOrder.length > 0 ? scopeLines.filter((l) => !l.groupName) : scopeLines;

  return (
      <>
        {/* ---------- MOBILE: one row per line item ----------
            Five columns squeezed into a phone left the Item column so
            narrow that names broke mid-word ("Area 1Corner area -
            Estimated Repair Cost" stacked one word per line), and the
            description was capped at an arbitrary `max-w-[180px]`.
            Below `sm` each line gets the full width instead: name and
            description on their own lines, then qty/unit/price on one
            line with the total right-aligned. Read-only either way —
            same values, same formatting, same palette. */}
        <div className={`divide-y divide-[var(--doc-line)] rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)]${compact ? "" : " sm:hidden"}`}>
          {scopeGroups.map((group) => (
            <div key={group.name}>
              <div className="flex items-center justify-between bg-[var(--doc-tint)]  px-2.5 py-1.5">
                <span className="text-xs font-bold text-[var(--doc-ink)]">{group.name}</span>
                <span className="text-xs font-semibold text-[var(--doc-ink)]">{formatMoney(group.subtotal)}</span>
              </div>
              {group.lines.map((item) => (
                <div key={item.id} className="px-2.5 py-2 pl-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                      {item.description && (
                        <div className="mt-0.5 whitespace-pre-line text-xs text-[var(--doc-muted)]">
                          {item.description}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 text-right text-xs font-semibold text-[var(--doc-ink)]">
                      {formatMoney(item.total)}
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-[var(--doc-ink)]">
                    {item.quantity}
                    {item.unit ? ` ${item.unit}` : ""} × {formatMoney(item.unitPrice)}
                  </div>
                </div>
              ))}
            </div>
          ))}
          {ungroupedScopeLines.map((item) => (
            <div key={item.id} className="px-2.5 py-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                  {item.description && (
                    <div className="mt-0.5 whitespace-pre-line text-xs text-[var(--doc-muted)]">
                      {item.description}
                    </div>
                  )}
                </div>
                <div className="shrink-0 text-right text-xs font-semibold text-[var(--doc-ink)]">
                  {formatMoney(item.total)}
                </div>
              </div>
              <div className="mt-1 text-xs text-[var(--doc-ink)]">
                {item.quantity}
                {item.unit ? ` ${item.unit}` : ""} × {formatMoney(item.unitPrice)}
              </div>
            </div>
          ))}
        </div>

        {!compact && (
        <div className="hidden overflow-x-auto rounded-lg border border-[var(--doc-line)]  bg-[var(--doc-surface)]  sm:block">
          <table className="w-full text-xs text-[var(--doc-ink)]">
            <thead className="bg-[var(--doc-tint)]  text-[var(--doc-ink)]  border-b border-[var(--doc-line)]">
              <tr>
                <th className="px-2 py-1.5 text-left font-semibold uppercase tracking-wider">Item</th>
                <th className="px-2 py-1.5 text-center font-semibold uppercase tracking-wider">Qty</th>
                <th className="px-2 py-1.5 text-center font-semibold uppercase tracking-wider">Unit</th>
                <th className="px-2 py-1.5 text-right font-semibold uppercase tracking-wider">Price</th>
                <th className="px-2 py-1.5 text-right font-semibold uppercase tracking-wider">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--doc-line)]">
              {scopeGroups.map((group) => (
                <Fragment key={group.name}>
                  <tr className="bg-[var(--doc-tint)]">
                    <td colSpan={4} className="px-2 py-1.5 text-xs font-bold text-[var(--doc-ink)]">{group.name}</td>
                    <td className="px-2 py-1.5 text-right text-xs font-semibold text-[var(--doc-ink)]">{formatMoney(group.subtotal)}</td>
                  </tr>
                  {group.lines.map((item) => (
                    <tr key={item.id} className="hover:bg-[var(--doc-tint)]  transition-colors">
                      <td className="px-2 py-1.5 pl-4">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                        {item.description && (
                          <div
                            className={`${item.category === "other" ? "max-w-[60ch] whitespace-pre-line" : "max-w-[180px] truncate"} text-xs text-[var(--doc-muted)]`}
                            title={item.description}
                          >
                            {item.description}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.quantity}</td>
                      <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.unit ?? ""}</td>
                      <td className="px-2 py-1.5 text-right text-[var(--doc-ink)]">{formatMoney(item.unitPrice)}</td>
                      <td className="px-2 py-1.5 text-right font-semibold text-[var(--doc-ink)]">{formatMoney(item.total)}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {ungroupedScopeLines.map((item) => (
                <tr key={item.id} className="hover:bg-[var(--doc-tint)]  transition-colors">
                  <td className="px-2 py-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--doc-ink)]">{item.name}<span className="rounded-full bg-[var(--doc-tint)] px-1.5 py-px text-[11px] font-medium capitalize text-[var(--doc-muted)]">{item.category}</span></div>
                    {item.description && (
                      <div
                        className={`${item.category === "other" ? "max-w-[60ch] whitespace-pre-line" : "max-w-[180px] truncate"} text-xs text-[var(--doc-muted)]`}
                        title={item.description}
                      >
                        {item.description}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.quantity}</td>
                  <td className="px-2 py-1.5 text-center text-[var(--doc-ink)]">{item.unit ?? ""}</td>
                  <td className="px-2 py-1.5 text-right text-[var(--doc-ink)]">{formatMoney(item.unitPrice)}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-[var(--doc-ink)]">{formatMoney(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </>
  );
}
