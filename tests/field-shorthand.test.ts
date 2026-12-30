import { describe, expect, it } from "vitest";
import { addSheetLine, parseSheet, sheetRates, summaryText, tally, defaultRates, parseRates } from "@/lib/fieldShorthand";
import { catalogItem } from "@/lib/fieldCatalog";

describe("field shorthand", () => {
  it("parses materials, items, SKUs, pairs and notes", () => {
    const p = parseSheet(["m 145", "2 i @ 75", "1 i = 150", "2 15882", "Defect: x", "Fix: y", "Replaced boot", "", "Total: $9"].join("\n"), catalogItem);
    expect(p.tags).toEqual(["MAT", "ITEM", "ITEM", "SKU", "PAIR", "PAIR", "NOTE", "", "SKIP"]);
    expect(p.materials).toBe(145);
    expect(p.items).toBe(150 + 150 + 2 * 31.75);
    expect(p.notes).toEqual(["Defect: x", "Fix: y", "Replaced boot"]);
  });

  it("accepts $ and thousands commas", () => {
    const p = parseSheet("m $1,200.50\n2 i @ $75", catalogItem);
    expect(p.materials).toBe(1200.5);
    expect(p.items).toBe(150);
  });

  it("flags unknown SKUs instead of making them notes", () => {
    const p = parseSheet("2 99999\n2 shingle", catalogItem);
    expect(p.tags).toEqual(["?", "NOTE"]);
    expect(p.unknownSkus).toEqual(["99999"]);
  });

  it("skips a pasted summary", () => {
    const p = parseSheet("Materials: $10\nLabor (2 techs x 3 hrs) $55 = $330.00\nTravel (2 techs x 1 hr) $55 = $110.00\nTotal: $450", catalogItem);
    expect(p.tags.every((t) => t === "SKIP")).toBe(true);
  });

  it("tallies labor and travel per tech", () => {
    const p = parseSheet("m 100", catalogItem);
    const r = { ...defaultRates(2), laborHours: 3, travelHours: 1 };
    const t = tally(p, r);
    expect(t).toEqual({ materials: 100, labor: 330, travel: 110, total: 540 });
    expect(summaryText(p, r, t)).toContain("Labor: 2 Techs x 3 Hrs x $55 = $330.00");
    expect(summaryText(p, r, t)).toContain("Total: $540.00");
  });

  it("reads saved rates with defaults", () => {
    expect(parseRates(null, 3).techs).toBe(3);
    expect(parseRates({ laborHours: 4 }, 0)).toMatchObject({ techs: 1, laborHours: 4, laborRate: 55 });
  });
});

describe("labor / travel lines", () => {
  it("parse hours and optional rate, tag LAB / TRV", () => {
    const p = parseSheet(["labor 6 @ 65", "travel 1.5", "labor 2 hrs", "Labor (2 techs x 3 hrs) $55 = $330"].join("\n"), catalogItem);
    expect(p.tags).toEqual(["LAB", "TRV", "LAB", "SKIP"]);
    expect(p.laborHours).toBe(8);
    expect(p.laborRate).toBe(65);
    expect(p.travelHours).toBe(1.5);
    expect(p.travelRate).toBeNull();
  });

  it("override Rates & hours in the tally", () => {
    const p = parseSheet("labor 6 @ 65\ntravel 1 @ $50/hr", catalogItem);
    const r = sheetRates(p, { ...defaultRates(2), laborHours: 1, travelHours: 9 });
    expect(r).toMatchObject({ techs: 2, laborHours: 6, laborRate: 65, travelHours: 1, travelRate: 50 });
    expect(tally(p, r)).toMatchObject({ labor: 780, travel: 100, total: 880 });
  });

  it("leave Rates & hours alone when no lines", () => {
    const base = { ...defaultRates(1), laborHours: 3 };
    expect(sheetRates(parseSheet("m 10", catalogItem), base)).toEqual(base);
  });
});

describe("addSheetLine", () => {
  it("puts a button's line on its own row, and the parser reads it", () => {
    const body = addSheetLine(addSheetLine("Replaced boot\n\n", "m 86.40"), "labor 3");
    expect(body).toBe("Replaced boot\nm 86.40\nlabor 3");
    const p = parseSheet(body, catalogItem);
    expect([p.materials, p.laborHours, p.notes]).toEqual([86.4, 3, ["Replaced boot"]]);
    expect(addSheetLine("", "travel 1.5")).toBe("travel 1.5");
  });
});
