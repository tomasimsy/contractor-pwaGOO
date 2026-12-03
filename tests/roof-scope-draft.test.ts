import { describe, it, expect } from "vitest";
import {
  createEmptyRoofScope,
  roofScopeReducer,
  toAreasUpdater,
  toAreaLineItemsUpdater,
} from "@/lib/services/roofScopeDraft";
import type { RoofingArea } from "@/lib/services/roofingAreaService";

const area = (id: string, areaName: string) => ({ id, areaName }) as unknown as RoofingArea;

describe("roofScopeReducer", () => {
  it("applies a value update", () => {
    const s = roofScopeReducer(createEmptyRoofScope(), {
      type: "setAreas",
      update: toAreasUpdater([area("a", "Front")]),
    });
    expect(s.areas.map((a) => a.id)).toEqual(["a"]);
  });

  it("applies an updater against the latest areas", () => {
    let s = createEmptyRoofScope();
    s = roofScopeReducer(s, { type: "setAreas", update: toAreasUpdater([area("a", "A")]) });
    s = roofScopeReducer(s, {
      type: "setAreas",
      update: toAreasUpdater((prev) => [...prev, area("b", "B")]),
    });
    expect(s.areas.map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("does not mutate previous state", () => {
    const before = createEmptyRoofScope();
    roofScopeReducer(before, { type: "setAreas", update: toAreasUpdater([area("a", "A")]) });
    expect(before.areas).toEqual([]);
  });

  it("updates line items per area without touching areas", () => {
    let s = roofScopeReducer(createEmptyRoofScope(), {
      type: "setAreas",
      update: toAreasUpdater([area("a", "A")]),
    });
    s = roofScopeReducer(s, {
      type: "setAreaLineItems",
      update: toAreaLineItemsUpdater((prev) => ({ ...prev, a: [] })),
    });
    expect(s.areaLineItems).toEqual({ a: [] });
    expect(s.areas).toHaveLength(1);
  });
});
