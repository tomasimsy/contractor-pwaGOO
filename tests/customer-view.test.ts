/** Customer pages and PDFs adjust to whatever data exists (lib/customerView.ts, portalImages.ts, Submit's photos). */
import { describe, expect, it } from "vitest";
import { DEFAULT_COMPANY_SETTINGS } from "../lib/company";
import { areaQuantity, customerCompany, customerGroupName, isNoteLine, isOtherAddress, joinFilled, photosNotInAreas } from "../lib/customerView";
import { REPORT_AREA, planAreaPhotos } from "../lib/fieldReports/defectAreas";
import { renderEstimateProposalHtml, type EstimateProposalData } from "../lib/pdf/estimateProposal";
import { logoStoragePath, portalLogoUrl } from "../lib/portalImages";

const data = (o: Record<string, unknown> = {}, estimate: Record<string, unknown> = {}) => ({
  estimate: { id: "e1-long-id", created_at: "2026-12-01T00:00:00Z", estimate_type: "roofing", ...estimate },
  client: null, propertyAddress: null, projectName: null, estimateItems: [], company: customerCompany(DEFAULT_COMPANY_SETTINGS),
  roofingAreas: [{ id: "a1", area_name: "Cracked boot", quantity: 1, defect: "Cracked boot" }], roofingAreaPhotos: [], roofingAreaLineItems: [],
  estimatePhotosByType: { before: [], after: [] }, photoUrl: (p: string) => `/p/${p}`, origin: "https://x",
  subtotal: 0, taxAmount: 0, markupAmount: 0, discountAmount: 0, approvedChangeOrderTotal: 0, total: 0, contractTotal: 0, depositAmount: 0, totalMaterialCost: 0, totalLaborCost: 0,
  ...o,
}) as unknown as EstimateProposalData;
const html = (d: EstimateProposalData) => renderEstimateProposalHtml(d).bodyHtml.replace(/<!--[\s\S]*?-->/g, "");

describe("estimate PDF with missing data", () => {
  it("leaves out every blank field instead of printing a placeholder", () => {
    const out = html(data());
    for (const s of ["No Photo", "No project overview", "No client", "Add your", "Your Company Name", "Prepared For", "Project Scope", "Quantity", "undefined", "null"]) expect(out).not.toContain(s);
    expect(out).toContain("Cracked boot");
  });
  it("shows only the side that has photos", () => {
    const out = html(data({ estimatePhotosByType: { before: [{ storage_path: "b.jpg" }], after: [] } }));
    expect(out).toContain("BEFORE");
    expect(out).not.toContain("AFTER");
  });
  it("hides the office's group label but keeps its lines and other groups", () => {
    const item = (name: string, group_name: string | null) => ({ name, group_name, quantity: 1, unit_price: 5, total: 5 });
    const out = html(data({ estimateItems: [item("Labor", REPORT_AREA), item("Siding", "Front")] }, { estimate_type: "standard" }));
    expect(out).not.toContain(REPORT_AREA);
    expect(out).toContain("Labor");
    expect(out).toContain("Front");
  });
  it("names an area only when nothing else describes it", () => {
    expect(html(data({ roofingAreas: [{ id: "a1", area_name: "Rear slope", quantity: 1 }] }))).toContain("1. Rear slope");
    expect(html(data({ roofingAreas: [{ id: "a1", area_name: "Rear slope", location: "North" }] }))).not.toContain("Rear slope");
  });
});

describe("customer view rules", () => {
  it("keeps real company details", () => {
    expect(customerCompany({ ...DEFAULT_COMPANY_SETTINGS, company_phone: "614" })).toMatchObject({ company_phone: "614", company_email: "" });
  });
  it("handles quantity, separators, groups and addresses", () => {
    expect([areaQuantity(1, null), areaQuantity(1, "SQ"), areaQuantity(3, null), areaQuantity(0, "SQ")]).toEqual([null, "1 SQ", "3", null]);
    expect(joinFilled(["a", " ", null, "b"])).toBe("a · b");
    expect([customerGroupName(REPORT_AREA), customerGroupName("Front")]).toEqual([null, "Front"]);
    expect(isOtherAddress("1 A St, Columbus, OH, 43215", "1 A St, Columbus, OH 43215")).toBe(false);
    expect(isOtherAddress("2 B St", null)).toBe(true);
  });
  it("does not show a photo twice", () => {
    expect(photosNotInAreas([{ storage_path: "a" }, { storage_path: "b" }], [{ storage_path: "a" }])).toEqual([{ storage_path: "b" }]);
  });
  it("only treats an uploaded logo as a stored file", () => {
    const up = "/api/company-documents/download?path=logos%2Fc1%2F1.png";
    expect(logoStoragePath(up)).toBe("logos/c1/1.png");
    expect(logoStoragePath("/api/company-documents/download?path=documents%2Fc1%2Fw9.pdf")).toBeNull();
    expect(portalLogoUrl("t", "https://cdn/x.png", "https://x")).toBe("https://cdn/x.png");
    expect(portalLogoUrl("t", up, "https://x")).toBe("https://x/api/portal/image?token=t&logo=1");
  });
});

describe("Submit files defect photos under their area", () => {
  const photo = (storage_path: string, defect_id: string | null, photo_type = "before") => ({ storage_path, defect_id, photo_type, display_order: 0 });
  it("adds new ones, retags changed ones, repeats nothing", () => {
    const plan = planAreaPhotos(
      [photo("new", "d1"), photo("same", "d1"), photo("changed", "d1", "after"), photo("loose", null)],
      new Map([["d1", "a1"]]),
      [{ id: "p1", estimate_area_id: "a1", storage_path: "same", photo_type: "before" }, { id: "p2", estimate_area_id: "a1", storage_path: "changed", photo_type: "before" }],
    );
    expect(plan.add.map((p) => p.storage_path)).toEqual(["new"]);
    expect(plan.retag).toEqual([{ id: "p2", photo_type: "after" }]);
  });
});

describe("text lines", () => {
  it("show without quantity or $0.00, until the office prices them", () => {
    const note = { name: "Open seam", description: "Found: Split.\nCorrected: Resealed.", category: "other", quantity: 1, unit_price: 0, total: 0 };
    const out = html(data({ estimateItems: [note] }, { estimate_type: "standard" }));
    expect(out).toContain("Corrected: Resealed.");
    expect(out.slice(out.indexOf("Open seam"), out.indexOf("Summary"))).not.toContain("$0.00");
    expect([isNoteLine(note), isNoteLine({ ...note, unit_price: 5 }), isNoteLine({ ...note, category: "labor" })]).toEqual([true, false, false]);
  });
});
