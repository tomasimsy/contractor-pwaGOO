"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/format";
import { NumberField } from "@/components/ui/NumberField";
import { useConfirmDialog } from "@/components/ui/useConfirmDialog";
import { Plus, Trash2, ChevronDown, FolderPlus, Pencil } from "lucide-react";
import type { EstimateLineItem } from "@/lib/services/estimateService";
import { calculateLineItemTotal, calculateSubtotal } from "@/lib/services/financialCalculations";
import { autoResizeTextarea } from "@/lib/autoResizeTextarea";
import { DEFAULT_LINE_ITEM_NAME } from "@/lib/services/lineItemDefaults";

export type DraftLineItem = Omit<EstimateLineItem, "id" | "total">;

const CATEGORIES: DraftLineItem["category"][] = ["material", "labor", "travel", "other"];
/** Categories offered for new and edited lines. "other" is kept only for legacy lines that already use it. */
const CHOICE_CATEGORIES: DraftLineItem["category"][] = ["material", "labor", "travel"];
const categoryChoices = (current: DraftLineItem["category"]) => (current === "other" ? CATEGORIES : CHOICE_CATEGORIES);
const UNITS: NonNullable<DraftLineItem["unit"]>[] = ["EA", "SF", "SQFT", "SQ", "LF", "FT", "HR", "DAY", "LS"];


type Entry = { item: DraftLineItem; index: number };

function blankItem(groupName: string | null = null): DraftLineItem {
  return { category: "material", name: "", description: null, quantity: 1, unitPrice: 0, unit: null, taxable: true, groupName };
}

/**
 * The shared line-item table for Create/Edit Estimate — the ONE place
 * this app edits estimate line items, matching contractor-pwa's single
 * unified estimate-form save path (lib/queries/estimates.ts) instead
 * of a parallel implementation. Every total shown here is derived via
 * financialCalculations.ts (calculateLineItemTotal/calculateSubtotal)
 * — this component never computes a total itself.
 *
 * Items with no `groupName` render as a flat list, exactly as every
 * estimate did before project grouping existed — including every
 * pre-existing estimate_items row, which has no groupName and needs
 * none. Items sharing a groupName render together under a collapsible
 * project header whose total is calculateSubtotal() over just that
 * group's items — never a separately stored/editable number, so it
 * can never drift from the items underneath it. `items` stays ONE
 * flat array throughout (same shape EstimateForm already saves) —
 * grouping is purely how this component chooses to render and edit
 * that array, not a different data structure.
 */
export function LineItemEditor({ items, onChange, cards = false, light = false }: { items: DraftLineItem[]; onChange: (items: DraftLineItem[]) => void; /** Always the card layout, for narrow columns. */ cards?: boolean; /** Light chip and group surfaces (estimate form on the document layout). */ light?: boolean }) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});

  function updateItem(index: number, changes: Partial<DraftLineItem>) {
    onChange(items.map((item, i) => (i === index ? { ...item, ...changes } : item)));
  }

  function removeItem(index: number) {
    onChange(items.filter((_, i) => i !== index));
  }

  function addItem(category: DraftLineItem["category"] = "material") {
    onChange([...items, { ...blankItem(), category }]);
  }

  function addProject() {
    const existingNames = new Set(items.filter((i) => i.groupName).map((i) => i.groupName));
    let name = "New Project";
    let n = 2;
    while (existingNames.has(name)) {
      name = `New Project ${n}`;
      n += 1;
    }
    onChange([...items, blankItem(name)]);
  }

  function addItemToGroup(groupName: string) {
    onChange([...items, blankItem(groupName)]);
  }

  const { ask, dialog } = useConfirmDialog();

  function renameGroup(oldName: string, newName: string) {
    onChange(items.map((item) => (item.groupName === oldName ? { ...item, groupName: newName } : item)));
  }

  async function removeGroup(groupName: string, count: number) {
    const confirmed = await ask({
      title: `Remove project "${groupName}"?`,
      message: `This removes its ${count} item${count === 1 ? "" : "s"}.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (confirmed === null) return;
    onChange(items.filter((item) => item.groupName !== groupName));
  }

  const ungrouped: Entry[] = items.map((item, index) => ({ item, index })).filter((e) => !e.item.groupName);

  const groupOrder: string[] = [];
  for (const item of items) {
    if (item.groupName && !groupOrder.includes(item.groupName)) groupOrder.push(item.groupName);
  }
  const groups = groupOrder.map((name) => ({
    name,
    entries: items.map((item, index) => ({ item, index })).filter((e) => e.item.groupName === name),
  }));

  const subtotal = calculateSubtotal(items.map((item) => ({ total: calculateLineItemTotal(item) })));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end">
        <div className={`text-xs font-medium text-muted-foreground ${light ? "" : "rounded-md border border-border/40 bg-muted/60 px-2.5 py-1"}`}>
          Items: <span className="font-semibold text-foreground">{items.length}</span>
        </div>
      </div>

      {items.length === 0 && (
        <div className="rounded-lg border border-border/80 bg-background px-3 py-8 text-center text-xs text-muted-foreground">
          No line items yet. Click &quot;Add Item&quot; or &quot;Add Project&quot; below to start building your estimate.
        </div>
      )}

      {ungrouped.length > 0 && <ItemRows entries={ungrouped} onUpdate={updateItem} onRemove={removeItem} cards={cards} />}

      {groups.map((group, groupIndex) => {
        const groupTotal = calculateSubtotal(group.entries.map((e) => ({ total: calculateLineItemTotal(e.item) })));
        const isCollapsed = collapsed[groupIndex] ?? false;
        return (
          // Keyed by position, NOT group.name: the name is a live-edited
          // text field, and a key that changes on every keystroke makes
          // React unmount/remount this whole block each time — which is
          // exactly what made the input lose focus after one character.
          // Position stays stable while typing; only add/remove project
          // changes it, which already re-renders this list anyway.
          <div key={groupIndex} className={`rounded-lg border border-border/70 ${light ? "bg-[#F8F9F7]" : "bg-muted/20"}`}>
            <div className="flex items-center gap-2 px-2.5 py-1.5">
              <button
                type="button"
                onClick={() => setCollapsed((c) => ({ ...c, [groupIndex]: !isCollapsed }))}
                aria-label={isCollapsed ? "Expand project" : "Collapse project"}
                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted/60"
              >
                <ChevronDown className={`size-3.5 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} />
              </button>
              {/* A visible border + pencil icon at rest — a borderless
                  field that only gained a border on hover/focus read as
                  plain text, not something you could click to rename. */}
              <div className="relative min-w-0 flex-1">
                <input
                  value={group.name}
                  onChange={(e) => renameGroup(group.name, e.target.value)}
                  placeholder="Project name"
                  className="w-full min-w-0 rounded-md border border-border/70 bg-background px-1.5 py-1 pr-6 text-xs font-semibold text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                />
                <Pencil className="pointer-events-none absolute right-1.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground/60" />
              </div>
              <span className="shrink-0 text-[10.5px] text-muted-foreground">
                {group.entries.length} item{group.entries.length === 1 ? "" : "s"}
              </span>
              <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">{formatMoney(groupTotal)}</span>
              <button
                type="button"
                onClick={() => removeGroup(group.name, group.entries.length)}
                aria-label="Remove project"
                className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-danger/10 hover:text-danger transition-colors"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>

            {!isCollapsed && (
              <div className="space-y-2 border-t border-border/60 px-2 pb-2 pt-2">
                {group.entries.length > 0 && <ItemRows entries={group.entries} onUpdate={updateItem} onRemove={removeItem} cards={cards} />}
                <button
                  type="button"
                  onClick={() => addItemToGroup(group.name)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-primary hover:bg-primary/10"
                >
                  <Plus className="size-3" /> Add Item
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* Footer Controls & Subtotal Breakdown */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-border/60">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => addItem("material")} className="inline-flex items-center gap-1.5 rounded-lg min-h-11 bg-[var(--doc-accent)] px-3.5 py-2 text-xs font-medium text-white hover:bg-[var(--doc-accent-hover)] sm:min-h-0 shadow-2xs transition-all">
            <Plus className="size-3.5 text-white" /> Add Item
          </button>
          {(["labor", "material", "travel"] as const).map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => addItem(category)}
              className="inline-flex items-center gap-1 min-h-11 rounded-lg border border-input bg-background px-3 py-2 text-xs sm:min-h-0 font-medium text-foreground hover:bg-muted transition-colors"
            >
              <Plus className="size-3" /> {DEFAULT_LINE_ITEM_NAME[category]}
            </button>
          ))}
          <button type="button" onClick={addProject} className="inline-flex items-center gap-1.5 min-h-11 rounded-lg border border-input bg-background px-3.5 py-2 text-xs sm:min-h-0 font-medium text-foreground hover:bg-muted transition-colors">
            <FolderPlus className="size-3.5" /> Add Project
          </button>
        </div>
        <div className={`flex items-center gap-2 text-xs ${light ? "" : "rounded-lg border border-border/50 bg-muted/40 px-3 py-1.5"}`}>
          <span className="text-muted-foreground">Subtotal:</span>
          <span className="font-semibold text-foreground text-sm">{formatMoney(subtotal)}</span>
        </div>
      </div>
      {dialog}
    </div>
  );
}

/** Text lines from the field report run over several lines. A one-line box would join them. */
function NoteField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <textarea
      ref={autoResizeTextarea}
      rows={2}
      value={value ?? ""}
      onChange={(e) => { onChange(e.target.value || null); autoResizeTextarea(e.target); }}
      placeholder="Shown on the PDF"
      aria-label="Description"
      className="w-full min-w-[180px] resize-none overflow-hidden rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
    />
  );
}

/** Renders one flat set of line-item rows (mobile cards + desktop
 * table) — shared by the ungrouped list and every project group, so
 * grouping never duplicates this markup. `entries` carry each item's
 * ORIGINAL index into the full flat array, so update/remove always
 * operate on the same single source of truth regardless of which
 * group (or no group) an item is currently rendered under. */
function ItemRows({ entries, onUpdate, onRemove, cards = false }: { entries: Entry[]; onUpdate: (index: number, changes: Partial<DraftLineItem>) => void; onRemove: (index: number) => void; cards?: boolean }) {
  return (
    <>
      {/* ---------- MOBILE: one card per line item ----------
          The table below has seven columns and fixed-width inputs
          (`w-20`, `w-24`, `min-w-[140px]`), which together overflow any
          phone and force sideways scrolling. Below `sm` the same fields
          stack full-width; from `sm` up the table renders unchanged.
          Same state, same handlers — only the arrangement differs. */}
      <div className={cards ? "space-y-2" : "space-y-2 sm:hidden"}>
        {cards && (
          <div className="hidden text-[10px] font-semibold uppercase tracking-wide text-muted-foreground sm:grid sm:grid-cols-[110px_minmax(0,2fr)_64px_84px_96px_96px_32px] sm:gap-2 sm:px-2">
            <span>Category</span>
            <span>Item</span>
            <span>Qty</span>
            <span>Unit</span>
            <span>Unit price</span>
            <span className="text-right">Total</span>
            <span />
          </div>
        )}
        {entries.map(({ item, index }) => (
          <div key={index} className="grid grid-cols-6 items-end gap-2 sm:grid-cols-[110px_minmax(0,2fr)_64px_84px_96px_96px_32px] rounded-lg border border-border/80 bg-background p-2 shadow-2xs">
            <select
              value={item.category}
              onChange={(e) => onUpdate(index, { category: e.target.value as DraftLineItem["category"] })}
              aria-label="Category"
              className="order-1 col-span-3 h-11 w-full min-w-0 rounded-md sm:h-auto border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 capitalize sm:order-none sm:col-span-1"
            >
              {categoryChoices(item.category).map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              value={item.name}
              onChange={(e) => onUpdate(index, { name: e.target.value })}
              placeholder={DEFAULT_LINE_ITEM_NAME[item.category]}
              aria-label="Item"
              className="order-4 col-span-6 h-11 w-full min-w-0 rounded-md sm:h-auto border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 sm:order-none sm:col-span-1"
            />
            <button
              type="button"
              onClick={() => onRemove(index)}
              aria-label="Remove line item"
              className="order-3 col-span-1 flex h-11 items-center sm:h-auto justify-center rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-danger/10 hover:text-danger sm:order-last"
            >
              <Trash2 className="size-4" />
            </button>
            <NumberField
              min="0"
              value={item.quantity}
              onValueChange={(n) => onUpdate(index, { quantity: n })}
              aria-label="Qty"
              className="order-5 col-span-2 h-11 w-full min-w-0 rounded-md sm:h-auto border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 sm:order-none sm:col-span-1"
            />
            <select
              value={item.unit ?? ""}
              onChange={(e) => onUpdate(index, { unit: (e.target.value || null) as DraftLineItem["unit"] })}
              aria-label="Unit"
              className="order-5 col-span-2 h-11 w-full min-w-0 rounded-md sm:h-auto border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 sm:order-none sm:col-span-1"
            >
              <option value="">—</option>
              {UNITS.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
            <NumberField
              min="0"
              value={item.unitPrice}
              onValueChange={(n) => onUpdate(index, { unitPrice: n })}
              aria-label="Unit price"
              className="order-5 col-span-2 h-11 w-full min-w-0 rounded-md sm:h-auto border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 sm:order-none sm:col-span-1"
            />
            <span className="order-2 col-span-2 self-center py-1.5 text-right text-xs font-semibold tabular-nums text-foreground sm:order-none sm:col-span-1">{formatMoney(calculateLineItemTotal(item))}</span>
            {item.category === "other" && (
              <div className="order-4 col-span-6 sm:order-last sm:col-span-7">
                <NoteField value={item.description} onChange={(description) => onUpdate(index, { description })} />
              </div>
            )}
          </div>
        ))}
      </div>

      <div className={cards ? "hidden" : "hidden overflow-x-auto rounded-lg border border-border/80 bg-background shadow-2xs sm:block"}>
        <table className="w-full text-sm">
          <thead className="bg-muted/60 border-b border-border/80">
            <tr>
              <th className="px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Category</th>
              <th className="px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Item</th>
              <th className="px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Description</th>
              <th className="px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Qty</th>
              <th className="px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Unit</th>
              <th className="px-2 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Unit Price</th>
              <th className="px-2 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total</th>
              <th className="px-2 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {entries.map(({ item, index }) => (
              <tr key={index} className="group hover:bg-muted/30 transition-colors">
                <td className="px-2 py-2">
                  <select
                    value={item.category}
                    onChange={(e) => onUpdate(index, { category: e.target.value as DraftLineItem["category"] })}
                    aria-label="Category"
                    className="w-full min-w-24 rounded-md border border-input bg-background px-1.5 py-1.5 text-xs font-medium capitalize outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                  >
                    {categoryChoices(item.category).map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-2">
                  <input
                    value={item.name}
                    onChange={(e) => onUpdate(index, { name: e.target.value })}
                    placeholder={DEFAULT_LINE_ITEM_NAME[item.category]}
                    aria-label="Item"
                    className="w-full min-w-[116px] rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                  />
                </td>
                <td className="px-2 py-2">
                  {item.category === "other" ? (
                    <NoteField value={item.description} onChange={(description) => onUpdate(index, { description })} />
                  ) : <input
                    value={item.description ?? ""}
                    onChange={(e) => onUpdate(index, { description: e.target.value || null })}
                    placeholder="Shown on the PDF"
                    aria-label="Description"
                    className="w-full min-w-[124px] rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                  />}
                </td>
                <td className="px-2 py-2">
                  <NumberField
                    min="0"
                    value={item.quantity}
                    onValueChange={(n) => onUpdate(index, { quantity: n })}
                    aria-label="Qty"
                    className="w-16 rounded-md border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                  />
                </td>
                <td className="px-2 py-2">
                  <select
                    value={item.unit ?? ""}
                    onChange={(e) => onUpdate(index, { unit: (e.target.value || null) as DraftLineItem["unit"] })}
                    aria-label="Unit"
                    className="w-[68px] rounded-md border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                  >
                    <option value="">—</option>
                    {UNITS.map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-2">
                  <NumberField
                    min="0"
                    value={item.unitPrice}
                    onValueChange={(n) => onUpdate(index, { unitPrice: n })}
                    aria-label="Unit price"
                    className="w-[84px] rounded-md border border-input bg-background px-2 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                  />
                </td>
                <td className="px-2 py-2 text-right text-xs font-semibold tabular-nums text-foreground">{formatMoney(calculateLineItemTotal(item))}</td>
                <td className="px-2 py-2 text-right">
                  <button type="button" onClick={() => onRemove(index)} aria-label="Remove line item" className="rounded-md p-1.5 text-muted-foreground hover:bg-danger/10 hover:text-danger transition-colors">
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
