import { describe, it, expect } from "vitest";
import { landingPageForRole, isFieldHomeRole } from "@/lib/navigation";

describe("landing page after sign-in", () => {
  it("sends field agents straight to Today", () => {
    expect(landingPageForRole("field_lead")).toBe("/today");
    expect(landingPageForRole("employee")).toBe("/today");
    expect(isFieldHomeRole("field_lead")).toBe(true);
  });
  it("keeps admin on the dashboard and other office roles off Today", () => {
    expect(landingPageForRole("admin")).toBe("/dashboard");
    for (const r of ["office", "sales", "project_manager", "accountant"] as const) {
      expect(landingPageForRole(r)).not.toBe("/today");
      expect(isFieldHomeRole(r)).toBe(false);
    }
  });
  it("falls back to the dashboard with no role", () => {
    expect(landingPageForRole(null)).toBe("/dashboard");
  });
});
