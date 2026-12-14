import { describe, it, expect } from "vitest";
import { renderEstimateProposalHtml, type EstimateProposalData } from "../lib/pdf/estimateProposal";

/**
 * The customer PDF should not repeat the same totals over and over, and
 * Terms & Conditions are switched off for now
 * (SHOW_TERMS_ON_CUSTOMER_PROPOSAL in lib/estimateTerms.ts).
 */
function data(overrides: Partial<EstimateProposalData> = {}, estimate: Record<string, unknown> = {}): EstimateProposalData {
  return {
    estimate: {
      id: "est-1", estimate_number: "OSR-7", title: "Kitchen", description: "Scope", created_at: "2026-10-01T00:00:00Z",
      estimate_type: "standard", tax_rate: 0, markup: 0, discount: 0, deposit_amount: 0, terms_template: "custom",
      ...estimate,
    },
    client: { name: "Jane Client" },
    propertyAddress: null,
    projectName: null,
    estimateItems: [{ name: "Cabinets", quantity: 1, unit_price: 4321, total: 4321 }],
    company: { default_deposit_percentage: 50, company_name: "OSR" },
    roofingAreas: [],
    roofingAreaPhotos: [],
    roofingAreaLineItems: [],
    estimatePhotosByType: { before: [], after: [] },
    photoUrl: (p: string) => `/photo/${p}`,
    origin: "http://localhost:3000",
    subtotal: 4321, taxAmount: 0, markupAmount: 0, discountAmount: 0, approvedChangeOrderTotal: 0,
    total: 4321, contractTotal: 4321, depositAmount: 2160.5, totalMaterialCost: 0, totalLaborCost: 0,
    ...overrides,
  } as unknown as EstimateProposalData;
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("customer proposal PDF", () => {
  it("prints the deposit once, not as both 'Due Today' and 'Deposit Required'", () => {
    const { bodyHtml } = renderEstimateProposalHtml(data());
    expect(count(bodyHtml, "$2,160.50")).toBe(1);
    expect(bodyHtml).not.toContain("Due Today");
  });

  it("has no Contract Total bar at the top and skips a Subtotal equal to the Total", () => {
    const { bodyHtml } = renderEstimateProposalHtml(data());
    expect(bodyHtml).not.toContain("Contract Total");
    expect(bodyHtml).not.toContain("<span>Subtotal</span>");
    // unit price + line total in the item row, then the Total once
    expect(count(bodyHtml, "$4,321.00")).toBe(3);
  });

  it("shows Subtotal when tax sits between it and the Total", () => {
    const { bodyHtml } = renderEstimateProposalHtml(data({ taxAmount: 100, total: 4421, contractTotal: 4421 }, { tax_rate: 2.3 }));
    expect(bodyHtml).toContain("<span>Subtotal</span>");
  });

  it("leaves out Terms & Conditions but keeps the signature section", () => {
    const { bodyHtml } = renderEstimateProposalHtml(data());
    expect(bodyHtml).not.toContain("Standard Terms and Conditions");
    expect(bodyHtml).toContain("Customer Acceptance &amp; Signature");
  });

  it("notes a new total that waits for, or got, the customer's approval", () => {
    const sig = { type: "type", value: "Jane", date: "2026-10-02T00:00:00Z" };
    const pending = renderEstimateProposalHtml(data({}, { total: 4321, signature: { ...sig, pendingTotal: { total: 4321, requestedAt: "2026-10-05T00:00:00Z" } } })).bodyHtml;
    expect(pending).toContain("waiting for the customer");
    const approved = renderEstimateProposalHtml(data({}, { total: 4321, signature: { ...sig, approvedTotals: [{ total: 4321, at: "2026-10-06T00:00:00Z" }] } })).bodyHtml;
    expect(approved).toContain("approved by the customer");
    const plain = renderEstimateProposalHtml(data({}, { total: 4321, signature: sig })).bodyHtml;
    expect(plain).not.toContain("New total");
  });
});
