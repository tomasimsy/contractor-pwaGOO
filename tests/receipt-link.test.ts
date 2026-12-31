import { describe, expect, it } from "vitest";
import { receiptLink, storedReceiptUrl } from "@/lib/receiptLink";

describe("receiptLink", () => {
  const base = "https://x.supabase.co/storage/v1/object/public/expense-receipts/";
  it("sends a stored receipt through the app", () => {
    expect(receiptLink(`${base}receipts/c1/e1/17.jpg`)).toBe("/api/expense-receipts/download?path=receipts%2Fc1%2Fe1%2F17.jpg");
  });
  it("does not encode twice and drops the query", () => {
    expect(receiptLink(`${base}receipts/c1/my%20bill.pdf?t=1`)).toBe("/api/expense-receipts/download?path=receipts%2Fc1%2Fmy%20bill.pdf");
  });
  it("leaves any other address alone", () => {
    expect(receiptLink("https://example.com/a.jpg")).toBe("https://example.com/a.jpg");
  });
});

describe("storedReceiptUrl", () => {
  it("a receipt saved from the field job page counts", () => {
    expect(storedReceiptUrl({ receiptUrl: "field.jpg" }, [])).toBe("field.jpg");
    expect(storedReceiptUrl({ receiptUrl: "field.jpg" }, undefined)).toBe("field.jpg");
  });
  it("one added in the office wins, and none is null", () => {
    expect(storedReceiptUrl({ receiptUrl: "field.jpg" }, [{ receiptFileUrl: "office.jpg" }])).toBe("office.jpg");
    expect(storedReceiptUrl({ receiptUrl: null }, [])).toBeNull();
  });
});
