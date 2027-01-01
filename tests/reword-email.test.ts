import { describe, expect, it, vi } from "vitest";
import { hideFacts, restoreFacts, rewordEmail } from "@/lib/email/rewordEmail";

const message = `Hi Paul,

I wanted to follow up on the proposal we sent on Dec 28, 2026 for Tire Shop - NCC13 Leaks at 4025 Precision Way, High Point.

It covers:
• Reseal drain for Paul
• Replace 2 boots

Total: $1,940.00
Call (704) 303-4112 or office@example.com about #OSR20260102.

Best regards,
One Square Roofing LLC`;
const known = { names: ["Paul Ficara", "4025 Precision Way", "High Point", "One Square Roofing LLC", null], phrases: ["Tire Shop - NCC13 Leaks", "OSR20260102"] };
const answers = (...texts: string[]) =>
  vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ message: texts.shift() }) } }] }))) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe("reword with AI", () => {
  const { text, facts } = hideFacts(message, known);

  it("sends no name, address, price, date, number or work item", () => {
    expect(text).not.toMatch(/\d|\$|@|Paul|Ficara|Precision|High Point|Tire|One Square|drain|boots|Dec/i);
    expect(text).toContain("I wanted to follow up on the proposal we sent on");
  });
  it("leaves everyday words of a job title readable", () => {
    expect(hideFacts("The full proposal for Full roof restoration is attached.", { names: [], phrases: ["Full roof restoration"] }).text).toBe("The full proposal for {{A}} is attached.");
  });
  it("puts every fact back as it was", () => {
    expect(restoreFacts(text, facts, text)).toBe(message);
  });
  it("throws away a lost, repeated, invented or misspelled fact", () => {
    for (const bad of [text.replace("{{A}}", ""), `${text} {{A}}`, `${text} {{ZZ}}`, `${text} within 3 days`, `${text} 10% off`, text.replace("{{A}}", "{{a}}"), "", null]) {
      expect(restoreFacts(bad, facts, text)).toBeNull();
    }
  });
  it("asks once more after a bad answer, then gives up", async () => {
    const second = answers("lost everything", text.replace("I wanted to follow up", "Checking in"));
    expect(await rewordEmail(message, "shorter", known, "k", second)).toEqual({ ok: true, message: message.replace("I wanted to follow up", "Checking in") });
    expect(JSON.stringify(second.mock.calls)).not.toMatch(/Ficara|Paul|1,940|Precision/);
    const never = answers("no", "no", "no");
    expect(await rewordEmail(message, "firmer", known, "k", never)).toEqual({ ok: false, reason: "failed" });
    expect(never).toHaveBeenCalledTimes(2);
  });
  it("says when the free limit is used up", async () => {
    const f = (async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    expect(await rewordEmail(message, "shorter", known, "k", f)).toEqual({ ok: false, reason: "limit" });
  });
  it("keeps more than 26 facts apart", () => {
    const long = Array.from({ length: 30 }, (_, i) => `part ${i + 1}`).join(" and ");
    const h = hideFacts(long, { names: [] });
    expect(restoreFacts(h.text, h.facts, h.text)).toBe(long);
  });
});
