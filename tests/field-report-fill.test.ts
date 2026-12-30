import { describe, expect, it } from "vitest";
import { parseSheet, sheetRates, defaultRates, tally } from "@/lib/fieldShorthand";
import { catalogItem } from "@/lib/fieldCatalog";
import { reportQuoteLines } from "@/lib/quickQuote";
import { defectAreaRows, planAreaUpdates, type AreaText, type Written } from "@/lib/fieldReports/defectAreas";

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

  it("puts what was found under Defect, never under Location", () => {
    const [row] = defectAreaRows([{ title: "Cracked boot", found: "Boot is split.", corrected: null }], [], "e1", "c1");
    expect(row.defect).toBe("Cracked boot\nBoot is split.");
    expect(row).not.toHaveProperty("location");
  });
});

describe("submitting again", () => {
  const area = (o: Partial<AreaText> = {}): AreaText => ({
    id: "a1", area_name: "Cracked boot", defect: "Cracked boot\nsplit", location: null, corrective_action: "Replace it", sequence_number: 1, updated_by: null, ...o,
  });
  const wrote: Written = { defect_id: "d1", area_name: "Cracked boot", defect: "Cracked boot\nsplit", corrective_action: "Replace it" };
  const log = new Map([["a1", wrote]]);
  const defect = { id: "d1", title: "Cracked boot", found: "Boot is split at the vent.", corrected: "Install new boot." };

  it("updates wording the office has not touched, even after the office priced the area", () => {
    const { updates, fresh } = planAreaUpdates([defect], [area({ updated_by: "office" })], log);
    expect(fresh).toEqual([]);
    expect(updates[0].changes).toEqual({ defect: "Cracked boot\nBoot is split at the vent.", corrective_action: "Install new boot." });
  });
  it("keeps a box the office rewrote, now and on every later submit", () => {
    const office = area({ corrective_action: "Office wording", updated_by: "office" });
    const first = planAreaUpdates([defect], [office], log).updates[0];
    expect(first.changes).toEqual({ defect: "Cracked boot\nBoot is split at the vent." });
    const next = planAreaUpdates([{ ...defect, corrected: "Third try" }], [{ ...office, ...first.changes, updated_by: null }], new Map([["a1", first.written]]));
    expect(next.updates).toEqual([]);
  });
  it("follows a renamed defect instead of adding it twice", () => {
    const { updates, fresh } = planAreaUpdates([{ ...defect, title: "Failed pipe boot" }], [area()], log);
    expect(fresh).toEqual([]);
    expect(updates[0].changes.area_name).toBe("Failed pipe boot");
  });
  it("moves Found out of Location on older areas nobody edited, and leaves edited ones alone", () => {
    const old = area({ defect: "Cracked boot", location: "split" });
    expect(planAreaUpdates([defect], [old], new Map()).updates[0].changes.location).toBeNull();
    expect(planAreaUpdates([defect], [{ ...old, updated_by: "office" }], new Map())).toMatchObject({ updates: [], fresh: [] });
  });
  it("never clears a location the office typed, and does nothing when nothing changed", () => {
    expect(planAreaUpdates([defect], [area({ location: "NE corner" })], log).updates[0].changes).not.toHaveProperty("location");
    expect(planAreaUpdates([{ id: "d1", title: "Cracked boot", found: "split", corrected: "Replace it" }], [area()], log).updates).toEqual([]);
  });
});
