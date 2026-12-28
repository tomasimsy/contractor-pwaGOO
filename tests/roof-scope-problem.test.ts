import { describe, expect, it } from "vitest";
import { detachSavedAreas, lineRowsProblem, roofScopeProblem, type RoofScopeLineItem } from "@/lib/services/roofScopeDraft";
import { createSupabaseEstimateAreaLineItemService } from "@/lib/services/supabase/estimateAreaLineItemService";
import { createValidationService } from "@/lib/services/validationService";
import type { RoofingArea } from "@/lib/services/roofingAreaService";
import type { SupabaseClient } from "@supabase/supabase-js";

const area = (id: string, over: Partial<RoofingArea> = {}) => ({ id, areaName: "Front slope", companyId: "", ...over }) as RoofingArea;
const row = (over: Partial<RoofScopeLineItem> = {}) => ({ category: "labor", name: "", quantity: 1, unitPrice: 500, ...over }) as RoofScopeLineItem;

describe("checks before an estimate is saved", () => {
  it("accepts a row with no name", () => {
    expect(roofScopeProblem({ areas: [area("a")], areaLineItems: { a: [row()] } })).toBeNull();
  });
  it("refuses a zero quantity, a negative price and an untitled area", () => {
    expect(roofScopeProblem({ areas: [area("a")], areaLineItems: { a: [row(), row({ quantity: 0 })] } })).toBe("Front slope: row 2 needs a quantity above zero.");
    expect(lineRowsProblem([row({ unitPrice: -1 })])).toBe("row 1 can't have a negative price.");
    expect(roofScopeProblem({ areas: [area("a", { areaName: " " })], areaLineItems: {} })).toBe("Roof area 1 needs a title.");
  });
  it("ignores rows of an area that was removed", () => {
    expect(roofScopeProblem({ areas: [], areaLineItems: { gone: [row({ quantity: 0 })] } })).toBeNull();
  });
});

it("a leftover draft never keeps the ids of areas saved on another estimate", () => {
  const out = detachSavedAreas({ areas: [area("old", { companyId: "co", estimateId: "e1" }), area("new")], areaLineItems: { old: [row()], new: [] } });
  expect(out.areas[0].id).not.toBe("old");
  expect(out.areas[0]).toMatchObject({ estimateId: "", companyId: "" });
  expect(out.areaLineItems[out.areas[0].id]).toHaveLength(1);
  expect(out.areas[1].id).toBe("new");
});

it("saves an unnamed roof area row under its category's name", async () => {
  const inserted: Array<{ name: string }> = [];
  const supabase = {
    from: () => ({
      delete: () => ({ eq: async () => ({ error: null }) }),
      insert: (rows: Array<{ name: string }>) => ({ select: async () => { inserted.push(...rows); return { data: rows, error: null }; } }),
    }),
  } as unknown as SupabaseClient;
  const service = createSupabaseEstimateAreaLineItemService(supabase, createValidationService());
  await service.replaceForArea("a", "co", [{ ...row(), areaId: "a", companyId: "co" }]);
  expect(inserted.map((r) => r.name)).toEqual(["Labor"]);
});
