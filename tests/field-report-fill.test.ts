import { describe, expect, it } from "vitest";
import { parseSheet, sheetRates, defaultRates, tally } from "@/lib/fieldShorthand";
import { catalogItem } from "@/lib/fieldCatalog";
import { reportQuoteLines } from "@/lib/quickQuote";
import { defectAreaRows, planAreaUpdates, planRemovedDefects, planReportNotes, reportNotes, type AreaText, type OnEstimate, type Written } from "@/lib/fieldReports/defectAreas";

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

describe("removed defects and areas", () => {
  const area = { id: "a1", area_name: "Boot", defect: "Boot", location: null, corrective_action: null, sequence_number: 1, updated_by: null, area_total: 0 };
  const log = new Map([["a1", { defect_id: "d1", area_name: "Boot", defect: "Boot", corrective_action: null }]]);
  const d = { id: "d1", title: "Boot", found: null, corrected: null };

  it("takes a removed defect off unless the office priced it or wrote it", () => {
    const item = (o: Partial<OnEstimate> = {}): OnEstimate => ({ id: "a1", priced: false, title: "Boot", text: "Office words", defectId: "d1", ...o });
    const plan = (live: (typeof d)[], items: OnEstimate[]) => planRemovedDefects([d], live, items, (x) => [x.title]);
    expect(plan([], [item()])).toEqual({ off: ["a1"], left: [] });
    expect(plan([], [item({ priced: true })])).toEqual({ off: [], left: [d] });
    // No record of Submit writing it: only the defect's own text goes.
    expect(plan([], [item({ defectId: null, text: "Boot" })]).off).toEqual(["a1"]);
    expect(plan([], [item({ defectId: null })])).toEqual({ off: [], left: [d] });
    // Removed and added again under the same name: the old copy goes, one without a record belongs to the new one.
    expect(plan([{ ...d, id: "d2" }], [item(), item({ id: "a2", defectId: "d2" })]).off).toEqual(["a1"]);
    expect(plan([{ ...d, id: "d2" }], [item({ defectId: null, text: "Boot" })])).toEqual({ off: [], left: [] });
  });
  it("does not bring back an area the office removed", () => {
    expect(planAreaUpdates([d], [{ ...area, deleted_at: "2026-12-30" }], log)).toMatchObject({ updates: [], fresh: [], matched: [] });
  });
});

describe("defects on a standard estimate", () => {
  const defect = { id: "d1", title: "Open seam", found: "Seam split.", corrected: "Resealed." };
  const notes = reportNotes([defect], "Clean gutters", "Corrected");
  const seam = notes[1];
  const line = (o: Record<string, unknown> = {}) => ({ name: seam.name, description: seam.description, category: "other", unitPrice: 0, groupName: "From field report", ...o });

  it("labels what was found and the repair, and leaves blanks out", () => {
    expect(notes.map((n) => [n.name, n.description])).toEqual([["Scope of work", "Clean gutters"], ["Open seam", "Found: Seam split.\nCorrected: Resealed."]]);
    expect(reportNotes([{ title: "Rust", found: null, corrected: null }], " ", "Corrected")).toEqual([{ id: "", name: "Rust", description: null }]);
  });
  it("adds each once and replaces only Submit's own price lines", () => {
    const labor = line({ name: "Labor", description: null, category: "labor", unitPrice: 55 });
    const own = line({ name: "Siding", category: "material", groupName: null });
    const { kept, fresh } = planReportNotes([seam], [labor, own], []);
    expect([kept, fresh]).toEqual([[own], [seam]]);
    expect(planReportNotes([seam], [line()], [seam])).toMatchObject({ kept: [line()], fresh: [] });
  });
  it("updates wording, keeps the office's price and words", () => {
    const next = { ...seam, name: "Split seam", description: "Found: Worse." };
    expect(planReportNotes([next], [line({ unitPrice: 300, category: "material" })], [seam]).kept).toEqual([line({ unitPrice: 300, category: "material", name: "Split seam", description: "Found: Worse." })]);
    const edited = planReportNotes([next], [line({ description: "Office words" })], [seam]);
    expect(edited.kept[0]).toMatchObject({ name: "Split seam", description: "Office words" });
    expect(planReportNotes([seam], edited.kept, edited.record).kept[0]).toMatchObject({ name: "Open seam", description: "Office words" });
  });
  it("does not bring back a line the office removed, and drops one the agent removed", () => {
    expect(planReportNotes([seam], [], [seam])).toMatchObject({ kept: [], fresh: [] });
    expect(planReportNotes([], [line()], [seam]).kept).toEqual([]);
    expect(planReportNotes([], [line({ unitPrice: 300 })], [seam]).kept).toHaveLength(1);
  });
});
