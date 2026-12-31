import { describe, it, expect } from "vitest";
import { estimateNextStep, owedInvoices } from "../lib/services/estimateNextStep";
import type { Invoice } from "../lib/services/invoiceService";

const SIGNED = { type: "type" as const, value: "Dana", date: "2026-12-14" };
const inv = (over: Partial<Invoice> = {}) =>
  ({ id: "i1", estimateId: "e1", total: 100, lifecycleStatus: "sent", createdAt: "2026-12-15", deletedAt: null, ...over }) as Invoice;

type Input = Parameters<typeof estimateNextStep>[0];
const step = (estimate: Partial<Input["estimate"]> = {}, rest: Partial<Omit<Input, "estimate">> = {}) =>
  estimateNextStep({
    estimate: { id: "e1", status: "sent", total: 100, signature: null, closedOutAt: null, ...estimate },
    invoices: [],
    paidByInvoice: {},
    canMarkComplete: false,
    fieldSaysDone: false,
    can: { createInvoice: true, sendInvoice: true, recordPayment: true },
    ...rest,
  });

describe("the estimate page's next step", () => {
  it("follows a job from sending to complete", () => {
    expect(step({ status: "draft" })).toBe("email");
    expect(step({ status: "approved", signature: SIGNED })).toBe("create-invoice");
    expect(step({ status: "approved", signature: SIGNED }, { invoices: [inv({ lifecycleStatus: "draft" })] })).toBe("send-invoice");
    expect(step({ status: "approved", signature: SIGNED }, { invoices: [inv()], paidByInvoice: { i1: 40 } })).toBe("record-payment");
    expect(step({ status: "approved", signature: SIGNED }, { invoices: [inv()], paidByInvoice: { i1: 100 }, canMarkComplete: true })).toBe("mark-complete");
    expect(step({ status: "approved", signature: SIGNED }, { invoices: [inv()], paidByInvoice: { i1: 100 } })).toBeNull();
  });

  it("puts a finished job in the field first", () => {
    expect(step({ status: "approved", signature: SIGNED }, { canMarkComplete: true, fieldSaysDone: true })).toBe("confirm-complete");
  });

  it("goes back to the customer when the total changed after signing", () => {
    const signature = { ...SIGNED, pendingTotal: { total: 100, requestedAt: "2026-12-20" } };
    expect(step({ status: "approved", signature }, { invoices: [inv()] })).toBe("email");
  });

  it("offers nothing on a declined, $0 or closed out estimate, or without permission", () => {
    expect(step({ status: "rejected" })).toBeNull();
    expect(step({ status: "draft", total: 0 })).toBeNull();
    expect(step({ closedOutAt: "2026-12-20" })).toBeNull();
    expect(step({ status: "approved" }, { can: { createInvoice: false, sendInvoice: false, recordPayment: false } })).toBeNull();
    expect(step({ status: "approved" }, { invoices: [inv()], can: { createInvoice: true, sendInvoice: true, recordPayment: false } })).toBeNull();
  });

  it("records a payment on the oldest live invoice still owed on", () => {
    const invoices = [inv({ id: "new", createdAt: "2026-12-20" }), inv({ id: "void", lifecycleStatus: "void" }), inv({ id: "paid" }), inv({ id: "old" })];
    expect(owedInvoices(invoices, { paid: 100, old: 25 }, "e1").map((o) => [o.invoice.id, o.owed])).toEqual([["old", 75], ["new", 100]]);
  });
});
