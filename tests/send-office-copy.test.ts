import { describe, it, expect, vi } from "vitest";
import type { Resend } from "resend";
import { sendOfficeCopy } from "@/lib/email/sendOfficeCopy";

function fakeResend(response: unknown) {
  const send = vi.fn().mockResolvedValue(response);
  return { resend: { emails: { send } } as unknown as Resend, send };
}

describe("sendOfficeCopy", () => {
  it("sends one separate message To the office addresses, deduped and without the customer", async () => {
    const { resend, send } = fakeResend({ data: { id: "copy_1" }, error: null });
    const result = await sendOfficeCopy({
      resend,
      from: "Acme <office@acme.com>",
      replyTo: "office@acme.com",
      recipients: ["office@acme.com", "OFFICE@acme.com ", null, "", "books@acme.com", "client@x.com"],
      customerAddress: "client@x.com",
      subject: "Your proposal",
      html: "<html><body style=\"x\"><p>Hi</p></body></html>",
    });
    expect(result).toEqual({ status: "sent", emailId: "copy_1", recipients: ["office@acme.com", "books@acme.com"] });
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0];
    expect(payload.to).toEqual(["office@acme.com", "books@acme.com"]);
    expect(payload.bcc).toBeUndefined();
    expect(payload.subject).toBe("Copy: Your proposal");
    expect(payload.html).toContain("client@x.com");
    expect(payload.html.indexOf("Office copy")).toBeLessThan(payload.html.indexOf("<p>Hi</p>"));
  });

  it("skips when there is no office address", async () => {
    const { resend, send } = fakeResend({ data: { id: "x" }, error: null });
    const result = await sendOfficeCopy({ resend, from: "a", recipients: [null, "c@x.com"], customerAddress: "c@x.com", subject: "s", html: "h" });
    expect(result).toEqual({ status: "skipped" });
    expect(send).not.toHaveBeenCalled();
  });

  it("reports a rejected copy instead of throwing", async () => {
    const { resend } = fakeResend({ data: null, error: { message: "Domain not verified" } });
    const result = await sendOfficeCopy({ resend, from: "a", recipients: ["o@x.com"], customerAddress: "c@x.com", subject: "s", html: "h" });
    expect(result).toEqual({ status: "failed", error: "Domain not verified", recipients: ["o@x.com"] });
  });
});
