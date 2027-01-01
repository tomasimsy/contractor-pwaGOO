import { describe, expect, it } from "vitest";
import { estimateMessages, greetingName, scopeNames, shortAddress, type EstimateMessageInput } from "@/lib/email/estimateMessage";

const now = new Date("2027-01-01T18:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
const email = (n: number, status = "delivered", subject = "Proposal for the roof") => ({ subject, status: status as "sent", sentAt: daysAgo(n), toAddress: "paul@example.com" });
const signature = { type: "type" as const, value: "Paul", date: "2026-12-30" };

function input(over: Partial<Omit<EstimateMessageInput, "estimate">> & { estimate?: Partial<EstimateMessageInput["estimate"]> } = {}): EstimateMessageInput {
  return {
    invoiced: false, clientName: "Paul Ficara", companyName: "One Square", address: "4025 Precision Way, High Point, North Carolina 27265, United States",
    lines: [], areas: [], changeOrders: [], emails: [], now, ...over,
    estimate: { id: "e1", estimateNumber: "OSR1", title: "Roof leaks", status: "draft", total: 940, depositAmount: 0, signature: null, signedSnapshot: null, jobCompletedAt: null, ...over.estimate },
  };
}
const best = (over?: Parameters<typeof input>[0]) => estimateMessages(input(over))[0];

describe("which message is picked", () => {
  it.each([
    ["nothing sent", {}, "proposal"],
    ["emailed today", { emails: [email(0)] }, "proposal"],
    ["emailed 4 days ago", { emails: [email(4)] }, "followup"],
    ["a draft emailed before statuses changed", { emails: [email(4)], estimate: { status: "draft" } }, "followup"],
    ["marked sent by hand", { estimate: { status: "sent" } }, "followup"],
    ["quiet three weeks", { emails: [email(21)], estimate: { status: "sent" } }, "last_check"],
    ["third email", { emails: [email(3), email(8), email(12)], estimate: { status: "sent" } }, "last_check"],
    ["only bounced", { emails: [email(4, "bounced")], estimate: { status: "sent" } }, "proposal"],
    ["only an invoice and a receipt emailed", { emails: [email(4, "sent", "Invoice 12 from One Square"), email(3, "sent", "Payment received")] }, "proposal"],
    ["only a field report emailed", { emails: [email(4, "sent", "Service report #OSR1 from us")] }, "proposal"],
    ["signed", { estimate: { status: "approved", signature } }, "approved"],
    ["invoiced without a signature", { invoiced: true, estimate: { status: "sent" } }, "approved"],
    ["job done", { estimate: { status: "approved", signature, jobCompletedAt: daysAgo(1) } }, "complete"],
    ["declined", { estimate: { status: "rejected" } }, "declined"],
    ["changed total", { estimate: { status: "approved", total: 1200, signature: { ...signature, pendingTotal: { total: 1200, requestedAt: daysAgo(1) } } } }, "new_total"],
    ["change order waiting", { estimate: { status: "approved", signature }, changeOrders: [{ title: "Decking", status: "pending", totalAmount: 250, tax: 0 }] }, "change_order"],
  ] as [string, Parameters<typeof input>[0], string][])("%s", (_name, over, kind) => {
    expect(best(over).kind).toBe(kind);
  });
});

describe("what it says", () => {
  it("writes a first email from the estimate", () => {
    const m = best({ lines: [{ name: "Replace pipe boot", source: "estimate_item" }, { name: "Labor", source: "estimate_item" }], estimate: { depositAmount: 300 } });
    expect(m.subject).toBe("Proposal for Roof leaks (#OSR1)");
    expect(m.message).toBe(
      "Hi Paul,\n\nThank you for the opportunity to work with you. Here is our proposal for Roof leaks at 4025 Precision Way, High Point.\n\nIt covers:\n• Replace pipe boot\n\nTotal: $940.00\nDeposit to get started: $300.00\n\nThe full proposal is attached. To move forward, open it with the button in this email and sign online.\n\nIf you have any questions, just reply to this email.\n\nBest regards,\nOne Square",
    );
  });
  it("leaves no gap, blank or $0.00 when almost nothing is filled in", () => {
    for (const status of ["draft", "sent", "approved", "rejected"] as const) {
      for (const m of estimateMessages(input({ clientName: null, address: null, estimate: { title: null, total: 0, status } }))) {
        expect(`${m.subject}\n${m.message}`).not.toMatch(/null|undefined|\$0\.00|\n\n\n| {2}|for for|for from|No Title/);
        expect(m.message).toMatch(/^Hi there,/);
      }
    }
  });
  it("never tells the customer we saw them open it", () => {
    for (const m of estimateMessages(input({ emails: [email(4, "clicked")] }))) expect(m.message).not.toMatch(/you opened|we saw|noticed you/i);
    expect(best({ emails: [email(4, "clicked")] }).why).toContain("They opened the proposal");
  });
  it("uses the business profile's own first message", () => {
    expect(best({ template: "Hello {clientName}, from {companyName}" }).message).toBe("Hello Paul Ficara, from One Square");
  });
  it("lists five things, then counts the rest", () => {
    const lines = Array.from({ length: 7 }, (_, i) => ({ name: `Part ${i}`, source: "estimate_item" as const }));
    expect(best({ lines }).message).toContain("• Part 4\n• and 2 more items\n\n");
  });
  it("hides the office's field report heading", () => {
    const areas = [{ id: "a", areaName: "From field report", defect: null }, { id: "b", areaName: "Rear valley", defect: null }];
    const lines = [{ name: "Reseal drain", source: "area_line_item" as const, areaId: "a" }, { name: "Materials", source: "area_line_item" as const, areaId: "a" }];
    expect(scopeNames({ areas, lines })).toEqual(["Reseal drain", "Rear valley"]);
  });
});

it("greets people by first name and businesses in full", () => {
  expect(["Paul Ficara", "paul ficara", "Discount Tire", "Smith Roofing", "Mary Ann Lee", "J. Smith", "", null].map(greetingName))
    .toEqual(["Paul", "Paul", "Discount Tire", "Smith Roofing", "Mary Ann Lee", "J. Smith", "there", "there"]);
});

it("shortens an address to street and city", () => {
  expect(shortAddress("Building 14, Suite 2200, 118420 Old Turnpike, New Albany, OH 43054")).toBe("118420 Old Turnpike, New Albany");
  expect(shortAddress("1482 Westbrook Ave\nColumbus, OH 43215")).toBe("1482 Westbrook Ave, Columbus");
  expect(shortAddress("1482 Westbrook Ave, Apt 4")).toBe("1482 Westbrook Ave");
  expect(shortAddress("OH")).toBeNull();
});
