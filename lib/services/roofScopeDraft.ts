/**
 * Roof-area scope state for the estimate form (Step 4 of the form rebuild).
 *
 * Kept apart from estimateDraft.ts on purpose: that helper stays free of
 * roof-area types, as agreed. The form holds both reducers. This one owns
 * the roof areas and each area's line items. Pure: no React, no I/O.
 *
 * Updates take the same updater form React's setState does, so the existing
 * `setX(prev => ...)` call sites keep working unchanged.
 */
import type { RoofingArea } from "./roofingAreaService";
import type { EstimateAreaLineItemCreateInput } from "./estimateAreaLineItemService";

/** A roof-area line item as the editor shows it (no area/company ids). */
export type RoofScopeLineItem = Omit<EstimateAreaLineItemCreateInput, "areaId" | "companyId">;

export interface RoofScopeDraft {
  areas: RoofingArea[];
  /** Keyed by area id. */
  areaLineItems: Record<string, RoofScopeLineItem[]>;
}

export type AreasUpdate = RoofingArea[] | ((prev: RoofingArea[]) => RoofingArea[]);
export type AreaLineItemsUpdate =
  | Record<string, RoofScopeLineItem[]>
  | ((prev: Record<string, RoofScopeLineItem[]>) => Record<string, RoofScopeLineItem[]>);

export type RoofScopeAction =
  | { type: "setAreas"; update: (prev: RoofingArea[]) => RoofingArea[] }
  | { type: "setAreaLineItems"; update: (prev: Record<string, RoofScopeLineItem[]>) => Record<string, RoofScopeLineItem[]> };

export function createEmptyRoofScope(): RoofScopeDraft {
  return { areas: [], areaLineItems: {} };
}

export function roofScopeReducer(state: RoofScopeDraft, action: RoofScopeAction): RoofScopeDraft {
  switch (action.type) {
    case "setAreas":
      return { ...state, areas: action.update(state.areas) };
    case "setAreaLineItems":
      return { ...state, areaLineItems: action.update(state.areaLineItems) };
  }
}

/** Turns a plain value or an updater into the updater the reducer applies. */
export function toAreasUpdater(next: AreasUpdate): (prev: RoofingArea[]) => RoofingArea[] {
  return typeof next === "function" ? next : () => next;
}

export function toAreaLineItemsUpdater(
  next: AreaLineItemsUpdate
): (prev: Record<string, RoofScopeLineItem[]>) => Record<string, RoofScopeLineItem[]> {
  return typeof next === "function" ? next : () => next;
}

/** Why this area can't be saved as typed, or null. Checked before anything is
 * saved, so a mistake never leaves a half-saved estimate behind. A row with no
 * name is fine: it is saved under its category's name. */
export function roofScopeProblem({ areas, areaLineItems }: RoofScopeDraft): string | null {
  for (const [i, area] of areas.entries()) {
    if (!area.areaName?.trim()) return `Roof area ${i + 1} needs a title.`;
    const problem = lineRowsProblem(areaLineItems[area.id] ?? []);
    if (problem) return `${area.areaName}: ${problem}`;
  }
  return null;
}

/** The same check for a plain list of rows (a standard estimate). */
export function lineRowsProblem(rows: Array<{ quantity: number; unitPrice: number }>): string | null {
  const bad = rows.findIndex((r) => !(r.quantity > 0) || !(r.unitPrice >= 0));
  if (bad < 0) return null;
  return rows[bad].quantity > 0
    ? `row ${bad + 1} can't have a negative price.`
    : `row ${bad + 1} needs a quantity above zero.`;
}

/** Areas from a leftover draft that already belong to a saved estimate get new
 * ids, so saving the draft never changes that other estimate. */
export function detachSavedAreas({ areas, areaLineItems }: RoofScopeDraft): RoofScopeDraft {
  const items = { ...areaLineItems };
  const detached = areas.map((area) => {
    if (!area.companyId) return area;
    const id = crypto.randomUUID();
    items[id] = items[area.id] ?? [];
    delete items[area.id];
    return { ...area, id, estimateId: "", companyId: "" };
  });
  return { areas: detached, areaLineItems: items };
}
