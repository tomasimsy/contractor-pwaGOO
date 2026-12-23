import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createRoofingAreaService } from "../lib/services/supabase/roofingAreaService";
import { typeAndAreas } from "../components/estimates/estimateStatus";

function clientReturning(data: unknown[]) {
  const query = { select: vi.fn(), in: vi.fn(), is: vi.fn(), order: vi.fn() };
  query.select.mockReturnValue(query);
  query.in.mockReturnValue(query);
  query.is.mockReturnValue(query);
  query.order.mockResolvedValue({ data, error: null });
  const from = vi.fn(() => query);
  return { client: { from } as unknown as SupabaseClient, from, query };
}

describe("roofingAreaService.listNamesForEstimates", () => {
  it("groups the names by estimate in one read, leaving deleted areas out", async () => {
    const { client, from, query } = clientReturning([
      { estimate_id: "a", area_name: "Front slope" },
      { estimate_id: "b", area_name: "Porch" },
      { estimate_id: "a", area_name: "Ridge" },
    ]);
    const names = await createRoofingAreaService(client).listNamesForEstimates(["a", "b", "c"]);
    expect(from).toHaveBeenCalledTimes(1);
    expect(query.in).toHaveBeenCalledWith("estimate_id", ["a", "b", "c"]);
    expect(query.is).toHaveBeenCalledWith("deleted_at", null);
    expect(Object.fromEntries(names)).toEqual({ a: ["Front slope", "Ridge"], b: ["Porch"] });
  });

  it("makes no request for an empty list", async () => {
    const { client, from } = clientReturning([]);
    expect((await createRoofingAreaService(client).listNamesForEstimates([])).size).toBe(0);
    expect(from).not.toHaveBeenCalled();
  });
});

describe("typeAndAreas", () => {
  it("names the areas of a roofing estimate", () => {
    expect(typeAndAreas("roofing", ["Front slope", "Ridge"])).toBe("Roofing · 2 areas: Front slope, Ridge");
    expect(typeAndAreas("roofing", ["Chimney"])).toBe("Roofing · 1 area: Chimney");
    expect(typeAndAreas("roofing", undefined)).toBe("Roofing");
    expect(typeAndAreas("standard", undefined)).toBe("Standard");
  });
});
