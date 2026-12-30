import { describe, expect, it } from "vitest";
import { reportNeeded } from "@/lib/fieldReports";

const d = { submittedAt: null, returnedAt: null, returnNote: null, sentAt: null };

describe("reportNeeded", () => {
  it("asks for a report until it is submitted, and again after it is sent back", () => {
    expect(reportNeeded(d)).toBe("not_submitted");
    expect(reportNeeded({ ...d, submittedAt: "2026-12-29T10:00:00Z" })).toBeNull();
    expect(reportNeeded({ ...d, submittedAt: "2026-12-29T10:00:00Z", returnedAt: "2026-12-29T11:00:00Z" })).toBe("needs_changes");
    expect(reportNeeded({ ...d, submittedAt: "2026-12-29T12:00:00Z", returnedAt: "2026-12-29T11:00:00Z" })).toBeNull();
  });
  it("says nothing when the report can't be read", () => expect(reportNeeded(null)).toBeNull());
});
