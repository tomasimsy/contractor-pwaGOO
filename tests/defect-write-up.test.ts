import { describe, expect, it, vi } from "vitest";
import { checkDraft, systemPrompt, writeUp } from "@/lib/fieldReports/writeUp";

const input = { title: "boot cracked", found: "2 boots cracked", corrected: "" };
const reply = (content: string, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status })) as unknown as typeof fetch;

describe("write it up", () => {
  it("never claims a repair the agent didn't write", () => {
    const d = checkDraft(input, { title: "Cracked pipe boots", found: "2 pipe boots are cracked.", corrected: "Replaced both boots." }, true);
    expect(d).toEqual({ title: "Cracked pipe boots", found: "2 pipe boots are cracked.", corrected: "" });
  });
  it("rejects numbers the agent never typed, and incomplete drafts", () => {
    expect(checkDraft(input, { title: "Boots", found: "3 pipe boots are cracked.", corrected: "" }, true)).toBeNull();
    expect(checkDraft(input, { title: "Boots", found: "", corrected: "" }, true)).toBeNull();
    expect(checkDraft({ ...input, corrected: "replaced" }, { title: "Boots", found: "Cracked.", corrected: " " }, true)).toBeNull();
    expect(checkDraft(input, null, true)).toBeNull();
  });
  it("allows a suggested repair on bids and inspections", () => {
    const d = checkDraft(input, { title: "Cracked pipe boots", found: "2 pipe boots are cracked.", corrected: "Install new pipe boots." }, false);
    expect(d?.corrected).toBe("Install new pipe boots.");
  });
  it("asks for a recommendation, not finished work, off a Service job", () => {
    expect(systemPrompt(true, [])).toContain("already done");
    expect(systemPrompt(false, [])).toContain("not done yet");
  });
  it("gives the AI the owner's closest wording and allows its product names", async () => {
    let sent = "";
    const f = (async (_: unknown, init: RequestInit) => {
      sent = String(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: "Aging BUR roof", found: "Existing BUR roof is aging.", corrected: "Apply Karnak 229." }) } }] }));
    }) as unknown as typeof fetch;
    const r = await writeUp({ title: "aging bur gravel", found: "", corrected: "" }, false, "k", undefined, f);
    expect(sent).toContain("Aging BUR roof");
    expect(r.ok).toBe(true);
  });
  it("reports the free limit, bad answers and network failures without throwing", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await writeUp(input, true, "k", undefined, reply("", 429))).toEqual({ ok: false, reason: "limit" });
    expect(await writeUp(input, true, "k", undefined, reply("not json"))).toEqual({ ok: false, reason: "failed" });
    expect(await writeUp(input, true, "k", undefined, reply("", 500))).toEqual({ ok: false, reason: "failed" });
    expect((await writeUp(input, true, "k", undefined, reply(JSON.stringify({ title: "Cracked boots", found: "2 boots cracked.", corrected: "" })))).ok).toBe(true);
    quiet.mockRestore();
  });
});
