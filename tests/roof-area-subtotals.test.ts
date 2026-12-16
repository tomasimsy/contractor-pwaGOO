import { describe, it, expect } from "vitest";
import { roofAreaSubtotal, showsAreaSubtotals } from "../lib/services/areaSubtotals";
import { renderEstimateProposalHtml, type EstimateProposalData } from "../lib/pdf/estimateProposal";

describe("roofAreaSubtotal", () => {
  it("adds the area's repair cost and its line items", () => {
    expect(roofAreaSubtotal(500, [{ total: 120 }, { total: "30" }, { total: null }])).toBe(650);
  });
  it("treats a missing repair cost as zero", () => {
    expect(roofAreaSubtotal(null, [{ total: 80 }])).toBe(80);
  });
});

describe("showsAreaSubtotals", () => {
  it("is off for a single area", () => {
    expect(showsAreaSubtotals([900])).toBe(false);
  });
  it("is off when only one of several areas is priced", () => {
    expect(showsAreaSubtotals([900, 0, 0])).toBe(false);
  });
  it("is on when two or more areas are priced", () => {
    expect(showsAreaSubtotals([900, 250])).toBe(true);
  });
});

function area(id: string, repair: number) {
  return {
    id, area_name: id, estimated_repair_cost: repair, material_cost: repair, labor_cost: 0, tax: 0,
    quantity: 1, quantity_unit: null, location: null, defect: null, corrective_action: null,
    materials_included: null, measurements: null, notes: null, scope_items: null, sequence_number: 1,
  };
}

function data(areas: ReturnType<typeof area>[], lineItems: Array<Record<string, unknown>> = []): EstimateProposalData {
  return {
    estimate: { id: "e", estimate_number: "OSR-1", title: "Roof", created_at: "2026-10-01T00:00:00Z", estimate_type: "roofing", tax_rate: 0, markup: 0, discount: 0, deposit_amount: 0, terms_template: "custom" },
    client: { name: "Jane" }, propertyAddress: null, projectName: null, estimateItems: [],
    company: { default_deposit_percentage: 50, name: "OSR" } as unknown as EstimateProposalData["company"],
    roofingAreas: areas, roofingAreaPhotos: [], roofingAreaLineItems: lineItems,
    estimatePhotosByType: { before: [], after: [] }, photoUrl: (p: string) => p, origin: "http://localhost",
    subtotal: 0, taxAmount: 0, markupAmount: 0, discountAmount: 0, approvedChangeOrderTotal: 0,
    total: 0, contractTotal: 0, depositAmount: 0, totalMaterialCost: 0, totalLaborCost: 0,
  } as EstimateProposalData;
}

describe("estimate PDF area subtotals", () => {
  it("shows each area's subtotal when two areas are priced", () => {
    const html = renderEstimateProposalHtml(
      data([area("a1", 500), area("a2", 300)], [{ id: "l1", estimate_area_id: "a1", name: "Travel", total: 75, category: "travel", quantity: 1, unit_price: 75 }])
    ).bodyHtml;
    expect(html).toContain("Area 1 Subtotal");
    expect(html).toContain("$575.00");
    expect(html).toContain("Area 2 Subtotal");
  });
  it("shows no subtotal on a single-area estimate", () => {
    const html = renderEstimateProposalHtml(data([area("a1", 500)])).bodyHtml;
    expect(html).not.toContain("Subtotal</span>");
    expect(html).not.toContain("Area 1 Subtotal");
  });
  it("leaves it off the editable copy", () => {
    const html = renderEstimateProposalHtml(data([area("a1", 500), area("a2", 300)]), { editableCopy: true }).bodyHtml;
    expect(html).not.toContain("Area 1 Subtotal");
  });
});
