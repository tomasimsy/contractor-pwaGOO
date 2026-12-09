import { describe, expect, it } from "vitest";
import { DEFAULT_LINE_ITEM_NAME, withDefaultLineItemName } from "@/lib/services/lineItemDefaults";

describe("withDefaultLineItemName", () => {
  it("keeps a name the user typed", () => {
    const item = { category: "labor" as const, name: "Crew day", quantity: 1, unitPrice: 100 };
    expect(withDefaultLineItemName(item).name).toBe("Crew day");
  });

  it("uses the category's default name when the name is blank", () => {
    expect(withDefaultLineItemName({ category: "labor" as const, name: "" }).name).toBe("Labor");
    expect(withDefaultLineItemName({ category: "material" as const, name: "   " }).name).toBe("Material");
    expect(withDefaultLineItemName({ category: "travel" as const, name: "" }).name).toBe("Travel");
    expect(withDefaultLineItemName({ category: "other" as const, name: "" }).name).toBe("Other");
  });

  it("does not change other fields", () => {
    const item = { category: "travel" as const, name: "", quantity: 2, unitPrice: 40 };
    expect(withDefaultLineItemName(item)).toEqual({ ...item, name: DEFAULT_LINE_ITEM_NAME.travel });
  });
});
