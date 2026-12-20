import { describe, expect, it } from "vitest";
import { buildQuoteLines, mapUnit, quoteTotals } from "@/lib/quickQuote";
import { CATALOG, catalogItem, searchCatalog } from "@/lib/fieldCatalog";

describe("quick quote", () => {
  it("loads the full catalog with cost", () => {
    expect(CATALOG).toHaveLength(121);
    expect(catalogItem("15827")).toMatchObject({ price: 1.57, cost: 0.57 });
  });
  it("searches by every word", () => {
    expect(searchCatalog("mesh 12").map((i) => i.id)).toContain("15827");
  });
  it("maps units", () => {
    expect(mapUnit("FT.")).toEqual({ unit: "FT", note: null });
    expect(mapUnit("Gallon")).toEqual({ unit: "EA", note: "Per gallon" });
  });
  it("builds material, labor and travel lines", () => {
    const input = { materials: [{ sku: "15827", quantity: 10 }], techs: 2, laborHours: 3, travelHours: 1, rate: 55 };
    const lines = buildQuoteLines(input);
    expect(lines.map((l) => [l.category, l.quantity, l.unitPrice])).toEqual([["material", 10, 1.57], ["labor", 6, 55], ["travel", 2, 55]]);
    expect(quoteTotals(input)).toEqual({ sell: 15.7 + 8 * 55, cost: 5.7 });
  });
});
