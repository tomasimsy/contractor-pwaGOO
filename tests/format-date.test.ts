import { describe, it, expect } from "vitest";
import { displayDate } from "@/lib/formatDate";

describe("displayDate", () => {
  it("keeps a stored day on that day in any time zone", () => {
    expect(displayDate("2026-12-22")).toBe("Dec 22, 2026");
    expect(displayDate("2026-01-01")).toBe("Jan 1, 2026");
  });
  it("shows a timestamp as the local day", () => {
    expect(displayDate(new Date(2026, 11, 2, 23, 30).toISOString())).toBe("Dec 2, 2026");
  });
  it("passes blanks and non-dates through", () => {
    expect(displayDate(null)).toBe("—");
    expect(displayDate(undefined, "")).toBe("");
    expect(displayDate("—")).toBe("—");
  });
});
