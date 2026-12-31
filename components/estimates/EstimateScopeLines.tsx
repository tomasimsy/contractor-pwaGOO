/**
 * The estimate's line items, read-only: rows on a phone, a table above that.
 * Shared by the estimate page and the quick-review drawer, which is narrow at
 * every screen size and so always asks for the rows (`compact`).
 */
import { Fragment } from "react";
import { formatMoney } from "@/lib/format";
import { calculateSubtotal } from "@/lib/services/financialCalculations";
import type { ScopeLine } from "@/lib/services/estimateService";

/** The line's name, its category in grey, and the description under them. */
function LineText({ item }: { item: ScopeLine }) {
  return (
    <>
      <div className="break-words font-semibold">
        {item.name} <span className="ml-1 text-xs font-normal capitalize text-[var(--doc-muted)]">{item.category}</span>
      </div>
      {item.description && <div className="mt-0.5 max-w-[60ch] whitespace-pre-line break-words text-xs text-[var(--doc-muted)]">{item.description}</div>}
    </>
  );
}

/** Phone and drawer row: the text with the total beside it, then the sum it came from. */
function LineRow({ item }: { item: ScopeLine }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <LineText item={item} />
        <div className="mt-0.5 text-xs tabular-nums text-[var(--doc-muted)]">
          {item.quantity}
          {item.unit ? ` ${item.unit}` : ""} × {formatMoney(item.unitPrice)}
        </div>
      </div>
      <div className="shrink-0 text-right font-semibold tabular-nums">{formatMoney(item.total)}</div>
    </div>
  );
}

function LineCells({ item }: { item: ScopeLine }) {
  return (
    <tr className="border-t border-[var(--doc-line)] align-top">
      <td className="py-2.5 pr-3"><LineText item={item} /></td>
      <td className="px-3 py-2.5 text-right">{item.quantity}</td>
      <td className="px-3 py-2.5">{item.unit ?? ""}</td>
      <td className="px-3 py-2.5 text-right">{formatMoney(item.unitPrice)}</td>
      <td className="py-2.5 pl-3 text-right font-semibold">{formatMoney(item.total)}</td>
    </tr>
  );
}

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

  const lastTh = "py-2 text-right font-medium";
  return (
    <>
      {/* Below `sm` a table squeezes the item column until names break
          mid-word, so each line gets the full width instead. */}
      <div className={`text-[13px] text-[var(--doc-ink)]${compact ? " rounded-lg border border-[var(--doc-line)] bg-[var(--doc-surface)] px-3" : " sm:hidden"}`}>
        {scopeGroups.map((group) => (
          <div key={group.name} className="border-b border-[var(--doc-line)] pt-2.5 last:border-b-0">
            <div className="flex items-baseline justify-between gap-3 text-sm font-semibold">
              <h3 className="min-w-0 break-words">{group.name}</h3>
              <span className="shrink-0 tabular-nums">{formatMoney(group.subtotal)}</span>
            </div>
            <div className="divide-y divide-[var(--doc-line)]">{group.lines.map((item) => <LineRow key={item.id} item={item} />)}</div>
          </div>
        ))}
        <div className="divide-y divide-[var(--doc-line)]">{ungroupedScopeLines.map((item) => <LineRow key={item.id} item={item} />)}</div>
      </div>

      {!compact && (
        <table className="w-full text-[13px] tabular-nums text-[var(--doc-ink)] max-sm:hidden">
          <thead className="text-xs text-[var(--doc-muted)]">
            <tr>
              <th scope="col" className="w-full py-2 text-left font-medium">Item</th>
              <th scope="col" className={`px-3 ${lastTh}`}>Qty</th>
              <th scope="col" className="px-3 py-2 text-left font-medium">Unit</th>
              <th scope="col" className={`px-3 ${lastTh}`}>Price</th>
              <th scope="col" className={`pl-3 ${lastTh}`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {scopeGroups.map((group) => (
              <Fragment key={group.name}>
                <tr className="border-t border-[var(--doc-line)] text-sm font-semibold">
                  <th scope="rowgroup" colSpan={4} className="pb-1.5 pt-4 text-left font-semibold">{group.name}</th>
                  <td className="pb-1.5 pl-3 pt-4 text-right">{formatMoney(group.subtotal)}</td>
                </tr>
                {group.lines.map((item) => <LineCells key={item.id} item={item} />)}
              </Fragment>
            ))}
            {ungroupedScopeLines.map((item) => <LineCells key={item.id} item={item} />)}
          </tbody>
        </table>
      )}
    </>
  );
}
