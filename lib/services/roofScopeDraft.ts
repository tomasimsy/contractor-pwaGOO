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
