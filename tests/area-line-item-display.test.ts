import { describe, expect, it } from "vitest";
import { isFilledAreaLineItem } from "@/lib/services/areaLineItemDisplay";

describe("isFilledAreaLineItem", () => {
  it("hides a row with no name and a zero amount", () => {
    expect(isFilledAreaLineItem({ name: "", total: 0 })).toBe(false);
    expect(isFilledAreaLineItem({ name: "   ", total: "0" })).toBe(false);
    expect(isFilledAreaLineItem({ name: null, total: null })).toBe(false);
  });

  it("shows a row with a name even when the amount is zero", () => {
    expect(isFilledAreaLineItem({ name: "Crew travel", total: 0 })).toBe(true);
  });

  it("shows a row with an amount even when the name is blank", () => {
    expect(isFilledAreaLineItem({ name: "", total: 250 })).toBe(true);
    expect(isFilledAreaLineItem({ name: undefined, total: "40.5" })).toBe(true);
  });
});
