import { describe, expect, it } from "vitest";
import { fieldPhotoUrl, parseAmount } from "@/lib/fieldJob";
import { hasPermission } from "@/lib/services/permissions";

describe("field expense amount", () => {
  it("reads what people type on a phone", () => {
    expect(parseAmount("86.40")).toBe(86.4);
    expect(parseAmount("$86.40")).toBe(86.4);
    expect(parseAmount("86,40")).toBe(86.4);
    expect(parseAmount("1,250")).toBe(1250);
    expect(parseAmount(" 12 ")).toBe(12);
  });
  it("refuses zero, negatives and junk", () => {
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("1.234")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });
});

describe("field photo links", () => {
  it("go through the field route with the job id", () => {
    expect(fieldPhotoUrl("e1", "estimate-photos/e1/field/1.jpg")).toBe(
      "/api/field-jobs/photo?estimateId=e1&path=estimate-photos%2Fe1%2Ffield%2F1.jpg"
    );
  });
});

describe("field lead rights", () => {
  it("no estimate or expense pages, timesheet kept", () => {
    expect(hasPermission("field_lead", "estimate", "view")).toBe(false);
    expect(hasPermission("field_lead", "expense", "view")).toBe(false);
    expect(hasPermission("field_lead", "invoice", "view")).toBe(false);
    expect(hasPermission("field_lead", "time_entry", "view")).toBe(true);
  });
});
