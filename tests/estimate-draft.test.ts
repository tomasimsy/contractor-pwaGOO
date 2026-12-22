import { describe, it, expect } from "vitest";
import {
  createEmptyEstimateDraft,
  estimateDraftReducer,
  calculateEstimate,
  draftFromEstimate,
  projectsForClient,
  validateEstimateDraft,
  type EstimateDraft,
} from "@/lib/services/estimateDraft";
import { calculateDocumentTotal } from "@/lib/services/financialCalculations";

function lineRow(id: string, description: string, quantity: number, unitPrice: number) {
  return { id, category: "material" as const, name: description, description, quantity, unitPrice, unit: null, taxable: false, groupName: null };
}

function draftWith(overrides: Partial<EstimateDraft>): EstimateDraft {
  return {
    ...createEmptyEstimateDraft(),
    clientId: "client-1",
    title: "Kitchen remodel",
    ...overrides,
  };
}

describe("estimateDraftReducer", () => {
  it("does not mutate the previous state", () => {
    const before = draftWith({});
    const snapshot = JSON.parse(JSON.stringify(before));
    estimateDraftReducer(before, { type: "setTitle", value: "New" });
    estimateDraftReducer(before, {
      type: "addLineItem",
      item: lineRow("a", "x", 1, 5),
    });
    expect(before).toEqual(snapshot);
  });

  it("returns the same object for an unknown line item id", () => {
    const state = draftWith({});
    expect(
      estimateDraftReducer(state, { type: "removeLineItem", id: "missing" })
    ).toBe(state);
    expect(
      estimateDraftReducer(state, {
        type: "updateLineItem",
        id: "missing",
        patch: { unitPrice: 9 },
      })
    ).toBe(state);
  });

  it("adds, updates and removes line items by id", () => {
    let s = draftWith({});
    s = estimateDraftReducer(s, {
      type: "addLineItem",
      item: lineRow("a", "Tile", 2, 10),
    });
    s = estimateDraftReducer(s, {
      type: "addLineItem",
      item: lineRow("b", "Grout", 1, 4),
    });
    s = estimateDraftReducer(s, {
      type: "updateLineItem",
      id: "a",
      patch: { unitPrice: 12 },
    });
    expect(s.lineItems.map((li) => [li.id, li.unitPrice])).toEqual([
      ["a", 12],
      ["b", 4],
    ]);
    s = estimateDraftReducer(s, { type: "removeLineItem", id: "b" });
    expect(s.lineItems.map((li) => li.id)).toEqual(["a"]);
  });

  it("sets the scalar fields", () => {
    let s = draftWith({});
    s = estimateDraftReducer(s, { type: "setMarkup", value: 10 });
    s = estimateDraftReducer(s, { type: "setDiscount", value: 5 });
    s = estimateDraftReducer(s, { type: "setTaxRate", value: 8 });
    s = estimateDraftReducer(s, { type: "setDeposit", value: 50 });
    s = estimateDraftReducer(s, { type: "setEstimateType", value: "roofing" });
    expect(s).toMatchObject({
      markup: 10,
      discount: 5,
      taxRate: 8,
      depositAmount: 50,
      estimateType: "roofing",
    });
  });
});

describe("calculateEstimate", () => {
  it("matches calculateDocumentTotal for a standard estimate", () => {
    const draft = draftWith({
      lineItems: [
        lineRow("a", "Tile", 2, 100),
        lineRow("b", "Labor", 3, 50),
      ],
      markup: 20,
      discount: 10,
      taxRate: 8.25,
      depositAmount: 100,
    });
    const calc = calculateEstimate(draft);
    const expected = calculateDocumentTotal(350, 20, 10, 8.25);
    expect(calc.subtotal).toBe(350);
    expect(calc.taxedBase).toBe(expected.taxedBase);
    expect(calc.tax).toBeCloseTo(expected.tax, 10);
    expect(calc.total).toBeCloseTo(expected.total, 10);
  });

  it("uses roofingSubtotal instead of line items for roofing estimates", () => {
    const draft = draftWith({
      estimateType: "roofing",
      roofingSubtotal: 1000,
      lineItems: [lineRow("a", "Ignored", 9, 9)],
      taxRate: 10,
    });
    const calc = calculateEstimate(draft);
    expect(calc.subtotal).toBe(1000);
    expect(calc.total).toBeCloseTo(1100, 10);
  });

  it("floors balanceDue at zero when the deposit exceeds the total", () => {
    const calc = calculateEstimate(
      draftWith({
        lineItems: [lineRow("a", "x", 1, 100)],
        depositAmount: 500,
      })
    );
    expect(calc.balanceDue).toBe(0);
  });

  it("computes balanceDue as total minus deposit", () => {
    const calc = calculateEstimate(
      draftWith({
        lineItems: [lineRow("a", "x", 1, 300)],
        depositAmount: 100,
      })
    );
    expect(calc.balanceDue).toBe(200);
  });

  it("returns zeros for an empty draft", () => {
    const calc = calculateEstimate(createEmptyEstimateDraft());
    expect(calc).toMatchObject({ subtotal: 0, total: 0, balanceDue: 0, tax: 0 });
  });
});

describe("validateEstimateDraft", () => {
  it("passes a valid draft", () => {
    const draft = draftWith({
      lineItems: [lineRow("a", "x", 1, 100)],
    });
    expect(validateEstimateDraft(draft)).toEqual([]);
  });

  it("requires a title", () => {
    const issues = validateEstimateDraft(draftWith({ title: "   " }));
    expect(issues.map((i) => i.field)).toContain("title");
  });

  it("requires a client or a project", () => {
    const issues = validateEstimateDraft(draftWith({ clientId: "" }));
    expect(issues.map((i) => i.field)).toContain("client");
  });

  it("requires a property when the client has several and no project is set", () => {
    const draft = draftWith({ propertyId: "" });
    expect(
      validateEstimateDraft(draft, { clientPropertyCount: 2 }).map((i) => i.field)
    ).toContain("property");
    expect(
      validateEstimateDraft(draft, { clientPropertyCount: 1 }).map((i) => i.field)
    ).not.toContain("property");
    expect(
      validateEstimateDraft(
        draftWith({ projectId: "p1", propertyId: "" }),
        { clientPropertyCount: 2 }
      ).map((i) => i.field)
    ).not.toContain("property");
  });

  it("rejects a negative total", () => {
    const issues = validateEstimateDraft(
      draftWith({
        lineItems: [lineRow("a", "x", 1, 100)],
        discount: 150,
      })
    );
    expect(issues.map((i) => i.field)).toContain("total");
  });

  it("rejects a discount larger than subtotal plus markup", () => {
    const issues = validateEstimateDraft(
      draftWith({
        lineItems: [lineRow("a", "x", 1, 100)],
        discount: 101,
      })
    );
    expect(issues.map((i) => i.field)).toContain("discount");
  });

  it("rejects a deposit above the total", () => {
    const issues = validateEstimateDraft(
      draftWith({
        lineItems: [lineRow("a", "x", 1, 100)],
        depositAmount: 101,
      })
    );
    expect(issues.map((i) => i.field)).toContain("deposit");
  });

  it("returns every issue at once, not just the first", () => {
    const issues = validateEstimateDraft(
      draftWith({ title: "", clientId: "", projectId: "" })
    );
    expect(issues.map((i) => i.field).sort()).toEqual(["client", "title"]);
  });
});

describe("draftFromEstimate", () => {
  it("seeds an empty draft for a new standard estimate", () => {
    const d = draftFromEstimate(undefined);
    expect(d).toMatchObject({ estimateType: "standard", title: "", markup: 0, depositAmount: 0, clientId: "" });
  });

  it("uses roofing for a new Roof V2 estimate and the URL project", () => {
    const d = draftFromEstimate(undefined, { roofV2: true, urlProjectId: "p9" });
    expect(d).toMatchObject({ estimateType: "roofing", projectId: "p9" });
  });

  it("copies saved fields from an existing estimate", () => {
    const d = draftFromEstimate({
      estimateType: "standard",
      clientId: "c1",
      projectId: "p1",
      title: "Deck",
      description: "Rebuild",
      profileId: "pr1",
      termsTemplate: "roofing",
      markup: 10,
      discount: 5,
      taxRate: 7,
      depositAmount: 100,
    } as never);
    expect(d).toMatchObject({
      estimateType: "standard",
      clientId: "c1",
      projectId: "p1",
      title: "Deck",
      description: "Rebuild",
      profileId: "pr1",
      termsTemplate: "roofing",
      markup: 10,
      discount: 5,
      taxRate: 7,
      depositAmount: 100,
    });
  });
});

describe("setTermsTemplate action", () => {
  it("changes only the terms template", () => {
    const before = createEmptyEstimateDraft();
    const after = estimateDraftReducer(before, { type: "setTermsTemplate", value: "home_remodel" });
    expect(after.termsTemplate).toBe("home_remodel");
    expect({ ...after, termsTemplate: before.termsTemplate }).toEqual(before);
  });
});

describe("restoreDraft action", () => {
  it("replaces the whole draft with the given one", () => {
    const before = draftWith({ title: "Old" });
    const next = draftWith({ title: "Restored", lineItems: [lineRow("a", "x", 1, 5)] });
    expect(estimateDraftReducer(before, { type: "restoreDraft", draft: next })).toEqual(next);
  });
});

describe("projectsForClient", () => {
  const projects = [
    { id: "p1", clientId: "maria" },
    { id: "p2", clientId: "steve" },
    { id: "p3", clientId: null },
  ];
  it("offers only the client's projects and ones with no client", () => {
    expect(projectsForClient(projects, "maria").map((p) => p.id)).toEqual(["p1", "p3"]);
  });
  it("offers every project before a client is chosen", () => {
    expect(projectsForClient(projects, "")).toEqual(projects);
  });
  it("always keeps the picked project listed", () => {
    expect(projectsForClient(projects, "maria", "p2").map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
  });
});
