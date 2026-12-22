import { describe, expect, it } from "vitest";
import { parseSheet, sheetRates, defaultRates, tally } from "@/lib/fieldShorthand";
import { catalogItem } from "@/lib/fieldCatalog";
import { reportQuoteLines } from "@/lib/quickQuote";
import { defectAreaRows } from "@/lib/fieldReports/defectAreas";

describe("submit fills the estimate", () => {
  it("turns the Scope sheet into one line per entry plus labor and travel, matching the office summary total", () => {
    const p = parseSheet(["Replaced boot", "m 145", "2 i @ 75", "1 i = 150", "2 15882", "labor 6 @ 65", "travel 1.5"].join("\n"), catalogItem);
    const r = sheetRates(p, { ...defaultRates(2), travelRate: 55 });
    const lines = reportQuoteLines(p, r);
    expect(lines.map((l) => [l.name, l.quantity, l.unitPrice])).toEqual([
      ["Materials", 1, 145],
      ["Item", 2, 75],
      ["Items", 1, 150],
      [catalogItem("15882")!.name, 2, catalogItem("15882")!.price],
      ["Labor (2 Techs x 6 Hours)", 12, 65],
      ["Travel (2 Techs x 1.5 Hours)", 3, 55],
    ]);
    expect(lines[4].description).toBeNull();
    const sum = Math.round(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0) * 100) / 100;
    expect(sum).toBe(tally(p, r).total);
  });

  it("adds only defects the estimate doesn't have yet", () => {
    const rows = defectAreaRows(
      [{ title: "Cracked boot", found: "split", corrected: "replaced" }, { title: "Loose flashing", found: null, corrected: null }],
      [{ defect: "cracked boot ", sequence_number: 3 }],
      "e1", "c1",
    );
    expect(rows.map((r) => [r.area_name, r.sequence_number, r.area_total])).toEqual([["Loose flashing", 4, 0]]);
  });
});
